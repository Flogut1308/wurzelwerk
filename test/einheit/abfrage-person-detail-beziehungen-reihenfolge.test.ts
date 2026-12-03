// AP-1.30 Sammel-PR (U-130-12-sammel 12a): `elternLaden`/`kinderLaden`/`partnerLaden` in
// `abfrage:person.detail` hatten kein ORDER BY; die Reihenfolge hing vom SQLite-Plan ab. Jetzt:
// Kinder nach Geburts-Sortierschlüssel (`person_flach.geburt_sort_von`, NULL zuletzt), dann Kanten-id; Eltern und Partner nach Kanten-id
// bzw. (Partner) `reihenfolge`, Beginn, id. Die Tests legen die Kanten so an, dass die Einfügereihenfolge
// von der erwarteten Reihenfolge abweicht.
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../src/main/protokoll/logger', () => ({
  protokollFehler: vi.fn(),
  protokollInfo: vi.fn(),
  protokollDebug: vi.fn(),
}))
vi.mock('../../src/main/ipc/ereignisse', () => ({ sendeEreignis: vi.fn() }))

import { personDetail } from '../../src/main/abfragen/person-detail'
import { fuehreAus } from '../../src/main/befehle/bus'
import { journalAn, journalAus } from '../../src/main/journal/kontext'
import { type Db, neueTestDatenbank, neuePerson } from './_hilfen-namensteil'

function mitDb(fn: (db: Db) => void): void {
  const db = neueTestDatenbank()
  try {
    fn(db)
  } finally {
    db.close()
  }
}

function geburt(db: Db, personId: string, jahr: string): void {
  fuehreAus(db, 'aussage.anlegen', {
    subjektTyp: 'person',
    subjektId: personId,
    praedikat: 'geburtsdatum',
    datum: { modifikator: 'exakt', praezision: 'jahr', wert1: jahr },
    konfidenz: 3,
  })
}

function roh(db: Db, fn: () => void): void {
  journalAus(db, 'Testaufbau')
  try {
    fn()
  } finally {
    journalAn(db)
  }
}

function ids(db: Db, personId: string, richtung: 'elternteil' | 'kind' | 'partner'): readonly string[] {
  return personDetail(db, { personId })
    .beziehungen.filter((z) => z.richtung === richtung)
    .map((z) => z.kante_id)
}

describe('person.detail — Reihenfolge der Beziehungszeilen (12a)', () => {
  it('Kinder: nach Geburts-Sortierschlüssel, undatierte zuletzt, dann Kanten-id', () => {
    mitDb((db) => {
      const p = neuePerson(db)
      const spaet = neuePerson(db)
      const ohne = neuePerson(db)
      const frueh = neuePerson(db)
      geburt(db, spaet, '1950')
      geburt(db, frueh, '1940')
      // Einfügereihenfolge: spät, ohne Geburt, früh
      const kSpaet = fuehreAus(db, 'elternschaft.anlegen', { elternteilId: p, kindId: spaet, typ: 'biologisch', konfidenz: 3 }).id
      const kOhne = fuehreAus(db, 'elternschaft.anlegen', { elternteilId: p, kindId: ohne, typ: 'biologisch', konfidenz: 3 }).id
      const kFrueh = fuehreAus(db, 'elternschaft.anlegen', { elternteilId: p, kindId: frueh, typ: 'biologisch', konfidenz: 3 }).id
      expect(ids(db, p, 'kind')).toEqual([kFrueh, kSpaet, kOhne])
    })
  })

  it('Eltern: nach Kanten-id, nicht nach Einfügereihenfolge', () => {
    mitDb((db) => {
      const kind = neuePerson(db)
      const x = neuePerson(db)
      const y = neuePerson(db)
      roh(db, () => {
        db.prepare("INSERT INTO elternschaft (id, elternteil_id, kind_id, typ) VALUES ('k-b', @e, @k, 'biologisch')").run({ e: y, k: kind })
        db.prepare("INSERT INTO elternschaft (id, elternteil_id, kind_id, typ) VALUES ('k-a', @e, @k, 'biologisch')").run({ e: x, k: kind })
      })
      expect(ids(db, kind, 'elternteil')).toEqual(['k-a', 'k-b'])
    })
  })

  it('Partner: nach Partnerschafts-id (ohne reihenfolge/Beginn), nicht nach Einfügereihenfolge', () => {
    mitDb((db) => {
      const p = neuePerson(db)
      const x = neuePerson(db)
      const y = neuePerson(db)
      roh(db, () => {
        for (const [id, q] of [
          ['ps-b', y],
          ['ps-a', x],
        ] as const) {
          db.prepare("INSERT INTO partnerschaft (id, typ) VALUES (@id, 'unbekannt')").run({ id })
          db.prepare('INSERT INTO partnerschaft_person (partnerschaft_id, person_id) VALUES (@id, @p)').run({ id, p })
          db.prepare('INSERT INTO partnerschaft_person (partnerschaft_id, person_id) VALUES (@id, @q)').run({ id, q })
        }
      })
      expect(ids(db, p, 'partner')).toEqual(['ps-a', 'ps-b'])
    })
  })
})
