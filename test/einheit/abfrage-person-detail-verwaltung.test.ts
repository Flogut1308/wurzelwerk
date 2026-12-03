// AP-1.30 PR 14e (V-130-14-herkunft, V-130-14-befehle): `abfrage:person.detail` liefert für den Reiter
// „Verwaltung" die Herkunft (Importläufe, nur Dateiname), `erstellt_am` und `entfernen_art` (dieselbe
// Kernregel wie die Entfernen-Befehle: `entfernenArt(kantenZaehlen(…))`).
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../src/main/protokoll/logger', () => ({
  protokollFehler: vi.fn(),
  protokollInfo: vi.fn(),
  protokollDebug: vi.fn(),
}))
vi.mock('../../src/main/ipc/ereignisse', () => ({ sendeEreignis: vi.fn() }))

import { fileURLToPath } from 'node:url'
import { personDetail } from '../../src/main/abfragen/person-detail'
import { fuehreAus } from '../../src/main/befehle/bus'
import { importAusfuehren } from '../../src/main/befehle/import-ausfuehren'
import { migrieren } from '../../src/main/datenbank/migration/laeufer'
import { oeffnen } from '../../src/main/datenbank/verbindung'

type Db = ReturnType<typeof oeffnen>

const ERNA_WALTER = fileURLToPath(new URL('../../fixtures/import/v1/gueltig/eigenstaendig/import-erna-und-walter-wruck.json', import.meta.url))

function mitDb(fn: (db: Db) => void): void {
  const db = oeffnen(':memory:')
  try {
    migrieren(db)
    fn(db)
  } finally {
    db.close()
  }
}

function manuellePerson(db: Db): string {
  return fuehreAus(db, 'person.anlegen', { privat: 0, ist_platzhalter: 0 }).id
}

function personIds(db: Db): readonly string[] {
  return db.prepare<[], { readonly id: string }>('SELECT id FROM person ORDER BY id').all().map((z) => z.id)
}

describe('abfrage:person.detail — Verwaltung (AP-1.30 PR 14e)', () => {
  it('importierte Person: herkunft_datensatz mit reinem Dateinamen, erstellt_am gesetzt', () => {
    mitDb((db) => {
      expect(importAusfuehren(db, { pfad: ERNA_WALTER }).importGesperrt).toBe(false)
      const ids = personIds(db)
      expect(ids.length).toBeGreaterThan(0)
      for (const id of ids) {
        const detail = personDetail(db, { personId: id })
        expect(detail.herkunft_datensatz).toEqual([
          { import_lauf_id: expect.any(String), datei_name: 'import-erna-und-walter-wruck.json', zeitpunkt: expect.any(Number) },
        ])
        expect(typeof detail.erstellt_am).toBe('number')
      }
    })
  })

  it('manuell angelegte Person: leere Herkunft, erstellt_am gesetzt', () => {
    mitDb((db) => {
      const detail = personDetail(db, { personId: manuellePerson(db) })
      expect(detail.herkunft_datensatz).toEqual([])
      expect(detail.erstellt_am).toBeGreaterThan(0)
    })
  })

  it('Pfad mit Backslash und Umlaut: nur der Dateiname', () => {
    mitDb((db) => {
      importAusfuehren(db, { pfad: ERNA_WALTER })
      // Testaufbau: Journal-Kontext roh aus, damit der UPDATE ohne Transaktion läuft (kein Produktpfad).
      db.prepare('UPDATE journal_kontext SET aktiv = 0 WHERE id = 1').run()
      db.prepare('UPDATE import_lauf SET datei = @datei').run({ datei: 'C:\\Users\\Jörg Müller\\Ahnen Daten\\Größe Ürnen.json' })
      const id = personIds(db)[0]
      expect(id).toBeDefined()
      if (id === undefined) return
      expect(personDetail(db, { personId: id }).herkunft_datensatz.map((h) => h.datei_name)).toEqual(['Größe Ürnen.json'])
    })
  })

  it('entfernen_art: Person mit Kante = zum_platzhalter, ohne Kante = loeschen', () => {
    mitDb((db) => {
      const kind = manuellePerson(db)
      const elternteil = manuellePerson(db)
      const einzeln = manuellePerson(db)
      fuehreAus(db, 'elternschaft.anlegen', { elternteilId: elternteil, kindId: kind, typ: 'biologisch', konfidenz: 3, belege: [] })
      expect(personDetail(db, { personId: kind }).entfernen_art).toBe('zum_platzhalter')
      expect(personDetail(db, { personId: elternteil }).entfernen_art).toBe('zum_platzhalter')
      expect(personDetail(db, { personId: einzeln }).entfernen_art).toBe('loeschen')
    })
  })
})
