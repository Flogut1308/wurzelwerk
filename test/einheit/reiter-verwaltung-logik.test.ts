// AP-1.30 PR 14f (docs/80 §33 V-130-14-dialog, -dialog-texte, -platzhalter-bleibt, -nach-loeschen,
// -herkunft, -verlauf): reine Aufbereitung des Reiters „Verwaltung". Rot zuerst (CLAUDE.md §5).
// Geprüft wird das Verhalten gegen fest erwartete Werte, nicht gegen die Implementierung.
import { describe, expect, it } from 'vitest'
import {
  VERLAUF_VERWALTUNG_GRENZE,
  herkunftZeilen,
  loeschenAnsicht,
  verlaufGrenzeErreicht,
} from '../../src/renderer/ansichten/profil/reiter-verwaltung-logik'

describe('herkunftZeilen (V-130-14-herkunft)', () => {
  it('Importlauf mit Dateiname und Zeitpunkt: „Importiert aus {datei} · {datum}"', () => {
    const zeilen = herkunftZeilen([{ import_lauf_id: 'l1', datei_name: 'erna.json', zeitpunkt: 1_700_000_000_123 }], 1_600_000_000_000)
    expect(zeilen).toEqual([{ id: 'l1', schluessel: 'verwaltung_herkunft_import_datei_datum', datei: 'erna.json', zeitpunkt: 1_700_000_000_123 }])
  })

  it('Zeitstempel sind Millisekunden: sie gehen unverändert durch (kein Faktor 1000)', () => {
    const zeilen = herkunftZeilen([{ import_lauf_id: 'l1', datei_name: 'a.json', zeitpunkt: 1_700_000_000_123 }], null)
    expect(zeilen[0]?.zeitpunkt).toBe(1_700_000_000_123)
  })

  it('datei_name null: eigener Text „Importiert · {datum}", nie ein leerer Dateiname', () => {
    const zeilen = herkunftZeilen([{ import_lauf_id: 'l1', datei_name: null, zeitpunkt: 1_700_000_000_000 }], null)
    expect(zeilen).toEqual([{ id: 'l1', schluessel: 'verwaltung_herkunft_import_datum', datei: null, zeitpunkt: 1_700_000_000_000 }])
  })

  it('leerer Dateiname zählt wie fehlender', () => {
    const zeilen = herkunftZeilen([{ import_lauf_id: 'l1', datei_name: '', zeitpunkt: 5 }], null)
    expect(zeilen[0]?.schluessel).toBe('verwaltung_herkunft_import_datum')
    expect(zeilen[0]?.datei).toBeNull()
  })

  it('ohne Zeitpunkt: „Importiert aus {datei}" bzw. nur „Importiert"', () => {
    expect(herkunftZeilen([{ import_lauf_id: 'l1', datei_name: 'a.json', zeitpunkt: null }], null)[0]?.schluessel).toBe('verwaltung_herkunft_import_datei')
    expect(herkunftZeilen([{ import_lauf_id: 'l1', datei_name: null, zeitpunkt: null }], null)[0]?.schluessel).toBe('verwaltung_herkunft_import')
  })

  it('mehrere Läufe bleiben in gelieferter Reihenfolge (älteste zuerst)', () => {
    const zeilen = herkunftZeilen(
      [
        { import_lauf_id: 'a', datei_name: 'eins.json', zeitpunkt: 1 },
        { import_lauf_id: 'b', datei_name: 'zwei.json', zeitpunkt: 2 },
      ],
      null,
    )
    expect(zeilen.map((z) => z.id)).toEqual(['a', 'b'])
  })

  it('ohne Lauf: „Manuell angelegt · {erstellt_am}", ohne Datum nur „Manuell angelegt"', () => {
    expect(herkunftZeilen([], 1_700_000_000_000)).toEqual([
      { id: 'manuell', schluessel: 'verwaltung_herkunft_manuell_datum', datei: null, zeitpunkt: 1_700_000_000_000 },
    ])
    expect(herkunftZeilen([], null)).toEqual([{ id: 'manuell', schluessel: 'verwaltung_herkunft_manuell', datei: null, zeitpunkt: null }])
  })

  it('verändert die Eingabe nicht', () => {
    const eingabe = [{ import_lauf_id: 'l1', datei_name: 'a.json', zeitpunkt: 1 }] as const
    const kopie = JSON.stringify(eingabe)
    herkunftZeilen(eingabe, null)
    expect(JSON.stringify(eingabe)).toBe(kopie)
  })
})

describe('loeschenAnsicht (V-130-14-dialog, -dialog-texte, -platzhalter-bleibt, -nach-loeschen)', () => {
  it('keine Kante: Fall Löschen, Eintrag bedienbar, Text und Knopf des Löschen-Falls', () => {
    expect(loeschenAnsicht('loeschen', false)).toEqual({
      fall: 'loeschen',
      gesperrt: false,
      hinweisSchluessel: 'verwaltung_loeschen_hinweis_loeschen',
      dialogTextSchluessel: 'verwaltung_loeschen_dialog_text_loeschen',
      bestaetigenSchluessel: 'verwaltung_loeschen_bestaetigen_loeschen',
      nachher: 'liste',
    })
  })

  it('mit Kante: Fall Platzhalter, Eintrag bedienbar, Fokus danach auf der Überschrift', () => {
    expect(loeschenAnsicht('zum_platzhalter', false)).toEqual({
      fall: 'zum_platzhalter',
      gesperrt: false,
      hinweisSchluessel: 'verwaltung_loeschen_hinweis_platzhalter',
      dialogTextSchluessel: 'verwaltung_loeschen_dialog_text_platzhalter',
      bestaetigenSchluessel: 'verwaltung_loeschen_bestaetigen_platzhalter',
      nachher: 'ueberschrift',
    })
  })

  it('Platzhalter mit Kante: Eintrag gesperrt mit Grund', () => {
    const ansicht = loeschenAnsicht('zum_platzhalter', true)
    expect(ansicht.gesperrt).toBe(true)
    expect(ansicht.hinweisSchluessel).toBe('verwaltung_loeschen_gesperrt_platzhalter')
  })

  it('Platzhalter ohne Kante lässt sich löschen (nichts hängt daran)', () => {
    const ansicht = loeschenAnsicht('loeschen', true)
    expect(ansicht.gesperrt).toBe(false)
    expect(ansicht.fall).toBe('loeschen')
  })
})

describe('verlaufGrenzeErreicht (V-130-14-verlauf)', () => {
  it('die Grenze der Abfrage ist 100', () => {
    expect(VERLAUF_VERWALTUNG_GRENZE).toBe(100)
  })

  it('erst ab genau der Grenze steht der Hinweis „letzte 100"', () => {
    expect(verlaufGrenzeErreicht(99)).toBe(false)
    expect(verlaufGrenzeErreicht(100)).toBe(true)
    expect(verlaufGrenzeErreicht(101)).toBe(true)
  })
})
