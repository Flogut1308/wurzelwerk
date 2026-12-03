// AP-1.7 PR-A (Profilseite, lesend), 55_Architektur.md §5. `abfrage:person.detail` — read-only SQL
// gegen `person_flach`/`person`/`aussage`/`aussage_zitat`/`zitat`/`quelle`/`ereignis`/`beteiligung`/
// `ortsname`/`name_form`/`elternschaft`/`partnerschaft`/`partnerschaft_person`/`diagnose`/`risikofaktor`
// (CLAUDE.md §2: SQL nur in src/main/abfragen/), KEINE Transaktion, Spalten aufgezählt, benannte
// Parameter, kein `SELECT *`.
//
// Freigegebene Entscheidungen (AP-1.7 PR-A, nicht neu aufmachen):
// - Belegzahl je Grunddaten-Feld = COUNT über ALLE `aussage_zitat` aller Aussagen dieses
//   `praedikat`s (nicht je einzelner Aussage).
// - Konfidenz-Kopf = `person_flach.konfidenz_min`, hier gelesen statt neu berechnet.
// - Beziehungen: nur direkte Kanten (Eltern/Kinder/Partner), KEINE Geschwister. Geschwister,
//   Partnerschaften und die Kinderzuordnung (AP-1.30 PR 12b) stehen in eigenen Feldern.
// - Widerspruch je Feld wird NICHT in SQL nachgebaut, sondern über die Kern-Funktionen
//   `hatWiderspruch()`/`anzahlUnterscheidbareWerte()` (src/core/aussage/widerspruch.ts, spiegelt
//   den generierten Trigger `abl_aussage_ai`, docs/schema/0003_abgeleitet.sql Z.66-75) auf den
//   bereits geladenen Aussagen berechnet. `hatKonkurrierende` (hueter-Auflage 1, PR #65) ist das
//   von `hat_widerspruch` UNABHÄNGIGE E21-Signal "es gibt konkurrierende Angaben" — bleibt `true`,
//   auch wenn eine Bevorzugung den Widerspruch bereits aufgelöst hat.
import type Database from 'better-sqlite3'
import { z } from 'zod'
import { anzahlUnterscheidbareWerte, hatWiderspruch, type AussageFuerWiderspruch } from '../../core/aussage/widerspruch'
import { WurzelFehler } from '../../shared/fehler/wurzel-fehler'
import { BeteiligungRolleEnum } from '../../shared/schemata/beteiligung'
import { ElternschaftTypEnum } from '../../shared/schemata/elternschaft'
import { EreignisTypEnum } from '../../shared/schemata/ereignis'
import { NameFormReihenfolgeEnum, NameFormRolleEnum, NamePartArtEnum, NameTypEnum, SchriftEnum, UmschriftNormEnum } from '../../shared/schemata/name'
import { hatAnzeigetext } from '../../core/name/anzeigename'
import { namePartArtRang, rekonstruiereFlach, type GeladenerTeil } from '../../core/name/zerlegung'
import { kernangabenAuswerten, type KernAussage, type KernEreignis, type KernOrtAussage } from '../../core/person/kernangaben'
import {
  aussageHatWert,
  ereignisHatDatum,
  ereignisHatOrt,
  istRueckfallEreignis,
  LEBENSDATUM_ANGABEN,
  lebensdatumArt,
  lebensdatumAufloesen,
  type LebensdatumAngabe,
} from '../../core/person/lebensdaten'
import { istOrtsPraedikat, ORTS_PRAEDIKATE } from '../../core/person/ort-wert'
import { geschwisterAbleiten, type GeschwisterKante } from '../../core/person/geschwister'
import { kinderZuordnen } from '../../core/person/kinder-zuordnung'
import { offenePunkteAuswerten, regelAktiv, type OffenePunkteKind } from '../../core/person/offene-punkte'
import { istEigenerVorfahre } from '../../core/graph/zyklus'
import { feldwarnungenFuer } from '../../core/plausibilitaet/feldwarnungen'
import { pruefeBestand, type BestandHinweis } from '../../core/plausibilitaet/regeln'
import { PartnerschaftTypEnum } from '../../shared/schemata/partnerschaft'
import { GeschlechtEnum, LebendStatusEnum, PlatzhalterGrundEnum } from '../../shared/schemata/person'
import { QuelleTypEnum, UnmittelbarkeitEnum } from '../../shared/schemata/quelle'
import type {
  PersonDetailAus,
  PersonDetailAussageDatum,
  PersonDetailBeleg,
  PersonDetailBeziehung,
  PersonDetailEin,
  PersonDetailEreignis,
  PersonDetailEreignisExistenz,
  PersonDetailGeschwister,
  PersonDetailGesundheitseintrag,
  PersonDetailGrunddatenFeld,
  PersonDetailHerkunft,
  PersonDetailKernangaben,
  PersonDetailLebensdatum,
  PersonDetailName,
  PersonDetailNamensteil,
  PersonDetailOffenerPunkt,
  PersonDetailPartnerschaft,
  PersonDetailSterbeort,
  PersonDetailWarnung,
} from '../../shared/schemata/person-detail'
import { dateinameAusPfad, entfernenArt } from '../../core/person/entfernen'
import { datensatzExistiert } from '../repositories/basis'
import { herkunftFuerDatensatz } from '../repositories/import-herkunft-repo'
import { kantenZaehlen } from '../repositories/person-angaben-repo'
import { anzeigenamenLaden } from './_anzeigenamen'
import { datumsgruppeBauen } from './person-liste'
import { personUmfeldLaden, vorfahrenKantenLaden } from './_person-umfeld'

interface KopfZeile {
  readonly person_id: string
  readonly konfidenz_min: number | null
  readonly ist_platzhalter: number
  readonly privat: number
  readonly notiz: string | null
  readonly geschlecht: string | null
  readonly platzhalter_grund: string | null
  readonly kennung: number | null
  readonly lebend_status: string | null
  readonly erstellt_am: number | null
}

/** `person.kennung` beim Lesen prüfen (CHECK `kennung >= 1`, docs/schema/0007_kennung_textanker.sql)
 * — `kennungAnzeige` (src/core/person/kennung.ts) wirft bei allem anderen. */
const KennungSchema = z.number().int().min(1).nullable()

/** Importläufe der Person; Dateiname nie als Pfad (V-130-14-herkunft). Stabil: Zeitpunkt, dann ID. */
function herkunftLaden(db: Database.Database, personId: string): readonly PersonDetailHerkunft[] {
  return herkunftFuerDatensatz(db, personId, 'person')
    .map((h) => ({ import_lauf_id: h.importLaufId, datei_name: h.datei === null ? null : dateinameAusPfad(h.datei), zeitpunkt: h.zeitpunkt }))
    .sort((a, b) => (a.zeitpunkt ?? 0) - (b.zeitpunkt ?? 0) || (a.import_lauf_id < b.import_lauf_id ? -1 : a.import_lauf_id > b.import_lauf_id ? 1 : 0))
}

function kopfLaden(db: Database.Database, personId: string): KopfZeile | undefined {
  return db
    .prepare<
      { readonly personId: string },
      KopfZeile
    >(`SELECT pf.person_id AS person_id, pf.konfidenz_min AS konfidenz_min,
              p.ist_platzhalter AS ist_platzhalter, p.privat AS privat, p.notiz AS notiz,
              p.geschlecht AS geschlecht, p.platzhalter_grund AS platzhalter_grund, p.kennung AS kennung,
              p.lebend_status AS lebend_status, p.erstellt_am AS erstellt_am
       FROM person_flach pf
       JOIN person p ON p.id = pf.person_id
       WHERE pf.person_id = @personId`,
    )
    .get({ personId })
}

interface FormZeile {
  readonly id: string
  readonly rolle: string | null
  readonly rollen_notiz: string | null
  readonly reihenfolge: string | null
  readonly konfidenz: number | null
  readonly sortier_index: number | null
  readonly umschrift_von: string | null
  readonly schrift: string | null
  readonly ist_bevorzugt: number
  readonly original_text: string | null
  readonly umschrift_norm: string | null
  readonly sprache: string | null
  readonly gueltig_von: number | null
  readonly gueltig_bis: number | null
}

interface Namen {
  readonly namen: readonly PersonDetailName[]
  /** Die Hauptform hat einen nicht-leeren Anzeigetext (Kernangabe `name`, Nachtrag ADR-031). */
  readonly nameVorhanden: boolean
}

interface TeilZeile {
  readonly id: string
  readonly name_form_id: string
  readonly art: string
  readonly wert: string
  readonly ist_rufname: number
  readonly sortier_index: number
  readonly feminine_variante: string | null
}

/** Ausgabe-Reihenfolge der Teile einer Form (V-130-10-4): Art nach `NAME_PART_ART_REIHENFOLGE`, dann
 * `sortier_index`, dann `id` (binärer Vergleich wie SQLite, deterministisch auch bei einem Doppel aus
 * Altbestand). */
function teilVergleichen(a: PersonDetailNamensteil, b: PersonDetailNamensteil): number {
  const rang = namePartArtRang(a.art) - namePartArtRang(b.art)
  if (rang !== 0) return rang
  if (a.sortier_index !== b.sortier_index) return a.sortier_index - b.sortier_index
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** `name_form`-Zeilen dieser Person (AP-1.14a Kernfelder-Schreibmaske; AP-1.33: Modell name_form/
 * name_part) — read-only als FLACHE `PersonDetailName` rekonstruiert (dieselbe Rekonstruktion wie die
 * Projektion, src/core/name/zerlegung.ts). Sortiert nach `ist_bevorzugt` (bevorzugte Form zuerst),
 * dann `id` als stabiler Tie-Break. */
function namenLaden(db: Database.Database, personId: string): Namen {
  const formen = db
    .prepare<
      { readonly personId: string },
      FormZeile
    >(`SELECT id AS id, rolle AS rolle, rollen_notiz AS rollen_notiz, reihenfolge AS reihenfolge,
              konfidenz AS konfidenz, sortier_index AS sortier_index,
              umschrift_von AS umschrift_von, schrift AS schrift,
              ist_bevorzugt AS ist_bevorzugt, original_text AS original_text,
              umschrift_norm AS umschrift_norm, sprache AS sprache,
              gueltig_von AS gueltig_von, gueltig_bis AS gueltig_bis
       FROM name_form
       WHERE person_id = @personId
       ORDER BY (CASE WHEN ist_bevorzugt = 1 THEN 0 ELSE 1 END), id`,
    )
    .all({ personId })
  if (formen.length === 0) return { namen: [], nameVorhanden: false }

  const teileJeForm = new Map<string, GeladenerTeil[]>()
  const ausgabeTeileJeForm = new Map<string, PersonDetailNamensteil[]>()
  const teile = db
    .prepare<
      { readonly personId: string },
      TeilZeile
    >(`SELECT tp.id AS id, tp.name_form_id AS name_form_id, tp.art AS art, tp.wert AS wert,
              tp.ist_rufname AS ist_rufname, tp.sortier_index AS sortier_index,
              tp.feminine_variante AS feminine_variante
       FROM name_part tp
       JOIN name_form fm ON fm.id = tp.name_form_id
       WHERE fm.person_id = @personId`,
    )
    .all({ personId })
  for (const zeile of teile) {
    const art = NamePartArtEnum.parse(zeile.art)
    const liste = teileJeForm.get(zeile.name_form_id) ?? []
    liste.push({ art, wert: zeile.wert, istRufname: zeile.ist_rufname === 1, sortierIndex: zeile.sortier_index })
    teileJeForm.set(zeile.name_form_id, liste)
    const ausgabe = ausgabeTeileJeForm.get(zeile.name_form_id) ?? []
    ausgabe.push({
      id: zeile.id,
      art,
      wert: zeile.wert,
      ist_rufname: zeile.ist_rufname === 1,
      sortier_index: zeile.sortier_index,
      feminine_variante: zeile.feminine_variante,
    })
    ausgabeTeileJeForm.set(zeile.name_form_id, ausgabe)
  }

  const hauptform = formen.find((form) => form.ist_bevorzugt === 1)
  const nameVorhanden =
    hauptform !== undefined && hatAnzeigetext({ teile: teileJeForm.get(hauptform.id) ?? [], originalText: hauptform.original_text })

  const namen = formen.map((form): PersonDetailName => {
    const flach = rekonstruiereFlach(teileJeForm.get(form.id) ?? [])
    const typ = form.rolle ?? (form.umschrift_von !== null ? 'transliteriert' : 'sonstiges')
    return {
      id: form.id,
      // AP-1.30 PR 9c (E4): nur gelesen — der Reiter „Person" erkennt daran den Hauptnamen.
      ist_bevorzugt: form.ist_bevorzugt === 1,
      typ: NameTypEnum.parse(typ),
      schrift: form.schrift === null ? null : SchriftEnum.parse(form.schrift),
      vornamen: flach.vornamen,
      nachname: flach.nachname,
      praefix: flach.praefix,
      titel_vor: flach.titelVor,
      zusatz_nach: flach.zusatzNach,
      vatersname: flach.vatersname,
      rufname_text: flach.rufnameText,
      // AP-1.30 PR 2a: alle übrigen Felder, die `name.aendern` annimmt — die Profil-Logik reicht sie
      // unverändert zurück, sonst setzte der „ersetzt alles"-Befehl sie still auf NULL.
      rufname_index: flach.rufnameIndex,
      umschrift_von: form.umschrift_von,
      umschrift_norm: form.umschrift_norm === null ? null : UmschriftNormEnum.parse(form.umschrift_norm),
      sprache: form.sprache,
      gueltig_von: form.gueltig_von,
      gueltig_bis: form.gueltig_bis,
      original_text: form.original_text,
      // AP-1.30 PR 10-4 (V-130-10-4): Kopf-Felder und Teile nur lesend für den Reiter „Namen" (PR 11).
      rolle: form.rolle === null ? null : NameFormRolleEnum.parse(form.rolle),
      rollen_notiz: form.rollen_notiz,
      reihenfolge: form.reihenfolge === null ? null : NameFormReihenfolgeEnum.parse(form.reihenfolge),
      konfidenz: form.konfidenz,
      sortier_index: form.sortier_index,
      teile: [...(ausgabeTeileJeForm.get(form.id) ?? [])].sort(teilVergleichen),
    }
  })
  return { namen, nameVorhanden }
}

interface AussageZeile {
  readonly id: string
  readonly praedikat: string
  readonly wert_text: string | null
  readonly wert_zahl: number | null
  readonly wert_ref_id: string | null
  readonly datum_kalender: string | null
  readonly datum_modifikator: string | null
  readonly datum_praezision: string | null
  readonly datum_wert1: string | null
  readonly datum_wert2: string | null
  readonly datum_originaltext: string | null
  readonly datum_sort_von: number | null
  readonly datum_sort_bis: number | null
  readonly datum_zweitkalender: string | null
  readonly datum_zweitwert: string | null
  readonly datum_doppeljahr: string | null
  readonly konfidenz: number | null
  readonly ist_bevorzugt: number | null
  readonly begruendung: string | null
  readonly unsicherheit: string | null
  readonly gueltig_von: number | null
  readonly gueltig_bis: number | null
}

function aussagenLaden(db: Database.Database, personId: string): readonly AussageZeile[] {
  return db
    .prepare<
      { readonly personId: string },
      AussageZeile
    >(`SELECT id AS id, praedikat AS praedikat, wert_text AS wert_text, wert_zahl AS wert_zahl,
              wert_ref_id AS wert_ref_id, datum_kalender AS datum_kalender, datum_modifikator AS datum_modifikator,
              datum_praezision AS datum_praezision, datum_wert1 AS datum_wert1, datum_wert2 AS datum_wert2,
              datum_originaltext AS datum_originaltext, datum_sort_von AS datum_sort_von, datum_sort_bis AS datum_sort_bis,
              datum_zweitkalender AS datum_zweitkalender, datum_zweitwert AS datum_zweitwert, datum_doppeljahr AS datum_doppeljahr,
              konfidenz AS konfidenz, ist_bevorzugt AS ist_bevorzugt, begruendung AS begruendung,
              unsicherheit AS unsicherheit, gueltig_von AS gueltig_von, gueltig_bis AS gueltig_bis
       FROM aussage
       WHERE subjekt_typ = 'person' AND subjekt_id = @personId
       ORDER BY praedikat, id`,
    )
    .all({ personId })
}

/** Baut die `IN (@id0, @id1, …)`-Platzhalterliste + das dazugehörige Parameterobjekt für eine
 * variable Anzahl von IDs — wiederverwendet von `belegeJeAussageLaden`/`ortsnamenLaden`/
 * `personennamenLaden` (benannte Parameter, CLAUDE.md §6, kein zusammengesetztes SQL). */
function inKlausel(ids: readonly string[]): { readonly platzhalter: string; readonly parameter: Record<string, string> } {
  const parameter: Record<string, string> = {}
  ids.forEach((id, index) => {
    parameter[`id${index}`] = id
  })
  return { platzhalter: ids.map((_, index) => `@id${index}`).join(', '), parameter }
}

interface BelegzahlZeile {
  readonly praedikat: string
  readonly belegzahl: number
}

/** Belegzahl je Prädikat (Entscheidung: COUNT über ALLE `aussage_zitat`-Zeilen ALLER Aussagen
 * dieses Prädikats, nicht je einzelner Aussage). */
function belegzahlJePraedikatLaden(db: Database.Database, personId: string): ReadonlyMap<string, number> {
  const zeilen = db
    .prepare<
      { readonly personId: string },
      BelegzahlZeile
    >(`SELECT a.praedikat AS praedikat, COUNT(az.zitat_id) AS belegzahl
       FROM aussage a
       LEFT JOIN aussage_zitat az ON az.aussage_id = a.id
       WHERE a.subjekt_typ = 'person' AND a.subjekt_id = @personId
       GROUP BY a.praedikat`,
    )
    .all({ personId })
  const karte = new Map<string, number>()
  for (const zeile of zeilen) karte.set(zeile.praedikat, zeile.belegzahl)
  return karte
}

interface BelegZeile {
  readonly aussage_id: string
  readonly zitat_id: string
  readonly feld: string | null
  readonly textanker_von: number | null
  readonly textanker_bis: number | null
  readonly transkript: string | null
  readonly quelle_id: string
  readonly quelle_typ: string
  readonly quelle_titel: string | null
  readonly quelle_signatur: string | null
  readonly quelle_unmittelbarkeit: string | null
  readonly archiv_name: string | null
  readonly zitat_seite: string | null
  readonly zitat_eintragsnummer: string | null
  readonly zitat_zugriffsdatum_wert1: string | null
  readonly zitat_digitalisat_url: string | null
}

/** Belege je Aussage-ID — ein Beleg ist eine `aussage_zitat`-Zeile, aufgelöst über
 * `zitat`/`quelle`/`archiv` (LEFT JOIN, ein Archiv ist optional). DREISTUFIG (S-08,
 * U-1.7-belegliste-zweistufig, AP-1.10 PR-B): Quelle → Zitat → Transkript. */
function belegeJeAussageLaden(db: Database.Database, aussageIds: readonly string[]): ReadonlyMap<string, readonly PersonDetailBeleg[]> {
  const karte = new Map<string, PersonDetailBeleg[]>()
  if (aussageIds.length === 0) return karte

  const { platzhalter, parameter } = inKlausel(aussageIds)

  const zeilen = db
    .prepare<
      Record<string, string>,
      BelegZeile
    >(`SELECT az.aussage_id AS aussage_id, az.zitat_id AS zitat_id, az.feld AS feld,
              az.textanker_von AS textanker_von, az.textanker_bis AS textanker_bis, z.transkript AS transkript,
              q.id AS quelle_id, q.typ AS quelle_typ, q.titel AS quelle_titel, q.signatur AS quelle_signatur,
              q.unmittelbarkeit AS quelle_unmittelbarkeit, a.name AS archiv_name,
              z.seite AS zitat_seite, z.eintragsnummer AS zitat_eintragsnummer,
              z.zugriffsdatum_wert1 AS zitat_zugriffsdatum_wert1, z.digitalisat_url AS zitat_digitalisat_url
       FROM aussage_zitat az
       JOIN zitat z ON z.id = az.zitat_id
       JOIN quelle q ON q.id = z.quelle_id
       LEFT JOIN archiv a ON a.id = q.archiv_id
       WHERE az.aussage_id IN (${platzhalter})
       ORDER BY az.aussage_id, z.id`,
    )
    .all(parameter)

  for (const zeile of zeilen) {
    const beleg: PersonDetailBeleg = {
      zitat_id: zeile.zitat_id,
      quelle: {
        id: zeile.quelle_id,
        typ: QuelleTypEnum.parse(zeile.quelle_typ),
        titel: zeile.quelle_titel,
        archiv_name: zeile.archiv_name,
        signatur: zeile.quelle_signatur,
        unmittelbarkeit: zeile.quelle_unmittelbarkeit === null ? null : UnmittelbarkeitEnum.parse(zeile.quelle_unmittelbarkeit),
      },
      zitat: {
        seite: zeile.zitat_seite,
        eintragsnummer: zeile.zitat_eintragsnummer,
        zugriffsdatum_wert1: zeile.zitat_zugriffsdatum_wert1,
        digitalisat_url: zeile.zitat_digitalisat_url,
      },
      transkript: zeile.transkript,
      feld: zeile.feld,
      // DB-CHECK „beide oder keine" (0007): ein halber Anker ist nicht speicherbar.
      textanker: zeile.textanker_von !== null && zeile.textanker_bis !== null ? { von: zeile.textanker_von, bis: zeile.textanker_bis } : null,
    }
    const liste = karte.get(zeile.aussage_id) ?? []
    liste.push(beleg)
    karte.set(zeile.aussage_id, liste)
  }
  return karte
}

/** `aussage.praedikat`-Werte, deren `wert_ref_id` auf `ort` zeigt (`docs/import-vertrag.md` §3:
 * „wert_ref zeigt auf einen Ort oder eine Person" — E-7, polymorph, bewusst KEIN `wert_ref_typ`,
 * `docs/schema/0002_kern.sql` Z.323, darum PRÄDIKATGESTEUERT statt spaltengesteuert aufgelöst).
 * Bugfix (vorbestehend, `docs/80_Offene_Fragen.md` §22 U-1.25-profil-fixture): jedes andere
 * Prädikat mit `wert_ref_id` (z. B. `pate`, ein Personenverweis) löst als Person auf — seit den
 * Vorarbeiten zu AP-1.30 (PR 4a) mit dem Kern-Anzeigenamen (`personennamenLaden`), nicht mehr über
 * `person_flach`; die einzigen beiden laut Import-Vertrag zulässigen Verweisziele. */
const PRAEDIKATE_MIT_ORT_REFERENZ: ReadonlySet<string> = new Set(ORTS_PRAEDIKATE)

/** Anzeigewert einer Aussage: `wert_text` vor `datum_wert1` (Datumsprädikate wie `todesdatum`
 * tragen ihren Wert im Datum, nicht in `wert_text`) vor `wert_zahl` vor `wert_ref_id` — Letzteres
 * NICHT mehr die rohe UUID (vorbestehender Bugfix), sondern der aufgelöste Orts- oder Personenname
 * aus `ortsnamenKarte`/`personennamenKarte` (s. `PRAEDIKATE_MIT_ORT_REFERENZ`), analog wie
 * `ereignisseLaden()` bereits `ereignis.ort_id` auf `ortsname` joint. Fehlt der aufgelöste Name
 * (z. B. verwaister Verweis), liefert die Funktion `null` statt einer rohen ID — konsistent mit
 * jedem anderen unbekannten Wert in dieser Abfrage. */
function aussageWertAnzeige(
  zeile: AussageZeile,
  ortsnamenKarte: ReadonlyMap<string, string>,
  personennamenKarte: ReadonlyMap<string, string>,
): string | null {
  if (zeile.wert_text !== null) return zeile.wert_text
  if (zeile.datum_wert1 !== null) return zeile.datum_wert1
  if (zeile.wert_zahl !== null) return String(zeile.wert_zahl)
  if (zeile.wert_ref_id !== null) {
    const karte = PRAEDIKATE_MIT_ORT_REFERENZ.has(zeile.praedikat) ? ortsnamenKarte : personennamenKarte
    return karte.get(zeile.wert_ref_id) ?? null
  }
  return null
}

/** Bevorzugter Ortsname je `ort.id` (analog der Rang-Subquery in `ereignisseLaden`). */
function ortsnamenLaden(db: Database.Database, ortIds: readonly string[]): ReadonlyMap<string, string> {
  const karte = new Map<string, string>()
  if (ortIds.length === 0) return karte
  const { platzhalter, parameter } = inKlausel(ortIds)
  const zeilen = db
    .prepare<
      Record<string, string>,
      { readonly ort_id: string; readonly name: string | null }
    >(`SELECT o.id AS ort_id, go.name AS name
       FROM ort o
       LEFT JOIN (
         SELECT ort_id, name,
           ROW_NUMBER() OVER (PARTITION BY ort_id ORDER BY (CASE WHEN ist_bevorzugt = 1 THEN 0 ELSE 1 END), id) AS rang
         FROM ortsname
       ) go ON go.ort_id = o.id AND go.rang = 1
       WHERE o.id IN (${platzhalter})`,
    )
    .all(parameter)
  for (const zeile of zeilen) {
    if (zeile.name !== null) karte.set(zeile.ort_id, zeile.name)
  }
  return karte
}

/** Anzeigename je `person.id` für Personen-Wertverweise — aus dem Kern (`anzeigenamenLaden`,
 * Vorarbeiten AP-1.30 PR 4a), wie Kopf und Beziehungen. Ein Verweis auf eine Person, die es nicht
 * (mehr) gibt, fehlt in der Karte (Rohwert bleibt sichtbar, s. `aussageWertAnzeige`). */
function personennamenLaden(db: Database.Database, personIds: readonly string[]): ReadonlyMap<string, string> {
  if (personIds.length === 0) return new Map()
  const vorhanden = new Set(
    db
      .prepare<{ readonly ids: string }, { readonly id: string }>(`SELECT id AS id FROM person WHERE id IN (SELECT value FROM json_each(@ids))`)
      .all({ ids: JSON.stringify([...new Set(personIds)]) })
      .map((zeile) => zeile.id),
  )
  const namen = anzeigenamenLaden(db, [...vorhanden])
  return new Map([...vorhanden].map((id) => [id, namen.get(id) ?? ''] as const))
}

/** Alle `wert_ref_id`-Werte der Aussagen, deren Prädikat auf die gewünschte Zielart zeigt
 * (`ortBezogen`) — Vorstufe für die zwei IN-Abfragen `ortsnamenLaden`/`personennamenLaden`. */
function wertRefIdsFuer(aussagen: readonly AussageZeile[], ortBezogen: boolean): readonly string[] {
  const ids: string[] = []
  for (const aussage of aussagen) {
    if (aussage.wert_ref_id === null) continue
    if (PRAEDIKATE_MIT_ORT_REFERENZ.has(aussage.praedikat) === ortBezogen) ids.push(aussage.wert_ref_id)
  }
  return ids
}

/** Die rohe Datumsgruppe einer Aussage (AP-1.30 PR 9a, Rundreise) — `null`, wenn keine ihrer Spalten
 * gesetzt ist (dieselbe Vorhandenheit wie `AUSSAGE_HAT_DATUM_SQL`). */
function aussageDatum(zeile: AussageZeile): PersonDetailAussageDatum | null {
  const datum: PersonDetailAussageDatum = {
    kalender: zeile.datum_kalender,
    modifikator: zeile.datum_modifikator,
    praezision: zeile.datum_praezision,
    wert1: zeile.datum_wert1,
    wert2: zeile.datum_wert2,
    originaltext: zeile.datum_originaltext,
    sort_von: zeile.datum_sort_von,
    sort_bis: zeile.datum_sort_bis,
    zweitkalender: zeile.datum_zweitkalender,
    zweitwert: zeile.datum_zweitwert,
    doppeljahr: zeile.datum_doppeljahr,
  }
  return Object.values(datum).some((wert) => wert !== null) ? datum : null
}

function grunddatenBauen(
  aussagen: readonly AussageZeile[],
  belegzahlKarte: ReadonlyMap<string, number>,
  belegeKarte: ReadonlyMap<string, readonly PersonDetailBeleg[]>,
  ortsnamenKarte: ReadonlyMap<string, string>,
  personennamenKarte: ReadonlyMap<string, string>,
): readonly PersonDetailGrunddatenFeld[] {
  const gruppenNachPraedikat = new Map<string, AussageZeile[]>()
  for (const aussage of aussagen) {
    const gruppe = gruppenNachPraedikat.get(aussage.praedikat) ?? []
    gruppe.push(aussage)
    gruppenNachPraedikat.set(aussage.praedikat, gruppe)
  }

  const felder: PersonDetailGrunddatenFeld[] = []
  for (const [praedikat, gruppe] of gruppenNachPraedikat) {
    const wertTupel: readonly AussageFuerWiderspruch[] = gruppe.map((aussage) => ({
      wert: {
        wertText: aussage.wert_text,
        wertZahl: aussage.wert_zahl,
        wertRefId: aussage.wert_ref_id,
        datumWert1: aussage.datum_wert1,
        datumWert2: aussage.datum_wert2,
      },
      istBevorzugt: aussage.ist_bevorzugt === 1,
    }))

    // Anzeigewert/Konfidenz des Felds: die bevorzugte Aussage, sonst (kein Widerspruchsfall ohne
    // Bevorzugung, oder eine einzelne Aussage) die erste der Gruppe.
    const bevorzugte = gruppe.find((aussage) => aussage.ist_bevorzugt === 1) ?? gruppe[0]

    felder.push({
      praedikat,
      wert: bevorzugte !== undefined ? aussageWertAnzeige(bevorzugte, ortsnamenKarte, personennamenKarte) : null,
      konfidenz: bevorzugte?.konfidenz ?? null,
      belegzahl: belegzahlKarte.get(praedikat) ?? 0,
      hat_widerspruch: hatWiderspruch(wertTupel),
      hatKonkurrierende: anzahlUnterscheidbareWerte(wertTupel) >= 2,
      aussagen: gruppe.map((aussage) => ({
        aussage_id: aussage.id,
        wert: aussageWertAnzeige(aussage, ortsnamenKarte, personennamenKarte),
        wert_text: aussage.wert_text,
        wert_zahl: aussage.wert_zahl,
        wert_ref_id: aussage.wert_ref_id,
        datum: aussageDatum(aussage),
        konfidenz: aussage.konfidenz,
        ist_bevorzugt: aussage.ist_bevorzugt === 1,
        begruendung: aussage.begruendung,
        unsicherheit: aussage.unsicherheit,
        gueltig_von: aussage.gueltig_von,
        gueltig_bis: aussage.gueltig_bis,
        belege: belegeKarte.get(aussage.id) ?? [],
      })),
    })
  }
  return felder
}

interface EreignisZeile {
  readonly ereignis_id: string
  readonly beteiligung_id: string
  readonly typ: string
  readonly rolle: string
  readonly datum_wert1: string | null
  readonly datum_sort_von: number | null
  readonly datum_kalender: string | null
  readonly datum_modifikator: string | null
  readonly datum_praezision: string | null
  readonly datum_wert2: string | null
  readonly datum_originaltext: string | null
  readonly datum_sort_bis: number | null
  readonly datum_zweitkalender: string | null
  readonly datum_zweitwert: string | null
  readonly datum_doppeljahr: string | null
  readonly ort_name: string | null
  readonly beschreibung: string | null
}

function ereignisseLaden(db: Database.Database, personId: string): readonly EreignisZeile[] {
  return db
    .prepare<
      { readonly personId: string },
      EreignisZeile
    >(`SELECT e.id AS ereignis_id, b.id AS beteiligung_id, e.typ AS typ, b.rolle AS rolle, e.datum_wert1 AS datum_wert1,
              e.datum_sort_von AS datum_sort_von, e.datum_kalender AS datum_kalender, e.datum_modifikator AS datum_modifikator,
              e.datum_praezision AS datum_praezision, e.datum_wert2 AS datum_wert2, e.datum_originaltext AS datum_originaltext,
              e.datum_sort_bis AS datum_sort_bis, e.datum_zweitkalender AS datum_zweitkalender, e.datum_zweitwert AS datum_zweitwert,
              e.datum_doppeljahr AS datum_doppeljahr, e.beschreibung AS beschreibung, go.name AS ort_name
       FROM beteiligung b
       JOIN ereignis e ON e.id = b.ereignis_id
       LEFT JOIN (
         SELECT ort_id, name,
           ROW_NUMBER() OVER (PARTITION BY ort_id ORDER BY (CASE WHEN ist_bevorzugt = 1 THEN 0 ELSE 1 END), id) AS rang
         FROM ortsname
       ) go ON go.ort_id = e.ort_id AND go.rang = 1
       WHERE b.person_id = @personId`,
    )
    .all({ personId })
}

/** Zahlenvergleich mit NULL-Werten immer am Ende (analog `vergleicheZahlNullsLetzten` in
 * `src/main/abfragen/person-liste.ts`) — ein unbekanntes Ereignisdatum ist kein frühestes Datum. */
function vergleicheSortVonNullsLetzten(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a - b
}

interface ExistenzAussage {
  readonly aussage_id: string
  readonly konfidenz: number | null
}

/** Die Existenz-Aussage je Ereignis — die EINE Auswahlregel: je Ereignis die Existenz-Aussage mit kleinster `id`
 * (§33 U-130-13-sammel-2 (c)). Eine IN-Abfrage; Ereignisse ohne Existenz-Aussage fehlen in der Karte. */
function existenzAussageJeEreignisLaden(db: Database.Database, ereignisIds: readonly string[]): ReadonlyMap<string, ExistenzAussage> {
  const karte = new Map<string, ExistenzAussage>()
  if (ereignisIds.length === 0) return karte
  const { platzhalter, parameter } = inKlausel(ereignisIds)
  const zeilen = db
    .prepare<
      Record<string, string>,
      { readonly ereignis_id: string; readonly aussage_id: string; readonly konfidenz: number | null }
    >(`SELECT a.subjekt_id AS ereignis_id, a.id AS aussage_id, a.konfidenz AS konfidenz
       FROM aussage a
       WHERE a.subjekt_typ = 'ereignis' AND a.subjekt_id IN (${platzhalter}) AND a.praedikat = 'existenz'
       ORDER BY a.subjekt_id, a.id`,
    )
    .all(parameter)
  for (const zeile of zeilen) {
    if (!karte.has(zeile.ereignis_id)) karte.set(zeile.ereignis_id, { aussage_id: zeile.aussage_id, konfidenz: zeile.konfidenz })
  }
  return karte
}

/** Konfidenz der Existenz-Aussage je Ereignis (PR 13b); Auswahlregel in `existenzAussageJeEreignisLaden`. */
function existenzKonfidenzLaden(db: Database.Database, ereignisIds: readonly string[]): ReadonlyMap<string, number | null> {
  return new Map([...existenzAussageJeEreignisLaden(db, ereignisIds)].map(([ereignisId, aussage]) => [ereignisId, aussage.konfidenz]))
}

/** Die rohe Datumsgruppe eines Ereignisses; `null`, wenn keine Spalte gesetzt ist. */
function ereignisDatum(zeile: EreignisZeile): PersonDetailAussageDatum | null {
  const datum: PersonDetailAussageDatum = {
    kalender: zeile.datum_kalender,
    modifikator: zeile.datum_modifikator,
    praezision: zeile.datum_praezision,
    wert1: zeile.datum_wert1,
    wert2: zeile.datum_wert2,
    originaltext: zeile.datum_originaltext,
    sort_von: zeile.datum_sort_von,
    sort_bis: zeile.datum_sort_bis,
    zweitkalender: zeile.datum_zweitkalender,
    zweitwert: zeile.datum_zweitwert,
    doppeljahr: zeile.datum_doppeljahr,
  }
  return Object.values(datum).some((wert) => wert !== null) ? datum : null
}

function ereignisseSortierenUndWandeln(zeilen: readonly EreignisZeile[], konfidenzKarte: ReadonlyMap<string, number | null>): readonly PersonDetailEreignis[] {
  const sortiert = [...zeilen].sort((a, b) => {
    const vergleich = vergleicheSortVonNullsLetzten(a.datum_sort_von, b.datum_sort_von)
    if (vergleich !== 0) return vergleich
    // Stabiler Tie-Break, analog abfrage:person.liste.
    if (a.ereignis_id < b.ereignis_id) return -1
    if (a.ereignis_id > b.ereignis_id) return 1
    return 0
  })
  return sortiert.map((zeile) => ({
    ereignis_id: zeile.ereignis_id,
    beteiligung_id: zeile.beteiligung_id,
    typ: EreignisTypEnum.parse(zeile.typ),
    rolle: BeteiligungRolleEnum.parse(zeile.rolle),
    datum_wert1: zeile.datum_wert1,
    datum_sort_von: zeile.datum_sort_von,
    datum: ereignisDatum(zeile),
    konfidenz: konfidenzKarte.get(zeile.ereignis_id) ?? null,
    ort_name: zeile.ort_name,
    beschreibung: zeile.beschreibung,
  }))
}

/** Ein Geburts- bzw. Tod-Rückfall der Person (ohne Rolle; je Ereignis einmal) — mit der vollen
 * Datumsgruppe für die Anzeige (`lebensdaten`, AP-1.30 PR 1). */
interface RueckfallEreignis {
  readonly id: string
  readonly ort_id: string | null
  readonly datum_kalender: string | null
  readonly datum_modifikator: string | null
  readonly datum_praezision: string | null
  readonly datum_wert1: string | null
  readonly datum_wert2: string | null
  readonly datum_originaltext: string | null
  readonly datum_sort_von: number | null
  readonly datum_sort_bis: number | null
}

interface LebensereignisZeile extends RueckfallEreignis {
  readonly typ: string
  readonly rolle: string
}

interface Lebensereignisse {
  readonly geburt: readonly RueckfallEreignis[]
  readonly tod: readonly RueckfallEreignis[]
}

/** Geburts- und Tod-Ereignisse der Person — der Rückfall für Datum und Ort (AP-1.34 PR-C2a §31
 * U-1.34-E5; Nachtrag ADR-031 vom 25.09.2026). WELCHE Beteiligung zählt, entscheidet allein der Kern
 * (`istRueckfallEreignis`: Geburt mit `hauptperson`/`kind`, Tod mit `verstorbener`/`hauptperson`);
 * hier werden nur die Kandidaten `typ IN ('geburt','tod')` geladen. Eine mehrfache Beteiligung
 * derselben Person am selben Ereignis ist kein zweites Ereignis (Entdopplung je `id`). */
function lebensereignisseLaden(db: Database.Database, personId: string): Lebensereignisse {
  const zeilen = db
    .prepare<
      { readonly personId: string },
      LebensereignisZeile
    >(`SELECT e.id AS id, e.typ AS typ, b.rolle AS rolle, e.ort_id AS ort_id,
              e.datum_kalender AS datum_kalender, e.datum_modifikator AS datum_modifikator,
              e.datum_praezision AS datum_praezision, e.datum_wert1 AS datum_wert1, e.datum_wert2 AS datum_wert2,
              e.datum_originaltext AS datum_originaltext, e.datum_sort_von AS datum_sort_von, e.datum_sort_bis AS datum_sort_bis
       FROM beteiligung b
       JOIN ereignis e ON e.id = b.ereignis_id
       WHERE b.person_id = @personId AND e.typ IN ('geburt', 'tod')
       ORDER BY e.id`,
    )
    .all({ personId })
  const geburt = new Map<string, RueckfallEreignis>()
  const tod = new Map<string, RueckfallEreignis>()
  for (const zeile of zeilen) {
    const art = istRueckfallEreignis(zeile.typ, zeile.rolle)
    if (art === null) continue
    const ziel = art === 'geburt' ? geburt : tod
    ziel.set(zeile.id, {
      id: zeile.id,
      ort_id: zeile.ort_id,
      datum_kalender: zeile.datum_kalender,
      datum_modifikator: zeile.datum_modifikator,
      datum_praezision: zeile.datum_praezision,
      datum_wert1: zeile.datum_wert1,
      datum_wert2: zeile.datum_wert2,
      datum_originaltext: zeile.datum_originaltext,
      datum_sort_von: zeile.datum_sort_von,
      datum_sort_bis: zeile.datum_sort_bis,
    })
  }
  return { geburt: [...geburt.values()], tod: [...tod.values()] }
}

/** Leeres Lebensdatum: weder Aussage noch Rückfall-Ereignis trägt einen Wert. */
function lebensdatumLeer(angabe: LebensdatumAngabe): PersonDetailLebensdatum {
  return { angabe, herkunft: null, aussage_id: null, ereignis_id: null, datum: null, datum_originaltext: null, ort_id: null, ort_name: null }
}

/** Lebensdaten (AP-1.30 PR 1, V-D9-anzeige): WELCHE Quelle je Angabe den Wert liefert, entscheidet
 * allein der Kern (`lebensdatumAufloesen`); hier nur Eingabe, Datumsgruppe und Ortsnamen. Ortsnamen
 * der Aussagen stehen schon in `ortsnamenKarte` (`geburtsort`/`todesort` sind Orts-Prädikate); die
 * Ereignis-Orte werden gesammelt in EINER Abfrage nachgeladen (kein N+1). */
function lebensdatenBauen(
  db: Database.Database,
  aussagen: readonly AussageZeile[],
  lebensereignisse: Lebensereignisse,
  ortsnamenKarte: ReadonlyMap<string, string>,
): readonly PersonDetailLebensdatum[] {
  const aufgeloest = LEBENSDATUM_ANGABEN.map((angabe) => {
    const kandidaten = aussagen.filter((aussage) => aussage.praedikat === angabe)
    const ereignisse = lebensereignisse[lebensdatumArt(angabe)]
    const ergebnis = lebensdatumAufloesen(
      angabe,
      kandidaten.map((a) => ({ id: a.id, istBevorzugt: a.ist_bevorzugt === 1, wertText: a.wert_text, wertZahl: a.wert_zahl, wertRefId: a.wert_ref_id, datumWert1: a.datum_wert1 })),
      ereignisse.map((e) => ({ id: e.id, ortId: e.ort_id, datumWert1: e.datum_wert1, datumOriginaltext: e.datum_originaltext })),
    )
    return {
      angabe,
      aussage: ergebnis?.herkunft === 'aussage' ? kandidaten.find((a) => a.id === ergebnis.aussageId) : undefined,
      ereignis: ergebnis?.herkunft === 'ereignis' ? ereignisse.find((e) => e.id === ergebnis.ereignisId) : undefined,
    }
  })

  const ereignisOrte = aufgeloest.flatMap((eintrag) => {
    const ortId = istOrtsPraedikat(eintrag.angabe) ? (eintrag.ereignis?.ort_id ?? null) : null
    return ortId !== null && !ortsnamenKarte.has(ortId) ? [ortId] : []
  })
  const nachgeladen = ortsnamenLaden(db, [...new Set(ereignisOrte)])
  const ortName = (ortId: string | null): string | null => (ortId === null ? null : (ortsnamenKarte.get(ortId) ?? nachgeladen.get(ortId) ?? null))

  return aufgeloest.map(({ angabe, aussage, ereignis }) => {
    const istOrt = istOrtsPraedikat(angabe)
    if (aussage !== undefined) {
      const ortId = istOrt ? aussage.wert_ref_id : null
      return { ...lebensdatumLeer(angabe), herkunft: 'aussage', aussage_id: aussage.id, ort_id: ortId, ort_name: ortName(ortId) }
    }
    if (ereignis !== undefined) {
      if (istOrt) return { ...lebensdatumLeer(angabe), herkunft: 'ereignis', ereignis_id: ereignis.id, ort_id: ereignis.ort_id, ort_name: ortName(ereignis.ort_id) }
      const datum = datumsgruppeBauen({
        kalender: ereignis.datum_kalender,
        modifikator: ereignis.datum_modifikator,
        praezision: ereignis.datum_praezision,
        wert1: ereignis.datum_wert1,
        wert2: ereignis.datum_wert2,
        originaltext: ereignis.datum_originaltext,
        sortVon: ereignis.datum_sort_von,
        sortBis: ereignis.datum_sort_bis,
      })
      return { ...lebensdatumLeer(angabe), herkunft: 'ereignis', ereignis_id: ereignis.id, datum, datum_originaltext: ereignis.datum_originaltext }
    }
    return lebensdatumLeer(angabe)
  })
}

/** Existenz-Aussagen der Herkunfts-Ereignisse (AP-1.30 PR 9d-2, docs/80 §33 V-130-9d2): nur für
 * Ereignisse, die in `lebensdaten` als Herkunft stehen — ohne solches Ereignis KEINE Anweisung. Sonst
 * eine Anweisung über `idx_aussage_subjekt_praedikat` (0008) plus die Belege über
 * `belegeJeAussageLaden` (dieselbe Belegform wie an den Personen-Aussagen). Je Ereignis die
 * Existenz-Aussage mit kleinster `id`. */
function ereignisExistenzLaden(db: Database.Database, lebensdaten: readonly PersonDetailLebensdatum[]): readonly PersonDetailEreignisExistenz[] {
  const ereignisIds = [...new Set(lebensdaten.flatMap((eintrag) => (eintrag.herkunft === 'ereignis' && eintrag.ereignis_id !== null ? [eintrag.ereignis_id] : [])))]
  if (ereignisIds.length === 0) return []
  const erste = new Map([...existenzAussageJeEreignisLaden(db, ereignisIds)].map(([ereignisId, aussage]) => [ereignisId, aussage.aussage_id]))
  const belegeKarte = belegeJeAussageLaden(db, [...erste.values()])
  return [...erste.entries()].map(([ereignisId, aussageId]) => ({ ereignis_id: ereignisId, aussage_id: aussageId, belege: belegeKarte.get(aussageId) ?? [] }))
}

/** Sterbeort (AP-1.34 PR-C2a) — seit AP-1.30 PR 1 aus `lebensdaten` (Angabe `todesort`) abgebildet,
 * dieselbe Auflösung (`lebensdatumAufloesen`), kein zweiter Weg. */
function sterbeortAusLebensdaten(lebensdaten: readonly PersonDetailLebensdatum[]): PersonDetailSterbeort | null {
  const todesort = lebensdaten.find((eintrag) => eintrag.angabe === 'todesort')
  if (todesort === undefined || todesort.herkunft === null) return null
  return { herkunft: todesort.herkunft, ort_id: todesort.ort_id, ort_name: todesort.ort_name, aussage_id: todesort.aussage_id }
}

/** Ohne Namen: der sichtbare Name kommt aus dem Kern (`anzeigenamenLaden`, Vorarbeiten AP-1.30 PR 4a). */
interface ElternKindZeile {
  readonly person_id: string
  readonly kantentyp: string
  readonly ist_platzhalter: number
  readonly geschlecht: string | null
  /** `elternschaft.id` (Eltern/Kinder) bzw. `partnerschaft.id` (Partner) — Kanten-Beleg der Kernangaben
   * (AP-1.34 PR-D) und Schreibwege des Reiters Beziehungen (AP-1.30 PR 12b). */
  readonly kante_id: string
  readonly kante_notiz: string | null
}

/** Elternzeile — `elternPlaetze` (offene Punkte, AP-1.34 PR-C2c) braucht das Geschlecht. */
type ElternZeile = ElternKindZeile

function elternLaden(db: Database.Database, personId: string): readonly ElternZeile[] {
  return db
    .prepare<
      { readonly personId: string },
      ElternZeile
    >(`SELECT el.elternteil_id AS person_id, el.typ AS kantentyp, p.ist_platzhalter AS ist_platzhalter,
              p.geschlecht AS geschlecht, el.id AS kante_id, el.notiz AS kante_notiz
       FROM elternschaft el
       JOIN person p ON p.id = el.elternteil_id
       WHERE el.kind_id = @personId
       ORDER BY el.id`,
    )
    .all({ personId })
}

function kinderLaden(db: Database.Database, personId: string): readonly ElternKindZeile[] {
  return db
    .prepare<
      { readonly personId: string },
      ElternKindZeile
    >(`SELECT el.kind_id AS person_id, el.typ AS kantentyp, p.ist_platzhalter AS ist_platzhalter,
              p.geschlecht AS geschlecht, el.id AS kante_id, el.notiz AS kante_notiz
       FROM elternschaft el
       JOIN person p ON p.id = el.kind_id
       LEFT JOIN person_flach pf ON pf.person_id = el.kind_id
       WHERE el.elternteil_id = @personId
       ORDER BY pf.geburt_sort_von IS NULL, pf.geburt_sort_von, el.id`,
    )
    .all({ personId })
}

function partnerLaden(db: Database.Database, personId: string): readonly ElternKindZeile[] {
  return db
    .prepare<
      { readonly personId: string },
      ElternKindZeile
    >(`SELECT pp2.person_id AS person_id, part.typ AS kantentyp, p.ist_platzhalter AS ist_platzhalter,
              p.geschlecht AS geschlecht, part.id AS kante_id, part.notiz AS kante_notiz
       FROM partnerschaft_person pp1
       JOIN partnerschaft_person pp2 ON pp2.partnerschaft_id = pp1.partnerschaft_id AND pp2.person_id <> pp1.person_id
       JOIN partnerschaft part ON part.id = pp1.partnerschaft_id
       JOIN person p ON p.id = pp2.person_id
       WHERE pp1.person_id = @personId
       ORDER BY part.reihenfolge IS NULL, part.reihenfolge, part.beginn_sort_von IS NULL, part.beginn_sort_von, part.id`,
    )
    .all({ personId })
}

interface BeziehungsZeilen {
  readonly eltern: readonly ElternZeile[]
  readonly kinder: readonly ElternKindZeile[]
  readonly partner: readonly ElternKindZeile[]
}

function beziehungsZeilenLaden(db: Database.Database, personId: string): BeziehungsZeilen {
  return { eltern: elternLaden(db, personId), kinder: kinderLaden(db, personId), partner: partnerLaden(db, personId) }
}

function beziehungenBauen(zeilen: BeziehungsZeilen, anzeigenamen: ReadonlyMap<string, string>): readonly PersonDetailBeziehung[] {
  const beziehungen: PersonDetailBeziehung[] = []
  const nameVon = (personId: string): string => anzeigenamen.get(personId) ?? ''
  const gemeinsam = (zeile: ElternKindZeile): Pick<PersonDetailBeziehung, 'kante_id' | 'kante_notiz' | 'geschlecht'> => ({
    kante_id: zeile.kante_id,
    kante_notiz: zeile.kante_notiz,
    geschlecht: zeile.geschlecht === null ? null : GeschlechtEnum.parse(zeile.geschlecht),
  })
  for (const zeile of zeilen.eltern) {
    beziehungen.push({ person_id: zeile.person_id, anzeigename: nameVon(zeile.person_id), richtung: 'elternteil', kantentyp: ElternschaftTypEnum.parse(zeile.kantentyp), ist_platzhalter: zeile.ist_platzhalter === 1, ...gemeinsam(zeile) })
  }
  for (const zeile of zeilen.kinder) {
    beziehungen.push({ person_id: zeile.person_id, anzeigename: nameVon(zeile.person_id), richtung: 'kind', kantentyp: ElternschaftTypEnum.parse(zeile.kantentyp), ist_platzhalter: zeile.ist_platzhalter === 1, ...gemeinsam(zeile) })
  }
  for (const zeile of zeilen.partner) {
    beziehungen.push({ person_id: zeile.person_id, anzeigename: nameVon(zeile.person_id), richtung: 'partner', kantentyp: PartnerschaftTypEnum.parse(zeile.kantentyp), ist_platzhalter: zeile.ist_platzhalter === 1, ...gemeinsam(zeile) })
  }
  return beziehungen
}

interface GeschwisterKantenZeile {
  readonly kind_id: string
  readonly elternteil_id: string
  readonly typ: string
}

/** Alle Elternkanten aller Kinder, die mit der Person einen Elternteil teilen (auch die Kanten der
 * Person selbst) — EINE Abfrage (AP-1.30 PR 12b); `geschwisterAbleiten` entscheidet im Kern. */
function geschwisterKantenLaden(db: Database.Database, personId: string): readonly GeschwisterKante[] {
  return db
    .prepare<
      { readonly personId: string },
      GeschwisterKantenZeile
    >(`SELECT DISTINCT el3.kind_id AS kind_id, el3.elternteil_id AS elternteil_id, el3.typ AS typ
       FROM elternschaft el1
       JOIN elternschaft el2 ON el2.elternteil_id = el1.elternteil_id
       JOIN elternschaft el3 ON el3.kind_id = el2.kind_id
       WHERE el1.kind_id = @personId
       ORDER BY el3.kind_id, el3.elternteil_id, el3.typ`,
    )
    .all({ personId })
    .map((zeile) => ({ kindId: zeile.kind_id, elternteilId: zeile.elternteil_id, typ: ElternschaftTypEnum.parse(zeile.typ) }))
}

interface GeschwisterPersonZeile {
  readonly id: string
  readonly ist_platzhalter: number
  readonly geschlecht: string | null
}

function geschwisterPersonenLaden(db: Database.Database, ids: readonly string[]): ReadonlyMap<string, GeschwisterPersonZeile> {
  if (ids.length === 0) return new Map()
  const { platzhalter, parameter } = inKlausel(ids)
  const zeilen = db
    .prepare<Record<string, string>, GeschwisterPersonZeile>(`SELECT id, ist_platzhalter, geschlecht FROM person WHERE id IN (${platzhalter})`)
    .all(parameter)
  return new Map(zeilen.map((zeile) => [zeile.id, zeile]))
}

interface PartnerschaftZeile {
  readonly id: string
  readonly typ: string
  readonly person_id: string
}

/** Partnerschaften der Person mit ALLEN Teilnehmern, sortiert `reihenfolge`, `beginn_sort_von` (NULL
 * zuletzt), `id` — auch die, in der sie allein steht (§33 V-130-12-einzelpartnerschaft). */
function partnerschaftenLaden(db: Database.Database, personId: string): readonly PartnerschaftZeile[] {
  return db
    .prepare<
      { readonly personId: string },
      PartnerschaftZeile
    >(`SELECT part.id AS id, part.typ AS typ, pp2.person_id AS person_id
       FROM partnerschaft_person pp1
       JOIN partnerschaft part ON part.id = pp1.partnerschaft_id
       JOIN partnerschaft_person pp2 ON pp2.partnerschaft_id = part.id
       WHERE pp1.person_id = @personId
       ORDER BY part.reihenfolge IS NULL, part.reihenfolge, part.beginn_sort_von IS NULL, part.beginn_sort_von, part.id, pp2.person_id`,
    )
    .all({ personId })
}

interface Verwandtschaft {
  readonly geschwister: readonly PersonDetailGeschwister[]
  readonly partnerschaften: readonly PersonDetailPartnerschaft[]
  readonly kinderOhnePartnerschaft: readonly string[]
}

/** Geschwister, Partnerschaften mit Kindern und Kinder ohne Partnerschaft (AP-1.30 PR 12b). Die
 * Auswertung liegt im Kern (`geschwisterAbleiten`, `kinderZuordnen`); die Elternkanten der Kinder
 * (`kinderEltern`) sind dieselben Zeilen wie bei den offenen Punkten. */
function verwandtschaftBauen(
  db: Database.Database,
  personId: string,
  beziehungen: BeziehungsZeilen,
  kinderEltern: ReadonlyMap<string, readonly string[]>,
  geschwisterAbgeleitet: ReturnType<typeof geschwisterAbleiten>,
  geschwisterNamen: ReadonlyMap<string, string>,
): Verwandtschaft {
  const personen = geschwisterPersonenLaden(db, geschwisterAbgeleitet.map((g) => g.personId))
  const geschwister = geschwisterAbgeleitet.map((g): PersonDetailGeschwister => {
    const zeile = personen.get(g.personId)
    return {
      person_id: g.personId,
      anzeigename: geschwisterNamen.get(g.personId) ?? '',
      ist_platzhalter: zeile?.ist_platzhalter === 1,
      geschlecht: zeile?.geschlecht === null || zeile === undefined ? null : GeschlechtEnum.parse(zeile.geschlecht),
      art: g.art,
      gemeinsame_eltern_ids: g.gemeinsameElternIds,
    }
  })

  const kopien = new Map<string, { id: string; typ: string; partnerIds: string[]; personIds: string[] }>()
  for (const zeile of partnerschaftenLaden(db, personId)) {
    const eintrag = kopien.get(zeile.id) ?? { id: zeile.id, typ: zeile.typ, partnerIds: [], personIds: [] }
    eintrag.personIds.push(zeile.person_id)
    if (zeile.person_id !== personId) eintrag.partnerIds.push(zeile.person_id)
    kopien.set(zeile.id, eintrag)
  }
  const partnerschaften = [...kopien.values()]
  const zuordnung = kinderZuordnen({
    personId,
    kinder: beziehungen.kinder.map((zeile) => ({ id: zeile.person_id, istPlatzhalter: zeile.ist_platzhalter === 1, elternIds: kinderEltern.get(zeile.person_id) ?? [personId] })),
    partnerschaften: partnerschaften.map((eintrag) => ({ id: eintrag.id, personIds: eintrag.personIds })),
  })
  const kinderJeId = new Map(zuordnung.partnerschaften.map((eintrag) => [eintrag.partnerschaftId, eintrag.kindIds]))
  return {
    geschwister,
    partnerschaften: partnerschaften.map((eintrag) => ({
      id: eintrag.id,
      typ: PartnerschaftTypEnum.parse(eintrag.typ),
      partner_ids: eintrag.partnerIds,
      kind_ids: kinderJeId.get(eintrag.id) ?? [],
    })),
    kinderOhnePartnerschaft: zuordnung.ohnePartnerschaft,
  }
}

interface DiagnoseZeile {
  readonly id: string
  readonly bezeichnung: string | null
  readonly status: string | null
  readonly konfidenz: number | null
  readonly notiz: string | null
}

function diagnosenLaden(db: Database.Database, personId: string): readonly PersonDetailGesundheitseintrag[] {
  const zeilen = db
    .prepare<
      { readonly personId: string },
      DiagnoseZeile
    >(`SELECT id AS id, bezeichnung AS bezeichnung, status AS status, konfidenz AS konfidenz, notiz AS notiz
       FROM diagnose
       WHERE person_id = @personId`,
    )
    .all({ personId })
  return zeilen.map((zeile) => ({ id: zeile.id, art: 'diagnose' as const, bezeichnung: zeile.bezeichnung, status: zeile.status, konfidenz: zeile.konfidenz, notiz: zeile.notiz }))
}

interface RisikofaktorZeile {
  readonly id: string
  readonly art: string | null
  readonly detail: string | null
  readonly intensitaet: string | null
  readonly konfidenz: number | null
  readonly notiz: string | null
}

function risikofaktorenLaden(db: Database.Database, personId: string): readonly PersonDetailGesundheitseintrag[] {
  const zeilen = db
    .prepare<
      { readonly personId: string },
      RisikofaktorZeile
    >(`SELECT id AS id, art AS art, detail AS detail, intensitaet AS intensitaet, konfidenz AS konfidenz, notiz AS notiz
       FROM risikofaktor
       WHERE person_id = @personId`,
    )
    .all({ personId })
  return zeilen.map((zeile) => ({
    id: zeile.id,
    art: 'risikofaktor' as const,
    bezeichnung: zeile.detail ?? zeile.art,
    status: zeile.intensitaet,
    konfidenz: zeile.konfidenz,
    notiz: zeile.notiz,
  }))
}

/** Feldwarnungen (AP-1.34 PR-C2b, §31 U-1.34-C2-O1): `pruefeBestand` auf dem Umfeld der Person,
 * `zyklus` stattdessen über `istEigenerVorfahre` auf den Vorfahrenkanten (der Gesamtbestand meldet
 * über `findeZyklusKnoten` nur den ersten Zyklus; hier bekommt jede Person auf einem Zyklus ihren
 * Befund). Nur beim Lesen — kein Befehl prüft Warnungen, darum blockieren sie nie (Vorgaben §1). */
function warnungenBauen(db: Database.Database, personId: string): readonly PersonDetailWarnung[] {
  const hinweise: BestandHinweis[] = pruefeBestand(personUmfeldLaden(db, personId)).filter((hinweis) => hinweis.code !== 'zyklus')
  if (istEigenerVorfahre(personId, vorfahrenKantenLaden(db, personId))) {
    hinweise.push({ code: 'zyklus', personId })
  }
  return feldwarnungenFuer(hinweise, personId)
}

interface KindElternZeile {
  readonly kind_id: string
  readonly elternteil_id: string
}

/** Alle Elternkanten aller Kinder der Person (auch die zur Person selbst) — für
 * `kind_ohne_partnerschaft` (§31 U-1.34-C2-O5). Ein JOIN statt einer Abfrage je Kind. */
function kinderElternLaden(db: Database.Database, personId: string): readonly KindElternZeile[] {
  return db
    .prepare<
      { readonly personId: string },
      KindElternZeile
    >(`SELECT el2.kind_id AS kind_id, el2.elternteil_id AS elternteil_id
       FROM elternschaft el1
       JOIN elternschaft el2 ON el2.kind_id = el1.kind_id
       WHERE el1.elternteil_id = @personId
       ORDER BY el2.kind_id, el2.elternteil_id`,
    )
    .all({ personId })
}

/** Eltern-IDs je Kind der Person (aus `kinderElternLaden`) — gemeinsame Quelle für die offenen Punkte
 * und die Kinderzuordnung des Reiters Beziehungen (AP-1.30 PR 12b), läuft auch für Platzhalter-P. */
function elternJeKindLaden(db: Database.Database, personId: string): ReadonlyMap<string, readonly string[]> {
  const karte = new Map<string, string[]>()
  for (const zeile of kinderElternLaden(db, personId)) {
    const liste = karte.get(zeile.kind_id) ?? []
    liste.push(zeile.elternteil_id)
    karte.set(zeile.kind_id, liste)
  }
  return karte
}

/** Vorläufige Porträt-Eingabe (§31 U-1.34-E8): ein Medium als Titelbild der Person. Läuft nur, wenn
 * `kein_portraet` in der Regeltabelle aktiv ist (bis AP-1.31b nicht, hueter-H3) — das Einschalten
 * ändert dann nur die Tabelle. Kein Index auf `medium_zuordnung(subjekt_typ, subjekt_id)`
 * (§31 U-1.34-C2c-titelbild-index). */
function hatTitelbild(db: Database.Database, personId: string): boolean {
  const zeile = db
    .prepare<
      { readonly personId: string; readonly subjektTyp: string },
      { readonly vorhanden: number }
    >(`SELECT EXISTS (
         SELECT 1 FROM medium_zuordnung
         WHERE subjekt_typ = @subjektTyp AND subjekt_id = @personId AND ist_titelbild = 1
       ) AS vorhanden`,
    )
    .get({ personId, subjektTyp: 'person' })
  return zeile?.vorhanden === 1
}

/** Offene Punkte (AP-1.34 PR-C2c, Vorgaben §5.5): Auswertung im Kern (`offenePunkteAuswerten`),
 * hier nur die Eingabe aus bereits geladenen Teilen. Die Elternkanten der Kinder werden immer
 * geladen (auch für Platzhalter, AP-1.30 PR 12b) und von außen übergeben; nur das Titelbild
 * (`hatPortraet`, lazy) entfällt bei Platzhaltern: keine Punkte, darum kein Nachladen (O4). */
function offenePunkteBauen(
  kopfZeile: KopfZeile,
  beziehungen: BeziehungsZeilen,
  elternJeKind: ReadonlyMap<string, readonly string[]>,
  hatPortraet: () => boolean,
  grunddaten: readonly PersonDetailGrunddatenFeld[],
  sterbeort: PersonDetailSterbeort | null,
  warnungen: readonly PersonDetailWarnung[],
): readonly PersonDetailOffenerPunkt[] {
  if (kopfZeile.ist_platzhalter === 1) return []

  // Eine Quelle für „welche Kinder“ (hueter-H5): die Beziehungsliste; die JOIN-Karte liefert nur die
  // Eltern-IDs dazu. Doppelte Kanten zu demselben Kind fängt `kindOhnePartnerschaft` ab.
  const kinder: OffenePunkteKind[] = beziehungen.kinder.map((zeile) => ({
    id: zeile.person_id,
    istPlatzhalter: zeile.ist_platzhalter === 1,
    elternIds: elternJeKind.get(zeile.person_id) ?? [kopfZeile.person_id],
  }))

  const punkte = offenePunkteAuswerten({
    personId: kopfZeile.person_id,
    istPlatzhalter: false,
    lebendStatus: kopfZeile.lebend_status === null ? null : LebendStatusEnum.parse(kopfZeile.lebend_status),
    hatSterbeort: sterbeort !== null,
    eltern: beziehungen.eltern.map((zeile) => ({ id: zeile.person_id, geschlecht: zeile.geschlecht === null ? null : GeschlechtEnum.parse(zeile.geschlecht) })),
    // Inaktive Regel: `true` löst sicher nichts aus, die Abfrage entfällt.
    hatPortraet: regelAktiv('kein_portraet') ? hatPortraet() : true,
    kinder,
    partnerIds: beziehungen.partner.map((zeile) => zeile.person_id),
    widerspruchPraedikate: grunddaten.filter((feld) => feld.hat_widerspruch).map((feld) => feld.praedikat),
    feldwarnungen: warnungen.map((warnung) => ({ reiter: warnung.reiter, feld: warnung.feld })),
  })
  return punkte.map((punkt) => ({
    regel_id: punkt.regelId,
    reiter: punkt.reiter,
    feld: punkt.feld,
    meldungsschluessel: punkt.meldungsschluessel,
    bezug_id: punkt.bezugId,
  }))
}

interface KernBelegZeile {
  readonly subjekt_typ: string
  readonly subjekt_id: string
  readonly feld: string | null
}

interface KernBelege {
  readonly hauptformBelegt: boolean
  readonly belegteKanten: ReadonlySet<string>
  /** Ereignis-id → belegte Felder der Existenz-Aussage; `null` = die ganze Aussage (feld NULL). */
  readonly ereignisFelder: ReadonlyMap<string, ReadonlySet<string | null>>
}

/** Beleg-Nachweise der Kernangaben außerhalb der Personen-Aussagen (AP-1.34 PR-D, ADR-031), EINE
 * Anweisung: welche Aussage-Subjekte haben mindestens einen `aussage_zitat` —
 * - die Hauptform (`name_form.ist_bevorzugt = 1`, jede Aussage über sie, D3),
 * - jede Elternkante zur Person als Kind (jede Aussage an der Kante, D7),
 * - jedes Geburts-/Tod-Ereignis der Person, dessen Existenz-Aussage einen Beleg mit `feld` NULL (ganze
 *   Aussage), `datum` oder `ort` trägt (D6; Nachtrag ADR-031: belegt Datum bzw. Ort des Rückfalls).
 * Eine einzige Anweisung statt drei EXISTS-Unterabfragen; entstanden, als es noch keinen Index auf
 * `aussage(subjekt_typ, subjekt_id)` gab (§31 U-1.34-C2b-aussage-index) — seit Migration 0008 gibt
 * es `idx_aussage_subjekt_praedikat` (subjekt_typ, subjekt_id, praedikat). Welche Ereignisse
 * überhaupt Rückfall sind (Rolle), entscheidet der Kern (`istRueckfallEreignis`); die Karte wird nur
 * für die dort gewählten Ereignisse abgefragt, ein Beleg an einem anderen Ereignis wirkt also nie. */
function kernBelegeLaden(db: Database.Database, personId: string): KernBelege {
  const zeilen = db
    .prepare<
      { readonly personId: string },
      KernBelegZeile
    >(`SELECT DISTINCT a.subjekt_typ AS subjekt_typ, a.subjekt_id AS subjekt_id,
              CASE WHEN a.subjekt_typ = 'ereignis' THEN az.feld ELSE NULL END AS feld
       FROM aussage a
       JOIN aussage_zitat az ON az.aussage_id = a.id
       WHERE (a.subjekt_typ = 'name'
              AND a.subjekt_id IN (SELECT nf.id FROM name_form nf WHERE nf.person_id = @personId AND nf.ist_bevorzugt = 1))
          OR (a.subjekt_typ = 'elternschaft'
              AND a.subjekt_id IN (SELECT el.id FROM elternschaft el WHERE el.kind_id = @personId))
          OR (a.subjekt_typ = 'ereignis' AND a.praedikat = 'existenz' AND (az.feld IS NULL OR az.feld IN ('datum', 'ort'))
              AND a.subjekt_id IN (
                SELECT b.ereignis_id FROM beteiligung b JOIN ereignis e ON e.id = b.ereignis_id
                WHERE b.person_id = @personId AND e.typ IN ('geburt', 'tod')))`,
    )
    .all({ personId })
  const ereignisFelder = new Map<string, Set<string | null>>()
  for (const zeile of zeilen) {
    if (zeile.subjekt_typ !== 'ereignis') continue
    const felder = ereignisFelder.get(zeile.subjekt_id) ?? new Set<string | null>()
    felder.add(zeile.feld)
    ereignisFelder.set(zeile.subjekt_id, felder)
  }
  return {
    hauptformBelegt: zeilen.some((z) => z.subjekt_typ === 'name'),
    belegteKanten: new Set(zeilen.filter((z) => z.subjekt_typ === 'elternschaft').map((z) => z.subjekt_id)),
    ereignisFelder,
  }
}

/** Kernangaben (AP-1.34 PR-D, ADR-031): Auswertung im Kern (`kernangabenAuswerten`), hier nur die
 * Eingabe aus bereits geladenen Teilen plus EINE Nachladung (`kernBelegeLaden`). Platzhalter: `null`
 * ohne Nachladen. „Hat Wert" = `wert_text`/`wert_zahl`/`wert_ref_id`/`datum_wert1` nicht NULL,
 * „belegt" = mindestens ein `aussage_zitat` (D1). */
function kernangabenBauen(
  db: Database.Database,
  kopfZeile: KopfZeile,
  aussagen: readonly AussageZeile[],
  belegeKarte: ReadonlyMap<string, readonly PersonDetailBeleg[]>,
  eltern: readonly ElternZeile[],
  nameVorhanden: boolean,
  lebensereignisse: Lebensereignisse,
): PersonDetailKernangaben | null {
  if (kopfZeile.ist_platzhalter === 1) return null

  const belege = kernBelegeLaden(db, kopfZeile.person_id)
  const aussagenZu = (praedikat: string): readonly KernAussage[] =>
    aussagen
      .filter((a) => a.praedikat === praedikat)
      .map((a) => ({
        hatWert: aussageHatWert({ wertText: a.wert_text, wertZahl: a.wert_zahl, wertRefId: a.wert_ref_id, datumWert1: a.datum_wert1 }),
        belegt: (belegeKarte.get(a.id)?.length ?? 0) > 0,
      }))
  // Orts-Prädikate: ob ein Ort getragen wird, entscheidet der Kern (`traegtOrt`), wie beim Sterbeort.
  const ortAussagenZu = (praedikat: string): readonly KernOrtAussage[] =>
    aussagen
      .filter((a) => a.praedikat === praedikat)
      .map((a) => ({ wertRefId: a.wert_ref_id, wertText: a.wert_text, belegt: (belegeKarte.get(a.id)?.length ?? 0) > 0 }))
  const felderBelegt = (ereignisId: string, feld: 'datum' | 'ort'): boolean => {
    const felder = belege.ereignisFelder.get(ereignisId)
    return felder !== undefined && (felder.has(null) || felder.has(feld))
  }
  const kernEreignisse = (ereignisse: readonly RueckfallEreignis[]): readonly KernEreignis[] =>
    ereignisse.map((e) => ({
      datumVorhanden: ereignisHatDatum({ datumWert1: e.datum_wert1, datumOriginaltext: e.datum_originaltext }),
      ortVorhanden: ereignisHatOrt({ ortId: e.ort_id }),
      datumBelegt: felderBelegt(e.id, 'datum'),
      ortBelegt: felderBelegt(e.id, 'ort'),
    }))

  return kernangabenAuswerten({
    istPlatzhalter: false,
    lebendStatus: kopfZeile.lebend_status === null ? null : LebendStatusEnum.parse(kopfZeile.lebend_status),
    geschlecht: kopfZeile.geschlecht === null ? null : GeschlechtEnum.parse(kopfZeile.geschlecht),
    nameVorhanden,
    hauptformBelegt: belege.hauptformBelegt,
    geburtsdatum: aussagenZu('geburtsdatum'),
    geburtsort: ortAussagenZu('geburtsort'),
    todesdatum: aussagenZu('todesdatum'),
    todesort: ortAussagenZu('todesort'),
    geburtEreignisse: kernEreignisse(lebensereignisse.geburt),
    todEreignisse: kernEreignisse(lebensereignisse.tod),
    eltern: eltern.map((zeile) => ({
      id: zeile.person_id,
      geschlecht: zeile.geschlecht === null ? null : GeschlechtEnum.parse(zeile.geschlecht),
      belegt: belege.belegteKanten.has(zeile.kante_id),
    })),
  })
}

/** Zählbasis „Belege & Medien" (AP-1.30 PR 7a): Anzahl VERSCHIEDENER Zitate an allen Aussagen, die
 * zur Person gehören — EINE Anweisung (kein N+1). Die Subjekte sind genau die Kanten, die dieses
 * Lesemodell schon zeigt, soweit sie der Person gehören:
 * - die Person selbst und jede ihrer Namensformen (Reiter Namen),
 * - jede Elternkante, in der sie KIND ist (ihre Abstammung — wie der Kanten-Beleg der Kernangaben,
 *   D7; die Kante zu einem eigenen Kind ist die Abstammung des Kindes und zählt dort),
 * - jede Partnerschaft, an der sie beteiligt ist (gehört beiden Partnern),
 * - jedes Ereignis, an dem sie beteiligt ist, gleich welche Rolle (wie der Ereignis-Zeitstrahl).
 * `diagnose`/`risikofaktor` stehen bewusst NICHT in der Subjektliste: Gesundheitsbelege gehören zum
 * Gesundheitsreiter (M-08, eigene Sichtbarkeit), nicht zu „Belege & Medien". Ein Zitat, das zugleich
 * eine gezählte Aussage belegt, zählt über diese genau einmal (`COUNT(DISTINCT …)`). Doppelte
 * Subjekte (zwei Beteiligungen am selben Ereignis) fängt ebenfalls das DISTINCT ab. */
function belegeAnzahlLaden(db: Database.Database, personId: string): number {
  const zeile = db
    .prepare<
      { readonly personId: string },
      { readonly anzahl: number }
    >(`WITH subjekt (typ, id) AS (
         SELECT 'person', @personId
         UNION ALL SELECT 'name', nf.id FROM name_form nf WHERE nf.person_id = @personId
         UNION ALL SELECT 'elternschaft', el.id FROM elternschaft el WHERE el.kind_id = @personId
         UNION ALL SELECT 'partnerschaft', pp.partnerschaft_id FROM partnerschaft_person pp WHERE pp.person_id = @personId
         UNION ALL SELECT 'ereignis', b.ereignis_id FROM beteiligung b WHERE b.person_id = @personId
       )
       SELECT COUNT(DISTINCT az.zitat_id) AS anzahl
       FROM subjekt s
       JOIN aussage a ON a.subjekt_typ = s.typ AND a.subjekt_id = s.id
       JOIN aussage_zitat az ON az.aussage_id = a.id`,
    )
    .get({ personId })
  return zeile?.anzahl ?? 0
}

/** `abfrage:person.detail` (55_Architektur.md §5, AP-1.7 PR-A). */
export function personDetail(db: Database.Database, ein: PersonDetailEin): PersonDetailAus {
  if (!datensatzExistiert(db, 'person', ein.personId)) {
    throw new WurzelFehler('NICHT_GEFUNDEN_PERSON')
  }
  const kopfZeile = kopfLaden(db, ein.personId)
  if (kopfZeile === undefined) {
    // Defensiv (CLAUDE.md §4: kein `!`): `person_flach` wird für jede `person`-Zeile durch
    // `abl_person_ai` (docs/schema/0003_abgeleitet.sql) mit angelegt - dieser Zweig sollte
    // unerreichbar sein, solange die abgeleiteten Tabellen konsistent sind.
    throw new WurzelFehler('INTERN_UNERWARTET', `person_flach fehlt für existierende Person "${ein.personId}".`)
  }

  const aussagen = aussagenLaden(db, ein.personId)
  const belegzahlKarte = belegzahlJePraedikatLaden(db, ein.personId)
  const belegeKarte = belegeJeAussageLaden(db, aussagen.map((aussage) => aussage.id))

  // Bugfix `aussageWertAnzeige` (s. Kommentar dort): `wert_ref_id` prädikatgesteuert in zwei
  // getrennten IN-Abfragen auflösen, statt je Aussage einzeln nachzuschlagen.
  const ortsnamenKarte = ortsnamenLaden(db, wertRefIdsFuer(aussagen, true))
  const personennamenKarte = personennamenLaden(db, wertRefIdsFuer(aussagen, false))

  const beziehungsZeilen = beziehungsZeilenLaden(db, ein.personId)
  // Sichtbare Namen von Person und direkten Verwandten in EINEM Ladevorgang aus dem Kern
  // (Vorarbeiten AP-1.30 PR 4a; `person_flach.anzeigename` nur noch für Sortierung/Suche).
  const geschwisterAbgeleitet = geschwisterAbleiten(ein.personId, geschwisterKantenLaden(db, ein.personId))
  const anzeigenamen = anzeigenamenLaden(db, [
    ein.personId,
    ...geschwisterAbgeleitet.map((g) => g.personId),
    ...beziehungsZeilen.eltern.map((z) => z.person_id),
    ...beziehungsZeilen.kinder.map((z) => z.person_id),
    ...beziehungsZeilen.partner.map((z) => z.person_id),
  ])
  const grunddaten = grunddatenBauen(aussagen, belegzahlKarte, belegeKarte, ortsnamenKarte, personennamenKarte)
  const lebensereignisse = lebensereignisseLaden(db, ein.personId)
  const ereignisseZeilen = ereignisseLaden(db, ein.personId)
  const lebensdaten = lebensdatenBauen(db, aussagen, lebensereignisse, ortsnamenKarte)
  const sterbeort = sterbeortAusLebensdaten(lebensdaten)
  const { namen, nameVorhanden } = namenLaden(db, ein.personId)
  const warnungen = warnungenBauen(db, ein.personId)
  const elternJeKind = elternJeKindLaden(db, ein.personId)
  const verwandtschaft = verwandtschaftBauen(db, ein.personId, beziehungsZeilen, elternJeKind, geschwisterAbgeleitet, anzeigenamen)

  return {
    kopf: {
      person_id: kopfZeile.person_id,
      anzeigename: anzeigenamen.get(kopfZeile.person_id) ?? '',
      konfidenz_min: kopfZeile.konfidenz_min,
      ist_platzhalter: kopfZeile.ist_platzhalter === 1,
      privat: kopfZeile.privat === 1,
      geschlecht: kopfZeile.geschlecht === null ? null : GeschlechtEnum.parse(kopfZeile.geschlecht),
      platzhalter_grund: kopfZeile.platzhalter_grund === null ? null : PlatzhalterGrundEnum.parse(kopfZeile.platzhalter_grund),
      kennung: KennungSchema.parse(kopfZeile.kennung),
      lebend_status: kopfZeile.lebend_status === null ? null : LebendStatusEnum.parse(kopfZeile.lebend_status),
    },
    namen,
    grunddaten,
    ereignisse: ereignisseSortierenUndWandeln(ereignisseZeilen, existenzKonfidenzLaden(db, [...new Set(ereignisseZeilen.map((zeile) => zeile.ereignis_id))])),
    beziehungen: beziehungenBauen(beziehungsZeilen, anzeigenamen),
    geschwister: verwandtschaft.geschwister,
    partnerschaften: verwandtschaft.partnerschaften,
    kinder_ohne_partnerschaft: verwandtschaft.kinderOhnePartnerschaft,
    gesundheit: [...diagnosenLaden(db, ein.personId), ...risikofaktorenLaden(db, ein.personId)],
    notiz: kopfZeile.notiz,
    sterbeort,
    lebensdaten,
    ereignis_existenz: ereignisExistenzLaden(db, lebensdaten),
    warnungen,
    offene_punkte: offenePunkteBauen(kopfZeile, beziehungsZeilen, elternJeKind, () => hatTitelbild(db, kopfZeile.person_id), grunddaten, sterbeort, warnungen),
    kernangaben: kernangabenBauen(db, kopfZeile, aussagen, belegeKarte, beziehungsZeilen.eltern, nameVorhanden, lebensereignisse),
    belege_anzahl: belegeAnzahlLaden(db, ein.personId),
    herkunft_datensatz: herkunftLaden(db, ein.personId),
    erstellt_am: kopfZeile.erstellt_am,
    entfernen_art: entfernenArt(kantenZaehlen(db, ein.personId)),
  }
}
