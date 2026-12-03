// AP-1.30 PR 14d (V-130-14-befehle, -undo, -grund, -vollstaendig, -platzhalter-bleibt, -persona):
// `person.mitAngabenLoeschen` und `person.zumPlatzhalter` über den echten Befehlsbus gegen eine migrierte
// `:memory:`-Datenbank MIT Journal. Das Szenario wird roh (ohne Journal) aufgebaut; der Befehl schreibt
// dann das Journal, Undo/Redo müssen den Datenbestand bitgleich (kanonischer Abzug) herstellen.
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
import { migrieren } from '../../src/main/datenbank/migration/laeufer'
import { oeffnen } from '../../src/main/datenbank/verbindung'
import { fuehreAus } from '../../src/main/befehle/bus'
import { importAusfuehren } from '../../src/main/befehle/import-ausfuehren'
import { journalAn, journalAus } from '../../src/main/journal/kontext'
import { redo, undo } from '../../src/main/journal/undo'
import { kanonischerAbzug } from '../hilfsmittel/kanonischer-abzug'
import { flacheNameEinfuegen } from '../hilfsmittel/name-schreiben'
import {
  angewendeteSchritte,
  type Db,
  erwarteAbgeleitetWieNeuaufbau,
  fehlerCode,
  neuePerson,
  neueTestDatenbank,
  transaktionAnzahl,
  zaehle,
} from './_hilfen-namensteil'

const A = 'p-a'
const B = 'p-b'
const C = 'p-c'
const D = 'p-d'

function personRoh(db: Db, id: string, notiz: string | null = null): void {
  db.prepare(
    `INSERT INTO person (id, geschlecht, lebend_status, privat, notiz, gesperrt_bis, ist_platzhalter, platzhalter_grund, unsicherheit, kennung, erstellt_am, geaendert_am)
     VALUES (@id, 'F', 'verstorben', 1, @notiz, 99, 0, NULL, @unsicherheit, @kennung, 1, 1)`,
  ).run({ id, notiz, unsicherheit: notiz === null ? null : 'unsicher', kennung: 900 + id.charCodeAt(2) })
}

function ereignisRoh(db: Db, id: string, beteiligte: readonly (readonly [string, string])[]): void {
  db.prepare("INSERT INTO ereignis (id, typ, datum_wert1, erstellt_am, geaendert_am) VALUES (@id, 'geburt', '1900', 1, 1)").run({ id })
  beteiligte.forEach(([personId, rolle], index) => {
    db.prepare('INSERT INTO beteiligung (id, ereignis_id, person_id, rolle, reihenfolge) VALUES (@id, @e, @p, @rolle, @r)').run({
      id: `${id}-b${String(index)}`,
      e: id,
      p: personId,
      rolle,
      r: index,
    })
  })
}

function aussageRoh(db: Db, id: string, subjektTyp: string, subjektId: string): void {
  db.prepare("INSERT INTO aussage (id, subjekt_typ, subjekt_id, praedikat, wert_text, erstellt_am, geaendert_am) VALUES (@id, @t, @s, 'x', 'w', 1, 1)").run({ id, t: subjektTyp, s: subjektId })
}

function feldWertRoh(db: Db, id: string, subjektTyp: string, subjektId: string): void {
  db.prepare("INSERT OR IGNORE INTO feld_definition (id, schluessel, gilt_fuer, datentyp) VALUES ('fd', 'fd', 'person', 'text')").run()
  db.prepare("INSERT INTO feld_wert (id, feld_definition_id, subjekt_typ, subjekt_id, wert_text) VALUES (@id, 'fd', @t, @s, 'w')").run({ id, t: subjektTyp, s: subjektId })
}

/** A: voll belegt, mit Kanten (Elternschaft, Partnerschaft, geteiltes Ereignis). D: voll belegt, ohne Kanten. */
function szenario(db: Db): void {
  db.exec("INSERT INTO transaktion (id, zeitpunkt, art, lfd, status) VALUES ('t0', 1, 'import', 0, 'angewendet')")
  for (const id of [A, D]) personRoh(db, id, `Notiz ${id}`)
  personRoh(db, B)
  personRoh(db, C)
  for (const [person, k] of [
    [A, 'a'],
    [D, 'd'],
  ] as const) {
    flacheNameEinfuegen(db, { id: `nf-${k}`, personId: person, vornamen: 'Erna', nachname: 'Beispiel' })
    flacheNameEinfuegen(db, { id: `nf-${k}2`, personId: person, typ: 'ehename', istBevorzugt: 0, vornamen: 'Erna', nachname: 'Walter' })
    flacheNameEinfuegen(db, { id: `nf-${k}3`, personId: person, typ: 'transliteriert', istBevorzugt: 0, umschriftVon: `nf-${k}`, umschriftNorm: 'iso9', vornamen: 'Erna', nachname: 'Beispiel' })
    aussageRoh(db, `au-p-${k}`, 'person', person)
    aussageRoh(db, `au-n-${k}`, 'name', `nf-${k}`)
    db.prepare("INSERT INTO diagnose (id, person_id, bezeichnung) VALUES (@id, @p, 'Leiden')").run({ id: `di-${k}`, p: person })
    aussageRoh(db, `au-d-${k}`, 'diagnose', `di-${k}`)
    feldWertRoh(db, `fw-${k}`, 'person', person)
    ereignisRoh(db, `eig-${k}`, [
      [person, 'hauptperson'],
      [person, 'kind'],
    ])
    aussageRoh(db, `au-e-${k}`, 'ereignis', `eig-${k}`)
    feldWertRoh(db, `fw-e-${k}`, 'ereignis', `eig-${k}`)
    db.prepare("INSERT INTO quelle (id, typ, titel) VALUES (@q, 'kirchenbuch', 'Buch')").run({ q: `q-${k}` })
    db.prepare('INSERT INTO zitat (id, quelle_id) VALUES (@z, @q)').run({ z: `z-${k}`, q: `q-${k}` })
    db.prepare("INSERT INTO persona (id, zitat_id, rohdaten_json, person_id, zuordnung_konfidenz, zuordnung_begruendung, zuordnung_datum) VALUES (@id, @z, '{}', @p, 3, 'weil', '1900')").run({ id: `pe-${k}`, z: `z-${k}`, p: person })
  }
  db.prepare("INSERT INTO elternschaft (id, elternteil_id, kind_id, typ) VALUES ('el1', @a, @c, 'biologisch')").run({ a: A, c: C })
  db.exec("INSERT INTO partnerschaft (id, typ) VALUES ('pa', 'ehe_zivil')")
  for (const p of [A, B]) db.prepare("INSERT INTO partnerschaft_person (partnerschaft_id, person_id) VALUES ('pa', @p)").run({ p })
  ereignisRoh(db, 'geteilt', [
    [A, 'hauptperson'],
    [B, 'pate'],
  ])
  aussageRoh(db, 'au-geteilt', 'ereignis', 'geteilt')
}

/** Rohe Schreibzugriffe des Testaufbaus laufen ohne Journal (Ausgangsbestand, nicht rückgängig zu machen). */
function ohneJournal(db: Db, fn: () => void): void {
  journalAus(db, 'Testaufbau')
  try {
    fn()
  } finally {
    journalAn(db)
  }
}

function szenarioDb(): Db {
  const db = neueTestDatenbank()
  ohneJournal(db, () => szenario(db))
  return db
}

function personZeile(db: Db, id: string): { readonly ist_platzhalter: number; readonly platzhalter_grund: string | null; readonly notiz: string | null; readonly kennung: number | null } | undefined {
  return db
    .prepare<{ readonly id: string }, { readonly ist_platzhalter: number; readonly platzhalter_grund: string | null; readonly notiz: string | null; readonly kennung: number | null }>(
      'SELECT ist_platzhalter, platzhalter_grund, notiz, kennung FROM person WHERE id = @id',
    )
    .get({ id })
}

function anzahlWo(db: Db, tabelle: string, spalte: string, wert: string): number {
  return zaehle(db, `SELECT COUNT(*) AS anzahl FROM ${tabelle} WHERE ${spalte} = @wert`, { wert })
}

describe('person.mitAngabenLoeschen', () => {
  it('löscht Person und alle Angaben (Namensformen, Diagnose, feld_wert, eigene Ereignisse), Persona bleibt ohne Zuordnung', () => {
    const db = szenarioDb()
    try {
      fuehreAus(db, 'person.mitAngabenLoeschen', { id: D })
      expect(personZeile(db, D)).toBeUndefined()
      expect(anzahlWo(db, 'name_form', 'person_id', D)).toBe(0)
      expect(anzahlWo(db, 'diagnose', 'person_id', D)).toBe(0)
      expect(anzahlWo(db, 'feld_wert', 'subjekt_id', D)).toBe(0)
      expect(anzahlWo(db, 'ereignis', 'id', 'eig-d')).toBe(0)
      expect(anzahlWo(db, 'beteiligung', 'person_id', D)).toBe(0)
      expect(anzahlWo(db, 'aussage', 'subjekt_id', 'nf-d')).toBe(0)
      expect(anzahlWo(db, 'persona', 'id', 'pe-d')).toBe(1)
      expect(anzahlWo(db, 'persona', 'person_id', D)).toBe(0)
      // Andere Person unberührt
      expect(anzahlWo(db, 'name_form', 'person_id', A)).toBe(3)
      erwarteAbgeleitetWieNeuaufbau(db)
    } finally {
      db.close()
    }
  })

  it('Undo stellt bitgleich her, Redo wendet erneut an', () => {
    const db = szenarioDb()
    try {
      const vorher = kanonischerAbzug(db)
      fuehreAus(db, 'person.mitAngabenLoeschen', { id: D })
      const nachher = kanonischerAbzug(db)
      expect(nachher).not.toBe(vorher)
      undo(db)
      expect(kanonischerAbzug(db)).toBe(vorher)
      erwarteAbgeleitetWieNeuaufbau(db)
      redo(db)
      expect(kanonischerAbzug(db)).toBe(nachher)
      undo(db)
      expect(kanonischerAbzug(db)).toBe(vorher)
      expect(db.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }])
    } finally {
      db.close()
    }
  })

  it('unbekannte Person: NICHT_GEFUNDEN_PERSON, kein Journaleintrag', () => {
    const db = szenarioDb()
    try {
      const vorher = transaktionAnzahl(db)
      expect(fehlerCode(() => fuehreAus(db, 'person.mitAngabenLoeschen', { id: 'gibt-es-nicht' }))).toBe('NICHT_GEFUNDEN_PERSON')
      expect(transaktionAnzahl(db)).toBe(vorher)
    } finally {
      db.close()
    }
  })

  it('Person mit Kante: KONFLIKT_PERSON_HAT_BEZIEHUNGEN, nichts geschrieben', () => {
    const db = szenarioDb()
    try {
      const vorher = transaktionAnzahl(db)
      const abzug = kanonischerAbzug(db)
      expect(fehlerCode(() => fuehreAus(db, 'person.mitAngabenLoeschen', { id: A }))).toBe('KONFLIKT_PERSON_HAT_BEZIEHUNGEN')
      expect(transaktionAnzahl(db)).toBe(vorher)
      expect(kanonischerAbzug(db)).toBe(abzug)
    } finally {
      db.close()
    }
  })

  it('zwei Aufrufe sind zwei Undo-Schritte (kein Koaleszenzschlüssel)', () => {
    const db = szenarioDb()
    try {
      ohneJournal(db, () => {
        personRoh(db, 'p-e')
        personRoh(db, 'p-f')
      })
      const vorher = angewendeteSchritte(db)
      fuehreAus(db, 'person.mitAngabenLoeschen', { id: 'p-e' })
      fuehreAus(db, 'person.mitAngabenLoeschen', { id: 'p-f' })
      expect(angewendeteSchritte(db)).toBe(vorher + 2)
      undo(db)
      expect(personZeile(db, 'p-f')).toBeDefined()
      expect(personZeile(db, 'p-e')).toBeUndefined()
    } finally {
      db.close()
    }
  })

  // Hinweis: keine Import-Fixture enthält eine Person ohne Kante (alle haben Elternschaft/Partnerschaft/
  // geteiltes Ereignis); der Löschfall „nur eigenes Ereignis" ist darum über Befehls-Personen abgedeckt.
  it('Person mit nur eigenem Geburtsereignis (über Befehle angelegt) ist löschbar; Kennung wird nicht neu vergeben', () => {
    const db = neueTestDatenbank()
    try {
      const id = neuePerson(db)
      fuehreAus(db, 'ereignis.anlegen', { typ: 'geburt', beteiligungen: [{ personId: id, rolle: 'hauptperson' }], konfidenz: 3 })
      const kennung = personZeile(db, id)?.kennung
      fuehreAus(db, 'person.mitAngabenLoeschen', { id })
      expect(personZeile(db, id)).toBeUndefined()
      expect(zaehle(db, 'SELECT COUNT(*) AS anzahl FROM ereignis')).toBe(0)
      const neu = neuePerson(db)
      expect(personZeile(db, neu)?.kennung).not.toBe(kennung)
    } finally {
      db.close()
    }
  })
})

describe('person.zumPlatzhalter', () => {
  it('löscht die Angaben, lässt Kennung, Kanten, geteilte Ereignisse; Grund nicht_identifiziert', () => {
    const db = szenarioDb()
    try {
      const kennung = personZeile(db, A)?.kennung
      fuehreAus(db, 'person.zumPlatzhalter', { id: A })
      expect(personZeile(db, A)).toEqual({ ist_platzhalter: 1, platzhalter_grund: 'nicht_identifiziert', notiz: null, kennung })
      expect(anzahlWo(db, 'name_form', 'person_id', A)).toBe(0)
      expect(anzahlWo(db, 'diagnose', 'person_id', A)).toBe(0)
      expect(anzahlWo(db, 'ereignis', 'id', 'eig-a')).toBe(0)
      expect(anzahlWo(db, 'ereignis', 'id', 'geteilt')).toBe(1)
      expect(anzahlWo(db, 'beteiligung', 'person_id', A)).toBe(1)
      expect(anzahlWo(db, 'elternschaft', 'elternteil_id', A)).toBe(1)
      expect(anzahlWo(db, 'partnerschaft_person', 'person_id', A)).toBe(1)
      expect(anzahlWo(db, 'persona', 'person_id', A)).toBe(0)
      erwarteAbgeleitetWieNeuaufbau(db)
    } finally {
      db.close()
    }
  })

  it('Undo stellt bitgleich her, Redo wendet erneut an', () => {
    const db = szenarioDb()
    try {
      const vorher = kanonischerAbzug(db)
      fuehreAus(db, 'person.zumPlatzhalter', { id: A })
      const nachher = kanonischerAbzug(db)
      expect(nachher).not.toBe(vorher)
      undo(db)
      expect(kanonischerAbzug(db)).toBe(vorher)
      erwarteAbgeleitetWieNeuaufbau(db)
      redo(db)
      expect(kanonischerAbzug(db)).toBe(nachher)
      undo(db)
      expect(kanonischerAbzug(db)).toBe(vorher)
      expect(db.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }])
    } finally {
      db.close()
    }
  })

  it('importierte Person (Fixture) wird zum Platzhalter, Undo stellt den Importstand bitgleich her', () => {
    const db = neueTestDatenbank()
    try {
      const pfad = fileURLToPath(new URL('../../fixtures/import/v1/gueltig/eigenstaendig/beispiel-1-einfach.json', import.meta.url))
      expect(importAusfuehren(db, { pfad }).importGesperrt).toBe(false)
      const karl = db.prepare<[], { readonly person_id: string }>("SELECT person_id FROM person_flach WHERE anzeigename LIKE '%Gutnoff%' ORDER BY person_id LIMIT 1").get()?.person_id
      expect(karl).toBeDefined()
      if (karl === undefined) return
      const vorher = kanonischerAbzug(db)
      fuehreAus(db, 'person.zumPlatzhalter', { id: karl })
      expect(personZeile(db, karl)?.ist_platzhalter).toBe(1)
      undo(db)
      expect(kanonischerAbzug(db)).toBe(vorher)
    } finally {
      db.close()
    }
  })

  it('Erna/Walter-Import: Gesundheitsdaten fallen weg (M-08), Interview, Quelle und Medium bleiben, Undo bitgleich', () => {
    // Dateidatenbank im Temp-Ordner: der Import kopiert Medien neben die Datenbank (nicht ins Arbeitsverzeichnis).
    const ordner = mkdtempSync(join(tmpdir(), 'wurzelwerk-u14d-'))
    const db = oeffnen(join(ordner, 'baum.sqlite'))
    migrieren(db)
    try {
      const pfad = fileURLToPath(new URL('../../fixtures/import/v1/gueltig/eigenstaendig/import-erna-und-walter-wruck.json', import.meta.url))
      expect(importAusfuehren(db, { pfad }).importGesperrt).toBe(false)
      const walter = db.prepare<[], { readonly person_id: string }>("SELECT person_id FROM person_flach WHERE anzeigename LIKE '%Walter%'").get()?.person_id
      expect(walter).toBeDefined()
      if (walter === undefined) return
      const eins = (sql: string): number => zaehle(db, sql)
      expect(eins('SELECT COUNT(*) AS anzahl FROM diagnose')).toBe(2)
      expect(eins('SELECT COUNT(*) AS anzahl FROM risikofaktor')).toBe(2)
      const gesundheitsAussagen =
        "SELECT COUNT(*) AS anzahl FROM aussage WHERE subjekt_typ IN ('diagnose','risikofaktor')"
      expect(eins(gesundheitsAussagen)).toBeGreaterThan(0)
      const vorher = kanonischerAbzug(db)
      fuehreAus(db, 'person.zumPlatzhalter', { id: walter })
      expect(eins('SELECT COUNT(*) AS anzahl FROM diagnose')).toBe(0)
      expect(eins('SELECT COUNT(*) AS anzahl FROM risikofaktor')).toBe(0)
      expect(eins(gesundheitsAussagen)).toBe(0)
      expect(anzahlWo(db, 'name_form', 'person_id', walter)).toBe(0)
      expect(anzahlWo(db, 'ereignis', 'typ', 'tod')).toBe(0) // eigenes Ereignis (nur Walter beteiligt) ist eine Angabe
      // V-130-14-bleibt: Quelle (Interview, Informantin Erna), Interview-Sitzung und Medium bleiben; Kante bleibt.
      expect(eins('SELECT COUNT(*) AS anzahl FROM quelle')).toBe(1)
      expect(eins('SELECT COUNT(*) AS anzahl FROM interview_sitzung')).toBe(1)
      expect(eins('SELECT COUNT(*) AS anzahl FROM medium')).toBe(1)
      expect(anzahlWo(db, 'elternschaft', 'elternteil_id', walter)).toBe(1)
      expect(personZeile(db, walter)?.ist_platzhalter).toBe(1)
      undo(db)
      expect(kanonischerAbzug(db)).toBe(vorher)
      erwarteAbgeleitetWieNeuaufbau(db)
    } finally {
      db.close()
      rmSync(ordner, { recursive: true, force: true })
    }
  })

  it('Platzhalter mit Restangaben, aber ohne Notiz/Unsicherheit: geaendert_am wird gesetzt', () => {
    const db = szenarioDb()
    try {
      ohneJournal(db, () => {
        db.prepare("UPDATE person SET ist_platzhalter = 1, platzhalter_grund = 'unbekannt', notiz = NULL, unsicherheit = NULL, geaendert_am = 1 WHERE id = @id").run({ id: A })
      })
      expect(anzahlWo(db, 'name_form', 'person_id', A)).toBe(3)
      fuehreAus(db, 'person.zumPlatzhalter', { id: A })
      expect(anzahlWo(db, 'name_form', 'person_id', A)).toBe(0)
      const zeile = db.prepare<{ readonly id: string }, { readonly geaendert_am: number }>('SELECT geaendert_am FROM person WHERE id = @id').get({ id: A })
      expect(zeile?.geaendert_am).toBeGreaterThan(1)
    } finally {
      db.close()
    }
  })

  it('unbekannte Person: NICHT_GEFUNDEN_PERSON', () => {
    const db = szenarioDb()
    try {
      expect(fehlerCode(() => fuehreAus(db, 'person.zumPlatzhalter', { id: 'gibt-es-nicht' }))).toBe('NICHT_GEFUNDEN_PERSON')
    } finally {
      db.close()
    }
  })

  it('Person ohne Kante: KONFLIKT_PERSON_OHNE_BEZIEHUNGEN, nichts geschrieben', () => {
    const db = szenarioDb()
    try {
      const vorher = transaktionAnzahl(db)
      const abzug = kanonischerAbzug(db)
      expect(fehlerCode(() => fuehreAus(db, 'person.zumPlatzhalter', { id: D }))).toBe('KONFLIKT_PERSON_OHNE_BEZIEHUNGEN')
      expect(transaktionAnzahl(db)).toBe(vorher)
      expect(kanonischerAbzug(db)).toBe(abzug)
    } finally {
      db.close()
    }
  })

  it('Platzhalter ohne Restangaben: No-op, kein Journaleintrag, Grund bleibt', () => {
    const db = szenarioDb()
    try {
      fuehreAus(db, 'person.zumPlatzhalter', { id: A })
      ohneJournal(db, () => db.prepare("UPDATE person SET platzhalter_grund = 'unbekannt' WHERE id = @id").run({ id: A }))
      const vorher = transaktionAnzahl(db)
      const abzug = kanonischerAbzug(db)
      fuehreAus(db, 'person.zumPlatzhalter', { id: A })
      expect(transaktionAnzahl(db)).toBe(vorher)
      expect(kanonischerAbzug(db)).toBe(abzug)
      expect(personZeile(db, A)?.platzhalter_grund).toBe('unbekannt')
    } finally {
      db.close()
    }
  })

  it('zwei Aufrufe sind zwei Undo-Schritte', () => {
    const db = szenarioDb()
    try {
      const vorher = angewendeteSchritte(db)
      fuehreAus(db, 'person.zumPlatzhalter', { id: A })
      fuehreAus(db, 'person.zumPlatzhalter', { id: B })
      expect(angewendeteSchritte(db)).toBe(vorher + 2)
    } finally {
      db.close()
    }
  })
})
