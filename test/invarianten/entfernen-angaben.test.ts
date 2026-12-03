// AP-1.30 PR 14P (Prüfpfad-Folge zu #227, docs/80 §33 V-130-14-angaben, -bleibt, -grund, -vollstaendig, -persona,
// -undo) — geschützter Prüfpfad (CLAUDE.md §5/§13, ADR-025). Invariante „Entfernen einer Person":
//
// - E1 (V-130-14-angaben, -grund, -bleibt): nach `person.zumPlatzhalter` ist die Angabenmenge der Person leer
//   (Formen, Aussagen über Person/Formen/Diagnosen/Risikofaktoren/eigene Ereignisse, Feldwerte, Diagnosen,
//   Risikofaktoren, Negativbefunde, Bildzuordnungen und -regionen, Persona-Zuordnung, eigene Ereignisse, Notiz,
//   Unsicherheit), die Kantenmenge des ganzen Bestands ist unverändert, die Person ist Platzhalter mit
//   `nicht_identifiziert` (bzw. ihrem bisherigen Grund) und behält Kennung, Geschlecht, Lebendstatus, `privat` und
//   `gesperrt_bis`.
// - E2 (V-130-14-vollstaendig): nach `person.mitAngabenLoeschen` ist die Person weg und es bleibt KEINE verwaiste
//   polymorphe Zeile (`aussage`, `feld_wert`, `medium_zuordnung`) mit Subjekt der Person, einer ihrer Formen,
//   Diagnosen, Risikofaktoren oder eigenen Ereignisse; `aufgabe.person_id` und `quelle.informant_person_id` werden
//   NULL, die Kantenmenge ist unverändert.
// - E3 (beide Befehle): GENAU die Angabenzeilen verschwinden — jede andere Zeile der beteiligten Tabellen bleibt
//   Spalte für Spalte gleich, keine Zeile kommt hinzu (einzige Änderungen: die Personenzeile beim Platzhalter, die
//   Persona-Zuordnung, die SET-NULL-Verweise beim Löschen).
// - E4 (V-130-14-undo): der Befehl ist EIN Undo-Schritt — Undo stellt den Stand davor bitgleich her, Redo den danach.
//
// ORAKEL UNABHÄNGIG: die Menge der zu löschenden Zeilen entsteht hier aus einem Abzug der Tabellen VOR dem Befehl
// (eigene Lesart von V-130-14-angaben/-kante in TypeScript über die abgezogenen Zeilen), nicht aus
// `person-angaben-repo.ts` (`kantenZaehlen`/`eigeneEreignisIds`/`angabenLoeschen` werden nicht aufgerufen).
//
// ALTBESTAND: Diagnosen, Risikofaktoren, Feldwerte, Bildzuordnungen, Persona-Zuordnungen, Aufgaben und Informanten
// erzeugt kein Befehl des Generators. Vor jeder zweiten Entfernen-Aktion spielt der Test darum für JEDE lebende
// Person ein Paket solcher Zeilen ein (Journal aus, wie ein Altbestand aus dem Import) — samt Kontrollzeilen, die
// bleiben müssen (Feldwert an einer Partnerschaft, Bildzuordnung an einer Elternschaft und an einem geteilten
// Ereignis, Informant einer Interview-Sitzung). Dazu je Paketrunde eine `assoziation` und ein `merge_protokoll`
// zwischen Personen ohne Kanten (Richtung a/b bzw. Ziel/Quelle je Runde gewechselt), damit die Kantenmenge alle sechs
// Kantenarten aus V-130-14-kante enthält — eingetragen auch ins Generatormodell (`zustand.assoziationen`/
// `mergeProtokolle`), das danach `zumPlatzhalter` wählt. Jede zweite Entfernen-Aktion bleibt ohne Paket, damit der No-op-Weg (Platzhalter ohne Restangaben)
// erreichbar bleibt. Befehlsfolgen: `_befehlsfolge-generator.ts` mit `mitEntfernen: true` (`_befehlsfolge-entfernen.ts`).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { vi } from 'vitest'
import { v7 as uuidv7 } from 'uuid'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('../../src/main/protokoll/logger', () => ({
  protokollFehler: vi.fn(),
  protokollInfo: vi.fn(),
  protokollDebug: vi.fn(),
}))
vi.mock('../../src/main/ipc/ereignisse', () => ({ sendeEreignis: vi.fn() }))

import type { oeffnen } from '../../src/main/datenbank/verbindung'
import { journalAn, journalAus } from '../../src/main/journal/kontext'
import { redo, undo } from '../../src/main/journal/undo'
import { frischeMigrierteDatenbank } from './_frische-datenbank'
import { kanonischerAbzug } from './_kanonischer-abzug'
import { txFingerabdruck } from './_befehlsfolge-beleg'
import { aktionAusfuehren, befehlsfolgeArbitrary, neuerZustand, type Zustand } from './_befehlsfolge-generator'
import { kantenImModell } from './_befehlsfolge-entfernen'
import { entfernenArt } from '../../src/core/person/entfernen'

type Db = ReturnType<typeof oeffnen>
type Wert = string | number | null | bigint | Buffer
type Zeile = Readonly<Record<string, Wert>>

const SEED = 20261203
const LAEUFE = 300

/** Die Tabellen, die das Entfernen berühren darf (Angaben) bzw. nicht berühren darf (Kanten, Verweise). */
const TABELLEN = [
  'person',
  'name_form',
  'name_part',
  'ereignis',
  'beteiligung',
  'aussage',
  'aussage_zitat',
  'feld_wert',
  'medium_zuordnung',
  'medium_region',
  'diagnose',
  'risikofaktor',
  'negativbefund',
  'persona',
  'aufgabe',
  'quelle',
  'interview_sitzung',
  'elternschaft',
  'partnerschaft',
  'partnerschaft_person',
  'assoziation',
  'merge_protokoll',
  'import_herkunft',
] as const
type Tabelle = (typeof TABELLEN)[number]

/** Abzug je Tabelle: Primärschlüssel (Spalten mit `|` verbunden) → Zeile. */
type Stand = ReadonlyMap<Tabelle, ReadonlyMap<string, Zeile>>

interface SpalteInfo {
  readonly name: string
  readonly pk: number
}

function standLesen(db: Db): Stand {
  const stand = new Map<Tabelle, Map<string, Zeile>>()
  for (const tabelle of TABELLEN) {
    const info = db.prepare<[], SpalteInfo>(`PRAGMA table_info(${tabelle})`).all()
    const pk = info
      .filter((s) => s.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((s) => s.name)
    const zeilen = new Map<string, Zeile>()
    for (const zeile of db.prepare<[], Zeile>(`SELECT ${info.map((s) => s.name).join(', ')} FROM ${tabelle}`).all()) {
      zeilen.set(pk.map((s) => String(zeile[s])).join('|'), zeile)
    }
    stand.set(tabelle, zeilen)
  }
  return stand
}

function zeilenVon(stand: Stand, tabelle: Tabelle): ReadonlyMap<string, Zeile> {
  const zeilen = stand.get(tabelle)
  if (zeilen === undefined) {
    throw new Error(`Abzug ohne Tabelle ${tabelle} — unerreichbar.`)
  }
  return zeilen
}

function werteVon(stand: Stand, tabelle: Tabelle): readonly Zeile[] {
  return [...zeilenVon(stand, tabelle).values()]
}

/** Die Angaben einer Person im Stand VORHER, eigene Lesart von V-130-14-angaben/-kante. */
interface Angaben {
  readonly formen: ReadonlySet<Wert>
  readonly eigeneEreignisse: ReadonlySet<Wert>
  readonly diagnosen: ReadonlySet<Wert>
  readonly risikofaktoren: ReadonlySet<Wert>
  /** Primärschlüssel der zu löschenden Zeilen je Tabelle. */
  readonly geloescht: ReadonlyMap<Tabelle, ReadonlySet<string>>
}

function angabenVorher(stand: Stand, personId: string, personMitLoeschen: boolean): Angaben {
  const formen = new Set(werteVon(stand, 'name_form').filter((z) => z.person_id === personId).map((z) => z.id ?? null))
  // Eigenes Ereignis: die Person ist beteiligt, keine andere person_id (zwei Rollen derselben Person zählen einfach).
  const beteiligteJeEreignis = new Map<Wert, Set<Wert>>()
  for (const b of werteVon(stand, 'beteiligung')) {
    const menge = beteiligteJeEreignis.get(b.ereignis_id ?? null) ?? new Set<Wert>()
    menge.add(b.person_id ?? null)
    beteiligteJeEreignis.set(b.ereignis_id ?? null, menge)
  }
  const eigeneEreignisse = new Set([...beteiligteJeEreignis].filter(([, p]) => p.size === 1 && p.has(personId)).map(([e]) => e))
  const diagnosen = new Set(werteVon(stand, 'diagnose').filter((z) => z.person_id === personId).map((z) => z.id ?? null))
  const risikofaktoren = new Set(werteVon(stand, 'risikofaktor').filter((z) => z.person_id === personId).map((z) => z.id ?? null))

  const subjektDerPerson = (typ: Wert, id: Wert, mitGesundheit: boolean): boolean =>
    (typ === 'person' && id === personId) ||
    (typ === 'name' && formen.has(id)) ||
    (typ === 'ereignis' && eigeneEreignisse.has(id)) ||
    (mitGesundheit && typ === 'diagnose' && diagnosen.has(id)) ||
    (mitGesundheit && typ === 'risikofaktor' && risikofaktoren.has(id))

  const geloescht = new Map<Tabelle, Set<string>>()
  const schluesselWo = (tabelle: Tabelle, bedingung: (z: Zeile) => boolean): Set<string> =>
    new Set([...zeilenVon(stand, tabelle)].filter(([, z]) => bedingung(z)).map(([k]) => k))

  geloescht.set('person', personMitLoeschen ? schluesselWo('person', (z) => z.id === personId) : new Set())
  geloescht.set('name_form', schluesselWo('name_form', (z) => formen.has(z.id ?? null)))
  geloescht.set('name_part', schluesselWo('name_part', (z) => formen.has(z.name_form_id ?? null)))
  geloescht.set('ereignis', schluesselWo('ereignis', (z) => eigeneEreignisse.has(z.id ?? null)))
  geloescht.set('beteiligung', schluesselWo('beteiligung', (z) => eigeneEreignisse.has(z.ereignis_id ?? null)))
  const aussagen = schluesselWo('aussage', (z) => subjektDerPerson(z.subjekt_typ ?? null, z.subjekt_id ?? null, true))
  geloescht.set('aussage', aussagen)
  geloescht.set('aussage_zitat', schluesselWo('aussage_zitat', (z) => aussagen.has(String(z.aussage_id))))
  geloescht.set('feld_wert', schluesselWo('feld_wert', (z) => subjektDerPerson(z.subjekt_typ ?? null, z.subjekt_id ?? null, false) && z.subjekt_typ !== 'name'))
  geloescht.set('medium_zuordnung', schluesselWo('medium_zuordnung', (z) => subjektDerPerson(z.subjekt_typ ?? null, z.subjekt_id ?? null, false)))
  geloescht.set('medium_region', schluesselWo('medium_region', (z) => z.person_id === personId))
  geloescht.set('diagnose', schluesselWo('diagnose', (z) => z.person_id === personId))
  geloescht.set('risikofaktor', schluesselWo('risikofaktor', (z) => z.person_id === personId))
  geloescht.set('negativbefund', schluesselWo('negativbefund', (z) => z.gesuchte_person_id === personId))
  return { formen, eigeneEreignisse, diagnosen, risikofaktoren, geloescht }
}

/** Erwartete Zeile NACH dem Befehl für eine bleibende Zeile mit vorgesehener Änderung; `undefined` = unverändert.
 * `geaendert_am` ist an genau diesen Zeilen frei (Zeitstempel des Befehls bzw. der Fremdschlüsselaktion). */
function erwarteteAenderung(tabelle: Tabelle, vorher: Zeile, personId: string, platzhalter: boolean): Zeile | undefined {
  if (tabelle === 'person' && platzhalter && vorher.id === personId) {
    return {
      ...vorher,
      notiz: null,
      unsicherheit: null,
      ist_platzhalter: 1,
      // V-130-14-grund: war die Person schon Platzhalter, bleibt ihr Grund.
      platzhalter_grund: vorher.ist_platzhalter === 1 ? (vorher.platzhalter_grund ?? null) : 'nicht_identifiziert',
    }
  }
  if (tabelle === 'persona' && vorher.person_id === personId) {
    // V-130-14-persona: die Zuordnung ist eine Angabe zur Identität.
    return { ...vorher, person_id: null, zuordnung_konfidenz: null, zuordnung_begruendung: null, zuordnung_datum: null }
  }
  if (!platzhalter && tabelle === 'aufgabe' && vorher.person_id === personId) {
    return { ...vorher, person_id: null }
  }
  if (!platzhalter && (tabelle === 'quelle' || tabelle === 'interview_sitzung') && vorher.informant_person_id === personId) {
    return { ...vorher, informant_person_id: null }
  }
  return undefined
}

function ohneZeitstempel(z: Zeile): Zeile {
  return Object.fromEntries(Object.entries(z).filter(([spalte]) => spalte !== 'geaendert_am'))
}

/** E3: genau die erwarteten Zeilen verschwinden, alles andere bleibt (bis auf die vorgesehenen Änderungen). */
function e3Pruefen(vorher: Stand, nachher: Stand, angaben: Angaben, personId: string, platzhalter: boolean): void {
  for (const tabelle of TABELLEN) {
    const v = zeilenVon(vorher, tabelle)
    const n = zeilenVon(nachher, tabelle)
    const weg = angaben.geloescht.get(tabelle) ?? new Set<string>()
    const neu = [...n.keys()].filter((k) => !v.has(k))
    expect(neu, `${tabelle}: keine neue Zeile`).toEqual([])
    for (const [k, zeile] of v) {
      const danach = n.get(k)
      if (weg.has(k)) {
        expect(danach, `${tabelle} ${k}: gelöscht (Angabe)`).toBeUndefined()
        continue
      }
      expect(danach, `${tabelle} ${k}: bleibt`).toBeDefined()
      if (danach === undefined) {
        continue
      }
      const soll = erwarteteAenderung(tabelle, zeile, personId, platzhalter)
      if (soll === undefined) {
        expect(danach, `${tabelle} ${k}: unverändert`).toEqual(zeile)
      } else {
        expect(ohneZeitstempel(danach), `${tabelle} ${k}: vorgesehene Änderung`).toEqual(ohneZeitstempel(soll))
      }
    }
  }
}

/** Kantenmenge des ganzen Bestands (V-130-14-kante): Elternschaften, Partnerschaftsbeteiligungen, Assoziationen,
 * Merge-Protokolle und Beteiligungen an Ereignissen mit mindestens zwei verschiedenen Personen — Zeile für Zeile. */
function kantenAbzug(db: Db): string {
  const zeilen = (sql: string): readonly unknown[] => db.prepare<[], unknown>(sql).all()
  return JSON.stringify([
    zeilen('SELECT id, elternteil_id, kind_id, typ, konfidenz, notiz FROM elternschaft ORDER BY id'),
    zeilen('SELECT partnerschaft_id, person_id FROM partnerschaft_person ORDER BY partnerschaft_id, person_id'),
    zeilen('SELECT id, person_a_id, person_b_id FROM assoziation ORDER BY id'),
    zeilen('SELECT id, ziel_person_id, quell_person_id FROM merge_protokoll ORDER BY id'),
    zeilen(
      `SELECT b.id, b.ereignis_id, b.person_id, b.rolle FROM beteiligung b
       WHERE (SELECT COUNT(DISTINCT x.person_id) FROM beteiligung x WHERE x.ereignis_id = b.ereignis_id) >= 2
       ORDER BY b.id`,
    ),
  ])
}

function anzahl(db: Db, sql: string, p: Readonly<Record<string, string>>): number {
  return db.prepare<Readonly<Record<string, string>>, { readonly n: number }>(sql).get(p)?.n ?? 0
}

function inListe(ids: ReadonlySet<Wert>): string {
  // Nur IDs aus dem eigenen Abzug (UUID-Text), nie Nutzereingaben; als JSON-Array an json_each übergeben.
  return JSON.stringify([...ids].map((id) => String(id)))
}

/** E1: nach `zumPlatzhalter` ist die Angabenmenge der Person leer (eigene SQL-Sicht, NACH dem Befehl). */
function angabenNachher(db: Db, personId: string): number {
  return anzahl(
    db,
    `WITH formen AS (SELECT id FROM name_form WHERE person_id = @p),
          eigene AS (SELECT b.ereignis_id AS id FROM beteiligung b WHERE b.person_id = @p
                     AND NOT EXISTS (SELECT 1 FROM beteiligung x WHERE x.ereignis_id = b.ereignis_id AND x.person_id <> @p))
     SELECT (SELECT COUNT(*) FROM formen)
       + (SELECT COUNT(*) FROM aussage WHERE (subjekt_typ = 'person' AND subjekt_id = @p)
            OR (subjekt_typ = 'name' AND subjekt_id IN (SELECT id FROM formen))
            OR (subjekt_typ = 'ereignis' AND subjekt_id IN (SELECT id FROM eigene)))
       + (SELECT COUNT(*) FROM feld_wert WHERE subjekt_typ = 'person' AND subjekt_id = @p)
       + (SELECT COUNT(*) FROM medium_zuordnung WHERE subjekt_typ = 'person' AND subjekt_id = @p)
       + (SELECT COUNT(*) FROM medium_region WHERE person_id = @p)
       + (SELECT COUNT(*) FROM diagnose WHERE person_id = @p)
       + (SELECT COUNT(*) FROM risikofaktor WHERE person_id = @p)
       + (SELECT COUNT(*) FROM negativbefund WHERE gesuchte_person_id = @p)
       + (SELECT COUNT(*) FROM persona WHERE person_id = @p)
       + (SELECT COUNT(*) FROM eigene)
       + (SELECT COUNT(*) FROM person WHERE id = @p AND (notiz IS NOT NULL OR unsicherheit IS NOT NULL)) AS n`,
    { p: personId },
  )
}

/** E2: verwaiste polymorphe Zeilen mit Subjekt der gelöschten Person, ihrer Formen, Diagnosen, Risikofaktoren oder
 * eigenen Ereignisse (Mengen aus dem Stand VORHER). */
function verwaistNachher(db: Db, personId: string, angaben: Angaben): number {
  const p = {
    p: personId,
    formen: inListe(angaben.formen),
    eigene: inListe(angaben.eigeneEreignisse),
    diagnosen: inListe(angaben.diagnosen),
    risikofaktoren: inListe(angaben.risikofaktoren),
  }
  const subjekt = `(subjekt_typ = 'person' AND subjekt_id = @p)
    OR (subjekt_typ = 'name' AND subjekt_id IN (SELECT value FROM json_each(@formen)))
    OR (subjekt_typ = 'ereignis' AND subjekt_id IN (SELECT value FROM json_each(@eigene)))`
  return (
    anzahl(
      db,
      `SELECT COUNT(*) AS n FROM aussage WHERE ${subjekt}
         OR (subjekt_typ = 'diagnose' AND subjekt_id IN (SELECT value FROM json_each(@diagnosen)))
         OR (subjekt_typ = 'risikofaktor' AND subjekt_id IN (SELECT value FROM json_each(@risikofaktoren)))`,
      p,
    ) +
    anzahl(db, `SELECT COUNT(*) AS n FROM feld_wert WHERE ${subjekt}`, p) +
    anzahl(db, `SELECT COUNT(*) AS n FROM medium_zuordnung WHERE ${subjekt}`, p) +
    anzahl(db, 'SELECT COUNT(*) AS n FROM person WHERE id = @p', { p: personId })
  )
}

/** Gemeinsame Vorstufe des Altbestands je Datenbank (Feld-Definition, Quelle, Zitat). */
interface Vorstufe {
  readonly feldDefinitionId: string
  readonly quelleId: string
  readonly zitatId: string
  /** Transaktion für `merge_protokoll.transaktion_id` — `verworfen`, nicht rücknehmbar, `lfd` −1 (nie Undo-Ziel). */
  readonly transaktionId: string
}

function einfuegen(db: Db, sql: string, p: Readonly<Record<string, string | number>>): void {
  db.prepare<Readonly<Record<string, string | number>>>(sql).run(p)
}

/** Spielt für jede lebende Person ein Paket aus Angaben UND Kontrollzeilen ein (Journal aus, s. Modul-Kommentar). */
function altbestandEinspielen(db: Db, zustand: Zustand, runde: number, vorstufe: Vorstufe | undefined): Vorstufe {
  const personIds = zustand.personIds
  let ergebnis = vorstufe
  db.transaction(() => {
    journalAus(db, 'Test: Altbestand für das Entfernen-Orakel (entfernen-angaben.test.ts)')
    if (ergebnis === undefined) {
      ergebnis = { feldDefinitionId: uuidv7(), quelleId: uuidv7(), zitatId: uuidv7(), transaktionId: uuidv7() }
      einfuegen(
        db,
        "INSERT INTO transaktion (id, zeitpunkt, art, lfd, status, rueckgaengig_moeglich) VALUES (@id, 0, 'merge', -1, 'verworfen', 0)",
        { id: ergebnis.transaktionId },
      )
      einfuegen(db, 'INSERT INTO feld_definition (id, schluessel) VALUES (@id, @s)', { id: ergebnis.feldDefinitionId, s: `entfernen-${ergebnis.feldDefinitionId}` })
      einfuegen(db, "INSERT INTO quelle (id, typ) VALUES (@id, 'kirchenbuch')", { id: ergebnis.quelleId })
      einfuegen(db, 'INSERT INTO zitat (id, quelle_id) VALUES (@id, @q)', { id: ergebnis.zitatId, q: ergebnis.quelleId })
    }
    const v = ergebnis
    const mediumId = uuidv7()
    einfuegen(db, 'INSERT INTO medium (id) VALUES (@id)', { id: mediumId })
    const ids = (sql: string, p: string): readonly string[] =>
      db
        .prepare<{ readonly p: string }, { readonly id: string }>(sql)
        .all({ p })
        .map((z) => z.id)
    for (const p of personIds) {
      const d = uuidv7()
      const r = uuidv7()
      const aD = uuidv7()
      einfuegen(db, 'INSERT INTO diagnose (id, person_id, bezeichnung) VALUES (@id, @p, @b)', { id: d, p, b: 'Diagnose' })
      einfuegen(db, "INSERT INTO aussage (id, subjekt_typ, subjekt_id, praedikat) VALUES (@id, 'diagnose', @s, 'altbestand')", { id: aD, s: d })
      einfuegen(db, 'INSERT INTO aussage_zitat (aussage_id, zitat_id) VALUES (@a, @z)', { a: aD, z: v.zitatId })
      einfuegen(db, "INSERT INTO risikofaktor (id, person_id, art) VALUES (@id, @p, 'rauchen')", { id: r, p })
      einfuegen(db, "INSERT INTO aussage (id, subjekt_typ, subjekt_id, praedikat) VALUES (@id, 'risikofaktor', @s, 'altbestand')", { id: uuidv7(), s: r })
      einfuegen(db, "INSERT INTO feld_wert (id, feld_definition_id, subjekt_typ, subjekt_id, wert_text) VALUES (@id, @f, 'person', @p, 'x')", { id: uuidv7(), f: v.feldDefinitionId, p })
      einfuegen(db, "INSERT INTO medium_zuordnung (medium_id, subjekt_typ, subjekt_id) VALUES (@m, 'person', @p)", { m: mediumId, p })
      einfuegen(db, 'INSERT INTO medium_region (id, medium_id, person_id) VALUES (@id, @m, @p)', { id: uuidv7(), m: mediumId, p })
      einfuegen(db, "INSERT INTO persona (id, zitat_id, person_id, zuordnung_konfidenz, zuordnung_begruendung, zuordnung_datum) VALUES (@id, @z, @p, 2, 'b', '1900')", {
        id: uuidv7(),
        z: v.zitatId,
        p,
      })
      einfuegen(db, 'INSERT INTO aufgabe (id, person_id) VALUES (@id, @p)', { id: uuidv7(), p })
      einfuegen(db, "INSERT INTO quelle (id, typ, informant_person_id) VALUES (@id, 'kirchenbuch', @p)", { id: uuidv7(), p })
      einfuegen(db, 'INSERT INTO interview_sitzung (id, informant_person_id) VALUES (@id, @p)', { id: uuidv7(), p })
      einfuegen(db, "UPDATE person SET unsicherheit = 'altbestand' WHERE id = @p", { p })
      for (const n of ids('SELECT id FROM name_form WHERE person_id = @p', p)) {
        einfuegen(db, "INSERT INTO medium_zuordnung (medium_id, subjekt_typ, subjekt_id) VALUES (@m, 'name', @n)", { m: mediumId, n })
      }
      // Ereignisse der Person: eigene (Angabe) und geteilte (Kontrolle, bleibt beim Platzhalter).
      for (const e of ids('SELECT DISTINCT ereignis_id AS id FROM beteiligung WHERE person_id = @p', p)) {
        einfuegen(db, "INSERT INTO medium_zuordnung (medium_id, subjekt_typ, subjekt_id) VALUES (@m, 'ereignis', @e) ON CONFLICT DO NOTHING", { m: mediumId, e })
        einfuegen(db, "INSERT INTO feld_wert (id, feld_definition_id, subjekt_typ, subjekt_id, wert_text) VALUES (@id, @f, 'ereignis', @e, 'x')", { id: uuidv7(), f: v.feldDefinitionId, e })
      }
      // Kontrollzeilen an Kanten: bleiben (V-130-14-bleibt).
      for (const pa of ids('SELECT partnerschaft_id AS id FROM partnerschaft_person WHERE person_id = @p', p)) {
        einfuegen(db, "INSERT INTO feld_wert (id, feld_definition_id, subjekt_typ, subjekt_id, wert_text) VALUES (@id, @f, 'partnerschaft', @s, 'x')", { id: uuidv7(), f: v.feldDefinitionId, s: pa })
      }
      for (const el of ids('SELECT id FROM elternschaft WHERE elternteil_id = @p OR kind_id = @p', p)) {
        einfuegen(db, "INSERT INTO medium_zuordnung (medium_id, subjekt_typ, subjekt_id) VALUES (@m, 'elternschaft', @s) ON CONFLICT DO NOTHING", { m: mediumId, s: el })
      }
    }
    // Kanten ohne Befehl (V-130-14-kante): zwischen Personen, die noch keine Kante haben, damit sie deren einzige
    // sind; Richtung je Runde gewechselt. Ins Modell eingetragen, sonst wählte der Generator `mitAngabenLoeschen`.
    const ohneKante = personIds.filter((id) => entfernenArt(kantenImModell(zustand, id)) === 'loeschen')
    // Runde 1, 5, … : Assoziation am ersten Paar, Merge-Protokoll am zweiten; Runde 3, 7, … umgekehrt und mit
    // umgekehrter Reihenfolge der Kandidaten (Richtung a/b bzw. Ziel/Quelle wechselt).
    const vorwaerts = runde % 4 === 1
    const [k0, k1, k2, k3] = vorwaerts ? ohneKante : [...ohneKante].reverse()
    const assoziationAnlegen = (a: string, b: string): void => {
      einfuegen(db, "INSERT INTO assoziation (id, person_a_id, person_b_id, art) VALUES (@id, @a, @b, 'pate')", { id: uuidv7(), a, b })
      zustand.assoziationen.push({ personAId: a, personBId: b })
    }
    const mergeAnlegen = (z: string, q: string): void => {
      einfuegen(db, 'INSERT INTO merge_protokoll (id, transaktion_id, ziel_person_id, quell_person_id) VALUES (@id, @t, @z, @q)', {
        id: uuidv7(),
        t: v.transaktionId,
        z,
        q,
      })
      zustand.mergeProtokolle.push({ zielPersonId: z, quellPersonId: q })
    }
    if (k0 !== undefined && k1 !== undefined) {
      ;(vorwaerts ? assoziationAnlegen : mergeAnlegen)(k0, k1)
    }
    if (k2 !== undefined && k3 !== undefined) {
      ;(vorwaerts ? mergeAnlegen : assoziationAnlegen)(k2, k3)
    }
    journalAn(db)
  })()
  if (ergebnis === undefined) {
    throw new Error('Altbestand: Vorstufe fehlt — unerreichbar.')
  }
  return ergebnis
}

type Zaehlschluessel =
  | 'e1.platzhalter'
  | 'e1.platzhalter.mitAltbestand'
  | 'e1.platzhalter.noop'
  | 'e2.loeschen'
  | 'e2.loeschen.mitAltbestand'
  | 'e3.kontrollzeilen'
  | 'e1.platzhalter.nurAssoziation'
  | 'e1.platzhalter.nurMergeProtokoll'
  | 'e2.loeschen.informant'
  | 'e4.undoRedo'

/** Gemessen mit `{ seed: SEED, numRuns: LAEUFE }` (AP-1.30 PR 14P); Mindesttreffer je die Hälfte (ADR-009-Nachtrag). */
const MESSWERTE: readonly (readonly [Zaehlschluessel, number])[] = [
  ['e1.platzhalter', 342],
  ['e1.platzhalter.mitAltbestand', 284],
  ['e1.platzhalter.noop', 40],
  ['e1.platzhalter.nurAssoziation', 82],
  ['e1.platzhalter.nurMergeProtokoll', 9],
  ['e2.loeschen', 128],
  ['e2.loeschen.mitAltbestand', 123],
  ['e2.loeschen.informant', 123],
  ['e3.kontrollzeilen', 156],
  ['e4.undoRedo', 430],
]

describe('Invariante: Entfernen einer Person löscht genau ihre Angaben und lässt Kanten stehen (V-130-14-angaben/-vollstaendig)', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterAll(() => {
    vi.useRealTimers()
  })

  it('E1–E4 über Befehlsfolgen mit person.zumPlatzhalter und person.mitAngabenLoeschen', () => {
    const zaehler = new Map<Zaehlschluessel, number>()
    const zaehle = (z: Zaehlschluessel): void => {
      zaehler.set(z, (zaehler.get(z) ?? 0) + 1)
    }
    fc.assert(
      fc.property(befehlsfolgeArbitrary({ profil: 'bestand', mitEntfernen: true }), (folge) => {
        const db = frischeMigrierteDatenbank()
        try {
          const zustand = neuerZustand()
          let vorstufe: Vorstufe | undefined
          let runde = 0
          for (const aktion of folge) {
            if (aktion.art !== 'entfernen') {
              aktionAusfuehren(db, zustand, aktion)
              continue
            }
            runde += 1
            const mitAltbestand = runde % 2 === 1
            if (mitAltbestand && zustand.personIds.length > 0) {
              vorstufe = altbestandEinspielen(db, zustand, runde, vorstufe)
            }
            // Stand vor dem Befehl — nach einem Vorlauf (`zwischenSchritt`) neu gezogen.
            let vorher = standLesen(db)
            let abzugVorher = kanonischerAbzug(db)
            let kantenVorher = kantenAbzug(db)
            let txVorher = txFingerabdruck(db)
            aktionAusfuehren(db, zustand, aktion, () => {
              vorher = standLesen(db)
              abzugVorher = kanonischerAbzug(db)
              kantenVorher = kantenAbzug(db)
              txVorher = txFingerabdruck(db)
            })
            const entfernung = zustand.entfernung
            if (entfernung === undefined) {
              continue
            }
            const { personId } = entfernung
            const platzhalter = entfernung.befehl === 'person.zumPlatzhalter'
            const angaben = angabenVorher(vorher, personId, !platzhalter)
            const nachher = standLesen(db)
            const hatteAltbestand = angaben.diagnosen.size > 0

            // Kantenmenge des ganzen Bestands unverändert (beide Befehle).
            expect(kantenAbzug(db), 'Kantenmenge unverändert').toBe(kantenVorher)
            e3Pruefen(vorher, nachher, angaben, personId, platzhalter)
            const kontrollen =
              werteVon(vorher, 'feld_wert').some((z) => z.subjekt_typ === 'partnerschaft') ||
              werteVon(vorher, 'medium_zuordnung').some((z) => z.subjekt_typ === 'elternschaft')
            if (kontrollen) {
              zaehle('e3.kontrollzeilen')
            }

            if (platzhalter) {
              expect(angabenNachher(db, personId), 'E1: Angabenmenge leer').toBe(0)
              zaehle('e1.platzhalter')
              const kanten = kantenImModell(zustand, personId)
              const sonst = kanten.elternschaftAlsElternteil + kanten.elternschaftAlsKind + kanten.partnerschaften + kanten.geteilteBeteiligungen
              if (sonst === 0 && kanten.assoziationen > 0 && kanten.mergeProtokolle === 0) {
                zaehle('e1.platzhalter.nurAssoziation')
              }
              if (sonst === 0 && kanten.mergeProtokolle > 0 && kanten.assoziationen === 0) {
                zaehle('e1.platzhalter.nurMergeProtokoll')
              }
              if (hatteAltbestand) {
                zaehle('e1.platzhalter.mitAltbestand')
              }
            } else {
              expect(verwaistNachher(db, personId, angaben), 'E2: keine verwaisten Zeilen').toBe(0)
              zaehle('e2.loeschen')
              if (werteVon(vorher, 'interview_sitzung').some((z) => z.informant_person_id === personId)) {
                zaehle('e2.loeschen.informant')
              }
              if (hatteAltbestand) {
                zaehle('e2.loeschen.mitAltbestand')
              }
            }

            if (txFingerabdruck(db) === txVorher) {
              // Nur der No-op des Platzhalters ohne Restangaben legt keine Transaktion an (der Generator prüft das).
              expect(platzhalter).toBe(true)
              expect(kanonischerAbzug(db)).toBe(abzugVorher)
              zaehle('e1.platzhalter.noop')
              continue
            }
            // E4: ein Undo-Schritt, bitgleich zurück und wieder vor.
            const abzugNachher = kanonischerAbzug(db)
            undo(db)
            expect(kanonischerAbzug(db), 'E4: Undo bitgleich').toBe(abzugVorher)
            redo(db)
            expect(kanonischerAbzug(db), 'E4: Redo bitgleich').toBe(abzugNachher)
            zaehle('e4.undoRedo')
          }
        } finally {
          db.close()
        }
      }),
      { seed: SEED, numRuns: LAEUFE },
    )
    for (const [z, gemessen] of MESSWERTE) {
      expect(zaehler.get(z) ?? 0, `Deckung ${z} (gemessen ${String(gemessen)})`).toBeGreaterThanOrEqual(Math.floor(gemessen / 2))
    }
  }, 180_000)
})
