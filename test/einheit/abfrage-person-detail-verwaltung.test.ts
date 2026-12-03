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

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { personDetail } from '../../src/main/abfragen/person-detail'
import { fuehreAus } from '../../src/main/befehle/bus'
import { importAusfuehren } from '../../src/main/befehle/import-ausfuehren'
import { migrieren } from '../../src/main/datenbank/migration/laeufer'
import { oeffnen } from '../../src/main/datenbank/verbindung'
import { journalAn, journalAus } from '../../src/main/journal/kontext'
import { importHerkunftAnlegen, importLaufAnlegen } from '../../src/main/repositories/import-herkunft-repo'

type Db = ReturnType<typeof oeffnen>

const ERNA_WALTER = fileURLToPath(new URL('../../fixtures/import/v1/gueltig/eigenstaendig/import-erna-und-walter-wruck.json', import.meta.url))

function mitDb(fn: (db: Db) => void): void {
  // Dateidatenbank im Temp-Ordner: der Import legt `medien/` neben der DB an (nie ins Repo-Root).
  const ordner = mkdtempSync(join(tmpdir(), 'wurzelwerk-person-detail-verwaltung-'))
  const db = oeffnen(join(ordner, 'baum.sqlite'))
  try {
    migrieren(db)
    fn(db)
  } finally {
    db.close()
    rmSync(ordner, { recursive: true, force: true })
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
      journalAus(db, 'Test: Importpfad mit Backslash und Umlauten setzen')
      db.prepare('UPDATE import_lauf SET datei = @datei').run({ datei: 'C:\\Users\\Jörg Müller\\Ahnen Daten\\Größe Ürnen.json' })
      journalAn(db)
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

  it('datei_name ist null, wenn import_lauf.datei NULL ist', () => {
    mitDb((db) => {
      importAusfuehren(db, { pfad: ERNA_WALTER })
      journalAus(db, 'Test: Importdatei auf NULL setzen')
      db.prepare('UPDATE import_lauf SET datei = NULL').run()
      journalAn(db)
      const id = personIds(db)[0]
      expect(id).toBeDefined()
      if (id === undefined) return
      expect(personDetail(db, { personId: id }).herkunft_datensatz.map((h) => h.datei_name)).toEqual([null])
    })
  })

  it('zwei Importläufe: stabile Reihenfolge nach Zeitpunkt, bei Gleichstand nach Lauf-ID', () => {
    mitDb((db) => {
      importAusfuehren(db, { pfad: ERNA_WALTER })
      const id = personIds(db)[0]
      const erster = db.prepare<[], { readonly id: string; readonly transaktion_id: string; readonly zeitpunkt: number }>('SELECT id, transaktion_id, zeitpunkt FROM import_lauf').get()
      expect(id).toBeDefined()
      expect(erster).toBeDefined()
      if (id === undefined || erster === undefined) return
      journalAus(db, 'Test: zwei weitere Importläufe für dieselbe Person anlegen')
      // „b" und „a" teilen den späteren Zeitpunkt; „z" liegt davor.
      const laeufe = [
        { id: 'lauf-b', datei: 'D:\\x\\zweit-b.json', zeitpunkt: erster.zeitpunkt + 10 },
        { id: 'lauf-a', datei: 'zweit-a.json', zeitpunkt: erster.zeitpunkt + 10 },
        { id: 'lauf-z', datei: 'frueh.json', zeitpunkt: erster.zeitpunkt - 10 },
      ]
      for (const lauf of laeufe) {
        importLaufAnlegen(db, { id: lauf.id, datei: lauf.datei, pruefsumme: null, vertragsversion: '1', zeitpunkt: lauf.zeitpunkt, transaktionId: erster.transaktion_id, erstelltAm: 1, geaendertAm: 1 })
        importHerkunftAnlegen(db, { id: `herkunft-${lauf.id}`, importLaufId: lauf.id, datensatzId: id, datensatzTyp: 'person', erstelltAm: 1, geaendertAm: 1 })
      }
      journalAn(db)
      const ids = personDetail(db, { personId: id }).herkunft_datensatz.map((h) => h.import_lauf_id)
      expect(ids).toEqual(['lauf-z', erster.id, 'lauf-a', 'lauf-b'].sort((x, y) => {
        const zeit = (k: string): number => laeufe.find((l) => l.id === k)?.zeitpunkt ?? erster.zeitpunkt
        return zeit(x) - zeit(y) || (x < y ? -1 : 1)
      }))
      expect(ids[0]).toBe('lauf-z')
      expect(ids.slice(-2)).toEqual(['lauf-a', 'lauf-b'])
    })
  })
})
