// @vitest-environment jsdom
//
// AP-1.30 Sammel-PR (docs/80 §33 U-130-12-sammel 12j, 12g, 12h, 12d, 12e, 12m): Randfälle des Reiters
// „Beziehungen". Eigene Datei mit einem steuerbaren Hook-Mock (Zustand je Hook: Fehler, `variables`,
// Erfolgs-Verhalten), damit Fehler- und Wartezustände prüfbar sind.
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../src/renderer/i18n/einrichten'
import type { AppFehler } from '../../src/shared/fehler/app-fehler'
import type { PersonDetailBeziehung, PersonDetailKopf } from '../../src/shared/schemata/person-detail'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface Aufruf {
  readonly hook: string
  readonly ein: unknown
}

interface HookZustand {
  error?: AppFehler | null
  isPending?: boolean
  variables?: unknown
  /** `true`: `onSuccess` wird NICHT gerufen (z. B. gescheitert). */
  ohneErfolg?: boolean
  /** Gesetzt: `onError` mit diesem Fehler statt `onSuccess`. */
  scheitert?: AppFehler
  /** Wird beim `mutate` gerufen, vor `onSuccess` (z. B. um die Daten zu ändern). */
  beiMutate?: (ein: unknown) => void
}

const aufrufe: Aufruf[] = []
const zustand: Record<string, HookZustand> = {}

vi.mock('../../src/renderer/brücke/befehl-hooks', async (importOriginal) => {
  const original: Readonly<Record<string, unknown>> = await importOriginal()
  return Object.fromEntries(
    Object.keys(original).map((name) => [
      name,
      () => {
        const z = zustand[name] ?? {}
        return {
          mutate: (ein: unknown, optionen?: { readonly onSuccess?: () => void; readonly onError?: (f: AppFehler) => void }) => {
            aufrufe.push({ hook: name, ein })
            z.beiMutate?.(ein)
            if (z.scheitert !== undefined) optionen?.onError?.(z.scheitert)
            else if (z.ohneErfolg !== true) optionen?.onSuccess?.()
          },
          isPending: z.isPending ?? false,
          isSuccess: false,
          error: z.error ?? null,
          variables: z.variables,
        }
      },
    ]),
  )
})

import { ReiterBeziehungen } from '../../src/renderer/ansichten/profil/reiter-beziehungen'
import type { BeziehungenEingabe } from '../../src/renderer/ansichten/profil/reiter-beziehungen-logik'

const KOPF: PersonDetailKopf = {
  person_id: 'p',
  anzeigename: 'Paul Gutnoff',
  konfidenz_min: null,
  ist_platzhalter: false,
  privat: false,
  geschlecht: 'M',
  platzhalter_grund: null,
  kennung: 1,
  lebend_status: null,
}

function beziehung(ueberschreibung: Partial<PersonDetailBeziehung> & Pick<PersonDetailBeziehung, 'person_id' | 'richtung'>): PersonDetailBeziehung {
  return {
    anzeigename: ueberschreibung.person_id,
    kantentyp: ueberschreibung.richtung === 'partner' ? 'ehe_zivil' : 'biologisch',
    ist_platzhalter: false,
    kante_id: `k-${ueberschreibung.person_id}`,
    kante_notiz: null,
    geschlecht: null,
    ...ueberschreibung,
  }
}

function knopf(name: string): HTMLButtonElement {
  const treffer = Array.from(document.querySelectorAll('button')).find((kandidat) => (kandidat.getAttribute('aria-label') ?? kandidat.textContent) === name)
  if (treffer === undefined) throw new Error(`Knopf fehlt: ${name}`)
  return treffer
}

function auswahl(name: string): HTMLSelectElement {
  const treffer = Array.from(document.querySelectorAll('select')).find((kandidat) => kandidat.getAttribute('aria-label') === name)
  if (treffer === undefined) throw new Error(`Auswahlfeld fehlt: ${name}`)
  return treffer
}

function waehlen(feld: HTMLSelectElement, wert: string): void {
  act(() => {
    // React hört auf das native `change`; der Wert muss über den Prototyp-Setter gesetzt werden.
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
    setter?.call(feld, wert)
    feld.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

function klicken(element: HTMLElement): void {
  act(() => {
    // Ein echter Mausklick fokussiert den Knopf; das Modal merkt sich ihn als Rückkehrziel.
    element.focus()
    element.click()
  })
}

describe('ReiterBeziehungen — Randfälle (Sammel-PR)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    aufrufe.length = 0
    for (const schluessel of Object.keys(zustand)) delete zustand[schluessel]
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

  function zeige(eingabe: BeziehungenEingabe): void {
    act(() => {
      root.render(<ReiterBeziehungen kopf={KOPF} daten={eingabe} idPraefix="person-bearbeiten" />)
    })
  }

  it('12j: Hinweis „Kind ohne Partnerschaft" nennt ein Kind mit Leerraum-Namen als „(ohne Namen)" (personennameText)', () => {
    zeige({
      beziehungen: [beziehung({ person_id: 'k', anzeigename: '   ', richtung: 'kind', kante_id: 'e-k' })],
      geschwister: [],
      partnerschaften: [],
      kinder_ohne_partnerschaft: ['k'],
    })
    expect(container.textContent).toContain('(ohne Namen) ist als Kind erfasst, gehört aber zu keiner Partnerschaft.')
  })

  it('12g: nach dem Trennen einer Partnerschaft landet der Fokus auf „Partnerschaften", nicht auf „Eltern"', () => {
    const start: BeziehungenEingabe = {
      beziehungen: [beziehung({ person_id: 'q', anzeigename: 'Emma Wruck', richtung: 'partner', kante_id: 'pk-q' })],
      geschwister: [],
      partnerschaften: [{ id: 'pk-q', typ: 'ehe_zivil', partner_ids: ['q'], kind_ids: [] }],
      kinder_ohne_partnerschaft: [],
    }
    const leer: BeziehungenEingabe = { beziehungen: [], geschwister: [], partnerschaften: [], kinder_ohne_partnerschaft: [] }
    let setzeDaten: (d: BeziehungenEingabe) => void = () => undefined
    function Huelle() {
      const [daten, setDaten] = useState(start)
      setzeDaten = setDaten
      return <ReiterBeziehungen kopf={KOPF} daten={daten} idPraefix="person-bearbeiten" />
    }
    // Wie in der App: nach dem Löschen lädt die Abfrage neu, die Zeile samt Auslöser verschwindet.
    zustand['usePartnerschaftLoeschen'] = { beiMutate: () => setzeDaten(leer) }
    act(() => {
      root.render(<Huelle />)
    })
    klicken(knopf('Trennen: Emma Wruck'))
    klicken(knopf('Verbindung trennen'))
    expect(aufrufe).toEqual([{ hook: 'usePartnerschaftLoeschen', ein: { id: 'pk-q' } }])
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement?.id).toBe('person-bearbeiten-feld-kinder')
  })

  it('12h: zwei Kanten zur selben Person tragen unterscheidbare Namen (Platz bzw. Typ)', () => {
    zeige({
      beziehungen: [
        beziehung({ person_id: 'v', anzeigename: 'Friedrich', richtung: 'elternteil', geschlecht: 'M', kante_id: 'e-1', kantentyp: 'biologisch' }),
        beziehung({ person_id: 'v', anzeigename: 'Friedrich', richtung: 'elternteil', geschlecht: 'M', kante_id: 'e-2', kantentyp: 'adoptiv' }),
        beziehung({ person_id: 'k', anzeigename: 'Anna', richtung: 'kind', kante_id: 'e-3', kantentyp: 'biologisch' }),
        beziehung({ person_id: 'k', anzeigename: 'Anna', richtung: 'kind', kante_id: 'e-4', kantentyp: 'stief' }),
        beziehung({ person_id: 'm', anzeigename: 'Martin', richtung: 'kind', kante_id: 'e-5', kantentyp: 'biologisch' }),
      ],
      geschwister: [],
      partnerschaften: [],
      kinder_ohne_partnerschaft: ['k', 'm'],
    })
    const trennen = Array.from(document.querySelectorAll('button'))
      .map((k) => k.getAttribute('aria-label') ?? '')
      .filter((name) => name.startsWith('Trennen:'))
    const typ = Array.from(document.querySelectorAll('select')).map((k) => k.getAttribute('aria-label') ?? '')
    expect(new Set(trennen).size).toBe(trennen.length)
    expect(new Set(typ).size).toBe(typ.length)
    // Eindeutige Personen behalten den schlichten Namen (bestehende Namen für e2e und Bedienhilfen).
    expect(trennen).toContain('Trennen: Martin')
    expect(trennen).toContain('Trennen: Anna (biologisch)')
    expect(trennen).toContain('Trennen: Anna (Stiefkind)')
  })

  describe('12d: Typ-Auswahlfeld zeigt den gewählten Wert bis zum Echo der Daten', () => {
    const FEHLER: AppFehler = { code: 'NICHT_GEFUNDEN_ELTERNSCHAFT', textSchluessel: 'NICHT_GEFUNDEN_ELTERNSCHAFT', vorgangsId: 'v' }
    function eingabe(typ: PersonDetailBeziehung['kantentyp']): BeziehungenEingabe {
      return {
        beziehungen: [beziehung({ person_id: 'v', anzeigename: 'Friedrich', richtung: 'elternteil', geschlecht: 'M', kante_id: 'e-v', kantentyp: typ })],
        geschwister: [],
        partnerschaften: [],
        kinder_ohne_partnerschaft: [],
      }
    }
    const NAME = 'Art der Verbindung zu Friedrich'

    it('bleibt nach erfolgreichem Befehl auf dem gewählten Wert, solange die Daten alt sind', () => {
      zeige(eingabe('biologisch'))
      waehlen(auswahl(NAME), 'adoptiv')
      expect(aufrufe).toHaveLength(1)
      expect(auswahl(NAME).value).toBe('adoptiv')
    })

    it('übernimmt mit neuen Daten wieder den Wert aus den Daten (Echo, Undo)', () => {
      zeige(eingabe('biologisch'))
      waehlen(auswahl(NAME), 'adoptiv')
      zeige(eingabe('adoptiv'))
      expect(auswahl(NAME).value).toBe('adoptiv')
      // Undo: neue Daten mit dem alten Typ dürfen nicht vom gemerkten Wert überstimmt werden.
      zeige(eingabe('biologisch'))
      expect(auswahl(NAME).value).toBe('biologisch')
    })

    it('fällt bei einem Fehler auf den Wert aus den Daten zurück', () => {
      zustand['useElternschaftAendern'] = { scheitert: FEHLER }
      zeige(eingabe('biologisch'))
      waehlen(auswahl(NAME), 'adoptiv')
      expect(auswahl(NAME).value).toBe('biologisch')
    })
  })

  it('12e: der Fehler von elternschaft.aendern steht an der Zeile der Kante, nicht oben im Reiter', () => {
    zustand['useElternschaftAendern'] = {
      error: { code: 'NICHT_GEFUNDEN_ELTERNSCHAFT', textSchluessel: 'NICHT_GEFUNDEN_ELTERNSCHAFT', vorgangsId: 'v' },
      variables: { id: 'e-b', typ: 'adoptiv' },
    }
    zeige({
      beziehungen: [
        beziehung({ person_id: 'a', anzeigename: 'Anna', richtung: 'kind', kante_id: 'e-a' }),
        beziehung({ person_id: 'b', anzeigename: 'Bernd', richtung: 'kind', kante_id: 'e-b' }),
      ],
      geschwister: [],
      partnerschaften: [],
      kinder_ohne_partnerschaft: ['a', 'b'],
    })
    const meldungen = document.querySelectorAll('[role="alert"]')
    expect(meldungen).toHaveLength(1)
    const zeile = meldungen[0]?.closest('li')
    expect(zeile?.querySelector('select')?.getAttribute('aria-label')).toBe('Art der Verbindung zu Bernd')
    expect(zeile?.textContent).toContain('Elternschaft nicht gefunden')
  })
})
