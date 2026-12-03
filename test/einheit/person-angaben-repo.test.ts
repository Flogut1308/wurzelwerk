// AP-1.30 PR 14c (V-130-14-kante, -angaben, -bleibt, -grund, -vollstaendig): Repository „Angaben einer
// Person" für das Entfernen. Gegen eine frische, migrierte `:memory:`-Datenbank mit abgeleitetem
// Schema (Journal aus, rohe Inserts - der Befehlsbus kommt erst mit 14d).
import { describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { entfernenArt } from '../../src/core/person/entfernen'
import { abgeleiteterAbzug } from '../../src/main/datenbank/abgeleitet-abzug'
import { alleAbgeleitetenNeuAufbauen } from '../../src/main/datenbank/trigger'
import {
  angabenLoeschen,
  eigeneEreignisIds,
  kantenZaehlen,
} from '../../src/main/repositories/person-angaben-repo'
import { lesen, platzhalterSetzen } from '../../src/main/repositories/person-repo'
import { flacheNameEinfuegen } from '../hilfsmittel/name-schreiben'
import { frischeDatenbankMitAbgeleitetemSchema } from './_hilfen-abgeleitet'

type Db = Database.Database

const A = 'p-a'
const B = 'p-b'
const C = 'p-c'
const D = 'p-d'

function personAnlegen(db: Db, id: string, notiz: string | null = null): void {
  db.prepare(
    `INSERT INTO person (id, geschlecht, lebend_status, privat, notiz, gesperrt_bis, ist_platzhalter, platzhalter_grund, unsicherheit, erstellt_am, geaendert_am)
     VALUES (@id, 'F', 'verstorben', 1, @notiz, 99, 0, NULL, @unsicherheit, 1, 1)`,
  ).run({ id, notiz, unsicherheit: notiz === null ? null : 'unsicher' })
}

function ereignisAnlegen(db: Db, id: string, beteiligte: readonly (readonly [string, string])[]): void {
  db.prepare("INSERT INTO ereignis (id, typ, datum_wert1, erstellt_am, geaendert_am) VALUES (@id, 'geburt', '1900', 1, 1)").run({ id })
  beteiligte.forEach(([personId, rolle], index) => {
    db.prepare('INSERT INTO beteiligung (id, ereignis_id, person_id, rolle, reihenfolge) VALUES (@id, @ereignisId, @personId, @rolle, @reihenfolge)').run({
      id: `${id}-b${String(index)}`,
      ereignisId: id,
      personId,
      rolle,
      reihenfolge: index,
    })
  })
}

function aussageAnlegen(db: Db, id: string, subjektTyp: string, subjektId: string): void {
  db.prepare("INSERT INTO aussage (id, subjekt_typ, subjekt_id, praedikat, wert_text, erstellt_am, geaendert_am) VALUES (@id, @subjektTyp, @subjektId, 'x', 'w', 1, 1)").run({ id, subjektTyp, subjektId })
}

function feldWertAnlegen(db: Db, id: string, subjektTyp: string, subjektId: string): void {
  db.prepare("INSERT OR IGNORE INTO feld_definition (id, schluessel, gilt_fuer, datentyp) VALUES ('fd', 'fd', 'person', 'text')").run()
  db.prepare("INSERT INTO feld_wert (id, feld_definition_id, subjekt_typ, subjekt_id, wert_text) VALUES (@id, 'fd', @subjektTyp, @subjektId, 'w')").run({ id, subjektTyp, subjektId })
}

function zuordnungAnlegen(db: Db, mediumId: string, subjektTyp: string, subjektId: string): void {
  db.prepare("INSERT OR IGNORE INTO medium (id, dateiname) VALUES (@mediumId, 'x.jpg')").run({ mediumId })
  db.prepare('INSERT INTO medium_zuordnung (medium_id, subjekt_typ, subjekt_id) VALUES (@mediumId, @subjektTyp, @subjektId)').run({ mediumId, subjektTyp, subjektId })
}

function anzahl(db: Db, sql: string, parameter: Record<string, string> = {}): number {
  const zeile = db.prepare<Record<string, string>, { readonly n: number }>(sql).get(parameter)
  return zeile?.n ?? -1
}

describe('kantenZaehlen / eigeneEreignisIds', () => {
  const leer = {
    elternschaftAlsElternteil: 0,
    elternschaftAlsKind: 0,
    partnerschaften: 0,
    assoziationen: 0,
    mergeProtokolle: 0,
    geteilteBeteiligungen: 0,
  }

  it('Person ohne Beziehungen: alles 0, Art loeschen', () => {
    const db = frischeDatenbankMitAbgeleitetemSchema()
    try {
      personAnlegen(db, A)
      expect(kantenZaehlen(db, A)).toEqual(leer)
      expect(entfernenArt(kantenZaehlen(db, A))).toBe('loeschen')
    } finally {
      db.close()
    }
  })

  it('Elternschaft: Elternteil- und Kindseite getrennt', () => {
    const db = frischeDatenbankMitAbgeleitetemSchema()
    try {
      personAnlegen(db, A)
      personAnlegen(db, B)
      db.prepare("INSERT INTO elternschaft (id, elternteil_id, kind_id, typ) VALUES ('e1', @a, @b, 'biologisch')").run({ a: A, b: B })
      expect(kantenZaehlen(db, A)).toEqual({ ...leer, elternschaftAlsElternteil: 1 })
      expect(kantenZaehlen(db, B)).toEqual({ ...leer, elternschaftAlsKind: 1 })
    } finally {
      db.close()
    }
  })

  it('Partnerschaft, Assoziation (beide Seiten), Merge-Protokoll (beide Seiten)', () => {
    const db = frischeDatenbankMitAbgeleitetemSchema()
    try {
      personAnlegen(db, A)
      personAnlegen(db, B)
      db.prepare("INSERT INTO partnerschaft (id, typ) VALUES ('pa', 'ehe_zivil')").run()
      db.prepare("INSERT INTO partnerschaft_person (partnerschaft_id, person_id) VALUES ('pa', @p)").run({ p: A })
      db.prepare("INSERT INTO partnerschaft_person (partnerschaft_id, person_id) VALUES ('pa', @p)").run({ p: B })
      db.prepare("INSERT INTO assoziation (id, person_a_id, person_b_id, art) VALUES ('as', @a, @b, 'pate')").run({ a: A, b: B })
      db.prepare("INSERT INTO transaktion (id, zeitpunkt, art, lfd) VALUES ('t1', 1, 'merge', 1)").run()
      db.prepare("INSERT INTO merge_protokoll (id, transaktion_id, ziel_person_id, quell_person_id) VALUES ('m1', 't1', @a, @b)").run({ a: A, b: B })
      const erwartet = { ...leer, partnerschaften: 1, assoziationen: 1, mergeProtokolle: 1 }
      expect(kantenZaehlen(db, A)).toEqual(erwartet)
      expect(kantenZaehlen(db, B)).toEqual(erwartet)
    } finally {
      db.close()
    }
  })

  it('Beteiligung: geteiltes Ereignis zählt, eigenes (auch mit zwei Rollen derselben Person) nicht', () => {
    const db = frischeDatenbankMitAbgeleitetemSchema()
    try {
      personAnlegen(db, A)
      personAnlegen(db, B)
      ereignisAnlegen(db, 'eigen1', [[A, 'hauptperson']])
      ereignisAnlegen(db, 'eigen2', [
        [A, 'braeutigam'],
        [A, 'hauptperson'],
      ])
      expect(kantenZaehlen(db, A).geteilteBeteiligungen).toBe(0)
      expect(entfernenArt(kantenZaehlen(db, A))).toBe('loeschen')
      expect([...eigeneEreignisIds(db, A)].sort()).toEqual(['eigen1', 'eigen2'])

      ereignisAnlegen(db, 'geteilt1', [
        [A, 'hauptperson'],
        [B, 'pate'],
      ])
      ereignisAnlegen(db, 'geteilt2', [
        [A, 'braeutigam'],
        [A, 'hauptperson'],
        [B, 'braut'],
      ])
      expect(kantenZaehlen(db, A).geteilteBeteiligungen).toBe(2)
      expect(kantenZaehlen(db, B).geteilteBeteiligungen).toBe(2)
      expect([...eigeneEreignisIds(db, A)].sort()).toEqual(['eigen1', 'eigen2'])
      expect(eigeneEreignisIds(db, B)).toEqual([])
      expect(entfernenArt(kantenZaehlen(db, A))).toBe('zum_platzhalter')
    } finally {
      db.close()
    }
  })
})

/** Alle Zeilen, die an `personId` hängen (fachliche Spalten, sortiert) - für den Bitgleich-Vergleich. */
function personenAbzug(db: Db, personId: string, namenFormIds: readonly string[], ereignisIds: readonly string[]): string {
  const p = { personId }
  const abfragen: readonly (readonly [string, string])[] = [
    ['person', 'SELECT id, geschlecht, lebend_status, privat, notiz, gesperrt_bis, ist_platzhalter, platzhalter_grund, unsicherheit FROM person WHERE id = @personId'],
    ['name_form', 'SELECT id, person_id, ist_bevorzugt, original_text FROM name_form WHERE person_id = @personId ORDER BY id'],
    ['name_part', 'SELECT p.id, p.name_form_id, p.art, p.wert FROM name_part p JOIN name_form f ON f.id = p.name_form_id WHERE f.person_id = @personId ORDER BY p.id'],
    ['diagnose', 'SELECT id, person_id, bezeichnung FROM diagnose WHERE person_id = @personId ORDER BY id'],
    ['risikofaktor', 'SELECT id, person_id, detail FROM risikofaktor WHERE person_id = @personId ORDER BY id'],
    ['negativbefund', 'SELECT id, gesuchte_person_id FROM negativbefund WHERE gesuchte_person_id = @personId ORDER BY id'],
    ['medium_region', 'SELECT id, medium_id, person_id FROM medium_region WHERE person_id = @personId ORDER BY id'],
    ['beteiligung', 'SELECT id, ereignis_id, person_id, rolle FROM beteiligung WHERE person_id = @personId ORDER BY id'],
    ['person_flach', 'SELECT person_id, anzeigename FROM person_flach WHERE person_id = @personId'],
  ]
  const teile: unknown[] = abfragen.map(([name, sql]) => [name, db.prepare<{ readonly personId: string }, unknown>(sql).all(p)])
  const subjekte = [personId, ...namenFormIds, ...ereignisIds]
  const alle = db
    .prepare<[], { readonly id: string; readonly subjekt_id: string; readonly subjekt_typ: string; readonly wert_text: string | null }>(
      'SELECT id, subjekt_typ, subjekt_id, wert_text FROM aussage ORDER BY id',
    )
    .all()
    .filter((zeile) => subjekte.includes(zeile.subjekt_id))
  teile.push(['aussage', alle])
  teile.push([
    'feld_wert',
    db
      .prepare<[], { readonly id: string; readonly subjekt_id: string }>('SELECT id, subjekt_typ, subjekt_id FROM feld_wert ORDER BY id')
      .all()
      .filter((zeile) => subjekte.includes(zeile.subjekt_id)),
  ])
  teile.push([
    'medium_zuordnung',
    db
      .prepare<[], { readonly subjekt_id: string }>('SELECT medium_id, subjekt_typ, subjekt_id FROM medium_zuordnung ORDER BY medium_id, subjekt_id')
      .all()
      .filter((zeile) => subjekte.includes(zeile.subjekt_id)),
  ])
  return JSON.stringify(teile)
}

/** Baut A (voll belegt, mit Kanten) und D (voll belegt, unbeteiligt) in dieselbe Datenbank. */
function szenarioBauen(db: Db): { readonly nameA: string; readonly nameD: string } {
  db.exec("INSERT INTO transaktion (id, zeitpunkt, art, lfd) VALUES ('t1', 1, 'merge', 1)")
  for (const id of [A, D]) personAnlegen(db, id, `Notiz ${id}`)
  personAnlegen(db, B)
  personAnlegen(db, C)

  const nameA = flacheNameEinfuegen(db, { id: 'nf-a', personId: A, vornamen: 'Erna', nachname: 'Beispiel' })
  flacheNameEinfuegen(db, { id: 'nf-a2', personId: A, typ: 'ehename', istBevorzugt: 0, vornamen: 'Erna', nachname: 'Walter' })
  const nameD = flacheNameEinfuegen(db, { id: 'nf-d', personId: D, vornamen: 'Dora', nachname: 'Dritte' })

  // Quelle/Zitat (bleiben), Aussagen mit Zitat
  db.exec("INSERT INTO quelle (id, typ, titel) VALUES ('q1', 'kirchenbuch', 'Buch'); INSERT INTO zitat (id, quelle_id) VALUES ('z1', 'q1')")
  for (const [person, nameId] of [
    [A, 'nf-a'],
    [D, 'nf-d'],
  ] as const) {
    const k = person
    aussageAnlegen(db, `au-p-${k}`, 'person', person)
    aussageAnlegen(db, `au-n-${k}`, 'name', nameId)
    db.prepare("INSERT INTO diagnose (id, person_id, bezeichnung) VALUES (@id, @p, 'Leiden')").run({ id: `di-${k}`, p: person })
    db.prepare("INSERT INTO risikofaktor (id, person_id, detail) VALUES (@id, @p, 'Rauchen')").run({ id: `ri-${k}`, p: person })
    aussageAnlegen(db, `au-d-${k}`, 'diagnose', `di-${k}`)
    aussageAnlegen(db, `au-r-${k}`, 'risikofaktor', `ri-${k}`)
    db.prepare('INSERT INTO aussage_zitat (aussage_id, zitat_id) VALUES (@a, \'z1\')').run({ a: `au-p-${k}` })
    feldWertAnlegen(db, `fw-${k}`, 'person', person)
    db.prepare("INSERT INTO negativbefund (id, gesuchte_person_id, beschreibung) VALUES (@id, @p, 'nichts')").run({ id: `nb-${k}`, p: person })
    zuordnungAnlegen(db, `m-${k}`, 'person', person)
    zuordnungAnlegen(db, `m-${k}`, 'name', nameId)
    db.prepare('INSERT INTO medium_region (id, medium_id, person_id, x, y, w, h) VALUES (@id, @m, @p, 0, 0, 1, 1)').run({ id: `mr-${k}`, m: `m-${k}`, p: person })
    // eigenes Ereignis samt Aussage, feld_wert, Zuordnung
    ereignisAnlegen(db, `eig-${k}`, [
      [person, 'hauptperson'],
      [person, 'kind'],
    ])
    aussageAnlegen(db, `au-e-${k}`, 'ereignis', `eig-${k}`)
    feldWertAnlegen(db, `fw-e-${k}`, 'ereignis', `eig-${k}`)
    zuordnungAnlegen(db, `m-e-${k}`, 'ereignis', `eig-${k}`)
  }

  // Kanten von A (alle Arten) samt Aussagen/Notiz/feld_wert an den Kanten
  db.prepare("INSERT INTO elternschaft (id, elternteil_id, kind_id, typ, notiz) VALUES ('el1', @a, @c, 'biologisch', 'kante-notiz')").run({ a: A, c: C })
  aussageAnlegen(db, 'au-el', 'elternschaft', 'el1')
  db.exec("INSERT INTO partnerschaft (id, typ, notiz) VALUES ('pa', 'ehe_zivil', 'pa-notiz')")
  for (const p of [A, B]) db.prepare("INSERT INTO partnerschaft_person (partnerschaft_id, person_id) VALUES ('pa', @p)").run({ p })
  aussageAnlegen(db, 'au-pa', 'partnerschaft', 'pa')
  feldWertAnlegen(db, 'fw-pa', 'partnerschaft', 'pa')
  db.prepare("INSERT INTO assoziation (id, person_a_id, person_b_id, art, notiz) VALUES ('as', @a, @b, 'pate', 'as-notiz')").run({ a: A, b: B })
  db.prepare("INSERT INTO merge_protokoll (id, transaktion_id, ziel_person_id, quell_person_id) VALUES ('mp', 't1', @a, @c)").run({ a: A, c: C })
  // geteiltes Ereignis
  ereignisAnlegen(db, 'geteilt', [
    [A, 'hauptperson'],
    [B, 'pate'],
  ])
  aussageAnlegen(db, 'au-geteilt', 'ereignis', 'geteilt')
  feldWertAnlegen(db, 'fw-geteilt', 'ereignis', 'geteilt')
  // Herkunft, Aufgabe und Persona (Persona-Zuordnung fällt weg, V-130-14-persona)
  db.exec("INSERT INTO import_lauf (id, datei, transaktion_id) VALUES ('il', 'x.json', 't1')")
  db.prepare("INSERT INTO import_herkunft (id, import_lauf_id, datensatz_id, datensatz_typ) VALUES ('ih', 'il', @a, 'person')").run({ a: A })
  db.prepare("INSERT INTO persona (id, zitat_id, rohdaten_json, person_id, zuordnung_konfidenz, zuordnung_begruendung, zuordnung_datum) VALUES ('pe', 'z1', '{}', @a, 3, 'weil', '1900')").run({ a: A })
  db.prepare("INSERT INTO aufgabe (id, person_id) VALUES ('auf', @a)").run({ a: A })
  return { nameA, nameD }
}

describe('angabenLoeschen', () => {
  it('löscht genau die Angabenmenge, lässt Kanten/geteilte Ereignisse/Belege/Herkunft bestehen', () => {
    const db = frischeDatenbankMitAbgeleitetemSchema()
    try {
      szenarioBauen(db)
      const vorher = personenAbzug(db, D, ['nf-d'], ['eig-' + D])
      expect([...eigeneEreignisIds(db, A)]).toEqual(['eig-' + A])

      angabenLoeschen(db, A, 77)

      const a = { a: A }
      for (const [tabelle, spalte] of [
        ['name_form', 'person_id'],
        ['diagnose', 'person_id'],
        ['risikofaktor', 'person_id'],
        ['negativbefund', 'gesuchte_person_id'],
        ['medium_region', 'person_id'],
      ] as const) {
        expect(anzahl(db, `SELECT COUNT(*) AS n FROM ${tabelle} WHERE ${spalte} = @a`, a), tabelle).toBe(0)
      }
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM name_part WHERE name_form_id IN ('nf-a', 'nf-a2')")).toBe(0)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM aussage WHERE id IN ('au-p-p-a', 'au-n-p-a', 'au-d-p-a', 'au-r-p-a', 'au-e-p-a')")).toBe(0)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM aussage_zitat WHERE aussage_id = 'au-p-p-a'")).toBe(0)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM feld_wert WHERE id IN ('fw-p-a', 'fw-e-p-a')")).toBe(0)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM medium_zuordnung WHERE medium_id IN ('m-p-a', 'm-e-p-a')")).toBe(0)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM ereignis WHERE id = 'eig-p-a'")).toBe(0)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM beteiligung WHERE ereignis_id = 'eig-p-a'")).toBe(0)

      // bleibt
      expect(anzahl(db, 'SELECT COUNT(*) AS n FROM person WHERE id = @a', a)).toBe(1)
      const person = lesen(db, A)
      expect(person).toMatchObject({ geschlecht: 'F', lebend_status: 'verstorben', privat: 1, gesperrt_bis: 99, notiz: null, unsicherheit: null })
      expect(kantenZaehlen(db, A)).toEqual({
        elternschaftAlsElternteil: 1,
        elternschaftAlsKind: 0,
        partnerschaften: 1,
        assoziationen: 1,
        mergeProtokolle: 1,
        geteilteBeteiligungen: 1,
      })
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM aussage WHERE id IN ('au-el', 'au-pa', 'au-geteilt')")).toBe(3)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM feld_wert WHERE id IN ('fw-pa', 'fw-geteilt')")).toBe(2)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM elternschaft WHERE id = 'el1' AND notiz = 'kante-notiz'")).toBe(1)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM partnerschaft WHERE notiz = 'pa-notiz'")).toBe(1)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM assoziation WHERE notiz = 'as-notiz'")).toBe(1)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM ereignis WHERE id = 'geteilt'")).toBe(1)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM beteiligung WHERE ereignis_id = 'geteilt'")).toBe(2)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM quelle WHERE id = 'q1'")).toBe(1)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM zitat WHERE id = 'z1'")).toBe(1)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM import_herkunft WHERE id = 'ih'")).toBe(1)
      expect(anzahl(db, "SELECT COUNT(*) AS n FROM aufgabe WHERE id = 'auf' AND person_id = @a", a)).toBe(1)

      expect(db.prepare('SELECT id, rohdaten_json, person_id, zuordnung_konfidenz, zuordnung_begruendung, zuordnung_datum FROM persona').all()).toEqual([
        { id: 'pe', rohdaten_json: '{}', person_id: null, zuordnung_konfidenz: null, zuordnung_begruendung: null, zuordnung_datum: null },
      ])
      expect(person?.geaendert_am).toBe(77)

      // unbeteiligte Person bitgleich
      expect(personenAbzug(db, D, ['nf-d'], ['eig-' + D])).toBe(vorher)
      expect(db.pragma('foreign_key_check')).toEqual([])
    } finally {
      db.close()
    }
  })

  it('abgeleitete Tabellen sind danach identisch mit dem vollständigen Neuaufbau', () => {
    const db = frischeDatenbankMitAbgeleitetemSchema()
    try {
      szenarioBauen(db)
      angabenLoeschen(db, A, 77)
      const inkrementell = abgeleiteterAbzug(db, 'vocab')
      alleAbgeleitetenNeuAufbauen(db)
      expect(abgeleiteterAbzug(db, 'vocab')).toEqual(inkrementell)
    } finally {
      db.close()
    }
  })

  it('Person ohne Angaben: kein Fehler', () => {
    const db = frischeDatenbankMitAbgeleitetemSchema()
    try {
      personAnlegen(db, A)
      expect(() => {
        angabenLoeschen(db, A, 77)
      }).not.toThrow()
    } finally {
      db.close()
    }
  })
})

describe('platzhalterSetzen', () => {
  it('setzt Platzhalter und Grund, wenn die Person noch keiner war', () => {
    const db = frischeDatenbankMitAbgeleitetemSchema()
    try {
      personAnlegen(db, A)
      platzhalterSetzen(db, A, 'nicht_identifiziert', 55)
      expect(lesen(db, A)).toMatchObject({ ist_platzhalter: 1, platzhalter_grund: 'nicht_identifiziert', geaendert_am: 55 })
    } finally {
      db.close()
    }
  })

  it('lässt den Grund eines bestehenden Platzhalters unverändert', () => {
    const db = frischeDatenbankMitAbgeleitetemSchema()
    try {
      personAnlegen(db, A)
      db.prepare("UPDATE person SET ist_platzhalter = 1, platzhalter_grund = 'forschungsluecke' WHERE id = @a").run({ a: A })
      platzhalterSetzen(db, A, 'nicht_identifiziert', 55)
      expect(lesen(db, A)).toMatchObject({ ist_platzhalter: 1, platzhalter_grund: 'forschungsluecke', geaendert_am: 55 })
    } finally {
      db.close()
    }
  })
})
