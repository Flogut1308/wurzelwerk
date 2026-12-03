// AP-1.30 Sammel-PR (U-130-12-sammel 12k): `partnerschaft.loeschen`, `elternschaft.loeschen` und
// `ereignis.loeschen` lassen polymorphe Anhänge (`feld_wert`, `medium_zuordnung`; E-7, kein FK-CASCADE)
// nicht verwaist zurück; Undo stellt den Datenbestand bitgleich her.
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../src/main/protokoll/logger', () => ({
  protokollFehler: vi.fn(),
  protokollInfo: vi.fn(),
  protokollDebug: vi.fn(),
}))
vi.mock('../../src/main/ipc/ereignisse', () => ({ sendeEreignis: vi.fn() }))

import { fuehreAus } from '../../src/main/befehle/bus'
import { journalAn, journalAus } from '../../src/main/journal/kontext'
import { redo, undo } from '../../src/main/journal/undo'
import { kanonischerAbzug } from '../hilfsmittel/kanonischer-abzug'
import { type Db, neueTestDatenbank, neuePerson, zaehle } from './_hilfen-namensteil'

function anhaengeRoh(db: Db, subjektTyp: string, subjektId: string, mitFeldWert: boolean): void {
  journalAus(db, 'Testaufbau')
  try {
    db.prepare("INSERT OR IGNORE INTO medium (id, relativer_pfad, erstellt_am, geaendert_am) VALUES ('m1', 'a.png', 1, 1)").run()
    db.prepare(
      "INSERT INTO medium_zuordnung (medium_id, subjekt_typ, subjekt_id, erstellt_am, geaendert_am) VALUES ('m1', @t, @s, 1, 1)",
    ).run({ t: subjektTyp, s: subjektId })
    if (mitFeldWert) {
      db.prepare("INSERT OR IGNORE INTO feld_definition (id, schluessel, gilt_fuer, datentyp) VALUES ('fd', 'fd', @t, 'text')").run({ t: subjektTyp })
      db.prepare("INSERT INTO feld_wert (id, feld_definition_id, subjekt_typ, subjekt_id, wert_text) VALUES ('fw1', 'fd', @t, @s, 'w')").run({ t: subjektTyp, s: subjektId })
    }
  } finally {
    journalAn(db)
  }
}

function anzahl(db: Db, tabelle: string, subjektId: string): number {
  return zaehle(db, `SELECT COUNT(*) AS anzahl FROM ${tabelle} WHERE subjekt_id = @subjektId`, { subjektId })
}

function pruefe(subjektTyp: 'partnerschaft' | 'elternschaft' | 'ereignis', mitFeldWert: boolean): void {
  const db = neueTestDatenbank()
  try {
    const a = neuePerson(db)
    const b = neuePerson(db)
    const id =
      subjektTyp === 'partnerschaft'
        ? fuehreAus(db, 'partnerschaft.anlegen', { typ: 'ehe_zivil', beteiligte: [{ personId: a }, { personId: b }], konfidenz: 3 }).id
        : subjektTyp === 'elternschaft'
          ? fuehreAus(db, 'elternschaft.anlegen', { elternteilId: a, kindId: b, typ: 'biologisch', konfidenz: 3 }).id
          : fuehreAus(db, 'ereignis.anlegen', { typ: 'geburt', beteiligungen: [{ personId: a, rolle: 'hauptperson' }], konfidenz: 3 }).id
    anhaengeRoh(db, subjektTyp, id, mitFeldWert)
    const vorher = kanonischerAbzug(db)
    fuehreAus(db, `${subjektTyp}.loeschen`, { id })
    expect(anzahl(db, 'medium_zuordnung', id)).toBe(0)
    expect(anzahl(db, 'feld_wert', id)).toBe(0)
    const nachher = kanonischerAbzug(db)
    undo(db)
    expect(kanonischerAbzug(db)).toBe(vorher)
    expect(anzahl(db, 'medium_zuordnung', id)).toBe(1)
    expect(anzahl(db, 'feld_wert', id)).toBe(mitFeldWert ? 1 : 0)
    redo(db)
    expect(kanonischerAbzug(db)).toBe(nachher)
  } finally {
    db.close()
  }
}

describe('Löschbefehle räumen polymorphe Anhänge ab (12k)', () => {
  it('partnerschaft.loeschen: feld_wert und medium_zuordnung weg, Undo bitgleich', () => {
    pruefe('partnerschaft', true)
  })
  it('elternschaft.loeschen: medium_zuordnung weg, Undo bitgleich', () => {
    pruefe('elternschaft', false)
  })
  it('ereignis.loeschen: feld_wert und medium_zuordnung weg, Undo bitgleich', () => {
    pruefe('ereignis', true)
  })
})
