// AP-0.9, 55_Architektur.md §4 (Befehlsbus): Nutzlast-Schemata der ersten echten Befehle
// (`befehl:person.anlegen`, `befehl:person.feldSetzen`, `befehl:person.loeschen`). Reine
// Zod-Schemata + abgeleitete `readonly`-Typen, kein Node/Electron/SQL — `src/shared` bleibt
// Electron-/SQL-frei (CLAUDE.md §2).
//
// AP-1.12 ergänzt die Schreibbefehle für `name`/`elternschaft`/`partnerschaft`/`ereignis`/
// `aussage`. Enums werden bewusst aus den bestehenden DB-Kern-Schemata (`./name`, `./elternschaft`,
// `./partnerschaft`, `./ereignis`, `./beteiligung`) wiederverwendet statt hier neu definiert — sie
// spiegeln exakt die `CHECK`-Klauseln aus `docs/schema/0002_kern.sql`, ein zweites, lokales Enum
// wäre eine drift-anfällige Kopie. `Datumswert`/`datumswertSchema` kommen analog aus
// `./import-v1` (dieselbe Vertragsform + dieselben §2.4-Prüfregeln, s. Exportkommentar dort).
import { z } from 'zod'
import { GeschlechtEnum, LebendStatusEnum, PlatzhalterGrundEnum } from './person'
import { BoolWert, KonfidenzSchema, SubjektTypEnum } from './gemeinsam'
import { NameFormReihenfolgeEnum, NameFormRolleEnum, NamePartArtEnum, NameTypEnum, SchriftEnum, UmschriftNormEnum } from './name'
import { ElternschaftTypEnum } from './elternschaft'
import { PartnerschaftTypEnum, EndeGrundEnum } from './partnerschaft'
import { EreignisTypEnum } from './ereignis'
import { BeteiligungRolleEnum } from './beteiligung'
import { OrtTypEnum } from './ort'
import { OrtszugehoerigkeitArtEnum } from './ortszugehoerigkeit'
import { ExterneIdSystemEnum } from './ort-externe-id'
import { type Datumswert, datumswertSchema } from './import-v1'
import { InformationsartEnum, QuelleArtEnum, QuelleFormEnum, QuelleTypEnum, UnmittelbarkeitEnum } from './quelle'
import { type BelegFeld, BelegFeldEnum } from './aussage-zitat'
import { aussageWertVerletzung } from '../../core/person/datums-wert'

/** Liste bestehender `zitat.id`-Werte, mit denen eine neue Aussage verknüpft wird (AP-1.12) —
 * bewusst NUR Kennungen, keine `quelle`/`zitat`-Anlage in diesem Arbeitspaket (das bleibt dem
 * Import-Pfad, `src/main/import/schreiben.ts`, vorbehalten). Leer/`undefined`, wenn (noch) kein
 * Beleg vorliegt — anders als der Import-Vertrag (`belegeSchema`, min. 1) erzwingen die
 * Schreibbefehle hier keinen Beleg, weil eine frisch im Baum erfasste Aussage zunächst unbelegt
 * bleiben können muss (z. B. eine mündliche Erinnerung ohne Quelle). */
const zitatIdsSchema = z.array(z.string()).optional()

/**
 * Nutzlast von `befehl:person.anlegen` — alle `person`-Spalten aus `docs/schema/0002_kern.sql`
 * außer `id` (wird vom Handler per `neueId()` vergeben, D-3) und `erstellt_am`/`geaendert_am`
 * (werden vom Handler per `Date.now()` gesetzt, D-3 — `Date.now()` steht in `src/main/`, nie in
 * `src/core/`, CLAUDE.md §4).
 */
export interface PersonAnlegenEin {
  readonly geschlecht?: z.infer<typeof GeschlechtEnum> | undefined
  readonly lebend_status?: z.infer<typeof LebendStatusEnum> | undefined
  readonly privat: 0 | 1
  readonly notiz?: string | undefined
  readonly gesperrt_bis?: number | undefined
  readonly ist_platzhalter: 0 | 1
  readonly platzhalter_grund?: z.infer<typeof PlatzhalterGrundEnum> | undefined
}

export const personAnlegenEinSchema: z.ZodType<PersonAnlegenEin> = z.object({
  geschlecht: GeschlechtEnum.optional(),
  lebend_status: LebendStatusEnum.optional(),
  privat: BoolWert,
  notiz: z.string().optional(),
  gesperrt_bis: z.number().int().optional(),
  ist_platzhalter: BoolWert,
  platzhalter_grund: PlatzhalterGrundEnum.optional(),
})

/**
 * Nutzlast von `befehl:person.feldSetzen` — eine diskriminierte Union pro Feld (D-FELD), damit
 * `wert` je Feld exakt typisiert ist (kein `wert: unknown`, kein dynamischer Spaltenname). Der
 * `person-repo` schreibt für jeden Zweig festes SQL (CLAUDE.md §6).
 */
export type PersonFeldSetzenEin =
  | { readonly id: string; readonly feld: 'geschlecht'; readonly wert: z.infer<typeof GeschlechtEnum> }
  | { readonly id: string; readonly feld: 'lebend_status'; readonly wert: z.infer<typeof LebendStatusEnum> }
  | { readonly id: string; readonly feld: 'privat'; readonly wert: 0 | 1 }
  | { readonly id: string; readonly feld: 'notiz'; readonly wert: string }
  | { readonly id: string; readonly feld: 'gesperrt_bis'; readonly wert: number }
  | { readonly id: string; readonly feld: 'ist_platzhalter'; readonly wert: 0 | 1 }
  | { readonly id: string; readonly feld: 'platzhalter_grund'; readonly wert: z.infer<typeof PlatzhalterGrundEnum> }

export const personFeldSetzenEinSchema: z.ZodType<PersonFeldSetzenEin> = z.discriminatedUnion('feld', [
  z.object({ id: z.string(), feld: z.literal('geschlecht'), wert: GeschlechtEnum }),
  z.object({ id: z.string(), feld: z.literal('lebend_status'), wert: LebendStatusEnum }),
  z.object({ id: z.string(), feld: z.literal('privat'), wert: BoolWert }),
  z.object({ id: z.string(), feld: z.literal('notiz'), wert: z.string() }),
  z.object({ id: z.string(), feld: z.literal('gesperrt_bis'), wert: z.number().int() }),
  z.object({ id: z.string(), feld: z.literal('ist_platzhalter'), wert: BoolWert }),
  z.object({ id: z.string(), feld: z.literal('platzhalter_grund'), wert: PlatzhalterGrundEnum }),
])

/** Nutzlast von `befehl:person.loeschen`. */
export interface PersonLoeschenEin {
  readonly id: string
}

export const personLoeschenEinSchema: z.ZodType<PersonLoeschenEin> = z.object({
  id: z.string(),
})

/** Nutzlast von `befehl:person.mitAngabenLoeschen` (AP-1.30 PR 14d, V-130-14-befehle): Person ohne Beziehungen samt Angaben löschen. */
export interface PersonMitAngabenLoeschenEin {
  readonly id: string
}

export const personMitAngabenLoeschenEinSchema: z.ZodType<PersonMitAngabenLoeschenEin> = z.object({
  id: z.string(),
})

/** Nutzlast von `befehl:person.zumPlatzhalter` (AP-1.30 PR 14d, V-130-14-befehle): Person mit Beziehungen zum Platzhalter machen. */
export interface PersonZumPlatzhalterEin {
  readonly id: string
}

export const personZumPlatzhalterEinSchema: z.ZodType<PersonZumPlatzhalterEin> = z.object({
  id: z.string(),
})

// -----------------------------------------------------------------------------------------------
// name.anlegen / name.aendern / name.loeschen (AP-1.12)
// -----------------------------------------------------------------------------------------------

/** Editierbare `name`-Spalten (docs/schema/0002_kern.sql §2.2), ohne `id`/`erstellt_am`/
 * `geaendert_am` (Handler, D-3). `name.anlegen` schreibt bewusst KEINE Existenz-Aussage (ADR-026)
 * — anders als `elternschaft`/`partnerschaft`/`ereignis`: der Import-Orchestrator
 * (`src/main/import/schreiben.ts`) ruft `merkeExistenzAussage()` für `name` ebenfalls nicht auf. */
export interface NameAnlegenEin {
  readonly personId: string
  readonly typ: z.infer<typeof NameTypEnum>
  readonly schrift?: z.infer<typeof SchriftEnum> | undefined
  readonly umschriftVon?: string | undefined
  readonly umschriftNorm?: z.infer<typeof UmschriftNormEnum> | undefined
  readonly vornamen?: string | undefined
  readonly rufnameIndex?: number | undefined
  readonly rufnameText?: string | undefined
  readonly nachname?: string | undefined
  readonly praefix?: string | undefined
  readonly titelVor?: string | undefined
  readonly zusatzNach?: string | undefined
  /** AP-1.30 PR 3 (V-3-flache-bruecke-vatersname): EIN `name_part(art = 'vatersname')`, auch
   * mehrteilig. Wie jedes Feld der flachen Brücke: fehlt = kein Vatersname (`name.aendern` ersetzt). */
  readonly vatersname?: string | undefined
  readonly originalText?: string | undefined
  readonly sprache?: string | undefined
  readonly istBevorzugt?: 0 | 1 | undefined
  readonly gueltigVon?: number | undefined
  readonly gueltigBis?: number | undefined
}

export const nameAnlegenEinSchema: z.ZodType<NameAnlegenEin> = z.object({
  personId: z.string(),
  typ: NameTypEnum,
  schrift: SchriftEnum.optional(),
  umschriftVon: z.string().optional(),
  umschriftNorm: UmschriftNormEnum.optional(),
  vornamen: z.string().optional(),
  rufnameIndex: z.number().int().optional(),
  rufnameText: z.string().optional(),
  nachname: z.string().optional(),
  praefix: z.string().optional(),
  titelVor: z.string().optional(),
  zusatzNach: z.string().optional(),
  vatersname: z.string().optional(),
  originalText: z.string().optional(),
  sprache: z.string().optional(),
  istBevorzugt: BoolWert.optional(),
  gueltigVon: z.number().int().optional(),
  gueltigBis: z.number().int().optional(),
})

/** Die editierbaren Felder von `name.aendern` (Vertragsnamen) — Werte des optionalen
 * Koaleszenz-Felds `feld` (AP-1.30 PR 4). */
export const NameAendernFeldEnum = z.enum(['typ', 'schrift', 'umschriftVon', 'umschriftNorm', 'vornamen', 'rufnameIndex', 'rufnameText', 'nachname', 'praefix', 'titelVor', 'zusatzNach', 'vatersname', 'originalText', 'sprache', 'gueltigVon', 'gueltigBis'])
export type NameAendernFeld = z.infer<typeof NameAendernFeldEnum>

/** Nutzlast von `befehl:name.aendern` — alle editierbaren Spalten außer `person_id` (ein Name
 * wird nicht zwischen Personen verschoben; dafür gibt es `name.loeschen` + `name.anlegen`). */
export interface NameAendernEin {
  readonly id: string
  readonly typ: z.infer<typeof NameTypEnum>
  readonly schrift?: z.infer<typeof SchriftEnum> | undefined
  readonly umschriftVon?: string | undefined
  readonly umschriftNorm?: z.infer<typeof UmschriftNormEnum> | undefined
  readonly vornamen?: string | undefined
  readonly rufnameIndex?: number | undefined
  readonly rufnameText?: string | undefined
  readonly nachname?: string | undefined
  readonly praefix?: string | undefined
  readonly titelVor?: string | undefined
  readonly zusatzNach?: string | undefined
  /** AP-1.30 PR 3 (V-3-flache-bruecke-vatersname): EIN `name_part(art = 'vatersname')`, auch
   * mehrteilig. Wie jedes Feld der flachen Brücke: fehlt = kein Vatersname (`name.aendern` ersetzt). */
  readonly vatersname?: string | undefined
  readonly originalText?: string | undefined
  readonly sprache?: string | undefined
  readonly istBevorzugt?: 0 | 1 | undefined
  readonly gueltigVon?: number | undefined
  readonly gueltigBis?: number | undefined
  /** AP-1.30 PR 4 (Autosave-Koaleszenz, docs/architektur.md §4.8): das EINE Feld, das dieser Aufruf
   * ändern will. Nur dann vergibt der Bus einen Koaleszenzschlüssel `Befehl:Subjekt:Feld` — und nur,
   * wenn sich gegenüber dem gespeicherten Stand tatsächlich nur dieses Feld ändert. Fehlt es, wird
   * der Aufruf nie mit einem vorigen zusammengefasst. Am Ersetzen-Verhalten ändert es nichts. */
  readonly feld?: NameAendernFeld | undefined
}

export const nameAendernEinSchema: z.ZodType<NameAendernEin> = z.object({
  id: z.string(),
  typ: NameTypEnum,
  schrift: SchriftEnum.optional(),
  umschriftVon: z.string().optional(),
  umschriftNorm: UmschriftNormEnum.optional(),
  vornamen: z.string().optional(),
  rufnameIndex: z.number().int().optional(),
  rufnameText: z.string().optional(),
  nachname: z.string().optional(),
  praefix: z.string().optional(),
  titelVor: z.string().optional(),
  zusatzNach: z.string().optional(),
  vatersname: z.string().optional(),
  originalText: z.string().optional(),
  sprache: z.string().optional(),
  istBevorzugt: BoolWert.optional(),
  gueltigVon: z.number().int().optional(),
  gueltigBis: z.number().int().optional(),
  feld: NameAendernFeldEnum.optional(),
})

export interface NameLoeschenEin {
  readonly id: string
}

export const nameLoeschenEinSchema: z.ZodType<NameLoeschenEin> = z.object({
  id: z.string(),
})

// -----------------------------------------------------------------------------------------------
// hauptname.wechseln (AP-1.33, docs/schema/0006_namensformen.sql) — stellt in EINER Transaktion die
// bevorzugte Namensform einer Person um (`alt` -> nicht bevorzugt, `neu` -> bevorzugt). Ein
// In-Place-Tausch über `name.aendern` ist nicht möglich, weil der partielle UNIQUE-Index UND die
// Constraint-Trigger „genau ein Hauptname je Person" beide sofort geprüft werden (jeder
// Zwischenzustand verletzt genau einen der beiden); der Handler setzt die Constraint-Trigger für die
// Umstellung aus (src/main/repositories/name-form-repo.ts::mitHauptnameConstraintAus).
// -----------------------------------------------------------------------------------------------

/** Nutzlast von `befehl:hauptname.wechseln`. `alt`/`neu` sind `name_form.id`-Werte DERSELBEN Person. */
export interface HauptnameWechselnEin {
  readonly personId: string
  readonly alt: string
  readonly neu: string
}

export const hauptnameWechselnEinSchema: z.ZodType<HauptnameWechselnEin> = z.object({
  personId: z.string(),
  alt: z.string(),
  neu: z.string(),
})

// -----------------------------------------------------------------------------------------------
// namensform.anlegen / namensform.aendern (AP-1.30 PR 10-1; A-02, A-19; docs/schema/0006_namensformen.sql
// `name_form`) — granulare Befehle für den KOPF einer Namensform, ohne Bestandteile (`name_part`
// folgt mit `namensteil.*`, PR 10-2). Löschen und Hauptname laufen über `name.loeschen` und
// `hauptname.wechseln` (E5, docs/80 §33 V-130-10-1) — beide arbeiten schon heute auf `name_form`.
// -----------------------------------------------------------------------------------------------

/** E7 (docs/80 §33 V-130-10-1): eine Form ohne Rolle ist eine Umschrift (0006: `rolle IS NULL` statt
 * 'transliteriert') und braucht darum eine Ursprungsform. */
const ROLLE_NULL_NUR_MIT_UMSCHRIFT = 'rolle = null ist nur zusammen mit umschriftVon zulässig (eine Form ohne Rolle ist eine Umschrift).'

/** Nutzlast von `befehl:namensform.anlegen`. `rolle` ist Pflicht, aber `null`-fähig: `null` heißt
 * „Umschrift" und verlangt `umschriftVon` (E7). `ist_bevorzugt` steht bewusst nicht im Vertrag — die
 * erste Form einer Person wird bevorzugt, jede weitere nicht (wie `name.anlegen`); umgestellt wird
 * über `hauptname.wechseln`. Die Form entsteht OHNE Bestandteile; fehlt `originalText`, bleibt er
 * `NULL` (nichts zu montieren). */
export interface NamensformAnlegenEin {
  readonly personId: string
  readonly rolle: z.infer<typeof NameFormRolleEnum> | null
  readonly rollenNotiz?: string | undefined
  readonly sprache?: string | undefined
  readonly schrift?: z.infer<typeof SchriftEnum> | undefined
  readonly reihenfolge?: z.infer<typeof NameFormReihenfolgeEnum> | undefined
  readonly umschriftVon?: string | undefined
  readonly umschriftNorm?: z.infer<typeof UmschriftNormEnum> | undefined
  readonly konfidenz?: number | undefined
  readonly gueltigVon?: number | undefined
  readonly gueltigBis?: number | undefined
  readonly originalText?: string | undefined
}

export const namensformAnlegenEinSchema: z.ZodType<NamensformAnlegenEin> = z
  .object({
    personId: z.string(),
    rolle: NameFormRolleEnum.nullable(),
    rollenNotiz: z.string().optional(),
    sprache: z.string().optional(),
    schrift: SchriftEnum.optional(),
    reihenfolge: NameFormReihenfolgeEnum.optional(),
    umschriftVon: z.string().optional(),
    umschriftNorm: UmschriftNormEnum.optional(),
    konfidenz: KonfidenzSchema.optional(),
    gueltigVon: z.number().int().optional(),
    gueltigBis: z.number().int().optional(),
    originalText: z.string().optional(),
  })
  .superRefine((ein, ctx) => {
    if (ein.rolle === null && ein.umschriftVon === undefined) {
      ctx.addIssue({ code: 'custom', path: ['rolle'], message: ROLLE_NULL_NUR_MIT_UMSCHRIFT })
    }
  })

/** Die editierbaren Kopf-Felder von `namensform.aendern` (Vertragsnamen) — zugleich die Werte des
 * optionalen Koaleszenz-Felds `feld` (AP-1.30 PR 4). `ist_bevorzugt` und `person_id` fehlen bewusst. */
export const NamensformAendernFeldEnum = z.enum([
  'rolle',
  'rollenNotiz',
  'sprache',
  'schrift',
  'reihenfolge',
  'umschriftVon',
  'umschriftNorm',
  'konfidenz',
  'gueltigVon',
  'gueltigBis',
  'originalText',
])
export type NamensformAendernFeld = z.infer<typeof NamensformAendernFeldEnum>

/**
 * Nutzlast von `befehl:namensform.aendern`. ANDERS als die ersetzenden `*.aendern`-Befehle (E6,
 * docs/80 §33 V-130-10-1) gilt hier Teil-Semantik je Feld: fehlt ein Feld (`undefined`), bleibt der
 * gespeicherte Wert; `null` leert es; ein Wert setzt es. Grund: ein granularer Befehl darf nur
 * überschreiben, was er trägt (Lehre aus U-130-10a-bruecke-erhaelt) — und A-19 verlangt, dass eine
 * manuell korrigierte Umschrift (`umschrift_norm = 'manuell'`) nie überschrieben wird, wenn der
 * Aufrufer `umschriftNorm` nicht ausdrücklich mitgibt. `ist_bevorzugt` (→ `hauptname.wechseln`) und
 * `person_id` (eine Form wandert nicht zwischen Personen) sind nicht änderbar.
 */
export interface NamensformAendernEin {
  readonly id: string
  readonly rolle?: z.infer<typeof NameFormRolleEnum> | null | undefined
  readonly rollenNotiz?: string | null | undefined
  readonly sprache?: string | null | undefined
  readonly schrift?: z.infer<typeof SchriftEnum> | null | undefined
  readonly reihenfolge?: z.infer<typeof NameFormReihenfolgeEnum> | null | undefined
  readonly umschriftVon?: string | null | undefined
  readonly umschriftNorm?: z.infer<typeof UmschriftNormEnum> | null | undefined
  readonly konfidenz?: number | null | undefined
  readonly gueltigVon?: number | null | undefined
  readonly gueltigBis?: number | null | undefined
  readonly originalText?: string | null | undefined
  /** AP-1.30 PR 4 (Autosave-Koaleszenz, docs/architektur.md §4.8): das EINE Feld, das dieser Aufruf
   * ändern will. Nur dann vergibt der Bus einen Koaleszenzschlüssel `namensform.aendern:<id>:<feld>` —
   * und nur, wenn sich gegenüber dem gespeicherten Stand tatsächlich nur dieses Feld ändert. */
  readonly feld?: NamensformAendernFeld | undefined
}

/** Die Kopf-Felder von `namensform.aendern` mit Teil-Semantik (fehlt = bleibt, `null` = leeren) — geteilt
 * mit dem `kopf` von `namensform.uebernehmen` (AP-1.30 PR 11-0), damit beide Vertragsformen nicht
 * auseinanderlaufen. */
const namensformKopfFelder = {
  rolle: NameFormRolleEnum.nullable().optional(),
  rollenNotiz: z.string().nullable().optional(),
  sprache: z.string().nullable().optional(),
  schrift: SchriftEnum.nullable().optional(),
  reihenfolge: NameFormReihenfolgeEnum.nullable().optional(),
  umschriftVon: z.string().nullable().optional(),
  umschriftNorm: UmschriftNormEnum.nullable().optional(),
  konfidenz: KonfidenzSchema.nullable().optional(),
  gueltigVon: z.number().int().nullable().optional(),
  gueltigBis: z.number().int().nullable().optional(),
  originalText: z.string().nullable().optional(),
}

export const namensformAendernEinSchema: z.ZodType<NamensformAendernEin> = z
  .object({
    id: z.string(),
    ...namensformKopfFelder,
    feld: NamensformAendernFeldEnum.optional(),
  })
  .superRefine((ein, ctx) => {
    // Nur der in sich widersprüchliche Aufruf ist ohne gespeicherten Stand entscheidbar; ob die Form
    // NACH der Änderung eine Ursprungsform hat, prüft der Handler (`namensform-aendern.ts`).
    if (ein.rolle === null && ein.umschriftVon === null) {
      ctx.addIssue({ code: 'custom', path: ['rolle'], message: ROLLE_NULL_NUR_MIT_UMSCHRIFT })
    }
  })

// -----------------------------------------------------------------------------------------------
// namensteil.anlegen / namensteil.loeschen (AP-1.30 PR 10-2; A-02, A-19; docs/schema/0006_namensformen.sql `name_part`) —
// granularer Befehl für EINEN Bestandteil einer Namensform. `sortier_index` ist je (Form, Art)
// eindeutig; der Befehl hält das in jedem Zwischenzustand (E1, docs/80 §33 V-130-10-2). Die
// Rufname-Markierung setzt dieser Befehl nie (→ `namensform.rufnameSetzen`, PR 10-3).
// -----------------------------------------------------------------------------------------------

/** Nutzlast von `befehl:namensteil.anlegen`. `wert` wird getrimmt und darf nicht leer sein
 * (`VALIDIERUNG_NAMENSTEIL_LEER`); ein Vorname-Teil enthält keinen Leerraum
 * (`VALIDIERUNG_NAMENSTEIL_LEERRAUM`, E2 bis U-130-rufname-mehrteilig). `position` ist die 0-basierte
 * Stelle unter den Teilen DERSELBEN Art dieser Form (0 … Anzahl); fehlt sie, wird hinten angehängt.
 * Die Teile ab dieser Stelle rücken um eins nach hinten. */
export interface NamensteilAnlegenEin {
  readonly namensformId: string
  readonly art: z.infer<typeof NamePartArtEnum>
  readonly wert: string
  readonly feminineVariante?: string | undefined
  readonly position?: number | undefined
}

export const namensteilAnlegenEinSchema: z.ZodType<NamensteilAnlegenEin> = z.object({
  namensformId: z.string(),
  art: NamePartArtEnum,
  wert: z.string(),
  feminineVariante: z.string().optional(),
  position: z.number().int().nonnegative().optional(),
})

/** Nutzlast von `befehl:namensteil.loeschen` (AP-1.30 PR 10-2). Die übrigen Teile derselben (Form, Art)
 * werden lückenlos nachnummeriert; war der Teil der Rufname, hat die Form danach keinen. Auch der letzte
 * Teil einer Form darf gelöscht werden — die Form bleibt (E8). */
export interface NamensteilLoeschenEin {
  readonly id: string
}

export const namensteilLoeschenEinSchema: z.ZodType<NamensteilLoeschenEin> = z.object({
  id: z.string(),
})

/** Die änderbaren Felder von `namensteil.aendern` (Vertragsnamen) — zugleich die Werte des optionalen
 * Koaleszenz-Felds `feld`. `art`, Stelle (→ `namensteil.verschieben`) und Rufname-Markierung
 * (→ `namensform.rufnameSetzen`) ändert der Befehl nie. */
export const NamensteilAendernFeldEnum = z.enum(['wert', 'feminineVariante'])
export type NamensteilAendernFeld = z.infer<typeof NamensteilAendernFeldEnum>

/** Nutzlast von `befehl:namensteil.aendern` (AP-1.30 PR 10-3). Teil-Semantik je Feld wie
 * `namensform.aendern` (E6): fehlt ein Feld, bleibt der gespeicherte Wert; `feminineVariante: null`
 * leert. `wert` ist nie `null` und wird wie beim Anlegen getrimmt, darf nicht leer werden
 * (`VALIDIERUNG_NAMENSTEIL_LEER`) und ist bei einem Vornamen ohne Leerraum (`VALIDIERUNG_NAMENSTEIL_LEERRAUM`,
 * E2). `feld` wie bei den übrigen Autosave-Befehlen: Schlüssel `namensteil.aendern:<id>:<feld>` nur,
 * wenn sich genau dieses Feld ändert. */
export interface NamensteilAendernEin {
  readonly id: string
  readonly wert?: string | undefined
  readonly feminineVariante?: string | null | undefined
  readonly feld?: NamensteilAendernFeld | undefined
}

export const namensteilAendernEinSchema: z.ZodType<NamensteilAendernEin> = z.object({
  id: z.string(),
  wert: z.string().optional(),
  feminineVariante: z.string().nullable().optional(),
  feld: NamensteilAendernFeldEnum.optional(),
})

/** Nutzlast von `befehl:namensteil.verschieben` (AP-1.30 PR 10-3). `position` ist die 0-basierte Zielstelle
 * unter den Teilen DERSELBEN Art dieser Form (0 … Anzahl − 1, sonst `VALIDIERUNG_WERTEBEREICH`); die Teile
 * dazwischen rücken um eine Stelle. Ein Teil wandert nie in eine andere Art oder Form. */
export interface NamensteilVerschiebenEin {
  readonly id: string
  readonly position: number
}

export const namensteilVerschiebenEinSchema: z.ZodType<NamensteilVerschiebenEin> = z.object({
  id: z.string(),
  position: z.number().int().nonnegative(),
})

/** Nutzlast von `befehl:namensform.rufnameSetzen` (AP-1.30 PR 10-3). `namensteilId` ist ein Vorname-Teil
 * DIESER Form (sonst `NICHT_GEFUNDEN_NAMENSTEIL`; andere Art → `VALIDIERUNG_RUFNAME_KEIN_VORNAME`) und
 * wird der eine Rufname der Form; `null` entfernt die Markierung. Pflichtfeld (auch `null` ausdrücklich),
 * damit ein vergessenes Feld nicht still den Rufnamen löscht. */
export interface NamensformRufnameSetzenEin {
  readonly namensformId: string
  readonly namensteilId: string | null
}

export const namensformRufnameSetzenEinSchema: z.ZodType<NamensformRufnameSetzenEin> = z.object({
  namensformId: z.string(),
  namensteilId: z.string().nullable(),
})

// -----------------------------------------------------------------------------------------------
// namensform.uebernehmen (AP-1.30 PR 11-0; A-02, A-19; docs/80 §33 V-130-11-E1, V-130-11-0) — schreibt das
// Modal „Namensform bearbeiten" beim Übernehmen in EINER Transaktion als EINEN Undo-Schritt. Der Handler
// vergleicht mit dem gespeicherten Stand und ruft nur die granularen Befehlsfunktionen auf.
// -----------------------------------------------------------------------------------------------

/** Ein Eintrag der Zielliste von `namensform.uebernehmen`. Mit `id`: ein bestehender Teil DIESER Form (sonst
 * `NICHT_GEFUNDEN_NAMENSTEIL`); ohne `id`: ein neuer Teil. `wert` wird getrimmt, ein leerer Eintrag
 * verworfen. `feminineVariante`: fehlt = bleibt (neuer Teil: keine), `null` = leeren. `istRufname` nur an
 * einem Vornamen (`VALIDIERUNG_RUFNAME_KEIN_VORNAME`), höchstens einmal je Liste. */
export interface NamensformUebernehmenTeil {
  readonly id?: string | undefined
  readonly art: z.infer<typeof NamePartArtEnum>
  readonly wert: string
  readonly feminineVariante?: string | null | undefined
  readonly istRufname: boolean
}

/** Der Kopf von `namensform.uebernehmen`: dieselben Felder und dieselbe Teil-Semantik wie
 * `namensform.aendern` (fehlt = bleibt, `null` = leeren). Bei einer neuen Form ist `rolle` Pflicht
 * (`null` nur mit `umschriftVon`, E7), ein `null` heißt dort „nicht gesetzt". */
export type NamensformUebernehmenKopf = Omit<NamensformAendernEin, 'id' | 'feld'>

/** Nutzlast von `befehl:namensform.uebernehmen`. `formId: null` legt eine neue Form an. `teile` ist die
 * VOLLSTÄNDIGE Zielliste in Zielfolge (je Art zählt die Reihenfolge der Einträge dieser Art): ein fehlender
 * bestehender Teil wird gelöscht, ein Eintrag ohne `id` angelegt. `hauptname: true` macht die Form zum
 * Hauptnamen (`false`/fehlt ändert nichts — der Hauptname wechselt nur zu einer anderen Form hin). */
export interface NamensformUebernehmenEin {
  readonly personId: string
  readonly formId: string | null
  readonly kopf: NamensformUebernehmenKopf
  readonly teile: readonly NamensformUebernehmenTeil[]
  readonly hauptname?: boolean | undefined
}

const namensformUebernehmenTeilSchema: z.ZodType<NamensformUebernehmenTeil> = z.object({
  id: z.string().optional(),
  art: NamePartArtEnum,
  wert: z.string(),
  feminineVariante: z.string().nullable().optional(),
  istRufname: z.boolean(),
})

export const namensformUebernehmenEinSchema: z.ZodType<NamensformUebernehmenEin> = z
  .object({
    personId: z.string(),
    formId: z.string().nullable(),
    kopf: z.object(namensformKopfFelder),
    teile: z.array(namensformUebernehmenTeilSchema),
    hauptname: z.boolean().optional(),
  })
  .superRefine((ein, ctx) => {
    if (ein.kopf.rolle === null && ein.kopf.umschriftVon === null) {
      ctx.addIssue({ code: 'custom', path: ['kopf', 'rolle'], message: ROLLE_NULL_NUR_MIT_UMSCHRIFT })
    }
    if (ein.formId === null && ein.kopf.rolle === undefined) {
      ctx.addIssue({ code: 'custom', path: ['kopf', 'rolle'], message: 'Eine neue Namensform braucht eine Rolle (null nur mit umschriftVon).' })
    }
    if (ein.formId === null && ein.kopf.rolle === null && (ein.kopf.umschriftVon === undefined || ein.kopf.umschriftVon === null)) {
      ctx.addIssue({ code: 'custom', path: ['kopf', 'rolle'], message: ROLLE_NULL_NUR_MIT_UMSCHRIFT })
    }
    if (ein.teile.filter((teil) => teil.istRufname).length > 1) {
      ctx.addIssue({ code: 'custom', path: ['teile'], message: 'Höchstens ein Teil ist der Rufname.' })
    }
    const ids = ein.teile.flatMap((teil) => (teil.id === undefined ? [] : [teil.id]))
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['teile'], message: 'Jede Teil-ID steht höchstens einmal in der Zielliste.' })
    }
  })

// -----------------------------------------------------------------------------------------------
// elternschaft.anlegen / elternschaft.aendern / elternschaft.loeschen (AP-1.12)
// -----------------------------------------------------------------------------------------------

/** `konfidenz`/`belege` speisen die Existenz-Aussage (ADR-026) der neuen Kante — `elternschaft`
 * selbst trägt seit ADR-026 keine eigene `konfidenz`-Spalte mehr (s. `src/main/repositories/
 * beziehung-repo.ts::ElternschaftEinfuegenEin`-Kommentar). Zyklusfreiheit prüft der Handler über
 * `src/core/graph/zyklus.ts::wuerdeZyklusErzeugen` — kein Zod-Refinement, weil das den gesamten
 * bestehenden Elternschaftsgraphen (eine DB-Abfrage) bräuchte, den ein reines Schema nicht sieht. */
export interface ElternschaftAnlegenEin {
  readonly elternteilId: string
  readonly kindId: string
  readonly typ: z.infer<typeof ElternschaftTypEnum>
  readonly notiz?: string | undefined
  readonly konfidenz: number
  readonly belege?: readonly string[] | undefined
}

export const elternschaftAnlegenEinSchema: z.ZodType<ElternschaftAnlegenEin> = z.object({
  elternteilId: z.string(),
  kindId: z.string(),
  typ: ElternschaftTypEnum,
  notiz: z.string().optional(),
  konfidenz: KonfidenzSchema,
  belege: zitatIdsSchema,
})

/** Die editierbaren Felder von `elternschaft.aendern` (Vertragsnamen) — Werte des optionalen
 * Koaleszenz-Felds `feld` (AP-1.30 PR 4). */
export const ElternschaftAendernFeldEnum = z.enum(['typ', 'notiz'])
export type ElternschaftAendernFeld = z.infer<typeof ElternschaftAendernFeldEnum>

/** Nutzlast von `befehl:elternschaft.aendern` — NUR `typ`/`notiz` (Nutzerentscheidung, AP-1.12):
 * `elternteil_id`/`kind_id` ändern heißt fachlich eine andere Kante, nicht dieselbe bearbeiten. */
export interface ElternschaftAendernEin {
  readonly id: string
  readonly typ: z.infer<typeof ElternschaftTypEnum>
  readonly notiz?: string | undefined
  /** AP-1.30 PR 4 (Autosave-Koaleszenz, docs/architektur.md §4.8): das EINE Feld, das dieser Aufruf
   * ändern will. Nur dann vergibt der Bus einen Koaleszenzschlüssel `Befehl:Subjekt:Feld` — und nur,
   * wenn sich gegenüber dem gespeicherten Stand tatsächlich nur dieses Feld ändert. Fehlt es, wird
   * der Aufruf nie mit einem vorigen zusammengefasst. Am Ersetzen-Verhalten ändert es nichts. */
  readonly feld?: ElternschaftAendernFeld | undefined
}

export const elternschaftAendernEinSchema: z.ZodType<ElternschaftAendernEin> = z.object({
  id: z.string(),
  typ: ElternschaftTypEnum,
  notiz: z.string().optional(),
  feld: ElternschaftAendernFeldEnum.optional(),
})

export interface ElternschaftLoeschenEin {
  readonly id: string
}

export const elternschaftLoeschenEinSchema: z.ZodType<ElternschaftLoeschenEin> = z.object({
  id: z.string(),
})

// -----------------------------------------------------------------------------------------------
// partnerschaft.anlegen / partnerschaft.aendern / partnerschaft.loeschen (AP-1.12)
// -----------------------------------------------------------------------------------------------

/** Ein Beteiligter beim Anlegen einer Partnerschaft (`partnerschaft_person`,
 * docs/schema/0002_kern.sql §2.6) — `rolle` bleibt bewusst ein freier String ohne Enum: die
 * Tabelle selbst hat dafür KEINEN `CHECK` (dokumentierte Modelllücke, s. Kommentar in
 * `src/shared/schemata/partnerschaft-person.ts`). */
export interface PartnerschaftBeteiligterEin {
  readonly personId: string
  readonly rolle?: string | undefined
}

const partnerschaftBeteiligterEinSchema: z.ZodType<PartnerschaftBeteiligterEin> = z.object({
  personId: z.string(),
  rolle: z.string().optional(),
})

/** `konfidenz`/`belege` speisen die Existenz-Aussage (ADR-026) — `partnerschaft` hat keine eigene
 * `konfidenz`-Spalte (s. `src/main/repositories/beziehung-repo.ts`). */
export interface PartnerschaftAnlegenEin {
  readonly typ: z.infer<typeof PartnerschaftTypEnum>
  readonly beteiligte: readonly PartnerschaftBeteiligterEin[]
  readonly beginn?: Datumswert | undefined
  readonly ende?: Datumswert | undefined
  readonly endeGrund?: z.infer<typeof EndeGrundEnum> | undefined
  readonly reihenfolge?: number | undefined
  readonly notiz?: string | undefined
  readonly konfidenz: number
  readonly belege?: readonly string[] | undefined
}

export const partnerschaftAnlegenEinSchema: z.ZodType<PartnerschaftAnlegenEin> = z.object({
  typ: PartnerschaftTypEnum,
  beteiligte: z.array(partnerschaftBeteiligterEinSchema).min(2),
  beginn: datumswertSchema.optional(),
  ende: datumswertSchema.optional(),
  endeGrund: EndeGrundEnum.optional(),
  reihenfolge: z.number().int().optional(),
  notiz: z.string().optional(),
  konfidenz: KonfidenzSchema,
  belege: zitatIdsSchema,
})

/** Die editierbaren Felder von `partnerschaft.aendern` (Vertragsnamen) — Werte des optionalen
 * Koaleszenz-Felds `feld` (AP-1.30 PR 4). */
export const PartnerschaftAendernFeldEnum = z.enum(['typ', 'beginn', 'ende', 'endeGrund', 'reihenfolge', 'notiz'])
export type PartnerschaftAendernFeld = z.infer<typeof PartnerschaftAendernFeldEnum>

/** Nutzlast von `befehl:partnerschaft.aendern` — die Zeile selbst (`typ`/`beginn`/`ende`/
 * `ende_grund`/`reihenfolge`/`notiz`); die Beteiligten (`partnerschaft_person`) ändert dieser
 * Befehl NICHT (außerhalb des AP-1.12-Umfangs, s. Arbeitspaket). */
export interface PartnerschaftAendernEin {
  readonly id: string
  readonly typ: z.infer<typeof PartnerschaftTypEnum>
  readonly beginn?: Datumswert | undefined
  readonly ende?: Datumswert | undefined
  readonly endeGrund?: z.infer<typeof EndeGrundEnum> | undefined
  readonly reihenfolge?: number | undefined
  readonly notiz?: string | undefined
  /** AP-1.30 PR 4 (Autosave-Koaleszenz, docs/architektur.md §4.8): das EINE Feld, das dieser Aufruf
   * ändern will. Nur dann vergibt der Bus einen Koaleszenzschlüssel `Befehl:Subjekt:Feld` — und nur,
   * wenn sich gegenüber dem gespeicherten Stand tatsächlich nur dieses Feld ändert. Fehlt es, wird
   * der Aufruf nie mit einem vorigen zusammengefasst. Am Ersetzen-Verhalten ändert es nichts. */
  readonly feld?: PartnerschaftAendernFeld | undefined
}

export const partnerschaftAendernEinSchema: z.ZodType<PartnerschaftAendernEin> = z.object({
  id: z.string(),
  typ: PartnerschaftTypEnum,
  beginn: datumswertSchema.optional(),
  ende: datumswertSchema.optional(),
  endeGrund: EndeGrundEnum.optional(),
  reihenfolge: z.number().int().optional(),
  notiz: z.string().optional(),
  feld: PartnerschaftAendernFeldEnum.optional(),
})

export interface PartnerschaftLoeschenEin {
  readonly id: string
}

export const partnerschaftLoeschenEinSchema: z.ZodType<PartnerschaftLoeschenEin> = z.object({
  id: z.string(),
})

// -----------------------------------------------------------------------------------------------
// ereignis.anlegen / ereignis.aendern / ereignis.loeschen (AP-1.12)
// -----------------------------------------------------------------------------------------------

export interface EreignisBeteiligungEin {
  readonly personId: string
  readonly rolle: z.infer<typeof BeteiligungRolleEnum>
  readonly reihenfolge?: number | undefined
}

const ereignisBeteiligungEinSchema: z.ZodType<EreignisBeteiligungEin> = z.object({
  personId: z.string(),
  rolle: BeteiligungRolleEnum,
  reihenfolge: z.number().int().optional(),
})

/** `konfidenz`/`belege` speisen die Existenz-Aussage (ADR-026, + die abgeleiteten
 * geburtsdatum/todesdatum/geburtsort-Aussagen bleiben dem Import-Pfad vorbehalten — dieser Befehl
 * schreibt nur die Existenz-Aussage, keine abgeleiteten Aussagen). */
export interface EreignisAnlegenEin {
  readonly typ: z.infer<typeof EreignisTypEnum>
  readonly ortId?: string | undefined
  readonly datum?: Datumswert | undefined
  readonly beschreibung?: string | undefined
  readonly notiz?: string | undefined
  readonly beteiligungen: readonly EreignisBeteiligungEin[]
  readonly konfidenz: number
  readonly belege?: readonly string[] | undefined
}

export const ereignisAnlegenEinSchema: z.ZodType<EreignisAnlegenEin> = z.object({
  typ: EreignisTypEnum,
  ortId: z.string().optional(),
  datum: datumswertSchema.optional(),
  beschreibung: z.string().optional(),
  notiz: z.string().optional(),
  beteiligungen: z.array(ereignisBeteiligungEinSchema).min(1),
  konfidenz: KonfidenzSchema,
  belege: zitatIdsSchema,
})

/** Die editierbaren Felder von `ereignis.aendern` (Vertragsnamen) — Werte des optionalen
 * Koaleszenz-Felds `feld` (AP-1.30 PR 4). */
export const EreignisAendernFeldEnum = z.enum(['typ', 'ortId', 'datum', 'beschreibung', 'notiz'])
export type EreignisAendernFeld = z.infer<typeof EreignisAendernFeldEnum>

/** Nutzlast von `befehl:ereignis.aendern` — die Zeile selbst; die Beteiligungen ändert dieser
 * Befehl NICHT (außerhalb des AP-1.12-Umfangs). */
export interface EreignisAendernEin {
  readonly id: string
  readonly typ: z.infer<typeof EreignisTypEnum>
  readonly ortId?: string | undefined
  readonly datum?: Datumswert | undefined
  readonly beschreibung?: string | undefined
  readonly notiz?: string | undefined
  /** AP-1.30 PR 4 (Autosave-Koaleszenz, docs/architektur.md §4.8): das EINE Feld, das dieser Aufruf
   * ändern will. Nur dann vergibt der Bus einen Koaleszenzschlüssel `Befehl:Subjekt:Feld` — und nur,
   * wenn sich gegenüber dem gespeicherten Stand tatsächlich nur dieses Feld ändert. Fehlt es, wird
   * der Aufruf nie mit einem vorigen zusammengefasst. Am Ersetzen-Verhalten ändert es nichts. */
  readonly feld?: EreignisAendernFeld | undefined
}

export const ereignisAendernEinSchema: z.ZodType<EreignisAendernEin> = z.object({
  id: z.string(),
  typ: EreignisTypEnum,
  ortId: z.string().optional(),
  datum: datumswertSchema.optional(),
  beschreibung: z.string().optional(),
  notiz: z.string().optional(),
  feld: EreignisAendernFeldEnum.optional(),
})

export interface EreignisLoeschenEin {
  readonly id: string
}

export const ereignisLoeschenEinSchema: z.ZodType<EreignisLoeschenEin> = z.object({
  id: z.string(),
})

/** Nutzlast von `befehl:beteiligung.loeschen` (AP-1.15 PR-A, Variante A): entfernt NUR die
 * Teilnahme EINER Person an EINEM Ereignis (`beteiligung`-Zeile) — das `ereignis` selbst bleibt
 * bestehen (auch wenn danach keine `beteiligung`-Zeile mehr übrig ist; ein Ereignis ohne
 * Beteiligte gezielt aufzuräumen ist außerhalb dieses Umfangs, s. `docs/80_Offene_Fragen.md`
 * §27). Kein `beteiligung.anlegen` in diesem Arbeitspaket: mehrere Beteiligte werden beim
 * Neu-Anlegen über `ereignis.anlegen`/`beteiligungen` gesammelt geschrieben. */
export interface BeteiligungLoeschenEin {
  readonly id: string
}

export const beteiligungLoeschenEinSchema: z.ZodType<BeteiligungLoeschenEin> = z.object({
  id: z.string(),
})

// -----------------------------------------------------------------------------------------------
// aussage.anlegen / aussage.aendern / aussage.loeschen (AP-1.12, `aussage.aendern` AP-1.29 PR-A) —
// `aussage.aendern` patcht NUR die Detailfelder eines bestehenden Fakts (`wertText`/`wertZahl`/
// `wertRefId`/`datum`/`konfidenz`/`begruendung`/`unsicherheit`/`gueltigVon`/`gueltigBis`).
// `subjektTyp`/`subjektId`/`praedikat` sind Identität, nicht editierbar — ein Wechsel wäre fachlich
// eine andere Aussage (Löschen + Neuanlegen, analog `ElternschaftAendernEin`, das `elternteilId`/
// `kindId` ebenfalls ausspart). `istBevorzugt` schaltet `aussage.aendern` bewusst NICHT um — die
// Demote-Logik einer neuen bevorzugten Aussage (`bevorzugungAberkennen()`,
// `src/main/befehle/aussage-anlegen.ts`) bleibt dem Anlegen-Pfad vorbehalten; ein bloßes Ändern von
// Detailfeldern soll nicht nebenbei die Bevorzugung verschieben.
// -----------------------------------------------------------------------------------------------

/** `subjektTyp` OHNE `diagnose`/`risikofaktor` (M-08, DSGVO Art. 9) — deckungsgleich mit
 * `SubjektTypEnum` (`./gemeinsam`, sechs Werte für `medium_zuordnung`), die um die beiden
 * Gesundheitswerte erweiterte Acht-Werte-Fassung ist `AussageSubjektTypEnum` (nur für den
 * Import-Pfad/die `aussage`-Tabelle selbst gedacht, s. Kommentar dort) — dieser Befehl darf über
 * sie gar nicht erst versuchen, eine Diagnose/einen Risikofaktor zu bezeugen. */
export interface AussageAnlegenEin {
  readonly subjektTyp: z.infer<typeof SubjektTypEnum>
  readonly subjektId: string
  readonly praedikat: string
  readonly wertText?: string | undefined
  readonly wertZahl?: number | undefined
  readonly wertRefId?: string | undefined
  readonly datum?: Datumswert | undefined
  readonly konfidenz: number
  readonly istBevorzugt?: 0 | 1 | undefined
  readonly begruendung?: string | undefined
  readonly unsicherheit?: string | undefined
  readonly gueltigVon?: number | undefined
  readonly gueltigBis?: number | undefined
  readonly belege?: readonly string[] | undefined
}

const aussageAnlegenBasis = z.object({
  subjektTyp: SubjektTypEnum,
  subjektId: z.string(),
  praedikat: z.string().min(1),
  wertText: z.string().optional(),
  wertZahl: z.number().optional(),
  wertRefId: z.string().optional(),
  datum: datumswertSchema.optional(),
  konfidenz: KonfidenzSchema,
  istBevorzugt: BoolWert.optional(),
  begruendung: z.string().optional(),
  unsicherheit: z.string().optional(),
  gueltigVon: z.number().int().optional(),
  gueltigBis: z.number().int().optional(),
  belege: zitatIdsSchema,
})

/** Anzahl der gesetzten Wertangaben `wertText`/`wertZahl`/`wertRefId`. */
function anzahlWerte(ein: { readonly wertText?: string | undefined; readonly wertZahl?: number | undefined; readonly wertRefId?: string | undefined }): number {
  return [ein.wertText, ein.wertZahl, ein.wertRefId].filter((wert) => wert !== undefined).length
}

/** Genau eines von `wertText`/`wertZahl`/`wertRefId` (Nutzerentscheidung AP-1.12) — anders als
 * der Import-Vertrag (`aussageSchema` in `./import-v1`, "mindestens eines"), weil eine direkt vom
 * Nutzer erfasste Aussage einen einzigen, eindeutigen Wert hat statt mehrerer gleichzeitig
 * belegter Werttypen. AP-1.30 PR 9a (D1): an Datumsprädikaten (`DATUMS_PRAEDIKATE`) genügt statt
 * dessen das `datum` allein — so schreibt der Import `geburtsdatum`/`todesdatum`. Die Regel steht
 * im Kern (`aussageWertVerletzung`, src/core/person/datums-wert.ts). */
export const aussageAnlegenEinSchema: z.ZodType<AussageAnlegenEin> = aussageAnlegenBasis.superRefine((ein, ctx) => {
  if (aussageWertVerletzung(ein.praedikat, { anzahlWerte: anzahlWerte(ein), hatDatum: ein.datum !== undefined }) !== null) {
    ctx.addIssue({
      code: 'custom',
      path: ['wertText'],
      message: 'Genau eines von wertText, wertZahl oder wertRefId ist Pflicht (an Datumsprädikaten genügt das Datum).',
    })
  }
})

/** Die editierbaren Felder von `aussage.aendern` (Vertragsnamen) — Werte des optionalen
 * Koaleszenz-Felds `feld` (AP-1.30 PR 4). */
export const AussageAendernFeldEnum = z.enum(['wertText', 'wertZahl', 'wertRefId', 'datum', 'konfidenz', 'begruendung', 'unsicherheit', 'gueltigVon', 'gueltigBis'])
export type AussageAendernFeld = z.infer<typeof AussageAendernFeldEnum>

/** Nutzlast von `befehl:aussage.aendern` (AP-1.29 PR-A) — s. Abschnittskommentar oben:
 * `subjektTyp`/`subjektId`/`praedikat`/`istBevorzugt` fehlen bewusst. Dieselbe Wertregel wie beim
 * Anlegen (`aussageWertVerletzung`, AP-1.12 + AP-1.30 PR 9a D1) gilt weiter. Weil das Prädikat hier
 * nicht in der Nutzlast steht, prüft das Schema nur, was ohne Prädikat entscheidbar ist (nie zwei
 * Werte; kein Wert nur mit `datum` oder `datumBeibehalten`); ob das Datum an DIESEM Prädikat als
 * Wert genügt, prüft der Handler (`src/main/befehle/aussage-aendern.ts`, `VALIDIERUNG_PFLICHTFELD`). */
export interface AussageAendernEin {
  readonly id: string
  readonly wertText?: string | undefined
  readonly wertZahl?: number | undefined
  readonly wertRefId?: string | undefined
  readonly datum?: Datumswert | undefined
  readonly konfidenz: number
  readonly begruendung?: string | undefined
  readonly unsicherheit?: string | undefined
  readonly gueltigVon?: number | undefined
  readonly gueltigBis?: number | undefined
  /** E5 (docs/80 §32 V-E5-erhalt): `true` = die gespeicherte Datumsgruppe bleibt unberührt (kein neuer
   * Datumswert, keine Rundreise der Datumsspalten). Nur ohne `datum`. Ohne das Signal ersetzt der
   * Befehl wie bisher alle Werte — ein fehlendes `datum` entfernt das gespeicherte. */
  readonly datumBeibehalten?: true | undefined
  /** AP-1.30 PR 4 (Autosave-Koaleszenz, docs/architektur.md §4.8): das EINE Feld, das dieser Aufruf
   * ändern will. Nur dann vergibt der Bus einen Koaleszenzschlüssel `Befehl:Subjekt:Feld` — und nur,
   * wenn sich gegenüber dem gespeicherten Stand tatsächlich nur dieses Feld ändert. Fehlt es, wird
   * der Aufruf nie mit einem vorigen zusammengefasst. Am Ersetzen-Verhalten ändert es nichts. */
  readonly feld?: AussageAendernFeld | undefined
}

const aussageAendernBasis = z.object({
  id: z.string(),
  wertText: z.string().optional(),
  wertZahl: z.number().optional(),
  wertRefId: z.string().optional(),
  datum: datumswertSchema.optional(),
  konfidenz: KonfidenzSchema,
  begruendung: z.string().optional(),
  unsicherheit: z.string().optional(),
  gueltigVon: z.number().int().optional(),
  gueltigBis: z.number().int().optional(),
  datumBeibehalten: z.literal(true).optional(),
  feld: AussageAendernFeldEnum.optional(),
})

export const aussageAendernEinSchema: z.ZodType<AussageAendernEin> = aussageAendernBasis.superRefine((ein, ctx) => {
  const anzahl = anzahlWerte(ein)
  if (anzahl > 1 || (anzahl === 0 && ein.datum === undefined && ein.datumBeibehalten !== true)) {
    ctx.addIssue({
      code: 'custom',
      path: ['wertText'],
      message: 'Genau eines von wertText, wertZahl oder wertRefId ist Pflicht (an Datumsprädikaten genügt das Datum).',
    })
  }
  if (ein.datumBeibehalten === true && ein.datum !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['datumBeibehalten'],
      message: 'datum und datumBeibehalten schließen sich aus.',
    })
  }
})

export interface AussageLoeschenEin {
  readonly id: string
}

export const aussageLoeschenEinSchema: z.ZodType<AussageLoeschenEin> = z.object({
  id: z.string(),
})

// -----------------------------------------------------------------------------------------------
// aussage_zitat.anlegen / aussage_zitat.loeschen (AP-1.29 PR-A, docs/schema/0002_kern.sql §2.7) —
// verknüpft/entkoppelt EINEN bestehenden Beleg (`zitat`) mit einer bestehenden `aussage`, OHNE die
// `aussage`- oder `zitat`-Zeile selbst zu berühren. `aussage_zitat` hat KEIN eigenes `id`
// (zusammengesetzter Primärschlüssel `(aussage_id, zitat_id)`, analog `ort_externe_id`) — darum
// ursprünglich zwei Befehle statt drei. Seit AP-1.34 PR-C1b (§31 U-1.34-F2) ändert
// `aussage_zitat.aendern` `feld` und Textanker einer bestehenden Verknüpfung; die Schlüssel
// (`aussage_id`, `zitat_id`) bleiben unveränderlich — ein anderer Beleg heißt lösen + neu anlegen.
// -----------------------------------------------------------------------------------------------

/** Textanker eines Belegs (AP-1.34 PR-C1a, B-01, docs/schema/0007_kennung_textanker.sql):
 * halboffenes Intervall [von, bis) in UTF-16-Codeeinheiten des Zitat-Transkripts. Als Objekt, damit
 * ein halber Anker typseitig unmöglich ist; `bis > von` prüft das Schema, Länge und Ersatzpaare
 * (F4) prüft der Handler gegen das Transkript (`src/core/beleg/textanker.ts`). */
export interface Textanker {
  readonly von: number
  readonly bis: number
}

export const textankerSchema: z.ZodType<Textanker> = z
  .object({
    von: z.number().int().min(0),
    bis: z.number().int(),
  })
  .superRefine((anker, ctx) => {
    if (anker.bis <= anker.von) {
      ctx.addIssue({ code: 'custom', path: ['bis'], message: 'Textanker: bis muss größer als von sein.' })
    }
  })

/** Nutzlast von `befehl:aussage_zitat.anlegen`. `textanker` optional (AP-1.34 PR-C1a); `feld`
 * optional (AP-1.34 PR-C1b, §31 U-1.34-F1) — fehlt es, gilt der Beleg für die ganze Aussage (NULL).
 * Das Schema prüft nur die Wertliste; ob `feld` zum `subjekt_typ` der Aussage passt, prüft der
 * Handler (`belegFeldPasst`). */
export interface AussageZitatAnlegenEin {
  readonly aussageId: string
  readonly zitatId: string
  readonly feld?: BelegFeld | undefined
  readonly textanker?: Textanker | undefined
}

export const aussageZitatAnlegenEinSchema: z.ZodType<AussageZitatAnlegenEin> = z.object({
  aussageId: z.string(),
  zitatId: z.string(),
  feld: BelegFeldEnum.optional(),
  textanker: textankerSchema.optional(),
})

/** Nutzlast von `befehl:aussage_zitat.aendern` (AP-1.34 PR-C1b, §31 U-1.34-F2): ersetzt `feld` UND
 * `textanker` einer bestehenden Verknüpfung vollständig. Beide Schlüssel sind Pflicht, `null`
 * entfernt den Wert — ein Aufrufer, der nur das Feld ändern will, muss den bestehenden Anker
 * mitschicken; ein vergessener Schlüssel löscht damit nichts still (anders als ein optionales Feld).
 * Passung zum Subjekttyp und Anker gegen das Transkript prüft der Handler. */
export interface AussageZitatAendernEin {
  readonly aussageId: string
  readonly zitatId: string
  readonly feld: BelegFeld | null
  readonly textanker: Textanker | null
}

export const aussageZitatAendernEinSchema: z.ZodType<AussageZitatAendernEin> = z.object({
  aussageId: z.string(),
  zitatId: z.string(),
  feld: BelegFeldEnum.nullable(),
  textanker: textankerSchema.nullable(),
})

/** Nutzlast von `befehl:aussage_zitat.loeschen`. */
export interface AussageZitatLoeschenEin {
  readonly aussageId: string
  readonly zitatId: string
}

export const aussageZitatLoeschenEinSchema: z.ZodType<AussageZitatLoeschenEin> = z.object({
  aussageId: z.string(),
  zitatId: z.string(),
})

// -----------------------------------------------------------------------------------------------
// ort.anlegen (AP-1.13 PR-C, docs/71_Designsystem.md §3.2) — NUR Ort + EIN primärer Ortsname
// (minimale Ortsverwaltung fürs `Ortsfeld`, direkt aus der Trefferliste heraus). Die volle
// Ortsverwaltung (zeitabhängige Namensgeschichte pflegen, politisch/kirchlich getrennte
// Zugehörigkeitsketten bearbeiten) bleibt AP-1.16 vorbehalten (CLAUDE.md §10: nicht vorgreifen) —
// ebenso KEIN `ort.aendern`/`ort.loeschen` in diesem PR und KEINE Existenz-Aussage (analog
// `name.anlegen`, ADR-026 betrifft nur belegbare Fachaussagen über Personen/Beziehungen).
// -----------------------------------------------------------------------------------------------

/** Nutzlast von `befehl:ort.anlegen`. `typ` bleibt optional — ein aus dem `Ortsfeld` heraus schnell
 * eingetippter Ortsname hat oft noch keine Einordnung (Dorf/Stadt/…), das DB-Schema erlaubt
 * `ort.typ IS NULL` genau dafür (docs/schema/0002_kern.sql §2.4). */
export interface OrtAnlegenEin {
  readonly name: string
  readonly typ?: z.infer<typeof OrtTypEnum> | undefined
  readonly notiz?: string | undefined
}

export const ortAnlegenEinSchema: z.ZodType<OrtAnlegenEin> = z.object({
  name: z.string().min(1),
  typ: OrtTypEnum.optional(),
  notiz: z.string().optional(),
})

// -----------------------------------------------------------------------------------------------
// ort.aendern (AP-1.16 PR-A) — die Stammfelder, die `ort.anlegen` NICHT setzt (Koordinaten,
// Existenzzeitraum) plus die dort schon gesetzten (`typ`, `notiz`). Analog zu
// `name-repo.ts`/`NameAendernEin`: EIN Handler für ALLE editierbaren Felder zugleich, kein
// Teil-Patch — ein weggelassenes Feld wird beim Schreiben zu `NULL` (s.
// `src/main/befehle/ort-aendern.ts`). Bewusst KEIN `ort.loeschen` in diesem Arbeitspaket
// (Kaskaden-Entscheidung offen, docs/80_Offene_Fragen.md).
// -----------------------------------------------------------------------------------------------

export interface OrtAendernEin {
  readonly id: string
  readonly typ?: z.infer<typeof OrtTypEnum> | undefined
  readonly koordinatenLat?: number | undefined
  readonly koordinatenLon?: number | undefined
  readonly existiertVon?: number | undefined
  readonly existiertBis?: number | undefined
  readonly notiz?: string | undefined
}

export const ortAendernEinSchema: z.ZodType<OrtAendernEin> = z.object({
  id: z.string(),
  typ: OrtTypEnum.optional(),
  koordinatenLat: z.number().optional(),
  koordinatenLon: z.number().optional(),
  existiertVon: z.number().int().optional(),
  existiertBis: z.number().int().optional(),
  notiz: z.string().optional(),
})

// -----------------------------------------------------------------------------------------------
// ortsname.anlegen / ortsname.aendern / ortsname.loeschen (AP-1.16 PR-A) — ein WEITERER Name
// desselben Orts mit eigenem Gültigkeitszeitraum (`gueltigVon`/`gueltigBis`) und eigenem
// `istBevorzugt`-Flag. Nutzerentscheidung dieser Abnahme (s. Auftrag): KEIN automatisches Demote
// eines bisher bevorzugten Namens beim Anlegen/Ändern eines neuen bevorzugten Namens — mehrere
// gleichzeitig `istBevorzugt = 1` markierte Namen sind in dieser Abnahme möglich, das Auflösen
// bleibt der Anzeige (`gueltigerOrtsname`, `src/core/ort/zeitbezug.ts`) bzw. einem späteren
// Arbeitspaket vorbehalten.
// -----------------------------------------------------------------------------------------------

/** Nutzlast von `befehl:ortsname.anlegen`. */
export interface OrtsnameAnlegenEin {
  readonly ortId: string
  readonly name: string
  readonly sprache?: string | undefined
  readonly gueltigVon?: number | undefined
  readonly gueltigBis?: number | undefined
  readonly istBevorzugt?: 0 | 1 | undefined
  readonly originalText?: string | undefined
}

export const ortsnameAnlegenEinSchema: z.ZodType<OrtsnameAnlegenEin> = z.object({
  ortId: z.string(),
  name: z.string().min(1),
  sprache: z.string().optional(),
  gueltigVon: z.number().int().optional(),
  gueltigBis: z.number().int().optional(),
  istBevorzugt: BoolWert.optional(),
  originalText: z.string().optional(),
})

/** Nutzlast von `befehl:ortsname.aendern` — alle editierbaren Spalten außer `ort_id` (ein
 * Ortsname wird nicht zwischen Orten verschoben; dafür gibt es `ortsname.loeschen` +
 * `ortsname.anlegen`, analog `NameAendernEin`). */
export interface OrtsnameAendernEin {
  readonly id: string
  readonly name: string
  readonly sprache?: string | undefined
  readonly gueltigVon?: number | undefined
  readonly gueltigBis?: number | undefined
  readonly istBevorzugt?: 0 | 1 | undefined
  readonly originalText?: string | undefined
}

export const ortsnameAendernEinSchema: z.ZodType<OrtsnameAendernEin> = z.object({
  id: z.string(),
  name: z.string().min(1),
  sprache: z.string().optional(),
  gueltigVon: z.number().int().optional(),
  gueltigBis: z.number().int().optional(),
  istBevorzugt: BoolWert.optional(),
  originalText: z.string().optional(),
})

export interface OrtsnameLoeschenEin {
  readonly id: string
}

export const ortsnameLoeschenEinSchema: z.ZodType<OrtsnameLoeschenEin> = z.object({
  id: z.string(),
})

// -----------------------------------------------------------------------------------------------
// ortszugehoerigkeit.anlegen / ortszugehoerigkeit.aendern / ortszugehoerigkeit.loeschen
// (AP-1.16 PR-A) — EINE Kante `(ort_id, uebergeordnet_id, art)` der zeitabhängigen
// Zugehörigkeitskette (politisch/kirchlich getrennt, s. `src/core/ort/zeitbezug.ts`).
// `ort_id`/`uebergeordnet_id`/`art` ändert man nicht (das wäre fachlich eine andere Kante) —
// `ortszugehoerigkeit.aendern` editiert darum NUR `gueltigVon`/`gueltigBis`, analog
// `ElternschaftAendernEin`. Zyklusfreiheit prüft der Handler über
// `src/core/ort/zyklus.ts::wuerdeZyklusErzeugen` (NUR gegen die bestehenden Kanten DERSELBEN
// `art` — kein Zod-Refinement, weil das den gesamten bestehenden Graphen dieser `art` bräuchte,
// den ein reines Schema nicht sieht).
// -----------------------------------------------------------------------------------------------

export interface OrtszugehoerigkeitAnlegenEin {
  readonly ortId: string
  readonly uebergeordnetId: string
  readonly art: z.infer<typeof OrtszugehoerigkeitArtEnum>
  readonly gueltigVon?: number | undefined
  readonly gueltigBis?: number | undefined
}

export const ortszugehoerigkeitAnlegenEinSchema: z.ZodType<OrtszugehoerigkeitAnlegenEin> = z.object({
  ortId: z.string(),
  uebergeordnetId: z.string(),
  art: OrtszugehoerigkeitArtEnum,
  gueltigVon: z.number().int().optional(),
  gueltigBis: z.number().int().optional(),
})

/** Nutzlast von `befehl:ortszugehoerigkeit.aendern` — NUR `gueltigVon`/`gueltigBis` (s.
 * Abschnittskommentar oben). */
export interface OrtszugehoerigkeitAendernEin {
  readonly id: string
  readonly gueltigVon?: number | undefined
  readonly gueltigBis?: number | undefined
}

export const ortszugehoerigkeitAendernEinSchema: z.ZodType<OrtszugehoerigkeitAendernEin> = z.object({
  id: z.string(),
  gueltigVon: z.number().int().optional(),
  gueltigBis: z.number().int().optional(),
})

export interface OrtszugehoerigkeitLoeschenEin {
  readonly id: string
}

export const ortszugehoerigkeitLoeschenEinSchema: z.ZodType<OrtszugehoerigkeitLoeschenEin> = z.object({
  id: z.string(),
})

// -----------------------------------------------------------------------------------------------
// ort-externe-id.anlegen / ort-externe-id.loeschen (AP-1.16 PR-A) — `ort_externe_id` hat KEIN
// eigenes `id` (Verknüpfungstabelle, Primärschlüssel `(ort_id, system)`, s.
// `docs/schema/0002_kern.sql` §2.4) — darum kein `ort-externe-id.aendern` (ein geänderter `wert`
// bei gleichbleibendem `(ortId, system)` ist `loeschen` + `anlegen`, kein drittes Verb nötig).
// -----------------------------------------------------------------------------------------------

export interface OrtExterneIdAnlegenEin {
  readonly ortId: string
  readonly system: z.infer<typeof ExterneIdSystemEnum>
  readonly wert: string
}

export const ortExterneIdAnlegenEinSchema: z.ZodType<OrtExterneIdAnlegenEin> = z.object({
  ortId: z.string(),
  system: ExterneIdSystemEnum,
  wert: z.string().min(1),
})

export interface OrtExterneIdLoeschenEin {
  readonly ortId: string
  readonly system: z.infer<typeof ExterneIdSystemEnum>
}

export const ortExterneIdLoeschenEinSchema: z.ZodType<OrtExterneIdLoeschenEin> = z.object({
  ortId: z.string(),
  system: ExterneIdSystemEnum,
})

// -----------------------------------------------------------------------------------------------
// archiv.anlegen / archiv.aendern (AP-1.17 PR-A1, B-07, docs/schema/0002_kern.sql §2.7) — manuelle
// Archivverwaltung: EIN Stammsatz mit `name` (Pflicht, NOT NULL in der Tabelle), optionalem `ortId`
// (FK, ON DELETE SET NULL) und den freien Feldern `kontakt`/`url`/`notiz`. `archiv.aendern` editiert
// ALLE editierbaren Spalten in einem Schritt, kein Teil-Patch (analog `OrtAendernEin`/
// `NameAendernEin`) — ein weggelassenes optionales Feld wird beim Schreiben zu `NULL`. Bewusst KEIN
// `archiv.loeschen` in diesem PR (Kaskaden-Entscheidung offen, analog `ort.loeschen`,
// docs/80_Offene_Fragen.md).
// -----------------------------------------------------------------------------------------------

/** Nutzlast von `befehl:archiv.anlegen`. */
export interface ArchivAnlegenEin {
  readonly name: string
  readonly ortId?: string | undefined
  readonly kontakt?: string | undefined
  readonly url?: string | undefined
  readonly notiz?: string | undefined
}

export const archivAnlegenEinSchema: z.ZodType<ArchivAnlegenEin> = z.object({
  name: z.string().min(1),
  ortId: z.string().optional(),
  kontakt: z.string().optional(),
  url: z.string().optional(),
  notiz: z.string().optional(),
})

/** Nutzlast von `befehl:archiv.aendern` — alle editierbaren Spalten (s. Abschnittskommentar oben). */
export interface ArchivAendernEin {
  readonly id: string
  readonly name: string
  readonly ortId?: string | undefined
  readonly kontakt?: string | undefined
  readonly url?: string | undefined
  readonly notiz?: string | undefined
}

export const archivAendernEinSchema: z.ZodType<ArchivAendernEin> = z.object({
  id: z.string(),
  name: z.string().min(1),
  ortId: z.string().optional(),
  kontakt: z.string().optional(),
  url: z.string().optional(),
  notiz: z.string().optional(),
})

// -----------------------------------------------------------------------------------------------
// quelle.anlegen / quelle.aendern (AP-1.17 PR-A2, docs/schema/0002_kern.sql §2.7 + §2.15
// „mündlich") — manuelle Quellenverwaltung: `typ` ist Pflicht (NOT NULL + CHECK in der Tabelle),
// alle anderen Spalten sind optionale Freitext-/Verweisfelder, inklusive des „mündlich"-Blocks
// (`informantPersonId`/`gespraechsdatum`/`form`/`unmittelbarkeit`/`audioMediumId`) — der Block ist
// bewusst NICHT auf `typ === 'muendlich'` beschränkt, dieselbe Freiheit wie der Importvertrag
// (56_Import_Vertrag.md §2.15) lässt ihn bei jedem `typ` zu. `quelle.aendern` editiert ALLE
// editierbaren Spalten in einem Schritt, kein Teil-Patch (analog `ArchivAendernEin`) — ein
// weggelassenes optionales Feld wird beim Schreiben zu `NULL`. Enums werden aus `./quelle`
// wiederverwendet (dieselben `CHECK`-Klauseln, s. Kopfkommentar dort), `Datumswert`/
// `datumswertSchema` aus `./import-v1` (dieselbe Vertragsform wie bei `ereignis.anlegen`/
// `aendern`, s. Importkommentar oben). Bewusst KEIN `quelle.loeschen` in diesem PR (Kaskaden-
// Entscheidung offen, analog `ort.loeschen`, docs/80_Offene_Fragen.md). Die Zitat-Schreibbefehle
// (`zitat.anlegen`/`aendern`/`loeschen`) folgen weiter unten (PR-A3) — `zitatIdsSchema` oben
// bleibt für Aussagen, nicht für Quellen.
// -----------------------------------------------------------------------------------------------

/** Nutzlast von `befehl:quelle.anlegen`. */
export interface QuelleAnlegenEin {
  readonly typ: z.infer<typeof QuelleTypEnum>
  readonly titel?: string | undefined
  readonly autor?: string | undefined
  readonly verlag?: string | undefined
  readonly jahr?: number | undefined
  readonly art?: z.infer<typeof QuelleArtEnum> | undefined
  readonly informationsart?: z.infer<typeof InformationsartEnum> | undefined
  readonly archivId?: string | undefined
  readonly signatur?: string | undefined
  readonly notiz?: string | undefined
  readonly informantPersonId?: string | undefined
  readonly gespraechsdatum?: Datumswert | undefined
  readonly form?: z.infer<typeof QuelleFormEnum> | undefined
  readonly unmittelbarkeit?: z.infer<typeof UnmittelbarkeitEnum> | undefined
  readonly audioMediumId?: string | undefined
}

export const quelleAnlegenEinSchema: z.ZodType<QuelleAnlegenEin> = z.object({
  typ: QuelleTypEnum,
  titel: z.string().optional(),
  autor: z.string().optional(),
  verlag: z.string().optional(),
  jahr: z.number().int().optional(),
  art: QuelleArtEnum.optional(),
  informationsart: InformationsartEnum.optional(),
  archivId: z.string().optional(),
  signatur: z.string().optional(),
  notiz: z.string().optional(),
  informantPersonId: z.string().optional(),
  gespraechsdatum: datumswertSchema.optional(),
  form: QuelleFormEnum.optional(),
  unmittelbarkeit: UnmittelbarkeitEnum.optional(),
  audioMediumId: z.string().optional(),
})

/** Nutzlast von `befehl:quelle.aendern` — alle editierbaren Spalten (s. Abschnittskommentar oben). */
export interface QuelleAendernEin {
  readonly id: string
  readonly typ: z.infer<typeof QuelleTypEnum>
  readonly titel?: string | undefined
  readonly autor?: string | undefined
  readonly verlag?: string | undefined
  readonly jahr?: number | undefined
  readonly art?: z.infer<typeof QuelleArtEnum> | undefined
  readonly informationsart?: z.infer<typeof InformationsartEnum> | undefined
  readonly archivId?: string | undefined
  readonly signatur?: string | undefined
  readonly notiz?: string | undefined
  readonly informantPersonId?: string | undefined
  readonly gespraechsdatum?: Datumswert | undefined
  readonly form?: z.infer<typeof QuelleFormEnum> | undefined
  readonly unmittelbarkeit?: z.infer<typeof UnmittelbarkeitEnum> | undefined
  readonly audioMediumId?: string | undefined
}

export const quelleAendernEinSchema: z.ZodType<QuelleAendernEin> = z.object({
  id: z.string(),
  typ: QuelleTypEnum,
  titel: z.string().optional(),
  autor: z.string().optional(),
  verlag: z.string().optional(),
  jahr: z.number().int().optional(),
  art: QuelleArtEnum.optional(),
  informationsart: InformationsartEnum.optional(),
  archivId: z.string().optional(),
  signatur: z.string().optional(),
  notiz: z.string().optional(),
  informantPersonId: z.string().optional(),
  gespraechsdatum: datumswertSchema.optional(),
  form: QuelleFormEnum.optional(),
  unmittelbarkeit: UnmittelbarkeitEnum.optional(),
  audioMediumId: z.string().optional(),
})

// -----------------------------------------------------------------------------------------------
// zitat.anlegen / zitat.aendern / zitat.loeschen (AP-1.17 PR-A3, docs/schema/0002_kern.sql §2.7) —
// manuelle Zitatverwaltung: `quelleId` ist Pflicht (NOT NULL + `ON DELETE CASCADE` in der
// Tabelle), alle anderen Spalten sind optionale Freitext-/Verweisfelder, inklusive des
// `zugriffsdatum`-Blocks (analog `gespraechsdatum` bei `quelle`, `Datumswert`/`datumswertSchema`
// aus `./import-v1`, dieselbe Vertragsform). `konfidenz` ist — anders als beim Importvertrag
// (`belegSchema`, Pflicht) — optional, weil ein von Hand erfasstes Zitat zunächst ohne
// Einschätzung stehen können muss; die Spalte selbst ist nullable (docs/schema/0002_kern.sql).
// `zitat.aendern` editiert ALLE editierbaren Spalten in einem Schritt, kein Teil-Patch (analog
// `QuelleAendernEin`) — ein weggelassenes optionales Feld wird beim Schreiben zu `NULL`.
// `zitat.loeschen` gibt es hier, anders als `quelle.loeschen`/`archiv.loeschen`/`ort.loeschen`
// (Kaskaden-Entscheidung dort weiterhin offen) — ein Zitat ist ein unselbstständiges Detail einer
// Quelle, seine Löschung kaskadiert DB-seitig nur auf seine eigenen `aussage_zitat`-Verknüpfungen
// und `persona`-Zuordnungen (docs/80_Offene_Fragen.md §29).
// -----------------------------------------------------------------------------------------------

/** Nutzlast von `befehl:zitat.anlegen`. */
export interface ZitatAnlegenEin {
  readonly quelleId: string
  readonly seite?: string | undefined
  readonly eintragsnummer?: string | undefined
  readonly band?: string | undefined
  readonly jahr?: number | undefined
  readonly zugriffsdatum?: Datumswert | undefined
  readonly zeitmarkeSekunden?: number | undefined
  readonly digitalisatUrl?: string | undefined
  readonly transkript?: string | undefined
  readonly uebersetzung?: string | undefined
  readonly konfidenz?: z.infer<typeof KonfidenzSchema> | undefined
  readonly mediumId?: string | undefined
}

export const zitatAnlegenEinSchema: z.ZodType<ZitatAnlegenEin> = z.object({
  quelleId: z.string(),
  seite: z.string().optional(),
  eintragsnummer: z.string().optional(),
  band: z.string().optional(),
  jahr: z.number().int().optional(),
  zugriffsdatum: datumswertSchema.optional(),
  zeitmarkeSekunden: z.number().optional(),
  digitalisatUrl: z.string().optional(),
  transkript: z.string().optional(),
  uebersetzung: z.string().optional(),
  konfidenz: KonfidenzSchema.optional(),
  mediumId: z.string().optional(),
})

/** Nutzlast von `befehl:zitat.aendern` — alle editierbaren Spalten (s. Abschnittskommentar oben). */
export interface ZitatAendernEin {
  readonly id: string
  readonly quelleId: string
  readonly seite?: string | undefined
  readonly eintragsnummer?: string | undefined
  readonly band?: string | undefined
  readonly jahr?: number | undefined
  readonly zugriffsdatum?: Datumswert | undefined
  readonly zeitmarkeSekunden?: number | undefined
  readonly digitalisatUrl?: string | undefined
  readonly transkript?: string | undefined
  readonly uebersetzung?: string | undefined
  readonly konfidenz?: z.infer<typeof KonfidenzSchema> | undefined
  readonly mediumId?: string | undefined
}

export const zitatAendernEinSchema: z.ZodType<ZitatAendernEin> = z.object({
  id: z.string(),
  quelleId: z.string(),
  seite: z.string().optional(),
  eintragsnummer: z.string().optional(),
  band: z.string().optional(),
  jahr: z.number().int().optional(),
  zugriffsdatum: datumswertSchema.optional(),
  zeitmarkeSekunden: z.number().optional(),
  digitalisatUrl: z.string().optional(),
  transkript: z.string().optional(),
  uebersetzung: z.string().optional(),
  konfidenz: KonfidenzSchema.optional(),
  mediumId: z.string().optional(),
})

/** Nutzlast von `befehl:zitat.loeschen`. */
export interface ZitatLoeschenEin {
  readonly id: string
}

export const zitatLoeschenEinSchema: z.ZodType<ZitatLoeschenEin> = z.object({
  id: z.string(),
})

/**
 * Nutzlast von `befehl:negativbefund.anlegen` (AP-1.17 PR-A4, docs/schema/0002_kern.sql §2.7).
 * Anders als `zitat`/`quelle` ist `negativbefund` eine eigenständige, personengebundene Tabelle —
 * der Befund „an Ort X im Zeitraum Y wurde Person Z gesucht und NICHT gefunden". `gesuchtePersonId`
 * ist Pflicht (FK → `person`, CASCADE); `quelleId` ist optional (FK → `quelle`, SET NULL), analog
 * `zitat.quelleId`. `zeitraumVon`/`zeitraumBis` sind einfache `INTEGER`-Spalten (E-8), keine
 * Datumsgruppe — `datumDerPruefung` ebenso eine einfache `TEXT`-Spalte.
 */
export interface NegativbefundAnlegenEin {
  readonly gesuchtePersonId: string
  readonly quelleId?: string | undefined
  readonly gesuchtesPraedikat?: string | undefined
  readonly zeitraumVon?: number | undefined
  readonly zeitraumBis?: number | undefined
  readonly beschreibung?: string | undefined
  readonly datumDerPruefung?: string | undefined
}

export const negativbefundAnlegenEinSchema: z.ZodType<NegativbefundAnlegenEin> = z.object({
  gesuchtePersonId: z.string(),
  quelleId: z.string().optional(),
  gesuchtesPraedikat: z.string().optional(),
  zeitraumVon: z.number().int().optional(),
  zeitraumBis: z.number().int().optional(),
  beschreibung: z.string().optional(),
  datumDerPruefung: z.string().optional(),
})

/** Nutzlast von `befehl:negativbefund.aendern` — alle editierbaren Spalten (s. Abschnittskommentar oben). */
export interface NegativbefundAendernEin {
  readonly id: string
  readonly gesuchtePersonId: string
  readonly quelleId?: string | undefined
  readonly gesuchtesPraedikat?: string | undefined
  readonly zeitraumVon?: number | undefined
  readonly zeitraumBis?: number | undefined
  readonly beschreibung?: string | undefined
  readonly datumDerPruefung?: string | undefined
}

export const negativbefundAendernEinSchema: z.ZodType<NegativbefundAendernEin> = z.object({
  id: z.string(),
  gesuchtePersonId: z.string(),
  quelleId: z.string().optional(),
  gesuchtesPraedikat: z.string().optional(),
  zeitraumVon: z.number().int().optional(),
  zeitraumBis: z.number().int().optional(),
  beschreibung: z.string().optional(),
  datumDerPruefung: z.string().optional(),
})

/** Nutzlast von `befehl:negativbefund.loeschen`. */
export interface NegativbefundLoeschenEin {
  readonly id: string
}

export const negativbefundLoeschenEinSchema: z.ZodType<NegativbefundLoeschenEin> = z.object({
  id: z.string(),
})
