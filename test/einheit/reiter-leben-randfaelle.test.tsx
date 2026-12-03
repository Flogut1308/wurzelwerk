// @vitest-environment jsdom
//
// AP-1.30 Sammel-PR (docs/80 §33 U-130-13-sammel (k), (i), U-130-13-sammel-2 (k)): Randfälle des Reiters „Leben".
// Eigene Datei mit einem steuerbaren Hook-Mock (Fehlerzustand je Hook).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../src/renderer/i18n/einrichten'
import type { AppFehler } from '../../src/shared/fehler/app-fehler'
import { nachJdn } from '../../src/core/datum/kalender'
import type { PersonDetailAussageDatum, PersonDetailEreignis, PersonDetailLebensdatum } from '../../src/shared/schemata/person-detail'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const zustand: Record<string, { error?: AppFehler | null }> = {}

vi.mock('../../src/renderer/brücke/befehl-hooks', async (importOriginal) => {
  const original: Readonly<Record<string, unknown>> = await importOriginal()
  return Object.fromEntries(
    Object.keys(original).map((name) => [
      name,
      () => ({
        mutate: () => undefined,
        mutateAsync: () => Promise.reject(new Error('nicht erwartet')),
        isPending: false,
        isSuccess: false,
        error: zustand[name]?.error ?? null,
        variables: undefined,
      }),
    ]),
  )
})

vi.mock('../../src/renderer/brücke/abfrage-hooks', () => ({
  useSuche: () => ({ data: undefined, isPending: false }),
  useOrtSuche: () => ({ data: undefined, isPending: false }),
}))

import { ReiterLeben } from '../../src/renderer/ansichten/profil/reiter-leben'
import type { LebenEingabe } from '../../src/renderer/ansichten/profil/reiter-leben-logik'

function ereignis(id: string, ueberschreibung: Partial<PersonDetailEreignis> = {}): PersonDetailEreignis {
  return {
    ereignis_id: `e-${id}`,
    beteiligung_id: `b-${id}`,
    typ: 'taufe',
    rolle: 'hauptperson',
    datum_wert1: null,
    datum_sort_von: null,
    datum: null,
    konfidenz: null,
    ort_name: null,
    beschreibung: null,
    ...ueberschreibung,
  }
}

function eingabe(rest: Partial<LebenEingabe>): LebenEingabe {
  const leer = (['geburtsdatum', 'geburtsort', 'todesdatum', 'todesort'] as const).map((angabe) => ({
    angabe,
    herkunft: null,
    aussage_id: null,
    ereignis_id: null,
    datum: null,
    datum_originaltext: null,
    ort_id: null,
    ort_name: null,
  }))
  return { ereignisse: [], grunddaten: [], lebensdaten: leer, ...rest }
}

describe('ReiterLeben, Randfälle', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    for (const name of Object.keys(zustand)) delete zustand[name]
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    container.remove()
  })

  function zeige(daten: LebenEingabe): void {
    act(() => {
      root.render(<ReiterLeben personId="person-1" daten={daten} idPraefix="person-bearbeiten" />)
    })
  }

  const FEHLER: AppFehler = { code: 'NICHT_GEFUNDEN_ELTERNSCHAFT', textSchluessel: 'NICHT_GEFUNDEN_ELTERNSCHAFT', vorgangsId: 'v' }

  it('13k: Fehler von „Beteiligung entfernen" wird als Hinweis gemeldet', () => {
    zustand['useBeteiligungLoeschen'] = { error: FEHLER }
    zeige(eingabe({ ereignisse: [ereignis('a')] }))
    const meldung = container.querySelector('[role="alert"]')
    expect(meldung).not.toBeNull()
    expect(meldung?.textContent ?? '').not.toBe('')
  })

  it('13k: Fehler von „Ereignis löschen" wird als Hinweis gemeldet', () => {
    zustand['useEreignisLoeschen'] = { error: FEHLER }
    zeige(eingabe({ ereignisse: [ereignis('a')] }))
    expect(container.querySelector('[role="alert"]')).not.toBeNull()
  })

  it('13k: ohne Fehler keine Meldung', () => {
    zeige(eingabe({ ereignisse: [ereignis('a')] }))
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  function ariaNamen(praefix: string): string[] {
    return Array.from(container.querySelectorAll('button'))
      .map((knopf) => knopf.getAttribute('aria-label') ?? '')
      .filter((name) => name.startsWith(praefix))
  }

  it('13i: gleichartige Stationen im selben Zeitraum haben unterscheidbare Namen (Titel, dann Ort)', () => {
    zeige(
      eingabe({
        ereignisse: [
          ereignis('a', { datum_wert1: 'um 1940', beschreibung: 'in der Kirche' }),
          ereignis('b', { datum_wert1: 'um 1940', beschreibung: 'zu Hause' }),
          ereignis('c', { datum_wert1: 'um 1940', ort_name: 'Lüneburg' }),
          ereignis('d', { datum_wert1: 'um 1940', ort_name: 'Celle' }),
        ],
      }),
    )
    for (const praefix of ['Beteiligung entfernen', 'Ereignis löschen']) {
      const namen = ariaNamen(praefix)
      expect(namen).toHaveLength(4)
      expect(new Set(namen).size).toBe(4)
    }
    expect(ariaNamen('Ereignis löschen').some((name) => name.includes('in der Kirche'))).toBe(true)
    expect(ariaNamen('Ereignis löschen').some((name) => name.includes('Lüneburg'))).toBe(true)
  })

  it('13i: eindeutige Stationen behalten den schlichten Namen', () => {
    zeige(eingabe({ ereignisse: [ereignis('a', { datum_wert1: 'um 1940', beschreibung: 'in der Kirche' }), ereignis('b', { typ: 'umzug', datum_wert1: 'um 1950' })] }))
    const namen = ariaNamen('Ereignis löschen')
    expect(namen.every((name) => !name.includes('in der Kirche'))).toBe(true)
  })

  it('13i: völlig gleiche Stationen werden durchnummeriert', () => {
    zeige(eingabe({ ereignisse: [ereignis('a', { datum_wert1: 'um 1940' }), ereignis('b', { datum_wert1: 'um 1940' })] }))
    const namen = ariaNamen('Ereignis löschen')
    expect(new Set(namen).size).toBe(2)
  })

  it('2k: ein langer Originaltext steht gekürzt im aria-label, sichtbar bleibt er vollständig', () => {
    const lang = 'Anno domini 1743 am Tage nach Michaelis durch den Herrn Pastor getauft in Gegenwart der Paten und vieler Verwandter aus dem Ort'
    zeige(eingabe({ ereignisse: [ereignis('a', { datum_wert1: lang })] }))
    const name = ariaNamen('Ereignis löschen')[0] ?? ''
    expect(name).toContain('…')
    expect(name).not.toContain(lang)
    expect(name.length).toBeLessThan(lang.length)
    expect(container.textContent).toContain(lang)
  })

  function jahr(wert: number): PersonDetailAussageDatum {
    return {
      kalender: 'gregorian',
      modifikator: 'exakt',
      praezision: 'jahr',
      wert1: String(wert),
      wert2: null,
      originaltext: null,
      sort_von: nachJdn(wert, 1, 1, 'gregorian'),
      sort_bis: nachJdn(wert, 12, 31, 'gregorian'),
      zweitkalender: null,
      zweitwert: null,
      doppeljahr: null,
    }
  }

  /** Geburt 1900 als Aussage, kein Tod. */
  function mitGeburt1900(rest: Partial<LebenEingabe>): LebenEingabe {
    const basis = eingabe({})
    const geburt: PersonDetailLebensdatum = { ...(basis.lebensdaten[0] as PersonDetailLebensdatum), herkunft: 'aussage', aussage_id: 'a-geburt' } // Testdaten: erster Eintrag ist `geburtsdatum`
    return {
      ereignisse: rest.ereignisse ?? [],
      grunddaten: [
        {
          praedikat: 'geburtsdatum',
          wert: '1900',
          konfidenz: null,
          belegzahl: 0,
          hat_widerspruch: false,
          hatKonkurrierende: false,
          aussagen: [
            { aussage_id: 'a-geburt', wert: '1900', wert_text: null, wert_zahl: null, wert_ref_id: null, datum: jahr(1900), konfidenz: null, ist_bevorzugt: false, begruendung: null, unsicherheit: null, gueltig_von: null, gueltig_bis: null, belege: [] },
          ],
        },
      ],
      lebensdaten: [geburt, ...basis.lebensdaten.slice(1)],
    }
  }

  it('13h: zwei Stationen im selben Jahr: Hinweis nennt die tatsächliche Regel (verschiedene Jahre)', () => {
    zeige(eingabe({ ereignisse: [ereignis('a', { datum: jahr(1940) }), ereignis('b', { typ: 'umzug', datum: jahr(1940) })] }))
    expect(container.querySelector('.wz-reiter-leben__achse')).toBeNull()
    const hinweis = container.querySelector('.wz-reiter-leben__achse-hinweis')?.textContent ?? ''
    expect(hinweis).toContain('verschiedenen Jahren')
  })

  it('13h: Geburt und eine spätere Station ergeben eine Achse ohne Hinweis', () => {
    zeige(mitGeburt1900({ ereignisse: [ereignis('a', { datum: jahr(1940) })] }))
    expect(container.querySelector('.wz-reiter-leben__achse')?.textContent).toContain('1900 – 1940')
    expect(container.querySelector('.wz-reiter-leben__achse-hinweis')).toBeNull()
  })

  it('13h: Geburt und eine Station im selben Jahr: keine Achse, Hinweis', () => {
    zeige(mitGeburt1900({ ereignisse: [ereignis('a', { datum: jahr(1900) })] }))
    expect(container.querySelector('.wz-reiter-leben__achse')).toBeNull()
    expect(container.querySelector('.wz-reiter-leben__achse-hinweis')).not.toBeNull()
  })
})
