// @vitest-environment jsdom
//
// AP-1.30 PR 15b (docs/80 §33 V-130-15-umbruch): der Hook `useSchmalesFenster` folgt der Medienabfrage
// `(width < 1100px)`. `matchMedia` ist gemockt (jsdom kennt es nicht): Anfangswert, Änderung über den
// change-Listener, Abmelden beim Aushängen, und die Rückfallebene ohne `matchMedia` (= breit).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCHMALES_FENSTER_ABFRAGE, useSchmalesFenster } from '../../src/renderer/ansichten/profil/schmales-fenster'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface Abfrage {
  matches: boolean
  readonly hoerer: Set<() => void>
}

const abfrage: Abfrage = { matches: false, hoerer: new Set() }
const abgefragt: string[] = []

function breiteSetzen(schmal: boolean): void {
  abfrage.matches = schmal
  for (const hoerer of [...abfrage.hoerer]) hoerer()
}

function Anzeige() {
  return <span>{useSchmalesFenster() ? 'schmal' : 'breit'}</span>
}

describe('useSchmalesFenster (AP-1.30 PR 15b)', () => {
  let behaelter: HTMLDivElement
  let wurzel: Root

  beforeEach(() => {
    abfrage.matches = false
    abfrage.hoerer.clear()
    abgefragt.length = 0
    vi.stubGlobal('matchMedia', (text: string) => {
      abgefragt.push(text)
      return {
        get matches() {
          return abfrage.matches
        },
        addEventListener: (_art: string, hoerer: () => void) => abfrage.hoerer.add(hoerer),
        removeEventListener: (_art: string, hoerer: () => void) => abfrage.hoerer.delete(hoerer),
      }
    })
    behaelter = document.createElement('div')
    document.body.append(behaelter)
    wurzel = createRoot(behaelter)
  })

  afterEach(() => {
    act(() => wurzel.unmount())
    behaelter.remove()
    vi.unstubAllGlobals()
  })

  it('Medienabfrage in Bereichsschreibweise, nicht max-width: 1099px', () => {
    expect(SCHMALES_FENSTER_ABFRAGE).toBe('(width < 1100px)')
    act(() => wurzel.render(<Anzeige />))
    expect(new Set(abgefragt)).toEqual(new Set([SCHMALES_FENSTER_ABFRAGE]))
  })

  it('liefert den Anfangswert und folgt dem change-Ereignis in beide Richtungen', () => {
    abfrage.matches = true
    act(() => wurzel.render(<Anzeige />))
    expect(behaelter.textContent).toBe('schmal')
    act(() => breiteSetzen(false))
    expect(behaelter.textContent).toBe('breit')
    act(() => breiteSetzen(true))
    expect(behaelter.textContent).toBe('schmal')
  })

  it('meldet den Listener beim Aushängen ab', () => {
    act(() => wurzel.render(<Anzeige />))
    expect(abfrage.hoerer.size).toBe(1)
    act(() => wurzel.render(null))
    expect(abfrage.hoerer.size).toBe(0)
  })

  it('ohne matchMedia gilt das breite Fenster', () => {
    vi.stubGlobal('matchMedia', undefined)
    act(() => wurzel.render(<Anzeige />))
    expect(behaelter.textContent).toBe('breit')
  })
})
