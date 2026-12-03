// AP-1.7 PR-A (Profilseite, lesend): Nutzlast- und Ergebnistypen von `abfrage:person.detail`
// (55_Architektur.md §5). Reine Zod-Schemata + abgeleitete `readonly`-Typen, kein Node/Electron/
// SQL — `src/shared` bleibt Electron-/SQL-frei (CLAUDE.md §2).
//
// Freigegebene Entscheidungen (nicht neu aufmachen, s. Auftrag AP-1.7 PR-A):
// - Belegzahl je Grunddaten-Feld = COUNT über ALLE `aussage_zitat` aller Aussagen dieses
//   Prädikats (nicht je einzelner Aussage).
// - Der Konfidenz-Wert im Kopf ist `person_flach.konfidenz_min` (0003_abgeleitet.sql) — wird hier
//   gelesen, nicht neu berechnet.
// - Beziehungen zeigen ausschließlich direkte Kanten (Eltern/Kinder/Partner). Geschwister sind
//   bewusst NICHT Teil dieser Liste (kein `elternschaft`-Zwischenschritt über einen gemeinsamen
//   Elternteil).
// - Grunddaten = `aussage`-Prädikate (mit Konfidenz je Aussage); der Ereignis-Zeitstrahl liest
//   ausschließlich `ereignis`/`beteiligung` — ein Ereignistyp wie `tod` erscheint NUR im
//   Zeitstrahl, ein Prädikat wie `todesdatum` NUR in den Grunddaten (keine Dopplung).
//
// Designentscheidung dieser Datei (kein Modell-/Scope-Widerspruch, nur eine Formfrage, die der
// Auftrag offen ließ): Ein `PersonDetailAussage`-Eintrag trägt `wert`/`konfidenz`/`ist_bevorzugt`/
// `begruendung` (das sind Spalten von `aussage` selbst) UND eine verschachtelte `belege`-Liste
// (Quelle+Zitat je `aussage_zitat`-Zeile) — `begruendung`/`ist_bevorzugt` stehen NICHT auf jedem
// einzelnen Beleg, weil sie in `docs/schema/0002_kern.sql` Spalten von `aussage` sind, nicht von
// `zitat`/`aussage_zitat`. Eine Aussage mit zwei Zitaten hätte sonst dieselbe Begründung zweimal.
import { z } from 'zod'
import type { EntfernenArt } from '../../core/person/entfernen'
import { KERNANGABE_IDS, KERNANGABE_ZUSTAENDE } from '../../core/person/kernangaben'
import { LEBENSDATUM_ANGABEN, LEBENSDATUM_HERKUNFT } from '../../core/person/lebensdaten'
import { STERBEORT_HERKUNFT } from '../../core/person/sterbeort'
import { EDITOR_FELDER, OFFENE_PUNKTE_REGEL_IDS, OFFENE_PUNKTE_SCHLUESSEL } from '../../core/person/offene-punkte'
import { REITER, type ReiterId } from '../../core/person/reiter'
import { stationenAnzahl } from '../../core/person/stationen'
import type { ReiterZaehlerEingabe } from '../../core/person/reiter-zaehler'
import type { FeldwarnungFeld } from '../../core/plausibilitaet/feldwarnungen'
import type { BestandHinweisCode } from '../../core/plausibilitaet/regeln'
import { BeteiligungRolleEnum } from './beteiligung'
import { ElternschaftTypEnum } from './elternschaft'
import { EreignisTypEnum } from './ereignis'
import { NameFormReihenfolgeEnum, NameFormRolleEnum, NamePartArtEnum, NameTypEnum, SchriftEnum, UmschriftNormEnum } from './name'
import { PartnerschaftTypEnum } from './partnerschaft'
import { GeschlechtEnum, LebendStatusEnum, PlatzhalterGrundEnum } from './person'
import type { PersonListeDatumsgruppe } from './person-liste'
import { QuelleTypEnum, UnmittelbarkeitEnum } from './quelle'
import type { Textanker } from './befehle'

/** Nutzlast von `abfrage:person.detail`. */
export interface PersonDetailEin {
  readonly personId: string
}

export const personDetailEinSchema: z.ZodType<PersonDetailEin> = z.object({
  personId: z.string(),
})

/** Kopf der Profilseite — Anzeigename aus dem Kern (`anzeigenameFuer`, Vorarbeiten AP-1.30 PR 4a),
 * Konfidenz aus `person_flach`, Platzhalter-/
 * Privat-Status aus `person` (docs/schema/0002_kern.sql, 0003_abgeleitet.sql).
 *
 * `geschlecht`/`platzhalter_grund` (AP-1.14a): bislang nur für die ANZEIGE gebraucht — jetzt zum
 * Vorbefüllen der Kernfelder-Schreibmaske (`befehl:person.feldSetzen`) ergänzt. Read-only wie jede
 * andere Spalte hier; kein neuer Schreibweg (CLAUDE.md §2). */
export interface PersonDetailKopf {
  readonly person_id: string
  readonly anzeigename: string
  readonly konfidenz_min: number | null
  readonly ist_platzhalter: boolean
  readonly privat: boolean
  readonly geschlecht: z.infer<typeof GeschlechtEnum> | null
  readonly platzhalter_grund: z.infer<typeof PlatzhalterGrundEnum> | null
  /** `person.kennung` (AP-1.34 PR-C1b, §31 U-1.34-E1/E10): die ROHE Zahl ≥ 1; NULL möglich (E13,
   * Undo eines Journaleintrags von vor 0007). Anzeige „P-0142"/„–" nur über `kennungAnzeige`
   * (src/core/person/kennung.ts) — kein Text hier, keine Kennung in `person_flach`/Suche (E9). */
  readonly kennung: number | null
  /** `person.lebend_status` (AP-1.34 PR-C2a) — `null` = nicht erfasst. Read-only wie `geschlecht`. */
  readonly lebend_status: z.infer<typeof LebendStatusEnum> | null
}

/** Eine `name`-Zeile dieser Person (AP-1.14a, Kernfelder-Schreibmaske) — read-only Spiegel der
 * `name`-Tabelle (docs/schema/0002_kern.sql §2.2), NUR die Spalten, die die Kernfelder-Maske
 * bearbeitet (`befehl:name.anlegen`/`.aendern`). Kein `konfidenz`/`beleg`-Slot (ADR-026: Name
 * trägt keine Aussage).
 *
 * AP-1.30 PR 2a (Bugfix Namens-Rundreise): `befehl:name.aendern` ersetzt die GANZE Form — darum trägt
 * dieses Lesemodell JEDES Feld, das der Befehl annimmt (außer `ist_bevorzugt`, das der Befehl bewusst
 * ignoriert, AP-1.33), auch wenn die Maske es nicht anzeigt; die Profil-Logik reicht es unverändert
 * zurück. `rufname_index` ist die Position des markierten Vornamens (Rekonstruktion), `original_text`
 * der gespeicherte Anzeigetext (automatisch montiert oder wortgetreu). Geprüft durch
 * `test/einheit/profil-name-rundreise.test.ts` über die Schlüssel von `nameAendernEinSchema`.
 *
 * AP-1.30 PR 9c (docs/80 §33 V-130-9c, E4): `ist_bevorzugt` steht NUR lesend hier — der Reiter
 * „Person" bearbeitet den Hauptnamen und erkennt ihn daran, nicht an der Position in der Liste.
 * `name.aendern` nimmt es weiter nicht an (Wechsel über `befehl:hauptname.wechseln`). */
export interface PersonDetailName {
  readonly id: string
  /** `name_form.ist_bevorzugt` — genau eine Form je Person mit Namen (Invariante „genau ein Hauptname"). */
  readonly ist_bevorzugt: boolean
  readonly typ: z.infer<typeof NameTypEnum>
  readonly schrift: z.infer<typeof SchriftEnum> | null
  readonly vornamen: string | null
  readonly nachname: string | null
  readonly praefix: string | null
  readonly titel_vor: string | null
  readonly zusatz_nach: string | null
  /** AP-1.30 PR 3 (V-3-flache-bruecke-vatersname): rekonstruiert aus `name_part(art = 'vatersname')`.
   * Die Maske zeigt ihn (noch) nicht — die Profil-Logik reicht ihn zurück, sonst entfernte der „ersetzt
   * alles"-Befehl ihn. */
  readonly vatersname: string | null
  readonly rufname_text: string | null
  readonly rufname_index: number | null
  readonly umschrift_von: string | null
  readonly umschrift_norm: z.infer<typeof UmschriftNormEnum> | null
  readonly sprache: string | null
  readonly gueltig_von: number | null
  readonly gueltig_bis: number | null
  readonly original_text: string | null
  /** AP-1.30 PR 10-4 (docs/80 §33 V-130-10-4): die übrigen Kopf-Felder von `name_form`, NUR LESEND —
   * Vorbereitung für den Reiter „Namen" (PR 11), der sie über `befehl:namensform.aendern` bearbeitet.
   * `rolle` ist die gespeicherte Spalte (`null` = Umschrift, 0006 ohne 'transliteriert'); `typ` oben
   * bleibt die abgeleitete flache Sicht für die bestehenden Leser. */
  readonly rolle: z.infer<typeof NameFormRolleEnum> | null
  readonly rollen_notiz: string | null
  readonly reihenfolge: z.infer<typeof NameFormReihenfolgeEnum> | null
  readonly konfidenz: number | null
  readonly sortier_index: number | null
  /** Die Bestandteile der Form (`name_part`), sortiert nach Art (`NAME_PART_ART_REIHENFOLGE`,
   * src/core/name/zerlegung.ts), dann `sortier_index`, dann `id`. Leer bei einer Form ohne Teile. */
  readonly teile: readonly PersonDetailNamensteil[]
}

/** Ein Bestandteil einer Namensform — read-only Spiegel einer `name_part`-Zeile (docs/schema/
 * 0006_namensformen.sql), AP-1.30 PR 10-4. Schlüssel `id` für die granularen `befehl:namensteil.*`. */
export interface PersonDetailNamensteil {
  readonly id: string
  readonly art: z.infer<typeof NamePartArtEnum>
  readonly wert: string
  readonly ist_rufname: boolean
  readonly sortier_index: number
  readonly feminine_variante: string | null
}

/** Stufe 1 eines Belegs (S-08): die Quelle selbst — `docs/schema/0002_kern.sql` §2.7/§2.15.
 * `archiv_name` kommt über `quelle.archiv_id` → `archiv.name` (LEFT JOIN, kann fehlen).
 * `unmittelbarkeit` ist nur bei `typ === 'muendlich'` sinnvoll befüllt (§2.15), bei jedem anderen
 * Typ `null` — die Anzeige entscheidet selbst, ob sie das Feld zeigt.
 *
 * `id` (AP-1.17 PR-C1, docs/80_Offene_Fragen.md §29): ergänzt, damit der Belegapparat einen
 * „Quelle bearbeiten"-Link zur passenden `abfrage:quelle.detail`/Pflege-Ansicht setzen kann — ohne
 * sie wäre eine bereits belegte Quelle aus dem Profil heraus nicht erreichbar gewesen. */
export interface PersonDetailBelegQuelle {
  readonly id: string
  readonly typ: z.infer<typeof QuelleTypEnum>
  readonly titel: string | null
  readonly archiv_name: string | null
  readonly signatur: string | null
  readonly unmittelbarkeit: z.infer<typeof UnmittelbarkeitEnum> | null
}

/** Stufe 2 eines Belegs (S-08): das konkrete Zitat innerhalb der Quelle — `docs/schema/
 * 0002_kern.sql` §2.7 (`zitat`). */
export interface PersonDetailBelegZitat {
  readonly seite: string | null
  readonly eintragsnummer: string | null
  readonly zugriffsdatum_wert1: string | null
  readonly digitalisat_url: string | null
}

/** Ein einzelner Beleg einer Aussage — eine `aussage_zitat`-Zeile, aufgelöst über
 * `zitat`/`quelle`/`archiv`. DREISTUFIG (S-08, U-1.7-belegliste-zweistufig, AP-1.10 PR-B):
 * Quelle → Zitat → Transkript (Stufe 3, `zitat.transkript`, hier auf oberster Ebene, weil er der
 * am häufigsten gezeigte Teil ist, nicht in `zitat` verschachtelt). */
export interface PersonDetailBeleg {
  /** `aussage_zitat.zitat_id` (AP-1.34 PR-C1b, F3) — Schlüssel für `befehl:aussage_zitat.aendern`. */
  readonly zitat_id: string
  readonly quelle: PersonDetailBelegQuelle
  readonly zitat: PersonDetailBelegZitat
  readonly transkript: string | null
  /** `aussage_zitat.feld` (AP-1.34 PR-C1b, F1/F3): das belegte Attribut des Subjekts, NULL = ganze
   * Aussage. Bewusst `string`, nicht `BelegFeld`: ein Wert außerhalb der heutigen Wertliste (Altbestand,
   * künftige Version, kein DB-CHECK, E3) wird unverändert durchgereicht statt die Abfrage abzubrechen
   * oder still auf NULL zu fallen — die Anzeige prüft ihn mit `BelegFeldEnum.safeParse`. */
  readonly feld: string | null
  /** Ausschnitt [von, bis) des Transkripts in UTF-16-Codeeinheiten (B-01, §31 U-1.34-R2) oder NULL. */
  readonly textanker: Textanker | null
}

/** Die gespeicherte Datumsgruppe einer Aussage (`datum_*`, docs/schema/0002_kern.sql §2.7) — roh,
 * Spalte für Spalte, auch in Altbestands-Formen (Zweitkalender, Doppeljahr, Sortierwerte, die
 * `datumSpalten` so nicht erzeugte). `string` statt der Enum-Typen: die Werte kommen aus der Zeile,
 * nicht aus einer Eingabe; wer daraus einen Vertrags-`Datumswert` baut, prüft ihn mit Zod. */
export interface PersonDetailAussageDatum {
  readonly kalender: string | null
  readonly modifikator: string | null
  readonly praezision: string | null
  readonly wert1: string | null
  readonly wert2: string | null
  readonly originaltext: string | null
  readonly sort_von: number | null
  readonly sort_bis: number | null
  readonly zweitkalender: string | null
  readonly zweitwert: string | null
  readonly doppeljahr: string | null
}

/** Eine einzelne `aussage`-Zeile eines Grunddaten-Felds, mit ihren Belegen.
 *
 * AP-1.30 PR 9a (Rundreise, gleiche Fehlerklasse wie V-130-2a): `befehl:aussage.aendern` ersetzt alle
 * Werte der Zeile — darum trägt dieses Lesemodell JEDES Feld, das der Befehl annimmt (Rohwerte
 * `wert_text`/`wert_zahl`/`wert_ref_id`, die Datumsgruppe, `unsicherheit`, `gueltig_von`/`bis`), neben
 * dem Anzeigewert `wert`. Die Abbildung zurück in den Befehl steht in
 * `src/renderer/ansichten/profil/profil-aussage-logik.ts`; geprüft durch
 * `test/einheit/profil-aussage-rundreise.test.ts` über die Schlüssel von `aussageAendernEinSchema`.
 * `datum` ist `null`, wenn keine Spalte der Gruppe gesetzt ist. */
export interface PersonDetailAussage {
  readonly aussage_id: string
  readonly wert: string | null
  readonly wert_text: string | null
  readonly wert_zahl: number | null
  readonly wert_ref_id: string | null
  readonly datum: PersonDetailAussageDatum | null
  /** Konfidenz der Aussage; `null` = keine Angabe (nicht „unsicher", nicht 0). */
  readonly konfidenz: number | null
  readonly ist_bevorzugt: boolean
  readonly begruendung: string | null
  readonly unsicherheit: string | null
  readonly gueltig_von: number | null
  readonly gueltig_bis: number | null
  readonly belege: readonly PersonDetailBeleg[]
}

/** Ein Grunddaten-Feld — alle `aussage`-Zeilen EINES `praedikat`s für diese Person, plus die daraus
 * abgeleitete Belegzahl (Entscheidung: Summe über ALLE Aussagen dieses Prädikats) und ZWEI
 * getrennte E21-Zeichen (hueter-Auflage 1, PR #65):
 * - `hat_widerspruch` — UNAUFGELÖSTER Konflikt (mind. zwei unterscheidbare Werte UND keiner
 *   bevorzugt). Spiegelt den Trigger `abl_aussage_ai` (`docs/schema/0003_abgeleitet.sql`,
 *   `src/core/aussage/widerspruch.ts`).
 * - `hatKonkurrierende` — es EXISTIEREN mindestens zwei unterscheidbare Werte, UNABHÄNGIG davon,
 *   ob einer bevorzugt ist. Bleibt also `true`, auch wenn `hat_widerspruch` durch eine
 *   Bevorzugung bereits auf `false` gefallen ist (der `wert`/`konfidenz`-Anzeigewert oben kollabiert
 *   das Wert-Tupel auf die bevorzugte bzw. erste Aussage — dieses Feld macht die dahinterliegende
 *   Konkurrenz trotzdem sichtbar).
 */
export interface PersonDetailGrunddatenFeld {
  readonly praedikat: string
  readonly wert: string | null
  readonly konfidenz: number | null
  readonly belegzahl: number
  readonly hat_widerspruch: boolean
  readonly hatKonkurrierende: boolean
  readonly aussagen: readonly PersonDetailAussage[]
}

/** Ein Eintrag im Ereignis-Zeitstrahl — eine `ereignis`-Zeile, an der diese Person über
 * `beteiligung` teilnimmt. Chronologisch nach `datum_sort_von` sortiert, unbekannte Daten zuletzt
 * (analog `vergleicheZahlNullsLetzten` in `src/main/abfragen/person-liste.ts`). `beteiligung_id`
 * (AP-1.15 PR-A) ist die `beteiligung.id`-Zeile GENAU dieser Person an GENAU diesem Ereignis —
 * `befehl:beteiligung.loeschen` braucht sie, um NUR die Teilnahme dieser Person zu entfernen,
 * nicht das Ereignis selbst (das mit weiteren Beteiligten bestehen bleibt). */
export interface PersonDetailEreignis {
  readonly ereignis_id: string
  readonly beteiligung_id: string
  readonly typ: z.infer<typeof EreignisTypEnum>
  readonly rolle: z.infer<typeof BeteiligungRolleEnum>
  readonly datum_wert1: string | null
  readonly datum_sort_von: number | null
  /** Die rohe Datumsgruppe des Ereignisses (AP-1.30 PR 13b, §33 V-130-13-vertrag) — dieselbe Form wie
   * bei Aussagen; `null`, wenn keine Spalte gesetzt ist. `datum_wert1`/`datum_sort_von` bleiben (Lesesicht). */
  readonly datum: PersonDetailAussageDatum | null
  /** Konfidenz der Existenz-Aussage des Ereignisses mit kleinster `id` (dieselbe Auswahl wie
   * `ereignis_existenz`) (PR 13b). `null` heißt „keine Angabe": entweder gibt es keine Existenz-Aussage, oder ihre
   * Konfidenz ist nicht gesetzt. `null` ist NICHT „unsicher" und nicht 0 — der Reiter „Leben" zeigt dann keinen
   * Sicherheitspunkt (§33 U-130-13-sammel-2 (d)). */
  readonly konfidenz: number | null
  readonly ort_name: string | null
  readonly beschreibung: string | null
}

export const PersonDetailBeziehungRichtungEnum = z.enum(['elternteil', 'kind', 'partner'])

/** Ein direkter Beziehungs-Eintrag (nur Eltern/Kinder/Partner, KEINE Geschwister, s. Kopfkommentar).
 * `kantentyp` ist `elternschaft.typ` (biologisch/adoptiv/stief/…) bei `richtung`
 * `'elternteil'`/`'kind'`, `partnerschaft.typ` bei `'partner'`.
 *
 * `ist_platzhalter` (U-1.7-beziehung-platzhalter, A-17, AP-1.10 PR-B): das ECHTE
 * `person.ist_platzhalter`-Flag der VERWANDTEN Person (JOIN, `docs/80_Offene_Fragen.md` §19) —
 * NICHT über einen leeren `anzeigename` erraten. Ein leerer `anzeigename` allein sagt nur „kein
 * bevorzugter Name gepflegt" (`abl_person_ai`, `docs/schema/0003_abgeleitet.sql`) und trifft auch
 * auf echte, noch namenlose Personen zu — die zweite, praktisch häufigere Fehlrichtung, die dieses
 * Feld behebt. */
export interface PersonDetailBeziehung {
  readonly person_id: string
  readonly anzeigename: string
  readonly richtung: z.infer<typeof PersonDetailBeziehungRichtungEnum>
  readonly kantentyp: z.infer<typeof ElternschaftTypEnum> | z.infer<typeof PartnerschaftTypEnum>
  readonly ist_platzhalter: boolean
  /** AP-1.30 PR 12b: ID der Kante — `elternschaft.id` bei `elternteil`/`kind`, `partnerschaft.id` bei `partner`. */
  readonly kante_id: string
  /** `elternschaft.notiz` bzw. `partnerschaft.notiz`; `null` = keine. */
  readonly kante_notiz: string | null
  /** `person.geschlecht` der VERWANDTEN Person; `null` = nicht erfasst. */
  readonly geschlecht: z.infer<typeof GeschlechtEnum> | null
}

export const PersonDetailGeschwisterArtEnum = z.enum(['voll', 'halb', 'offen', 'sozial'])

/** Abgeleitetes Geschwister (AP-1.30 PR 12b, §33 V-130-12-geschwister-regel): keine gespeicherte Kante,
 * darum nicht in `beziehungen` (Zähler, Lesesicht bleiben unberührt). `gemeinsame_eltern_ids` sind die
 * gemeinsamen stiftenden Eltern (bei `sozial` leer), aufsteigend sortiert. */
export interface PersonDetailGeschwister {
  readonly person_id: string
  readonly anzeigename: string
  readonly ist_platzhalter: boolean
  readonly geschlecht: z.infer<typeof GeschlechtEnum> | null
  readonly art: z.infer<typeof PersonDetailGeschwisterArtEnum>
  readonly gemeinsame_eltern_ids: readonly string[]
}

/** Partnerschaft der Person (AP-1.30 PR 12b). `partner_ids` ohne die Person selbst — leer, wenn sie
 * allein beteiligt ist (§33 V-130-12-einzelpartnerschaft). `kind_ids`: Kinder der Person, die über
 * einen anderen Elternteil dieser Partnerschaft zugeordnet sind (abgeleitet, §33 V-130-12-kinder-zuordnung). */
export interface PersonDetailPartnerschaft {
  readonly id: string
  readonly typ: z.infer<typeof PartnerschaftTypEnum>
  readonly partner_ids: readonly string[]
  readonly kind_ids: readonly string[]
}

export const PersonDetailGesundheitArtEnum = z.enum(['diagnose', 'risikofaktor'])

/** Ein Gesundheitseintrag (`diagnose` ODER `risikofaktor`, docs/schema/0002_kern.sql §2.12) — M-08
 * gilt für JEDEN Export (GEDCOM, Lesemodus für Verwandte), NICHT für diese lesende Profil-Abfrage
 * innerhalb der eigenen App; die Ausschlussregel gehört in den jeweiligen Exportcode. */
export interface PersonDetailGesundheitseintrag {
  readonly id: string
  readonly art: z.infer<typeof PersonDetailGesundheitArtEnum>
  readonly bezeichnung: string | null
  readonly status: string | null
  readonly konfidenz: number | null
  readonly notiz: string | null
}

/** Herkunft des Sterbeorts (AP-1.34 PR-C2a, §31 U-1.34-E5): die Aussage `todesort` ist führend,
 * sonst der Ort des Tod-Ereignisses (Rolle `verstorbener`). Auflösung im Kern
 * (`src/core/person/sterbeort.ts`). */
export const SterbeortHerkunftEnum = z.enum(STERBEORT_HERKUNFT)

/** Sterbeort der Person. `ort_id`/`ort_name` sind `null`, wenn die führende Aussage nur einen
 * freien Text trägt (dann steht der Text im Grunddatenfeld `todesort`) bzw. der Ort keinen Namen
 * hat. `aussage_id` nur bei `herkunft = 'aussage'`. */
export interface PersonDetailSterbeort {
  readonly herkunft: z.infer<typeof SterbeortHerkunftEnum>
  readonly ort_id: string | null
  readonly ort_name: string | null
  readonly aussage_id: string | null
}

/** Lebensdaten-Angaben (AP-1.30 PR 1, V-D9-anzeige) aus der Kern-Konstante — eine Quelle der Werte. */
export const LebensdatumAngabeEnum = z.enum(LEBENSDATUM_ANGABEN)

/** Herkunft eines Lebensdatums: die führende Aussage oder das Rückfall-Ereignis (D9). */
export const LebensdatumHerkunftEnum = z.enum(LEBENSDATUM_HERKUNFT)

/** Ein Lebensdatum (AP-1.30 PR 1, V-D9-anzeige, docs/80 §32): woher Geburts-/Todesdatum bzw.
 * Geburts-/Sterbeort kommen — aufgelöst NUR in `lebensdatumAufloesen` (src/core/person/lebensdaten.ts,
 * „die Aussage führt, sonst das Ereignis"), dieselbe Regel wie `kernangaben` und `sterbeort`.
 * - `herkunft = null`: weder Aussage noch Rückfall-Ereignis trägt einen Wert; alle Felder `null`.
 * - `herkunft = 'aussage'`: `aussage_id` gesetzt; der Wert selbst steht im Grunddatenfeld des
 *   Prädikats. Bei Orts-Angaben `ort_id` = Ortsverweis der Aussage (`null` bei freiem Text).
 * - `herkunft = 'ereignis'`: `ereignis_id` gesetzt. Datums-Angaben: `datum` = Datumsgruppe des
 *   Ereignisses (`null`, wenn sie nicht vollständig ist, z. B. nur ein Originaltext im Altbestand),
 *   `datum_originaltext` = `ereignis.datum_originaltext`. Orts-Angaben: `ort_id`/`ort_name`.
 * `ort_name` = bevorzugter Ortsname, `null` ohne Namen. */
export interface PersonDetailLebensdatum {
  readonly angabe: z.infer<typeof LebensdatumAngabeEnum>
  readonly herkunft: z.infer<typeof LebensdatumHerkunftEnum> | null
  readonly aussage_id: string | null
  readonly ereignis_id: string | null
  readonly datum: PersonListeDatumsgruppe | null
  readonly datum_originaltext: string | null
  readonly ort_id: string | null
  readonly ort_name: string | null
}

/** Die Existenz-Aussage eines Ereignisses, aus dem ein Lebensdatum kommt (AP-1.30 PR 9d-2, docs/80 §33
 * V-130-9d2, ADR-026): Ziel von „Beleg verknüpfen" an einem Ereigniswert. NUR lesend — dieselbe
 * `aussage_zitat`-Tabelle, derselbe Befehl `aussage_zitat.anlegen`, `feld` = `datum`/`ort` bzw. NULL.
 * - Ein Eintrag je Ereignis, das in `lebensdaten` als Herkunft (`herkunft = 'ereignis'`) steht und
 *   eine Existenz-Aussage hat; ohne Existenz-Aussage kein Eintrag.
 * - Hat ein Ereignis mehrere Existenz-Aussagen (Altbestand), gilt die mit kleinster `id` (UUID v7 =
 *   älteste; `ereignis.anlegen` und der Import schreiben genau eine).
 * - `belege` = ALLE Verknüpfungen dieser Aussage mit ihrem `feld`, auch `beschreibung` oder ein
 *   unbekannter Wert — welche davon ein Datum bzw. einen Ort belegen (`feld` NULL oder gleich), prüft
 *   die Anzeige, dieselbe Regel wie die Kernangaben (`kernBelegeLaden`). */
export interface PersonDetailEreignisExistenz {
  readonly ereignis_id: string
  readonly aussage_id: string
  readonly belege: readonly PersonDetailBeleg[]
}

/** Eine Feldwarnung (AP-1.34 PR-C2b, F-07, docs/80_Offene_Fragen.md §31 U-1.34-C2-O1): ein
 * Bestandshinweis aus AP-1.8 an DIESER Person, mit Sprungziel (Entwicklungsvorgaben §3.1 Reiter,
 * §5.5 `tab`/`field`). Zuordnung im Kern (`feldZielFuer`, `src/core/plausibilitaet/feldwarnungen.ts`),
 * kein eigener Text — der Renderer leitet ihn aus `code` ab. Blockiert nie (Vorgaben §1). */
export interface PersonDetailWarnung {
  readonly code: BestandHinweisCode
  readonly reiter: ReiterId
  readonly feld: FeldwarnungFeld
}

/** Offene Punkte (AP-1.34 PR-C2c, Vorgaben §5.5, §31 U-1.34-C2-O2…O5): Enums aus den
 * Kern-Konstanten (`src/core/person/offene-punkte.ts`, `reiter.ts`) — eine Quelle der Werte. */
export const OffenePunkteRegelIdEnum = z.enum(OFFENE_PUNKTE_REGEL_IDS)
export const EditorReiterEnum = z.enum(REITER)
export const EditorFeldEnum = z.enum(EDITOR_FELDER)
export const OffenerPunktSchluesselEnum = z.enum(OFFENE_PUNKTE_SCHLUESSEL)

/** Ein offener Punkt (AP-1.34 PR-C2c): Regel, Sprungziel (Vorgaben §5.5 `tab`/`field`) und
 * Meldungsschlüssel (`profil.json`, `offener_punkt_*`). `bezug_id` = betroffener Datensatz (bei
 * `kind_ohne_partnerschaft` das Kind), sonst `null`. Kein Text — der Renderer übersetzt den Schlüssel. */
export interface PersonDetailOffenerPunkt {
  readonly regel_id: z.infer<typeof OffenePunkteRegelIdEnum>
  readonly reiter: z.infer<typeof EditorReiterEnum>
  readonly feld: z.infer<typeof EditorFeldEnum>
  readonly meldungsschluessel: z.infer<typeof OffenerPunktSchluesselEnum>
  readonly bezug_id: string | null
}

/** Kernangaben-Ids (AP-1.34 PR-D, ADR-031) aus der Kern-Konstante — eine Quelle der Werte. */
export const KernangabeIdEnum = z.enum(KERNANGABE_IDS)

/** Zustände je Kernangabe (Nachtrag ADR-031, 25.09.2026) aus der Kern-Konstante. */
export const KernangabeZustandEnum = z.enum(KERNANGABE_ZUSTAENDE)

/** Eine Zeile der Aufschlüsselung: `belegt` (erfüllt mit Beleg), `vorhanden` (erfüllt ohne Beleg —
 * Geschlecht, Name, Ereignis-Rückfall), `unbelegt` (Wert ohne Beleg, zählt nicht), `fehlt`. */
export interface PersonDetailKernangabeEintrag {
  readonly id: z.infer<typeof KernangabeIdEnum>
  readonly zustand: z.infer<typeof KernangabeZustandEnum>
}

/** Vollständigkeitsgrad (AP-1.34 PR-D, ADR-031, Vorgaben §3.1 „68 % der Kernangaben belegt"):
 * berechnet NUR in `kernangabenAuswerten` (src/core/person/kernangaben.ts), nichts gespeichert.
 * `fehlend` ist eine Multimenge in fester Reihenfolge (`elternteil` kann zweimal vorkommen),
 * `fehlend.length === anwendbar - erfuellt`. Kein Text — der Renderer übersetzt die Ids. */
export interface PersonDetailKernangaben {
  readonly erfuellt: number
  readonly anwendbar: number
  readonly prozent: number
  readonly fehlend: readonly z.infer<typeof KernangabeIdEnum>[]
  /** Nachtrag ADR-031: eine Zeile je anwendbarer Angabe, gleiche Reihenfolge wie `fehlend`;
   * `fehlend` = die Ids mit `unbelegt`/`fehlt`. */
  readonly aufschluesselung: readonly PersonDetailKernangabeEintrag[]
}

/** Antwort von `abfrage:person.detail`.
 *
 * `namen` (AP-1.14a): read-only Ergänzung für die Kernfelder-Schreibmaske (§2 Auftrag „prüfe, ob
 * `abfrage:person.detail` die Namensliste liefert" — sie tat es vorher nicht; ergänzt hier statt
 * eines zweiten Abfragekanals, weil die Profilseite ohnehin schon EINEN vollständigen
 * Personen-Datensatz lädt). */
export interface PersonDetailAus {
  readonly kopf: PersonDetailKopf
  readonly namen: readonly PersonDetailName[]
  readonly grunddaten: readonly PersonDetailGrunddatenFeld[]
  readonly ereignisse: readonly PersonDetailEreignis[]
  readonly beziehungen: readonly PersonDetailBeziehung[]
  /** AP-1.30 PR 12b: abgeleitete Geschwister (voll, halb, offen, sozial). */
  readonly geschwister: readonly PersonDetailGeschwister[]
  /** AP-1.30 PR 12b: Partnerschaften, sortiert nach `reihenfolge`, `beginn_sort_von`, `id` (NULL zuletzt). */
  readonly partnerschaften: readonly PersonDetailPartnerschaft[]
  /** AP-1.30 PR 12b: Kinder ohne passende Partnerschaft, auch Platzhalterkinder (Anzeige). */
  readonly kinder_ohne_partnerschaft: readonly string[]
  readonly gesundheit: readonly PersonDetailGesundheitseintrag[]
  readonly notiz: string | null
  /** AP-1.34 PR-C2a: `null` = weder Aussage `todesort` noch Tod-Ereignis mit Ort. Seit AP-1.30 PR 1
   * aus `lebensdaten` (Angabe `todesort`) abgebildet, keine eigene Auflösung. */
  readonly sterbeort: PersonDetailSterbeort | null
  /** AP-1.30 PR 1 (V-D9-anzeige): immer vier Einträge in `LEBENSDATUM_ANGABEN`-Reihenfolge. */
  readonly lebensdaten: readonly PersonDetailLebensdatum[]
  /** AP-1.30 PR 9d-2: Existenz-Aussagen der Ereignisse, aus denen `lebensdaten` Werte beziehen, mit
   * ihren Belegen — höchstens ein Eintrag je Ereignis, nach `ereignis_id` sortiert. Bewusst NICHT in
   * `PersonDetailLebensdatum`: dessen Form ist fest gepinnt (Invariante Kernangaben-Konsistenz). */
  readonly ereignis_existenz: readonly PersonDetailEreignisExistenz[]
  /** AP-1.34 PR-C2b: Feldwarnungen dieser Person, geordnet nach der Regelreihenfolge
   * (`BESTAND_HINWEIS_CODES`); Mehrfachfunde bleiben erhalten. Leer für Platzhalter (A-17). */
  readonly warnungen: readonly PersonDetailWarnung[]
  /** AP-1.34 PR-C2c: offene Punkte in Regelreihenfolge (`OFFENE_PUNKTE_REGELN`), nur aktive Regeln.
   * Leer für Platzhalter (§31 U-1.34-C2-O4). */
  readonly offene_punkte: readonly PersonDetailOffenerPunkt[]
  /** AP-1.34 PR-D: Vollständigkeitsgrad; `null` = Platzhalter (A-17, E7 — ausgenommen, nicht 0 %). */
  readonly kernangaben: PersonDetailKernangaben | null
  /** AP-1.30 PR 7a: Zählbasis des Reiters „Belege & Medien" — Anzahl VERSCHIEDENER Zitate an allen
   * Aussagen, die zur Person gehören: eigene, ihrer Namensformen, der Elternkanten, in denen sie Kind
   * ist, ihrer Partnerschaften und der Ereignisse, an denen sie beteiligt ist. Ohne Gesundheitsbelege
   * (Aussagen an `diagnose`/`risikofaktor` gehören zum Gesundheitsreiter). Nur eine Zahl. */
  readonly belege_anzahl: number
  /** AP-1.30 PR 14e (V-130-14-herkunft): Importläufe dieser Person, älteste zuerst (Zeitpunkt, dann
   * Lauf-ID). `datei_name` ist NUR der Dateiname (`dateinameAusPfad`), nie der Pfad (Datenschutz).
   * Leer = manuell angelegt. */
  readonly herkunft_datensatz: readonly PersonDetailHerkunft[]
  /** `person.erstellt_am` (Millisekunden seit Epoche, `Date.now()`); `null` nur bei Altbestand ohne Wert. */
  readonly erstellt_am: number | null
  /** AP-1.30 PR 14e (V-130-14-befehle): `entfernenArt(kantenZaehlen(…))` — dieselbe Kernregel, nach der
   * die Entfernen-Befehle ihre Vorbedingung prüfen. */
  readonly entfernen_art: EntfernenArt
}

/** Ein Importlauf, aus dem die Person stammt (AP-1.30 PR 14e). */
export interface PersonDetailHerkunft {
  readonly import_lauf_id: string
  /** `null`, wenn `import_lauf.datei` fehlt. */
  readonly datei_name: string | null
  /** `import_lauf.zeitpunkt` in Millisekunden seit Epoche (`Date.now()`). */
  readonly zeitpunkt: number | null
}

/** Eingabe von `reiterZaehler` (src/core/person/reiter-zaehler.ts) aus dem Lesemodell — die EINE
 * Abbildung für jeden Aufrufer (AP-1.30 PR 7a). Medien = 0 bis AP-1.31. */
export function reiterZaehlerEingabeAus(detail: PersonDetailAus): ReiterZaehlerEingabe {
  return {
    namenAnzahl: detail.namen.length,
    stationenAnzahl: stationenAnzahl(
      detail.ereignisse.length,
      detail.grunddaten.map((feld) => ({ praedikat: feld.praedikat, aussagen: feld.aussagen.length })),
    ),
    beziehungen: detail.beziehungen.map((b) => ({ personId: b.person_id, richtung: b.richtung })),
    zitatAnzahl: detail.belege_anzahl,
    medienAnzahl: 0,
    diagnosenAnzahl: detail.gesundheit.filter((g) => g.art === 'diagnose').length,
    risikofaktorenAnzahl: detail.gesundheit.filter((g) => g.art === 'risikofaktor').length,
    offenePunkteReiter: detail.offene_punkte.map((punkt) => punkt.reiter),
  }
}
