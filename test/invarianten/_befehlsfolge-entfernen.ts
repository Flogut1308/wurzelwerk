// AP-1.30 PR 14P (Prüfpfad-Folge zu #227, docs/80 §33 V-130-14-befehle, -kante, -angaben, -grund,
// -platzhalter-bleibt, -undo) — geschützter Prüfpfad (CLAUDE.md §5/§13, ADR-025). Entfernen-Teil des
// Befehlsfolge-Generators (`_befehlsfolge-generator.ts`): `person.mitAngabenLoeschen` und
// `person.zumPlatzhalter`, mit gültigen UND absichtlich ungültigen Aufrufen. Ausgelagert wie
// `_befehlsfolge-uebernehmen.ts`: dieses Modul importiert den Generator NICHT; was es vom Generatorzustand
// braucht, beschreibt `EntfernenZustand` strukturell.
//
// WAHL DES BEFEHLS: aus dem MODELL, nicht aus der Datenbank. `kantenImModell()` zählt die Kanten der Person
// aus den vom Generator mitgeführten Listen (Elternschaften, Partnerschaften, Ereignisse samt Beteiligten),
// `entfernenArt()` (`src/core/person/entfernen.ts`, dieselbe reine Kernregel, die UI und Handler benutzen)
// entscheidet. Der Handler prüft dieselbe Regel gegen `kantenZaehlen()` (SQL) — weichen Modell und Datenbank
// ab, lehnt er mit `KONFLIKT_*` ab und der Generator wirft (der Befehl gilt als gültig gewählt). Assoziation
// und Merge-Protokoll erzeugt kein Befehl; das Modell führt sie trotzdem (`assoziationen`/`mergeProtokolle`),
// gefüllt nur von Tests, die sie als Altbestand einspielen (`entfernen-angaben.test.ts`) — sonst leer.
//
// WEGE (eine Aktion `entfernen`, der Weg ist Teil der Aktion):
// - `passend`: eine lebende Person, der Befehl nach `entfernenArt()`.
// - `erneut`: wie `passend`, aber bevorzugt eine Person, die schon Platzhalter ist (`ist_platzhalter = 1`,
//   etwa nach einem früheren `zumPlatzhalter`) — deckt „Grund bleibt" und den No-op ohne Restangaben
//   (V-130-14-platzhalter-bleibt). Ohne Platzhalter wie `passend`.
// - `geteiltesEreignis`: VORLAUF `ereignis.anlegen` mit der Person und einer zweiten (Kante „Beteiligung an
//   einem Ereignis mit mindestens zwei Beteiligten", V-130-14-kante), danach der Befehl nach `entfernenArt()`.
// - `zweiRollen`: VORLAUF `ereignis.anlegen` mit der Person in zwei Rollen (zählt als EINE Person, also als
//   Angabe, nicht als Kante), danach der Befehl nach `entfernenArt()`.
// - `ablehnung`: der jeweils ANDERE Befehl (Grundsatz E-B2-2) — verlangt `KONFLIKT_PERSON_HAT_BEZIEHUNGEN`
//   bzw. `KONFLIKT_PERSON_OHNE_BEZIEHUNGEN`, keine neue Transaktion, bitgleichen kanonischen Abzug.
// Nach jedem Vorlauf ruft das Modul `zwischenSchritt()` (eigener Undo-Schritt, s. `undo-bitgleich.test.ts`).
//
// ORAKEL HIER (am Stand VORHER, eigene SQL-Sicht, nicht die Repository-Funktionen): `zumPlatzhalter` legt
// genau dann KEINE Transaktion an, wenn die Person schon Platzhalter war und keine Angabe mehr trägt
// (V-130-14-platzhalter-bleibt, No-op) — dann ist auch der kanonische Abzug unverändert; sonst entsteht genau
// eine neue Transaktion (V-130-14-undo). `mitAngabenLoeschen` legt immer eine an. Abweichung → Wurf. Das
// vollständige Angaben-/Kanten-Orakel steht in `entfernen-angaben.test.ts`.
//
// ZUSTANDSPFLEGE (damit Folgebefehle gültig bleiben, statt durch Ablehnungen „grün" zu werden): nach beiden
// Befehlen fallen die Formen der Person (`namen`/`namensformen`/`uebernahmeFormen`), ihre eigenen Ereignisse
// (alle Beteiligten = die Person) samt Beteiligungen, die Aussagen über Person, Formen und eigene Ereignisse
// samt Verknüpfungen und Dreiklängen sowie ihre Negativbefunde aus dem Modell; nach `mitAngabenLoeschen`
// zusätzlich die Person selbst. Kanten und geteilte Ereignisse bleiben.
import fc from 'fast-check'
import { entfernenArt, type EntfernenArt, type KantenZaehlung } from '../../src/core/person/entfernen'
import type { Tx } from '../../src/main/repositories/basis'
import { EreignisTypEnum } from '../../src/shared/schemata/ereignis'
import { befehl, txFingerabdruck, type Zweig } from './_befehlsfolge-beleg'
import { ablehnungVerlangen } from './_befehlsfolge-namensteile'
import { kanonischerAbzug } from './_kanonischer-abzug'

type EreignisTyp = (typeof EreignisTypEnum.options)[number]

export type EntfernenWeg = 'passend' | 'erneut' | 'geteiltesEreignis' | 'zweiRollen' | 'ablehnung'

export interface AktionEntfernen {
  readonly art: 'entfernen'
  readonly weg: EntfernenWeg
  readonly zielRoh: number
  /** Die zweite Person im Vorlauf `geteiltesEreignis`. */
  readonly andereRoh: number
  /** Ereignistyp im Vorlauf. */
  readonly typ: EreignisTyp
}

export type EntfernenBefehl = 'person.mitAngabenLoeschen' | 'person.zumPlatzhalter'

/** Der zuletzt erfolgreich ausgeführte Entfernen-Befehl (zu Beginn jeder Aktion zurückgesetzt, s.
 * `aktionAusfuehren()`), für die Orakel in `entfernen-angaben.test.ts`. */
export interface EntfernungInfo {
  readonly personId: string
  readonly befehl: EntfernenBefehl
}

interface PersonBezug {
  readonly id: string
  readonly personId: string
}

type AussageSubjekt = 'person' | 'name' | 'elternschaft' | 'partnerschaft' | 'ereignis'

/** Was dieses Modul vom Generatorzustand braucht (strukturell, s. Modul-Kommentar). */
export interface EntfernenZustand {
  personIds: string[]
  namen: PersonBezug[]
  namensformen: PersonBezug[]
  uebernahmeFormen: PersonBezug[]
  readonly elternschaften: readonly { readonly elternteilId: string; readonly kindId: string }[]
  readonly partnerschaften: readonly { readonly personIds: readonly string[] }[]
  readonly assoziationen: readonly { readonly personAId: string; readonly personBId: string }[]
  readonly mergeProtokolle: readonly { readonly zielPersonId: string; readonly quellPersonId: string }[]
  ereignisse: { readonly id: string; readonly personIds: readonly string[] }[]
  beteiligungen: { readonly id: string; readonly ereignisId: string; readonly personId: string }[]
  aussagen: { readonly id: string; readonly subjektTyp: AussageSubjekt; readonly subjektId: string; readonly istExistenz: boolean }[]
  aussageTripel: { readonly subjektTyp: AussageSubjekt; readonly subjektId: string; readonly praedikat: string }[]
  aussageZitatVerknuepfungen: { readonly aussageId: string; readonly zitatId: string }[]
  negativbefundIds: PersonBezug[]
  entfernung: EntfernungInfo | undefined
  readonly zwischenSchritt: () => void
}

function weg(gewicht: number, w: EntfernenWeg): { readonly weight: number; readonly arbitrary: fc.Arbitrary<EntfernenWeg> } {
  return { weight: gewicht, arbitrary: fc.constant<EntfernenWeg>(w) }
}

/** Gewichte: `passend` dreifach, `geteiltesEreignis`/`ablehnung` doppelt, `erneut`/`zweiRollen` einfach. */
export function entfernenAktionArbitrary(): fc.Arbitrary<AktionEntfernen> {
  return fc
    .record({
      weg: fc.oneof(weg(3, 'passend'), weg(1, 'erneut'), weg(2, 'geteiltesEreignis'), weg(1, 'zweiRollen'), weg(2, 'ablehnung')),
      zielRoh: fc.nat(),
      andereRoh: fc.nat(),
      typ: fc.constantFrom(...EreignisTypEnum.options),
    })
    .map((r): AktionEntfernen => ({ art: 'entfernen', ...r }))
}

/** Kanten der Person im MODELL (V-130-14-kante): Assoziation und Merge-Protokoll erzeugt kein Befehl (nur als
 * Altbestand eines Tests im Modell); eine geteilte Beteiligung ist ein Ereignis, an dem die Person und mindestens eine ANDERE Person beteiligt sind. */
export function kantenImModell(zustand: EntfernenZustand, personId: string): KantenZaehlung {
  return {
    elternschaftAlsElternteil: zustand.elternschaften.filter((e) => e.elternteilId === personId).length,
    elternschaftAlsKind: zustand.elternschaften.filter((e) => e.kindId === personId).length,
    partnerschaften: zustand.partnerschaften.filter((p) => p.personIds.includes(personId)).length,
    assoziationen: zustand.assoziationen.filter((a) => a.personAId === personId || a.personBId === personId).length,
    mergeProtokolle: zustand.mergeProtokolle.filter((m) => m.zielPersonId === personId || m.quellPersonId === personId).length,
    geteilteBeteiligungen: zustand.ereignisse.filter((e) => e.personIds.includes(personId) && e.personIds.some((p) => p !== personId)).length,
  }
}

function zielAus<T>(liste: readonly T[], roh: number): T | undefined {
  return liste.length === 0 ? undefined : liste[roh % liste.length]
}

interface VorherZeile {
  readonly angaben: number
  readonly eigene: number
  readonly eigeneZweiRollen: number
  readonly istPlatzhalter: number
}

/** Stand der Person VOR dem Befehl, eigene SQL-Sicht (V-130-14-angaben): Anzahl ihrer Angaben (Formen, Aussagen
 * über Person/Formen/Diagnosen/Risikofaktoren/eigene Ereignisse, Feldwerte, Diagnosen, Risikofaktoren,
 * Negativbefunde, Bildzuordnungen und -regionen, Persona-Zuordnungen, eigene Ereignisse, Notiz, Unsicherheit). */
function vorherLesen(db: Tx, personId: string): VorherZeile {
  const zeile = db
    .prepare<{ readonly p: string }, VorherZeile>(
      `WITH eigene AS (
         SELECT b.ereignis_id AS id, COUNT(*) AS rollen FROM beteiligung b
         WHERE b.person_id = @p
           AND NOT EXISTS (SELECT 1 FROM beteiligung x WHERE x.ereignis_id = b.ereignis_id AND x.person_id <> @p)
         GROUP BY b.ereignis_id
       ), formen AS (SELECT id FROM name_form WHERE person_id = @p)
       SELECT
         (SELECT COUNT(*) FROM formen)
         + (SELECT COUNT(*) FROM aussage WHERE (subjekt_typ = 'person' AND subjekt_id = @p)
              OR (subjekt_typ = 'name' AND subjekt_id IN (SELECT id FROM formen))
              OR (subjekt_typ = 'ereignis' AND subjekt_id IN (SELECT id FROM eigene))
              OR (subjekt_typ = 'diagnose' AND subjekt_id IN (SELECT id FROM diagnose WHERE person_id = @p))
              OR (subjekt_typ = 'risikofaktor' AND subjekt_id IN (SELECT id FROM risikofaktor WHERE person_id = @p)))
         + (SELECT COUNT(*) FROM feld_wert WHERE (subjekt_typ = 'person' AND subjekt_id = @p)
              OR (subjekt_typ = 'ereignis' AND subjekt_id IN (SELECT id FROM eigene)))
         + (SELECT COUNT(*) FROM medium_zuordnung WHERE (subjekt_typ = 'person' AND subjekt_id = @p)
              OR (subjekt_typ = 'name' AND subjekt_id IN (SELECT id FROM formen))
              OR (subjekt_typ = 'ereignis' AND subjekt_id IN (SELECT id FROM eigene)))
         + (SELECT COUNT(*) FROM medium_region WHERE person_id = @p)
         + (SELECT COUNT(*) FROM diagnose WHERE person_id = @p)
         + (SELECT COUNT(*) FROM risikofaktor WHERE person_id = @p)
         + (SELECT COUNT(*) FROM negativbefund WHERE gesuchte_person_id = @p)
         + (SELECT COUNT(*) FROM persona WHERE person_id = @p)
         + (SELECT COUNT(*) FROM eigene)
         + (SELECT COUNT(*) FROM person WHERE id = @p AND (notiz IS NOT NULL OR unsicherheit IS NOT NULL)) AS angaben,
         (SELECT COUNT(*) FROM eigene) AS eigene,
         (SELECT COUNT(*) FROM eigene WHERE rollen >= 2) AS eigeneZweiRollen,
         (SELECT ist_platzhalter FROM person WHERE id = @p) AS istPlatzhalter`,
    )
    .get({ p: personId })
  if (zeile === undefined) {
    throw new Error('entfernen: Stand vorher ohne Zeile — unerreichbar (Skalarabfrage).')
  }
  return zeile
}

function platzhalterIds(db: Tx, personIds: readonly string[]): readonly string[] {
  const platzhalter = new Set(
    db
      .prepare<[], { readonly id: string }>('SELECT id FROM person WHERE ist_platzhalter = 1')
      .all()
      .map((z) => z.id),
  )
  return personIds.filter((id) => platzhalter.has(id))
}

/** Vorlauf: `ereignis.anlegen` mit den gegebenen Beteiligungen; trägt Ereignis, Beteiligungen und die
 * Existenz-Aussage ins Modell ein und meldet den Zwischenschritt. */
function ereignisVorlauf(
  db: Tx,
  zustand: EntfernenZustand,
  zweige: Zweig[],
  typ: EreignisTyp,
  beteiligungen: readonly { readonly personId: string; readonly rolle: 'hauptperson' | 'pate' | 'vater' }[],
): void {
  const { id } = befehl(zweige, db, 'ereignis.anlegen', { typ, beteiligungen: [...beteiligungen], konfidenz: 3, beschreibung: 'Vorlauf Entfernen' })
  zustand.ereignisse.push({ id, personIds: beteiligungen.map((b) => b.personId) })
  for (const b of db
    .prepare<{ readonly id: string }, { readonly id: string; readonly personId: string }>(
      'SELECT id, person_id AS personId FROM beteiligung WHERE ereignis_id = @id ORDER BY id',
    )
    .all({ id })) {
    zustand.beteiligungen.push({ id: b.id, ereignisId: id, personId: b.personId })
  }
  const existenz = db
    .prepare<{ readonly id: string }, { readonly id: string }>(
      "SELECT id FROM aussage WHERE subjekt_typ = 'ereignis' AND subjekt_id = @id AND praedikat = 'existenz' ORDER BY id LIMIT 1",
    )
    .get({ id })
  if (existenz === undefined) {
    throw new Error('entfernen: ereignis.anlegen ohne Existenz-Aussage — unerreichbar.')
  }
  zustand.aussagen.push({ id: existenz.id, subjektTyp: 'ereignis', subjektId: id, istExistenz: true })
  zustand.zwischenSchritt()
}

/** Zieht das Modell nach einem erfolgreichen Entfernen der Person nach (s. Modul-Kommentar ZUSTANDSPFLEGE). */
function zustandNachziehen(zustand: EntfernenZustand, personId: string, formIdsVorher: readonly string[], geloescht: boolean): void {
  const formIds = new Set([
    ...formIdsVorher,
    ...[...zustand.namen, ...zustand.namensformen, ...zustand.uebernahmeFormen].filter((n) => n.personId === personId).map((n) => n.id),
  ])
  const eigene = new Set(zustand.ereignisse.filter((e) => e.personIds.length > 0 && e.personIds.every((p) => p === personId)).map((e) => e.id))
  const betroffen = (typ: AussageSubjekt, id: string): boolean =>
    (typ === 'person' && id === personId) || (typ === 'name' && formIds.has(id)) || (typ === 'ereignis' && eigene.has(id))

  zustand.namen = zustand.namen.filter((n) => n.personId !== personId)
  zustand.namensformen = zustand.namensformen.filter((n) => n.personId !== personId)
  zustand.uebernahmeFormen = zustand.uebernahmeFormen.filter((n) => n.personId !== personId)
  zustand.ereignisse = zustand.ereignisse.filter((e) => !eigene.has(e.id))
  zustand.beteiligungen = zustand.beteiligungen.filter((b) => !eigene.has(b.ereignisId))
  const entfernteAussagen = new Set(zustand.aussagen.filter((a) => betroffen(a.subjektTyp, a.subjektId)).map((a) => a.id))
  zustand.aussagen = zustand.aussagen.filter((a) => !entfernteAussagen.has(a.id))
  zustand.aussageTripel = zustand.aussageTripel.filter((t) => !betroffen(t.subjektTyp, t.subjektId))
  zustand.aussageZitatVerknuepfungen = zustand.aussageZitatVerknuepfungen.filter((v) => !entfernteAussagen.has(v.aussageId))
  zustand.negativbefundIds = zustand.negativbefundIds.filter((n) => n.personId !== personId)
  if (geloescht) {
    zustand.personIds = zustand.personIds.filter((id) => id !== personId)
  }
}

function zielWaehlen(db: Tx, zustand: EntfernenZustand, aktion: AktionEntfernen): string | undefined {
  if (aktion.weg === 'erneut') {
    return zielAus(platzhalterIds(db, zustand.personIds), aktion.zielRoh) ?? zielAus(zustand.personIds, aktion.zielRoh)
  }
  return zielAus(zustand.personIds, aktion.zielRoh)
}

/** Führt eine `entfernen`-Aktion aus (s. Modul-Kommentar). Ohne lebende Person ein No-op. */
export function entfernenAusfuehren(db: Tx, zustand: EntfernenZustand, aktion: AktionEntfernen, zweige: Zweig[]): void {
  const personId = zielWaehlen(db, zustand, aktion)
  if (personId === undefined) {
    return
  }
  if (aktion.weg === 'geteiltesEreignis') {
    const andere = zielAus(
      zustand.personIds.filter((id) => id !== personId),
      aktion.andereRoh,
    )
    if (andere === undefined) {
      return
    }
    ereignisVorlauf(db, zustand, zweige, aktion.typ, [
      { personId, rolle: 'hauptperson' },
      { personId: andere, rolle: 'pate' },
    ])
  } else if (aktion.weg === 'zweiRollen') {
    ereignisVorlauf(db, zustand, zweige, aktion.typ, [
      { personId, rolle: 'hauptperson' },
      { personId, rolle: 'vater' },
    ])
  }

  const kanten = kantenImModell(zustand, personId)
  const art: EntfernenArt = entfernenArt(kanten)

  if (aktion.weg === 'ablehnung') {
    if (art === 'loeschen') {
      ablehnungVerlangen(db, 'entfernen.ohneBeziehungen', 'KONFLIKT_PERSON_OHNE_BEZIEHUNGEN', () => {
        befehl(zweige, db, 'person.zumPlatzhalter', { id: personId })
      })
      zweige.push('ablehnung.entfernen.ohneBeziehungen')
    } else {
      ablehnungVerlangen(db, 'entfernen.hatBeziehungen', 'KONFLIKT_PERSON_HAT_BEZIEHUNGEN', () => {
        befehl(zweige, db, 'person.mitAngabenLoeschen', { id: personId })
      })
      zweige.push('ablehnung.entfernen.hatBeziehungen')
    }
    return
  }

  const vorher = vorherLesen(db, personId)
  const formIdsVorher = db
    .prepare<{ readonly p: string }, { readonly id: string }>('SELECT id FROM name_form WHERE person_id = @p')
    .all({ p: personId })
    .map((z) => z.id)
  const txVorher = txFingerabdruck(db)

  if (art === 'loeschen') {
    befehl(zweige, db, 'person.mitAngabenLoeschen', { id: personId })
    if (txFingerabdruck(db) === txVorher) {
      throw new Error('entfernen: person.mitAngabenLoeschen ohne Transaktion — die Person ist danach noch da oder nichts wurde journalisiert.')
    }
    if (vorher.angaben > 0) zweige.push('entfernen.loeschen.mitAngaben')
    if (vorher.eigene > 0) zweige.push('entfernen.loeschen.eigenesEreignis')
    if (vorher.eigeneZweiRollen > 0) zweige.push('entfernen.loeschen.zweiRollen')
    zustandNachziehen(zustand, personId, formIdsVorher, true)
    zustand.entfernung = { personId, befehl: 'person.mitAngabenLoeschen' }
    return
  }

  const noopErwartet = vorher.istPlatzhalter === 1 && vorher.angaben === 0
  const abzugVorher = noopErwartet ? kanonischerAbzug(db) : undefined
  befehl(zweige, db, 'person.zumPlatzhalter', { id: personId })
  const neueTransaktion = txFingerabdruck(db) !== txVorher
  if (noopErwartet) {
    if (neueTransaktion) {
      throw new Error('entfernen: person.zumPlatzhalter an einem Platzhalter ohne Angaben hat eine Transaktion angelegt (V-130-14-platzhalter-bleibt).')
    }
    if (kanonischerAbzug(db) !== abzugVorher) {
      throw new Error('entfernen: person.zumPlatzhalter an einem Platzhalter ohne Angaben hat den Bestand verändert (No-op erwartet).')
    }
    zweige.push('entfernen.platzhalter.noop')
  } else {
    if (!neueTransaktion) {
      throw new Error('entfernen: person.zumPlatzhalter mit Angaben bzw. an einer Nicht-Platzhalter-Person ohne Transaktion.')
    }
    if (vorher.angaben > 0) zweige.push('entfernen.platzhalter.mitAngaben')
  }
  if (vorher.eigene > 0) zweige.push('entfernen.platzhalter.eigenesEreignis')
  if (vorher.istPlatzhalter === 1) zweige.push('entfernen.platzhalter.warPlatzhalter')
  const nurGeteilt =
    kanten.geteilteBeteiligungen > 0 &&
    kanten.elternschaftAlsElternteil + kanten.elternschaftAlsKind + kanten.partnerschaften + kanten.assoziationen + kanten.mergeProtokolle === 0
  if (nurGeteilt) zweige.push('entfernen.platzhalter.nurGeteiltesEreignis')
  zustandNachziehen(zustand, personId, formIdsVorher, false)
  zustand.entfernung = { personId, befehl: 'person.zumPlatzhalter' }
}
