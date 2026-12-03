// AP-1.30 PR 14f (A-07, C-26; docs/80 §33 V-130-14-dialog, -dialog-texte, -platzhalter-bleibt, -nach-loeschen,
// -herkunft, -verlauf): reine Aufbereitung des Reiters „Verwaltung". Reines TypeScript ohne React und ohne
// i18next (Muster `reiter-beziehungen-logik.ts`): zurück gehen i18n-SCHLÜSSEL, die Übersetzung macht die Komponente.
//
// Nichts wird hier entschieden, was der Kern oder die Abfrage schon entscheidet: der Fall „Löschen" oder
// „zum Platzhalter" kommt als `entfernen_art` aus `abfrage:person.detail` (dieselbe Kernregel `entfernenArt`,
// nach der die Befehle ihre Vorbedingung prüfen); hier wird er nur auf Texte und Folgen abgebildet.
import type { EntfernenArt } from '../../../core/person/entfernen'
import type { PersonDetailHerkunft } from '../../../shared/schemata/person-detail'

/** Obergrenze der Verlaufsabfrage im Reiter (V-130-14-verlauf); die rechte Spalte holt nur 10. */
export const VERLAUF_VERWALTUNG_GRENZE = 100

/** Ist die Grenze der Abfrage erreicht, könnten ältere Einträge fehlen — dann steht der Hinweis „letzte 100". */
export function verlaufGrenzeErreicht(anzahl: number): boolean {
  return anzahl >= VERLAUF_VERWALTUNG_GRENZE
}

export type HerkunftSchluessel =
  | 'verwaltung_herkunft_import_datei_datum'
  | 'verwaltung_herkunft_import_datei'
  | 'verwaltung_herkunft_import_datum'
  | 'verwaltung_herkunft_import'
  | 'verwaltung_herkunft_manuell_datum'
  | 'verwaltung_herkunft_manuell'

/** Eine Herkunftszeile: i18n-Schlüssel plus die Werte, die er braucht. `zeitpunkt` in Millisekunden seit Epoche. */
export interface HerkunftZeile {
  readonly id: string
  readonly schluessel: HerkunftSchluessel
  /** Nur der Dateiname, nie ein Pfad (Datenschutz: der Pfad trägt den Benutzernamen). */
  readonly datei: string | null
  readonly zeitpunkt: number | null
}

/**
 * Herkunft des Datensatzes (V-130-14-herkunft): je Importlauf „Importiert aus {datei} · {datum}" (die Teile, die
 * fehlen, fallen weg); ohne Lauf „Manuell angelegt · {erstellt_am}" bzw. nur „Manuell angelegt". Die Reihenfolge
 * der Läufe bleibt, wie `person.detail` sie liefert (älteste zuerst). Ein leerer Dateiname zählt als fehlend.
 */
export function herkunftZeilen(herkunft: readonly PersonDetailHerkunft[], erstelltAm: number | null): readonly HerkunftZeile[] {
  if (herkunft.length === 0) {
    return [
      {
        id: 'manuell',
        schluessel: erstelltAm === null ? 'verwaltung_herkunft_manuell' : 'verwaltung_herkunft_manuell_datum',
        datei: null,
        zeitpunkt: erstelltAm,
      },
    ]
  }
  return herkunft.map((lauf) => {
    const datei = lauf.datei_name === null || lauf.datei_name === '' ? null : lauf.datei_name
    const schluessel: HerkunftSchluessel =
      datei === null
        ? lauf.zeitpunkt === null
          ? 'verwaltung_herkunft_import'
          : 'verwaltung_herkunft_import_datum'
        : lauf.zeitpunkt === null
          ? 'verwaltung_herkunft_import_datei'
          : 'verwaltung_herkunft_import_datei_datum'
    return { id: lauf.import_lauf_id, schluessel, datei, zeitpunkt: lauf.zeitpunkt }
  })
}

/** Wohin der Fokus nach erfolgreichem Entfernen geht: Löschen → Liste, Platzhalter → Überschrift des Reiters. */
export type NachEntfernen = 'liste' | 'ueberschrift'

export interface LoeschenAnsicht {
  readonly fall: EntfernenArt
  /** Platzhalter mit Beziehungen: der Eintrag ist gesperrt, `hinweisSchluessel` nennt den Grund. */
  readonly gesperrt: boolean
  /** Zeile unter dem Eintrag (nennt den Fall bzw. den Grund der Sperre). */
  readonly hinweisSchluessel: string
  readonly dialogTextSchluessel: string
  readonly bestaetigenSchluessel: string
  readonly nachher: NachEntfernen
}

/**
 * Eintrag „Person löschen" (V-130-14-dialog, -platzhalter-bleibt): heißt in beiden Fällen gleich, die Zeile darunter
 * nennt den Fall. Eine Person, die schon Platzhalter ist und noch Beziehungen hat, lässt sich nicht weiter
 * entfernen — es gäbe nichts mehr zu löschen, ohne die Beziehungen zu verlieren. Der Server ist dort tolerant.
 */
export function loeschenAnsicht(entfernenArt: EntfernenArt, istPlatzhalter: boolean): LoeschenAnsicht {
  if (entfernenArt === 'loeschen') {
    return {
      fall: 'loeschen',
      gesperrt: false,
      hinweisSchluessel: 'verwaltung_loeschen_hinweis_loeschen',
      dialogTextSchluessel: 'verwaltung_loeschen_dialog_text_loeschen',
      bestaetigenSchluessel: 'verwaltung_loeschen_bestaetigen_loeschen',
      nachher: 'liste',
    }
  }
  return {
    fall: 'zum_platzhalter',
    gesperrt: istPlatzhalter,
    hinweisSchluessel: istPlatzhalter ? 'verwaltung_loeschen_gesperrt_platzhalter' : 'verwaltung_loeschen_hinweis_platzhalter',
    dialogTextSchluessel: 'verwaltung_loeschen_dialog_text_platzhalter',
    bestaetigenSchluessel: 'verwaltung_loeschen_bestaetigen_platzhalter',
    nachher: 'ueberschrift',
  }
}

/**
 * Feste DOM-Kennung der Überschrift „Verlauf“ im Reiter „Verwaltung“ (AP-1.30 PR 15a): Sprungziel von
 * „Ganzen Verlauf öffnen“ in der rechten Spalte. Fest statt `useId`, weil der Editor sie von außen sucht
 * (`document.getElementById`), wie die Feldkennungen der offenen Punkte (`editorFeldId`).
 */
export const VERWALTUNG_VERLAUF_ID = 'person-bearbeiten-verwaltung-verlauf'
