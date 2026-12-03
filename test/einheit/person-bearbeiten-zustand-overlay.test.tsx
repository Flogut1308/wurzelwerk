// @vitest-environment jsdom
//
// AP-1.30 PR 15b (docs/80 §33 V-130-15-overlay, -zustand-knopf, -leiste; Artboard 1d, Vorgaben §3.4):
// im schmalen Fenster (< 1100 px) öffnet der Knopf „Zustand" bzw. die Leiste „n offene Punkte" die rechte
// Spalte als Overlay (Seitenschublade). Geprüft: Öffnen/Schließen/Fokus, Sprung aus dem Overlay, Schließen
// beim Verbreitern, Tasten 1…8 wirken nicht bei offenem Overlay, Leiste nur bei n > 0, keine doppelten IDs.
// `matchMedia` gemockt, Hook-Module gestummelt (kein QueryClient, kein IPC).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../src/renderer/i18n/einrichten'
import type { KontexttasteNutzlast } from '../../src/shared/ipc/vertrag'
import type { PersonDetailAus } from '../../src/shared/schemata/person-detail'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const personDetail: { aktuell: PersonDetailAus | undefined } = { aktuell: undefined }
const kontexttaste: { bei: ((nutzlast: KontexttasteNutzlast) => void) | null } = { bei: null }

vi.mock('../../src/renderer/brücke/befehl-hooks', async (importOriginal) => {
  const original: Readonly<Record<string, unknown>> = await importOriginal()
  return {
    ...Object.fromEntries(Object.keys(original).map((name) => [name, () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false, error: null })])),
    useKontexttasteAbo: (bei: (nutzlast: KontexttasteNutzlast) => void) => {
      kontexttaste.bei = bei
    },
  }
})

vi.mock('../../src/renderer/brücke/abfrage-hooks', async (importOriginal) => {
  const original: Readonly<Record<string, unknown>> = await importOriginal()
  return {
    ...Object.fromEntries(Object.keys(original).map((name) => [name, () => ({ data: undefined, isPending: false, isSuccess: false, isError: false })])),
    usePersonDetail: () => ({ data: personDetail.aktuell, isPending: false, isSuccess: personDetail.aktuell !== undefined, isError: false, error: null }),
    useJournalVerlauf: () => ({ data: [], isPending: false, isSuccess: true, isError: false }),
  }
})

import { PersonBearbeitenAnsicht } from '../../src/renderer/ansichten/profil/person-bearbeiten-ansicht'

const abfrage: { matches: boolean; readonly hoerer: Set<() => void> } = { matches: true, hoerer: new Set() }

function breiteSetzen(schmal: boolean): void {
  abfrage.matches = schmal
  for (const hoerer of [...abfrage.hoerer]) hoerer()
}

const PUNKT_PORTRAET = { regel_id: 'kein_portraet', reiter: 'belege_medien', feld: 'portraet', meldungsschluessel: 'offener_punkt_kein_portraet', bezug_id: null } as const
const PUNKT_STERBEORT = { regel_id: 'sterbeort_fehlt', reiter: 'person', feld: 'todesort', meldungsschluessel: 'offener_punkt_sterbeort_fehlt', bezug_id: null } as const

function detail(offenePunkte: PersonDetailAus['offene_punkte']): PersonDetailAus {
  return {
    kopf: { person_id: 'p-1', anzeigename: 'Anna Beispiel', konfidenz_min: null, ist_platzhalter: false, privat: false, geschlecht: null, platzhalter_grund: null, kennung: 142, lebend_status: null },
    namen: [],
    grunddaten: [],
    ereignisse: [],
    beziehungen: [],
    geschwister: [],
    partnerschaften: [],
    kinder_ohne_partnerschaft: [],
    gesundheit: [],
    notiz: '',
    sterbeort: null,
    lebensdaten: [],
    ereignis_existenz: [],
    warnungen: [],
    offene_punkte: offenePunkte,
    kernangaben: null,
    belege_anzahl: 0,
    herkunft_datensatz: [],
    erstellt_am: null,
    entfernen_art: 'loeschen',
  }
}

describe('Overlay „Zustand" im schmalen Fenster (AP-1.30 PR 15b)', () => {
  let behaelter: HTMLDivElement
  let wurzel: Root

  beforeEach(() => {
    abfrage.matches = true
    abfrage.hoerer.clear()
    kontexttaste.bei = null
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return abfrage.matches
      },
      addEventListener: (_art: string, hoerer: () => void) => abfrage.hoerer.add(hoerer),
      removeEventListener: (_art: string, hoerer: () => void) => abfrage.hoerer.delete(hoerer),
    }))
    personDetail.aktuell = detail([PUNKT_STERBEORT, PUNKT_PORTRAET])
    behaelter = document.createElement('div')
    document.body.append(behaelter)
    wurzel = createRoot(behaelter)
    act(() => wurzel.render(<PersonBearbeitenAnsicht personId="p-1" aufFertig={vi.fn()} aufSchliessen={vi.fn()} />))
  })

  afterEach(() => {
    act(() => wurzel.unmount())
    behaelter.remove()
    vi.unstubAllGlobals()
  })

  const editor = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Person bearbeiten"]')
  const overlay = () => document.querySelector<HTMLElement>('.wz-seitenschublade')
  const zustandKnopf = () => document.getElementById('person-bearbeiten-zustand-knopf')
  const leiste = () => document.getElementById('person-bearbeiten-zustand-leiste')
  const aktiverReiter = () => editor()?.querySelector('[role="tab"][aria-selected="true"] .wz-reiterleiste__beschriftung')?.textContent

  function klick(knoten: HTMLElement | null): void {
    if (knoten === null) throw new Error('Element fehlt')
    act(() => knoten.click())
  }

  function escape(): void {
    act(() => {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
  }

  it('Knopf „Zustand" im Kopf, aria-haspopup=dialog, vor dem Schließen-Knopf; Overlay erst nach dem Klick', () => {
    const knopf = zustandKnopf()
    expect(knopf?.textContent).toBe('Zustand')
    expect(knopf?.getAttribute('aria-haspopup')).toBe('dialog')
    expect(overlay()).toBeNull()
    klick(knopf)
    expect(overlay()?.getAttribute('role')).toBe('dialog')
    expect(overlay()?.getAttribute('aria-label')).toBe('Zustand der Person')
    expect(overlay()?.querySelectorAll('.wz-editor-rechte-spalte__punkt')).toHaveLength(2)
  })

  it('Escape schließt nur das Overlay (Editor bleibt), Fokus zurück an „Zustand"', () => {
    klick(zustandKnopf())
    expect(document.activeElement).toBe(overlay())
    escape()
    expect(overlay()).toBeNull()
    expect(editor()).not.toBeNull()
    expect(document.activeElement).toBe(zustandKnopf())
  })

  it('Knopf „Schließen" der Schublade gibt den Fokus ebenfalls an „Zustand" zurück', () => {
    klick(zustandKnopf())
    const schliessen = Array.from(overlay()?.querySelectorAll('button') ?? []).find((k) => k.textContent === 'Schließen')
    klick(schliessen ?? null)
    expect(overlay()).toBeNull()
    expect(document.activeElement).toBe(zustandKnopf())
  })

  it('Offener Punkt im Overlay: Overlay zu, Reiter gewählt', () => {
    klick(zustandKnopf())
    const punkte = overlay()?.querySelectorAll<HTMLElement>('.wz-editor-rechte-spalte__punkt')
    klick(punkte?.[1] ?? null)
    expect(overlay()).toBeNull()
    expect(aktiverReiter()).toBe('Belege & Medien')
    expect(document.activeElement?.id).toBe('person-bearbeiten-inhalt-belege-medien')
  })

  it('Leiste: nur bei offenen Punkten, Text mit Plural, öffnet das Overlay mit Fokus auf „Offene Punkte"', () => {
    expect(leiste()?.textContent).toBe('2 offene Punkte · antippen zum Öffnen')
    klick(leiste())
    expect(overlay()).not.toBeNull()
    expect(document.activeElement?.getAttribute('data-zustand-abschnitt')).toBe('offene-punkte')
    expect(overlay()?.contains(document.activeElement)).toBe(true)
    escape()
    expect(document.activeElement).toBe(leiste())
  })

  it('Leiste: Einzahl bei einem Punkt, keine Leiste bei null', () => {
    personDetail.aktuell = detail([PUNKT_STERBEORT])
    act(() => wurzel.render(<PersonBearbeitenAnsicht personId="p-1" aufFertig={vi.fn()} aufSchliessen={vi.fn()} />))
    expect(leiste()?.textContent).toBe('1 offener Punkt · antippen zum Öffnen')
    personDetail.aktuell = detail([])
    act(() => wurzel.render(<PersonBearbeitenAnsicht personId="p-1" aufFertig={vi.fn()} aufSchliessen={vi.fn()} />))
    expect(leiste()).toBeNull()
  })

  it('U-130-15b-fokus-leiste: fällt die Zahl offener Punkte bei offenem Overlay auf 0, geht der Fokus beim Schließen an „Zustand"', () => {
    klick(leiste())
    expect(overlay()).not.toBeNull()
    personDetail.aktuell = detail([])
    act(() => wurzel.render(<PersonBearbeitenAnsicht personId="p-1" aufFertig={vi.fn()} aufSchliessen={vi.fn()} />))
    expect(leiste()).toBeNull()
    escape()
    expect(overlay()).toBeNull()
    expect(document.activeElement).toBe(zustandKnopf())
  })

  it('Verbreitern schließt das Overlay; der Fokus bleibt im Editor (aktiver Reiter)', () => {
    klick(zustandKnopf())
    expect(overlay()).not.toBeNull()
    act(() => breiteSetzen(false))
    expect(overlay()).toBeNull()
    expect(editor()?.contains(document.activeElement)).toBe(true)
    expect(document.activeElement?.getAttribute('role')).toBe('tab')
    // Wieder schmal: das Overlay kommt nicht von selbst zurück.
    act(() => breiteSetzen(true))
    expect(overlay()).toBeNull()
  })

  it('Tasten 1…8 wirken bei offenem Overlay nicht, danach wieder', () => {
    const taste = { reiterIndex: 1 } as unknown as KontexttasteNutzlast // Form: nur `reiterIndex` wird gelesen
    klick(zustandKnopf())
    act(() => kontexttaste.bei?.(taste))
    expect(aktiverReiter()).toBe('Person')
    escape()
    act(() => kontexttaste.bei?.(taste))
    expect(aktiverReiter()).toBe('Namen')
  })

  it('Überschriften-IDs sind eindeutig, auch wenn Spalte und Overlay zugleich im DOM stehen', () => {
    klick(zustandKnopf())
    const ids = Array.from(document.querySelectorAll('[id]')).map((knoten) => knoten.id)
    expect(new Set(ids).size).toBe(ids.length)
    const titel = Array.from(document.querySelectorAll('.wz-editor-rechte-spalte__abschnitt')).map((s) => s.getAttribute('aria-labelledby') ?? '')
    expect(titel).toHaveLength(6)
    for (const id of titel) expect(document.getElementById(id)).not.toBeNull()
  })
})
