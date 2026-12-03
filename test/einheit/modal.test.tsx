// @vitest-environment jsdom
//
// AP-1.30 PR 11a (C-26; docs/71_Designsystem.md §2.3 „Modal: Titel, Inhalt, Fußaktionen", Template
// `T-Dialog` §2.4): der wiederverwendbare Baustein `Modal`, später Träger von „Namensform
// bearbeiten" (Vorgaben §3.5). Rot zuerst (CLAUDE.md §5): vor PR 11a gibt es keinen Baustein —
// jede Zusicherung unten scheitert.
//
// Geprüft: ARIA-Dialogmuster (`role="dialog"`, `aria-modal`, `aria-labelledby` → Titel), Fokus beim
// Öffnen im Dialog, Tab-Fang in beide Richtungen, Escape schließt über `beiSchliessen`, Fokus kehrt
// zum auslösenden Element zurück, und kein Tastendruck aus dem Modal erreicht Lauscher dahinter —
// weder einen `document`-Lauscher noch einen React-Vorfahren (Editor: Escape/Tab-Fang, Reiterleiste:
// Pfeile) noch die Kontexttasten 1…8 (`darfKontexttasteWirken`, die Entscheidung im Renderer für
// `ereignis:kontexttaste`). jsdom + `react-dom/client` + `act` (Muster `reiterleiste.test.tsx`).
import { act, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../../src/renderer/i18n/einrichten'
import { Modal } from '../../src/renderer/bausteine/modal'
import { darfKontexttasteWirken } from '../../src/renderer/ansichten/profil/kontexttaste-logik'
import { tabImContainerHalten } from '../../src/renderer/ansichten/profil/fokusfang'
import { Seitenschublade } from '../../src/renderer/bausteine/seitenschublade'

// React-19-Schalter für `act(...)` unter Vitest+jsdom (s. `profil-bearbeiten-debounce.test.tsx`).
// `as` erweitert nur den Testprozess-globalThis-Typ um den React-eigenen Schalter.
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface HuelleProps {
  readonly startOffen: boolean
  readonly beiSchliessen?: () => void
  readonly vorfahrTaste?: (ereignis: ReactKeyboardEvent<HTMLDivElement>) => void
}

/**
 * Wie ein künftiger Aufrufer im Editor: ein Auslöser öffnet das Modal, `beiSchliessen` schließt es.
 * Der umschließende `div` steht für den Editor (`role="dialog"` + `aria-modal` wie
 * `person-bearbeiten-ansicht.tsx`) mit eigenem `onKeyDown`.
 */
function Huelle({ startOffen, beiSchliessen, vorfahrTaste }: HuelleProps) {
  const [offen, setOffen] = useState(startOffen)
  return (
    <div role="dialog" aria-modal="true" aria-label="Editor" tabIndex={-1} data-testid="editor" onKeyDown={vorfahrTaste}>
      <button type="button" data-testid="ausloeser" onClick={() => setOffen(true)}>
        Namensform bearbeiten
      </button>
      <Modal
        titel="Namensform bearbeiten"
        offen={offen}
        beiSchliessen={() => {
          beiSchliessen?.()
          setOffen(false)
        }}
        fussaktionen={
          <>
            <button type="button" data-testid="abbrechen">
              Abbrechen
            </button>
            <button type="button" data-testid="uebernehmen">
              Übernehmen
            </button>
          </>
        }
      >
        <input data-testid="sprache" aria-label="Sprache" />
        <input data-testid="schrift" aria-label="Schrift" />
      </Modal>
    </div>
  )
}

/**
 * Review #199 H1: der Auslöser hängt beim Schließen ab (z. B. die Zeile, deren „Bearbeiten" das
 * Modal öffnete, verschwindet mit dem Übernehmen). Mit `mitErsatz` bekommt das Modal ein Ersatzziel.
 */
function HuelleAusloeserWeg({ mitErsatz }: { readonly mitErsatz: boolean }) {
  const [offen, setOffen] = useState(false)
  const [ausloeserDa, setAusloeserDa] = useState(true)
  const ersatzRef = useRef<HTMLButtonElement | null>(null)
  return (
    <div>
      <button type="button" ref={ersatzRef} data-testid="ersatz">
        Namensform hinzufügen
      </button>
      {ausloeserDa ? (
        <button type="button" data-testid="ausloeser" onClick={() => setOffen(true)}>
          Bearbeiten
        </button>
      ) : null}
      <Modal
        titel="Namensform bearbeiten"
        offen={offen}
        beiSchliessen={() => {
          setAusloeserDa(false)
          setOffen(false)
        }}
        {...(mitErsatz ? { fokusNachSchliessen: () => ersatzRef.current } : {})}
      >
        <input data-testid="sprache" aria-label="Sprache" />
      </Modal>
    </div>
  )
}

function element(container: HTMLElement, testId: string): HTMLElement {
  const gefunden = container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  if (gefunden === null) throw new Error(`Element nicht gefunden: ${testId}`)
  return gefunden
}

function modal(container: HTMLElement): HTMLElement {
  const alle = Array.from(container.querySelectorAll<HTMLElement>('[role="dialog"]')).filter((knoten) => knoten.dataset['testid'] !== 'editor')
  const gefunden = alle[0]
  if (gefunden === undefined) throw new Error('Modal nicht gefunden')
  return gefunden
}

function taste(ziel: HTMLElement, key: string, shiftKey = false): KeyboardEvent {
  const ereignis = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })
  ziel.dispatchEvent(ereignis)
  return ereignis
}

describe('Modal (docs/71 §2.3, T-Dialog §2.4, AP-1.30 PR 11a)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('rendert geschlossen nichts', () => {
    act(() => root.render(<Huelle startOffen={false} />))
    expect(container.querySelectorAll('[role="dialog"]')).toHaveLength(1)
  })

  it('role="dialog", aria-modal="true" und aria-labelledby auf den sichtbaren Titel', () => {
    act(() => root.render(<Huelle startOffen />))
    const dialog = modal(container)
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    const titelId = dialog.getAttribute('aria-labelledby')
    expect(titelId).not.toBeNull()
    expect(document.getElementById(titelId ?? '')?.textContent).toBe('Namensform bearbeiten')
  })

  it('Schließen-Knopf mit i18n-Namen ruft beiSchliessen', () => {
    const geschlossen = vi.fn()
    act(() => root.render(<Huelle startOffen beiSchliessen={geschlossen} />))
    const beschriftung = i18n.t('allgemein:modal_schliessen')
    // Ein fehlender Schlüssel käme als Schlüsselname zurück — dann wäre die Zusicherung darunter leer.
    expect(beschriftung).not.toBe('modal_schliessen')
    const knopf = modal(container).querySelector<HTMLButtonElement>(`button[aria-label="${beschriftung}"]`)
    expect(knopf).not.toBeNull()
    act(() => knopf?.click())
    expect(geschlossen).toHaveBeenCalledTimes(1)
  })

  it('beim Öffnen liegt der Fokus auf dem ersten Bedienelement des Inhalts', () => {
    act(() => root.render(<Huelle startOffen={false} />))
    act(() => element(container, 'ausloeser').click())
    expect(document.activeElement).toBe(element(container, 'sprache'))
  })

  it('Tab am letzten Element springt zum ersten, Shift+Tab am ersten zum letzten', () => {
    act(() => root.render(<Huelle startOffen />))
    const dialog = modal(container)
    const bedienbar = Array.from(dialog.querySelectorAll<HTMLElement>('button, input'))
    const erstes = bedienbar[0]
    const letztes = bedienbar[bedienbar.length - 1]
    if (erstes === undefined || letztes === undefined) throw new Error('keine Bedienelemente')
    expect(letztes).toBe(element(container, 'uebernehmen'))

    act(() => letztes.focus())
    const vor = taste(letztes, 'Tab')
    expect(vor.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(erstes)

    const zurueck = taste(erstes, 'Tab', true)
    expect(zurueck.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(letztes)
  })

  // Review #199 V1: liegt der Fokus auf dem Dialog selbst (Anfangsfokus ohne Bedienelement im Inhalt,
  // in Chromium auch nach einem Mausklick auf Text im Modal), griff der Fang nicht — Shift+Tab
  // verließ das Modal.
  it('Fokus auf dem Dialog selbst: Shift+Tab springt zum letzten, Tab zum ersten Element', () => {
    act(() => root.render(<Huelle startOffen />))
    const dialog = modal(container)
    const bedienbar = Array.from(dialog.querySelectorAll<HTMLElement>('button, input'))
    const erstes = bedienbar[0]
    const letztes = bedienbar[bedienbar.length - 1]
    if (erstes === undefined || letztes === undefined) throw new Error('keine Bedienelemente')

    act(() => dialog.focus())
    expect(document.activeElement).toBe(dialog)
    const zurueck = taste(dialog, 'Tab', true)
    expect(zurueck.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(letztes)

    act(() => dialog.focus())
    const vor = taste(dialog, 'Tab')
    expect(vor.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(erstes)
  })

  it('Escape schließt über beiSchliessen und erreicht den Editor dahinter nicht', () => {
    const geschlossen = vi.fn()
    const vorfahr = vi.fn()
    act(() => root.render(<Huelle startOffen beiSchliessen={geschlossen} vorfahrTaste={vorfahr} />))
    act(() => {
      taste(element(container, 'sprache'), 'Escape')
    })
    expect(geschlossen).toHaveBeenCalledTimes(1)
    expect(vorfahr).not.toHaveBeenCalled()
    expect(container.querySelectorAll('[role="dialog"]')).toHaveLength(1)
  })

  it('beim Schließen kehrt der Fokus zum auslösenden Element zurück', () => {
    act(() => root.render(<Huelle startOffen={false} />))
    const ausloeser = element(container, 'ausloeser')
    act(() => ausloeser.focus())
    act(() => ausloeser.click())
    expect(document.activeElement).toBe(element(container, 'sprache'))
    act(() => {
      taste(element(container, 'sprache'), 'Escape')
    })
    expect(document.activeElement).toBe(ausloeser)
  })

  it('Auslöser beim Schließen abgehängt, mit Ersatzziel: Fokus geht auf fokusNachSchliessen', () => {
    act(() => root.render(<HuelleAusloeserWeg mitErsatz />))
    const ausloeser = element(container, 'ausloeser')
    act(() => ausloeser.focus())
    act(() => ausloeser.click())
    act(() => {
      taste(element(container, 'sprache'), 'Escape')
    })
    expect(ausloeser.isConnected).toBe(false)
    expect(document.activeElement).toBe(element(container, 'ersatz'))
  })

  it('Auslöser beim Schließen abgehängt, ohne Ersatzziel: kein Fehler, Fokus nicht im entfernten Knoten', () => {
    act(() => root.render(<HuelleAusloeserWeg mitErsatz={false} />))
    const ausloeser = element(container, 'ausloeser')
    act(() => ausloeser.focus())
    act(() => ausloeser.click())
    act(() => {
      taste(element(container, 'sprache'), 'Escape')
    })
    expect(ausloeser.isConnected).toBe(false)
    expect(document.activeElement).toBe(document.body)
  })

  // Review #199 H2: ein Klick auf die Abdunkelung darf den Fokus nicht nach body verschieben (von dort
  // erreichte Tab den Hintergrund). jsdom verschiebt bei mousedown keinen Fokus — geprüft wird darum
  // die Ursache: der Browser-Standard (Fokuswechsel) des mousedown wird unterdrückt.
  it('mousedown auf der Abdunkelung wird unterdrückt, im Dialog nicht', () => {
    act(() => root.render(<Huelle startOffen />))
    const dialog = modal(container)
    const abdunkelung = dialog.parentElement
    if (abdunkelung === null) throw new Error('Abdunkelung fehlt')
    act(() => element(container, 'sprache').focus())

    const aufAbdunkelung = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    abdunkelung.dispatchEvent(aufAbdunkelung)
    expect(aufAbdunkelung.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(element(container, 'sprache'))

    for (const ziel of [element(container, 'schrift'), element(container, 'uebernehmen'), dialog]) {
      const imDialog = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      ziel.dispatchEvent(imDialog)
      expect(imDialog.defaultPrevented).toBe(false)
    }
  })

  it.each(['2', 'ArrowRight', 'ArrowLeft', 'Home', 'End'])('Taste "%s" im Modal erreicht weder document noch Vorfahren', (key) => {
    const vorfahr = vi.fn()
    const dokumentLauscher = vi.fn()
    document.addEventListener('keydown', dokumentLauscher)
    try {
      act(() => root.render(<Huelle startOffen vorfahrTaste={vorfahr} />))
      act(() => {
        taste(element(container, 'abbrechen'), key)
      })
      expect(dokumentLauscher).not.toHaveBeenCalled()
      expect(vorfahr).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('keydown', dokumentLauscher)
    }
  })

  it('Kontexttasten 1…8 wirken im Editor nicht, solange das Modal offen ist — danach wieder', () => {
    act(() => root.render(<Huelle startOffen />))
    const editor = element(container, 'editor')
    act(() => element(container, 'abbrechen').focus())
    expect(darfKontexttasteWirken(editor, document)).toBe(false)
    act(() => {
      taste(element(container, 'abbrechen'), 'Escape')
    })
    expect(darfKontexttasteWirken(editor, document)).toBe(true)
  })

  // Nachreview #199 (Mutant H1b): hängt der Auslöser noch, gewinnt er — das Ersatzziel wird dann
  // nicht einmal gefragt.
  it('Auslöser hängt beim Schließen noch, Ersatzziel gesetzt: Fokus auf dem Auslöser, Ersatz nicht gefragt', () => {
    const ersatzGefragt = vi.fn((): HTMLElement | null => element(container, 'ersatz'))
    function HuelleAusloeserBleibt() {
      const [offen, setOffen] = useState(false)
      return (
        <div>
          <button type="button" data-testid="ersatz">
            Namensform hinzufügen
          </button>
          <button type="button" data-testid="ausloeser" onClick={() => setOffen(true)}>
            Bearbeiten
          </button>
          <Modal titel="Namensform bearbeiten" offen={offen} beiSchliessen={() => setOffen(false)} fokusNachSchliessen={ersatzGefragt}>
            <input data-testid="sprache" aria-label="Sprache" />
          </Modal>
        </div>
      )
    }
    act(() => root.render(<HuelleAusloeserBleibt />))
    const ausloeser = element(container, 'ausloeser')
    act(() => ausloeser.focus())
    act(() => ausloeser.click())
    expect(document.activeElement).toBe(element(container, 'sprache'))
    act(() => {
      taste(element(container, 'sprache'), 'Escape')
    })
    expect(document.activeElement).toBe(ausloeser)
    expect(ersatzGefragt).not.toHaveBeenCalled()
  })
})

// Nachreview #199 (Mutant V1f): `tabImContainerHalten` greift bei Fokus auf dem Container selbst —
// bewusst NICHT bei jedem anderen Element mit `tabIndex < 0`. Minimaler Nachbau der
// Profilüberlagerung: äußerer Fang, darin eine echte `Seitenschublade` (Container `tabIndex=-1`).
describe('tabImContainerHalten — verschachtelter tabIndex=-1-Container (Review #199 V1)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  function Ueberlagerung() {
    const ref = useRef<HTMLDivElement | null>(null)
    return (
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Profil" tabIndex={-1} data-testid="ueberlagerung" onKeyDown={(ereignis) => tabImContainerHalten(ereignis, ref.current)}>
        <button type="button" data-testid="aussen-erstes">
          Bearbeiten
        </button>
        <Seitenschublade titel="Beleg" aufSchliessen={() => {}}>
          <button type="button" data-testid="schublade-knopf">
            Zur Stelle
          </button>
        </Seitenschublade>
        <button type="button" data-testid="aussen-letztes">
          Schließen
        </button>
      </div>
    )
  }

  it('Fokus auf dem Schubladen-Container: Tab wird vom äußeren Fang nicht umgelenkt', () => {
    act(() => root.render(<Ueberlagerung />))
    const schublade = container.querySelector<HTMLElement>('.wz-seitenschublade')
    if (schublade === null) throw new Error('Seitenschublade fehlt')
    act(() => schublade.focus())
    expect(document.activeElement).toBe(schublade)

    const vor = taste(schublade, 'Tab')
    expect(vor.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(schublade)

    const zurueck = taste(schublade, 'Tab', true)
    expect(zurueck.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(schublade)
  })

  it('Gegenprobe: Fokus auf dem äußeren Container selbst wird gefangen', () => {
    act(() => root.render(<Ueberlagerung />))
    const ueberlagerung = element(container, 'ueberlagerung')
    act(() => ueberlagerung.focus())
    const zurueck = taste(ueberlagerung, 'Tab', true)
    expect(zurueck.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(element(container, 'aussen-letztes'))
  })
})

// AP-1.30 PR 14f (hueter-Auflage #229, V-130-14-dialog): `anfangsfokusAufFuss` legt den Fokus beim Öffnen auf das
// erste fokussierbare Element der Fußaktionen („Abbrechen"). Hat der Fuß keines (oder gibt es keinen Fuß), gilt der
// bisherige Weg: erstes Bedienelement des Inhalts, sonst der Dialog selbst — definiert, kein Absturz.
describe('Modal — anfangsfokusAufFuss (AP-1.30 PR 14f)', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  function Probe({ fuss, mitInhaltsfeld, aufFuss }: { readonly fuss: 'knoepfe' | 'text' | 'keiner'; readonly mitInhaltsfeld: boolean; readonly aufFuss: boolean }) {
    return (
      <Modal
        titel="Person löschen?"
        offen
        beiSchliessen={() => undefined}
        anfangsfokusAufFuss={aufFuss}
        {...(fuss === 'keiner'
          ? {}
          : {
              fussaktionen:
                fuss === 'knoepfe' ? (
                  <>
                    <button type="button" data-testid="abbrechen">
                      Abbrechen
                    </button>
                    <button type="button" data-testid="bestaetigen">
                      Löschen
                    </button>
                  </>
                ) : (
                  <span data-testid="fuss-text">Nur Text</span>
                ),
            })}
      >
        {mitInhaltsfeld ? <input data-testid="feld" aria-label="Feld" /> : <p>Nur Text</p>}
      </Modal>
    )
  }

  it('Fokus auf dem ersten Fußelement („Abbrechen"), auch wenn der Inhalt ein Bedienelement hat', () => {
    act(() => root.render(<Probe fuss="knoepfe" mitInhaltsfeld aufFuss />))
    expect(document.activeElement).toBe(element(container, 'abbrechen'))
  })

  it('ohne die Eigenschaft bleibt der Fokus im Inhalt (Gegenprobe)', () => {
    act(() => root.render(<Probe fuss="knoepfe" mitInhaltsfeld aufFuss={false} />))
    expect(document.activeElement).toBe(element(container, 'feld'))
  })

  it('Fuß ohne fokussierbares Element: zurück auf das Inhaltsfeld', () => {
    act(() => root.render(<Probe fuss="text" mitInhaltsfeld aufFuss />))
    expect(document.activeElement).toBe(element(container, 'feld'))
  })

  it('Fuß ohne fokussierbares Element und Inhalt ohne Bedienelement: der Dialog selbst', () => {
    act(() => root.render(<Probe fuss="text" mitInhaltsfeld={false} aufFuss />))
    expect(document.activeElement).toBe(modal(container))
  })

  it('ganz ohne Fuß: kein Absturz, Fokus im Inhalt', () => {
    act(() => root.render(<Probe fuss="keiner" mitInhaltsfeld aufFuss />))
    expect(document.activeElement).toBe(element(container, 'feld'))
  })
})
