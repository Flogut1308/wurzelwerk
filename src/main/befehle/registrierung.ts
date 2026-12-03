// AP-0.9, 55_Architektur.md §4 (Befehlsbus): die feste Registrierung aller `befehl:`-Namen auf
// ihre Zod-Schemata, `transaktion.art` und Handler. `src/main/befehle/bus.ts` ist die einzige
// Stelle, die hier nachschlägt.
//
// `BefehlKarte` (Ein/Aus je Befehlsname) spiegelt bewusst den Aufbau von
// `src/shared/ipc/vertrag.ts` (`Vertrag`/`Kanal`/`Ein`/`Aus`) - dieselbe Typkarten-Technik, hier
// für Befehlsnamen statt IPC-Kanalnamen. `BefehlDef<Ein, Aus>` ist bewusst über freie Ein-/Aus-
// Typparameter definiert statt über den Befehlsnamen selbst: so bleibt es der allgemeine
// Ausführungsvertrag, den `bus.ts` seiner generischen Engine (`fuehreAusDef`) zugrunde legt - die
// Engine kennt `REGISTRIERUNG`/`BefehlName` gar nicht, sondern nur einen beliebigen `BefehlDef`.
// `test/einheit/befehl-bus.test.ts` nutzt genau das, um für die Bus-Mechanik selbst (leere
// Transaktion verwerfen, werfender Handler, Verschachtelung) einen kleinen Test-Befehl zu
// injizieren, ohne eine zweite Registrierungs-API im Produktivcode zu brauchen.
import { z } from 'zod'
import {
  personAnlegenEinSchema,
  personFeldSetzenEinSchema,
  personLoeschenEinSchema,
  personMitAngabenLoeschenEinSchema,
  personZumPlatzhalterEinSchema,
  type PersonAnlegenEin,
  type PersonFeldSetzenEin,
  type PersonLoeschenEin,
  type PersonMitAngabenLoeschenEin,
  type PersonZumPlatzhalterEin,
  nameAnlegenEinSchema,
  nameAendernEinSchema,
  nameLoeschenEinSchema,
  hauptnameWechselnEinSchema,
  type NameAnlegenEin,
  type NameAendernEin,
  type NameLoeschenEin,
  type HauptnameWechselnEin,
  namensformAnlegenEinSchema,
  type NamensformAnlegenEin,
  namensformAendernEinSchema,
  type NamensformAendernEin,
  namensteilAnlegenEinSchema,
  type NamensteilAnlegenEin,
  namensteilLoeschenEinSchema,
  type NamensteilLoeschenEin,
  namensteilAendernEinSchema,
  type NamensteilAendernEin,
  namensteilVerschiebenEinSchema,
  type NamensteilVerschiebenEin,
  namensformRufnameSetzenEinSchema,
  type NamensformRufnameSetzenEin,
  namensformUebernehmenEinSchema,
  type NamensformUebernehmenEin,
  elternschaftAnlegenEinSchema,
  elternschaftAendernEinSchema,
  elternschaftLoeschenEinSchema,
  type ElternschaftAnlegenEin,
  type ElternschaftAendernEin,
  type ElternschaftLoeschenEin,
  partnerschaftAnlegenEinSchema,
  partnerschaftAendernEinSchema,
  partnerschaftLoeschenEinSchema,
  type PartnerschaftAnlegenEin,
  type PartnerschaftAendernEin,
  type PartnerschaftLoeschenEin,
  ereignisAnlegenEinSchema,
  ereignisAendernEinSchema,
  ereignisLoeschenEinSchema,
  type EreignisAnlegenEin,
  type EreignisAendernEin,
  type EreignisLoeschenEin,
  beteiligungLoeschenEinSchema,
  type BeteiligungLoeschenEin,
  aussageAnlegenEinSchema,
  aussageAendernEinSchema,
  aussageLoeschenEinSchema,
  type AussageAnlegenEin,
  type AussageAendernEin,
  type AussageLoeschenEin,
  aussageZitatAnlegenEinSchema,
  aussageZitatLoeschenEinSchema,
  aussageZitatAendernEinSchema,
  type AussageZitatAnlegenEin,
  type AussageZitatAendernEin,
  type AussageZitatLoeschenEin,
  ortAnlegenEinSchema,
  type OrtAnlegenEin,
  ortAendernEinSchema,
  type OrtAendernEin,
  ortsnameAnlegenEinSchema,
  ortsnameAendernEinSchema,
  ortsnameLoeschenEinSchema,
  type OrtsnameAnlegenEin,
  type OrtsnameAendernEin,
  type OrtsnameLoeschenEin,
  ortszugehoerigkeitAnlegenEinSchema,
  ortszugehoerigkeitAendernEinSchema,
  ortszugehoerigkeitLoeschenEinSchema,
  type OrtszugehoerigkeitAnlegenEin,
  type OrtszugehoerigkeitAendernEin,
  type OrtszugehoerigkeitLoeschenEin,
  ortExterneIdAnlegenEinSchema,
  ortExterneIdLoeschenEinSchema,
  type OrtExterneIdAnlegenEin,
  type OrtExterneIdLoeschenEin,
  archivAnlegenEinSchema,
  archivAendernEinSchema,
  type ArchivAnlegenEin,
  type ArchivAendernEin,
  quelleAnlegenEinSchema,
  quelleAendernEinSchema,
  type QuelleAnlegenEin,
  type QuelleAendernEin,
  zitatAnlegenEinSchema,
  zitatAendernEinSchema,
  zitatLoeschenEinSchema,
  type ZitatAnlegenEin,
  type ZitatAendernEin,
  type ZitatLoeschenEin,
  negativbefundAnlegenEinSchema,
  negativbefundAendernEinSchema,
  negativbefundLoeschenEinSchema,
  type NegativbefundAnlegenEin,
  type NegativbefundAendernEin,
  type NegativbefundLoeschenEin,
} from '../../shared/schemata/befehle'
import { personAnlegen } from './person-anlegen'
import { personFeldSetzen } from './person-feld-setzen'
import { personLoeschen } from './person-loeschen'
import { personMitAngabenLoeschen } from './person-mit-angaben-loeschen'
import { personZumPlatzhalter } from './person-zum-platzhalter'
import { nameAnlegen } from './name-anlegen'
import { nameAendern } from './name-aendern'
import { nameLoeschen } from './name-loeschen'
import { hauptnameWechseln } from './hauptname-wechseln'
import { namensformAnlegen } from './namensform-anlegen'
import { namensformAendern } from './namensform-aendern'
import { namensteilAnlegen } from './namensteil-anlegen'
import { namensteilLoeschen } from './namensteil-loeschen'
import { namensteilAendern } from './namensteil-aendern'
import { namensteilVerschieben } from './namensteil-verschieben'
import { namensformRufnameSetzen } from './namensform-rufname-setzen'
import { namensformUebernehmen } from './namensform-uebernehmen'
import { elternschaftAnlegen } from './elternschaft-anlegen'
import { elternschaftAendern } from './elternschaft-aendern'
import { elternschaftLoeschen } from './elternschaft-loeschen'
import { partnerschaftAnlegen } from './partnerschaft-anlegen'
import { partnerschaftAendern } from './partnerschaft-aendern'
import { partnerschaftLoeschen } from './partnerschaft-loeschen'
import { ereignisAnlegen } from './ereignis-anlegen'
import { ereignisAendern } from './ereignis-aendern'
import { ereignisLoeschen } from './ereignis-loeschen'
import { beteiligungLoeschen } from './beteiligung-loeschen'
import { aussageAnlegen } from './aussage-anlegen'
import { aussageAendern } from './aussage-aendern'
import { aussageLoeschen } from './aussage-loeschen'
import { aussageZitatAnlegen } from './aussage-zitat-anlegen'
import { aussageZitatLoeschen } from './aussage-zitat-loeschen'
import { aussageZitatAendern } from './aussage-zitat-aendern'
import { ortAnlegen } from './ort-anlegen'
import { ortAendern } from './ort-aendern'
import { ortsnameAnlegen } from './ortsname-anlegen'
import { ortsnameAendern } from './ortsname-aendern'
import { ortsnameLoeschen } from './ortsname-loeschen'
import { ortszugehoerigkeitAnlegen } from './ortszugehoerigkeit-anlegen'
import { ortszugehoerigkeitAendern } from './ortszugehoerigkeit-aendern'
import { ortszugehoerigkeitLoeschen } from './ortszugehoerigkeit-loeschen'
import { ortExterneIdAnlegen } from './ort-externe-id-anlegen'
import { ortExterneIdLoeschen } from './ort-externe-id-loeschen'
import { archivAnlegen } from './archiv-anlegen'
import { archivAendern } from './archiv-aendern'
import { quelleAnlegen } from './quelle-anlegen'
import { quelleAendern } from './quelle-aendern'
import { zitatAnlegen } from './zitat-anlegen'
import { zitatAendern } from './zitat-aendern'
import { zitatLoeschen } from './zitat-loeschen'
import { negativbefundAnlegen } from './negativbefund-anlegen'
import { negativbefundAendern } from './negativbefund-aendern'
import { negativbefundLoeschen } from './negativbefund-loeschen'
import {
  aussageAendernSchluessel,
  elternschaftAendernSchluessel,
  ereignisAendernSchluessel,
  nameAendernSchluessel,
  namensformAendernSchluessel,
  namensteilAendernSchluessel,
  partnerschaftAendernSchluessel,
  personFeldSetzenSchluessel,
} from './koaleszenz-schluessel'
import type { TransaktionArt } from '../repositories/journal-repo'
import type { Tx } from '../repositories/basis'

/** Der allgemeine Ausführungsvertrag eines Befehls — unabhängig von einem konkreten Namen. */
export interface BefehlDef<Ein, Aus> {
  readonly schema: z.ZodType<Ein>
  readonly art: TransaktionArt
  readonly beschreibung: (ein: Ein) => string
  readonly handler: (tx: Tx, ein: Ein) => Aus
  /**
   * Koaleszenz-Schlüssel (55_Architektur.md §4.8, AP-0.15): liefert `null`, wenn dieser Aufruf
   * NIE mit einer vorangehenden Transaktion zusammengefasst werden darf (Default bei Fehlen),
   * sonst einen Schlüssel, der über mehrere schnelle Aufrufe hinweg identisch bleibt — seit AP-1.30
   * PR 4 immer `Befehl:Subjekt:Feld` (`./koaleszenz-schluessel.ts`) - `src/main/journal/koaleszenz.ts`
   * entscheidet anhand dieses Schlüssels plus Zeitfenster, ob ein Merge stattfindet.
   *
   * Der Bus ruft die Funktion INNERHALB der Transaktion und VOR dem Handler (`bus.ts`): `tx` zeigt
   * darum den gespeicherten Stand vor diesem Aufruf. Nur lesen, nie schreiben.
   */
  readonly koaleszenzSchluessel?: (tx: Tx, ein: Ein) => string | null
}

interface BefehlKarte {
  'person.anlegen': { ein: PersonAnlegenEin; aus: { readonly id: string } }
  'person.feldSetzen': { ein: PersonFeldSetzenEin; aus: null }
  'person.loeschen': { ein: PersonLoeschenEin; aus: null }
  'person.mitAngabenLoeschen': { ein: PersonMitAngabenLoeschenEin; aus: null }
  'person.zumPlatzhalter': { ein: PersonZumPlatzhalterEin; aus: null }
  'name.anlegen': { ein: NameAnlegenEin; aus: { readonly id: string } }
  'name.aendern': { ein: NameAendernEin; aus: null }
  'name.loeschen': { ein: NameLoeschenEin; aus: null }
  'hauptname.wechseln': { ein: HauptnameWechselnEin; aus: null }
  'namensform.anlegen': { ein: NamensformAnlegenEin; aus: { readonly id: string } }
  'namensform.aendern': { ein: NamensformAendernEin; aus: null }
  'namensteil.anlegen': { ein: NamensteilAnlegenEin; aus: { readonly id: string } }
  'namensteil.loeschen': { ein: NamensteilLoeschenEin; aus: null }
  'namensteil.aendern': { ein: NamensteilAendernEin; aus: null }
  'namensteil.verschieben': { ein: NamensteilVerschiebenEin; aus: null }
  'namensform.rufnameSetzen': { ein: NamensformRufnameSetzenEin; aus: null }
  'namensform.uebernehmen': { ein: NamensformUebernehmenEin; aus: { readonly id: string } }
  'elternschaft.anlegen': { ein: ElternschaftAnlegenEin; aus: { readonly id: string } }
  'elternschaft.aendern': { ein: ElternschaftAendernEin; aus: null }
  'elternschaft.loeschen': { ein: ElternschaftLoeschenEin; aus: null }
  'partnerschaft.anlegen': { ein: PartnerschaftAnlegenEin; aus: { readonly id: string } }
  'partnerschaft.aendern': { ein: PartnerschaftAendernEin; aus: null }
  'partnerschaft.loeschen': { ein: PartnerschaftLoeschenEin; aus: null }
  'ereignis.anlegen': { ein: EreignisAnlegenEin; aus: { readonly id: string } }
  'ereignis.aendern': { ein: EreignisAendernEin; aus: null }
  'ereignis.loeschen': { ein: EreignisLoeschenEin; aus: null }
  'beteiligung.loeschen': { ein: BeteiligungLoeschenEin; aus: null }
  'aussage.anlegen': { ein: AussageAnlegenEin; aus: { readonly id: string } }
  'aussage.aendern': { ein: AussageAendernEin; aus: null }
  'aussage.loeschen': { ein: AussageLoeschenEin; aus: null }
  'aussage_zitat.anlegen': { ein: AussageZitatAnlegenEin; aus: null }
  'aussage_zitat.aendern': { ein: AussageZitatAendernEin; aus: null }
  'aussage_zitat.loeschen': { ein: AussageZitatLoeschenEin; aus: null }
  'ort.anlegen': { ein: OrtAnlegenEin; aus: { readonly id: string } }
  'ort.aendern': { ein: OrtAendernEin; aus: null }
  'ortsname.anlegen': { ein: OrtsnameAnlegenEin; aus: { readonly id: string } }
  'ortsname.aendern': { ein: OrtsnameAendernEin; aus: null }
  'ortsname.loeschen': { ein: OrtsnameLoeschenEin; aus: null }
  'ortszugehoerigkeit.anlegen': { ein: OrtszugehoerigkeitAnlegenEin; aus: { readonly id: string } }
  'ortszugehoerigkeit.aendern': { ein: OrtszugehoerigkeitAendernEin; aus: null }
  'ortszugehoerigkeit.loeschen': { ein: OrtszugehoerigkeitLoeschenEin; aus: null }
  'ort-externe-id.anlegen': { ein: OrtExterneIdAnlegenEin; aus: null }
  'ort-externe-id.loeschen': { ein: OrtExterneIdLoeschenEin; aus: null }
  'archiv.anlegen': { ein: ArchivAnlegenEin; aus: { readonly id: string } }
  'archiv.aendern': { ein: ArchivAendernEin; aus: null }
  'quelle.anlegen': { ein: QuelleAnlegenEin; aus: { readonly id: string } }
  'quelle.aendern': { ein: QuelleAendernEin; aus: null }
  'zitat.anlegen': { ein: ZitatAnlegenEin; aus: { readonly id: string } }
  'zitat.aendern': { ein: ZitatAendernEin; aus: null }
  'zitat.loeschen': { ein: ZitatLoeschenEin; aus: null }
  'negativbefund.anlegen': { ein: NegativbefundAnlegenEin; aus: { readonly id: string } }
  'negativbefund.aendern': { ein: NegativbefundAendernEin; aus: null }
  'negativbefund.loeschen': { ein: NegativbefundLoeschenEin; aus: null }
}

export type BefehlName = keyof BefehlKarte
export type BefehlEin<N extends BefehlName> = BefehlKarte[N]['ein']
export type BefehlAus<N extends BefehlName> = BefehlKarte[N]['aus']

/** Alle drei Befehle aus AP-0.9 laufen als `art: 'nutzer'` (Nutzeraktion im laufenden Betrieb). */
export const REGISTRIERUNG: { readonly [N in BefehlName]: BefehlDef<BefehlEin<N>, BefehlAus<N>> } = {
  'person.anlegen': {
    schema: personAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.person_angelegt',
    handler: personAnlegen,
  },
  'person.feldSetzen': {
    schema: personFeldSetzenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.person_feld_gesetzt',
    handler: personFeldSetzen,
    // 55_Architektur.md §4.8, AP-0.15; AP-1.30 PR 4: jedes Feld bekommt einen Schlüssel
    // `person.feldSetzen:<id>:<feld>` - der Autosave schreibt alle Felder, und ein Aufruf ändert je
    // genau eine Spalte.
    koaleszenzSchluessel: personFeldSetzenSchluessel,
  },
  'person.loeschen': {
    schema: personLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.person_geloescht',
    handler: personLoeschen,
  },
  // AP-1.30 PR 14d (V-130-14-befehle, -undo): kein Koaleszenzschlüssel, ein Aufruf = ein Undo-Schritt.
  'person.mitAngabenLoeschen': {
    schema: personMitAngabenLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.person_geloescht',
    handler: personMitAngabenLoeschen,
  },
  'person.zumPlatzhalter': {
    schema: personZumPlatzhalterEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.person_zum_platzhalter',
    handler: personZumPlatzhalter,
  },
  'name.anlegen': {
    schema: nameAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.name_angelegt',
    handler: nameAnlegen,
  },
  'name.aendern': {
    schema: nameAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.name_geaendert',
    handler: nameAendern,
    koaleszenzSchluessel: nameAendernSchluessel,
  },
  'name.loeschen': {
    schema: nameLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.name_geloescht',
    handler: nameLoeschen,
  },
  'hauptname.wechseln': {
    schema: hauptnameWechselnEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.hauptname_gewechselt',
    handler: hauptnameWechseln,
  },
  'namensform.anlegen': {
    schema: namensformAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.namensform_angelegt',
    handler: namensformAnlegen,
  },
  'namensform.aendern': {
    schema: namensformAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.namensform_geaendert',
    handler: namensformAendern,
    koaleszenzSchluessel: namensformAendernSchluessel,
  },
  // AP-1.30 PR 10-2: ohne Koaleszenzschlüssel — jedes Anlegen und Löschen ist ein eigener Undo-Schritt.
  'namensteil.anlegen': {
    schema: namensteilAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.namensteil_angelegt',
    handler: namensteilAnlegen,
  },
  'namensteil.loeschen': {
    schema: namensteilLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.namensteil_geloescht',
    handler: namensteilLoeschen,
  },
  // AP-1.30 PR 10-3: Autosave-Befehl (Reiter Namen) — Schlüssel `namensteil.aendern:<id>:<feld>`.
  'namensteil.aendern': {
    schema: namensteilAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.namensteil_geaendert',
    handler: namensteilAendern,
    koaleszenzSchluessel: namensteilAendernSchluessel,
  },
  // AP-1.30 PR 10-3: ohne Koaleszenzschlüssel — jedes Verschieben ist ein eigener Undo-Schritt.
  'namensteil.verschieben': {
    schema: namensteilVerschiebenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.namensteil_verschoben',
    handler: namensteilVerschieben,
  },
  // AP-1.30 PR 10-3: ohne Koaleszenzschlüssel — jeder Rufname-Wechsel ist ein eigener Undo-Schritt.
  'namensform.rufnameSetzen': {
    schema: namensformRufnameSetzenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.rufname_gesetzt',
    handler: namensformRufnameSetzen,
  },
  // AP-1.30 PR 11-0 (V-130-11-E1): Modal „Namensform bearbeiten" → Übernehmen. Kein Autosave-Befehl, darum
  // ohne Koaleszenzschlüssel: alle Einzelschritte laufen in DIESER Bus-Transaktion und tragen dieselbe
  // `transaktion_id` — ein Übernehmen ist genau ein Undo-Schritt.
  'namensform.uebernehmen': {
    schema: namensformUebernehmenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.namensform_uebernommen',
    handler: namensformUebernehmen,
  },
  'elternschaft.anlegen': {
    schema: elternschaftAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.elternschaft_angelegt',
    handler: elternschaftAnlegen,
  },
  'elternschaft.aendern': {
    schema: elternschaftAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.elternschaft_geaendert',
    handler: elternschaftAendern,
    koaleszenzSchluessel: elternschaftAendernSchluessel,
  },
  'elternschaft.loeschen': {
    schema: elternschaftLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.elternschaft_geloescht',
    handler: elternschaftLoeschen,
  },
  'partnerschaft.anlegen': {
    schema: partnerschaftAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.partnerschaft_angelegt',
    handler: partnerschaftAnlegen,
  },
  'partnerschaft.aendern': {
    schema: partnerschaftAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.partnerschaft_geaendert',
    handler: partnerschaftAendern,
    koaleszenzSchluessel: partnerschaftAendernSchluessel,
  },
  'partnerschaft.loeschen': {
    schema: partnerschaftLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.partnerschaft_geloescht',
    handler: partnerschaftLoeschen,
  },
  'ereignis.anlegen': {
    schema: ereignisAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ereignis_angelegt',
    handler: ereignisAnlegen,
  },
  'ereignis.aendern': {
    schema: ereignisAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ereignis_geaendert',
    handler: ereignisAendern,
    koaleszenzSchluessel: ereignisAendernSchluessel,
  },
  'ereignis.loeschen': {
    schema: ereignisLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ereignis_geloescht',
    handler: ereignisLoeschen,
  },
  'beteiligung.loeschen': {
    schema: beteiligungLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.beteiligung_geloescht',
    handler: beteiligungLoeschen,
  },
  'aussage.anlegen': {
    schema: aussageAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.aussage_angelegt',
    handler: aussageAnlegen,
  },
  'aussage.aendern': {
    schema: aussageAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.aussage_geaendert',
    handler: aussageAendern,
    // AP-1.30 PR 4: vorher `aussage:<id>` für JEDEN Aufruf (auch bei mehreren geänderten Feldern) —
    // jetzt nur mit `feld` und nur bei genau dieser einen Änderung.
    koaleszenzSchluessel: aussageAendernSchluessel,
  },
  'aussage.loeschen': {
    schema: aussageLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.aussage_geloescht',
    handler: aussageLoeschen,
  },
  'aussage_zitat.anlegen': {
    schema: aussageZitatAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.aussage_zitat_angelegt',
    handler: aussageZitatAnlegen,
  },
  // AP-1.34 PR-C1b: bewusst OHNE Koaleszenz-Schlüssel — jede Änderung von feld/Anker ist ein eigener
  // Undo-Schritt (§31 U-1.34-F2).
  'aussage_zitat.aendern': {
    schema: aussageZitatAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.aussage_zitat_geaendert',
    handler: aussageZitatAendern,
  },
  'aussage_zitat.loeschen': {
    schema: aussageZitatLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.aussage_zitat_geloescht',
    handler: aussageZitatLoeschen,
  },
  'ort.anlegen': {
    schema: ortAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ort_angelegt',
    handler: ortAnlegen,
  },
  'ort.aendern': {
    schema: ortAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ort_geaendert',
    handler: ortAendern,
  },
  'ortsname.anlegen': {
    schema: ortsnameAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ortsname_angelegt',
    handler: ortsnameAnlegen,
  },
  'ortsname.aendern': {
    schema: ortsnameAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ortsname_geaendert',
    handler: ortsnameAendern,
  },
  'ortsname.loeschen': {
    schema: ortsnameLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ortsname_geloescht',
    handler: ortsnameLoeschen,
  },
  'ortszugehoerigkeit.anlegen': {
    schema: ortszugehoerigkeitAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ortszugehoerigkeit_angelegt',
    handler: ortszugehoerigkeitAnlegen,
  },
  'ortszugehoerigkeit.aendern': {
    schema: ortszugehoerigkeitAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ortszugehoerigkeit_geaendert',
    handler: ortszugehoerigkeitAendern,
  },
  'ortszugehoerigkeit.loeschen': {
    schema: ortszugehoerigkeitLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ortszugehoerigkeit_geloescht',
    handler: ortszugehoerigkeitLoeschen,
  },
  'ort-externe-id.anlegen': {
    schema: ortExterneIdAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ort_externe_id_angelegt',
    handler: ortExterneIdAnlegen,
  },
  'ort-externe-id.loeschen': {
    schema: ortExterneIdLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.ort_externe_id_geloescht',
    handler: ortExterneIdLoeschen,
  },
  'archiv.anlegen': {
    schema: archivAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.archiv_angelegt',
    handler: archivAnlegen,
  },
  'archiv.aendern': {
    schema: archivAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.archiv_geaendert',
    handler: archivAendern,
  },
  'quelle.anlegen': {
    schema: quelleAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.quelle_angelegt',
    handler: quelleAnlegen,
  },
  'quelle.aendern': {
    schema: quelleAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.quelle_geaendert',
    handler: quelleAendern,
  },
  'zitat.anlegen': {
    schema: zitatAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.zitat_angelegt',
    handler: zitatAnlegen,
  },
  'zitat.aendern': {
    schema: zitatAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.zitat_geaendert',
    handler: zitatAendern,
  },
  'zitat.loeschen': {
    schema: zitatLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.zitat_geloescht',
    handler: zitatLoeschen,
  },
  'negativbefund.anlegen': {
    schema: negativbefundAnlegenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.negativbefund_angelegt',
    handler: negativbefundAnlegen,
  },
  'negativbefund.aendern': {
    schema: negativbefundAendernEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.negativbefund_geaendert',
    handler: negativbefundAendern,
  },
  'negativbefund.loeschen': {
    schema: negativbefundLoeschenEinSchema,
    art: 'nutzer',
    beschreibung: () => 'journal.negativbefund_geloescht',
    handler: negativbefundLoeschen,
  },
}
