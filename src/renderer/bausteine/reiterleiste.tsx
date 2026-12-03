import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { SchaltflaecheSymbol } from './schaltflaeche-symbol'
import { rechtsAbgeschnitten, scrollZielZumNaechstenChip } from './reiterleiste-logik'
import { Zaehler } from './zaehler'
import './reiterleiste.css'

export interface ReiterleisteReiter {
  /** Stabile, DOM-taugliche Kennung (Buchstaben, Ziffern, `-`) — wird Teil der Element-IDs. */
  readonly id: string
  /** Sichtbarer Name — vom Aufrufer über i18n befüllt (ADR-011). */
  readonly beschriftung: string
  /** Optionaler Zähler (Anzahl, nie Prozent — Entwicklungsvorgaben §3.1). */
  readonly anzahl?: number
  /** Optionaler Punkt „offener Punkt in diesem Reiter" (Entwicklungsvorgaben §3.1/§5.5). */
  readonly offenerPunkt?: boolean
}

export interface ReiterleisteProps {
  /** Präfix für die Element-IDs, eindeutig je Seite (z. B. `person-bearbeiten`). */
  readonly idPraefix: string
  /** Zugänglicher Name der `tablist` — vom Aufrufer über i18n befüllt. */
  readonly beschriftung: string
  readonly reiter: readonly ReiterleisteReiter[]
  /** `id` des aktiven Reiters (kontrolliert — die Reiterwahl gehört dem Aufrufer). */
  readonly aktiv: string
  readonly aufWechsel: (id: string) => void
  /** Opt-in (AP-1.30 PR 15c-2, Artboard 1d): unter 1100 px Fensterbreite wird die Leiste zur horizontal
   * scrollbaren Chip-Reihe mit Knopf „›" (Überlaufanzeige). Ohne diese Prop bleibt alles beim Alten. */
  readonly anpassend?: boolean
}

/** Element-ID eines Reiters — der Aufrufer braucht sie für `aria-labelledby` am Inhaltsbereich. */
export function reiterElementId(idPraefix: string, id: string): string {
  return `${idPraefix}-reiter-${id}`
}

/** Element-ID des zugehörigen Inhaltsbereichs (`role="tabpanel"`, liegt beim Aufrufer). */
export function reiterInhaltId(idPraefix: string, id: string): string {
  return `${idPraefix}-inhalt-${id}`
}

/** Zielindex für eine Taste innerhalb der Leiste, `null` = Taste gehört nicht der Leiste. Pfeile
 * laufen am Rand um (WAI-ARIA APG „Tabs"), Pos1/Ende springen an die Enden. */
function zielIndex(taste: string, index: number, anzahl: number): number | null {
  switch (taste) {
    case 'ArrowRight':
      return (index + 1) % anzahl
    case 'ArrowLeft':
      return (index - 1 + anzahl) % anzahl
    case 'Home':
      return 0
    case 'End':
      return anzahl - 1
    default:
      return null
  }
}

/**
 * `Reiterleiste` — Molekül `Reiter` (docs/71_Designsystem.md §2.2), Vorlage Artboard 1a
 * (docs/design/Wurzelwerk Person bearbeiten.dc.html, „Reiter"): Beschriftung, optionaler
 * `Zaehler`, optionaler Punkt „offener Punkt". WAI-ARIA-Tabs-Muster mit Roving-Tabindex und
 * automatischer Aktivierung (Pfeil = Wechsel): ein Reiterwechsel speichert und hält nichts zurück
 * (Entwicklungsvorgaben §1), also gibt es keinen Grund, Fokus und Auswahl zu trennen.
 *
 * Die Tasten innerhalb der Leiste sind Komponentenverhalten (APG), keine App-Tastenkürzel —
 * CLAUDE.md §11 betrifft `Cmd`/`Ctrl`-Kombinationen über `src/main/menue/tastenkuerzel.ts`. Die
 * Ziffern `1…8` (Entwicklungsvorgaben §6) sind App-Ebene und gehören nicht hierher.
 *
 * Der Punkt ist farbig und darum allein nicht ausreichend (WCAG 1.4.1): er ist `aria-hidden`, die
 * Bedeutung trägt visuell verborgener Text im Reiter, der so Teil des Reiternamens wird.
 */
export function Reiterleiste({ idPraefix, beschriftung, reiter, aktiv, aufWechsel, anpassend = false }: ReiterleisteProps) {
  const { t } = useTranslation('allgemein')
  const knoepfe = useRef(new Map<string, HTMLButtonElement>())
  const liste = useRef<HTMLDivElement>(null)
  const weiterRef = useRef<HTMLDivElement>(null)
  const [weiter, setWeiter] = useState(false)
  /** Breite des Knopfs „›" (0 = nicht da): Reserve für Scrollziel und `scroll-padding-inline-end`. */
  const [weiterBreite, setWeiterBreite] = useState(0)

  /** Liest die Maße des Scrollbereichs und setzt, ob der Knopf „›" gebraucht wird (nur `anpassend`). */
  const ueberlaufPruefen = useCallback(() => {
    const knoten = liste.current
    if (knoten === null || !anpassend) return
    const abgeschnitten = rechtsAbgeschnitten({ scrollWidth: knoten.scrollWidth, clientWidth: knoten.clientWidth, scrollLeft: knoten.scrollLeft })
    // Der Knopf „›" verschwindet am Ende: hatte er den Fokus (Tab, dann Enter/Leertaste), ginge dieser auf
    // body verloren (WCAG 2.4.3) — er wechselt vorher auf den aktiven Reiter (tabIndex 0). Ausgehängt statt
    // gesperrt, weil ein gesperrter Knopf ohne Funktion nur Platz und Tab-Stopp belegte.
    if (!abgeschnitten && weiterRef.current?.contains(document.activeElement) === true) knoepfe.current.get(aktiv)?.focus({ preventScroll: true })
    setWeiter(abgeschnitten)
  }, [anpassend, aktiv])

  // Nach jedem Rendern (Zähler und Beschriftungen ändern die Breite); `setState` mit gleichem Wert bricht ab.
  useLayoutEffect(() => {
    ueberlaufPruefen()
    setWeiterBreite(weiterRef.current?.offsetWidth ?? 0)
  })

  // Fensterbreite ändert die Breite des Scrollbereichs, ohne dass die Leiste neu rendert.
  useEffect(() => {
    const knoten = liste.current
    if (knoten === null || !anpassend || typeof ResizeObserver !== 'function') return
    // Wachsen die Chips (Dichte, Schrift) oder schrumpft die Leiste, kann der aktive Chip aus dem sichtbaren
    // Bereich rutschen: erst ihn wieder einblenden, dann den Überlauf messen.
    const beobachter = new ResizeObserver(() => {
      const knopf = knoepfe.current.get(aktiv)
      if (typeof knopf?.scrollIntoView === 'function') knopf.scrollIntoView({ inline: 'nearest', block: 'nearest' })
      ueberlaufPruefen()
    })
    beobachter.observe(knoten)
    // Auch die Chips: Dichte, Thema und Schrift ändern ihre Breite, ohne dass die Leiste neu rendert
    // oder ihre eigene Breite sich ändert (sonst bliebe „›" nach einem Dichtewechsel veraltet).
    for (const chip of knoepfe.current.values()) beobachter.observe(chip)
    return () => beobachter.disconnect()
  }, [anpassend, aktiv, ueberlaufPruefen, reiter.length])

  // Der aktive Reiter bleibt sichtbar (Pfeile, Ziffern 1…8, Sprung aus „Zustand").
  useEffect(() => {
    if (!anpassend) return
    const knopf = knoepfe.current.get(aktiv)
    if (typeof knopf?.scrollIntoView === 'function') knopf.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [anpassend, aktiv])

  function zumNaechstenVerdecktenChip() {
    const knoten = liste.current
    if (knoten === null) return
    const basis = knoten.getBoundingClientRect().left - knoten.scrollLeft
    const chips = reiter.flatMap((eintrag) => {
      const rechteck = knoepfe.current.get(eintrag.id)?.getBoundingClientRect()
      return rechteck === undefined ? [] : [{ links: rechteck.left - basis, breite: rechteck.width }]
    })
    const masse = { scrollWidth: knoten.scrollWidth, clientWidth: knoten.clientWidth, scrollLeft: knoten.scrollLeft }
    const ziel = scrollZielZumNaechstenChip(masse, chips, weiterRef.current?.offsetWidth ?? 0)
    if (ziel !== null) knoten.scrollLeft = ziel
    ueberlaufPruefen()
  }

  function tastendruck(ereignis: KeyboardEvent<HTMLButtonElement>, index: number) {
    const ziel = zielIndex(ereignis.key, index, reiter.length)
    if (ziel === null) return
    const eintrag = reiter[ziel]
    if (eintrag === undefined) return
    ereignis.preventDefault()
    aufWechsel(eintrag.id)
    knoepfe.current.get(eintrag.id)?.focus()
  }

  const leiste = (
    <div
      ref={liste}
      className={`wz-reiterleiste${anpassend ? ' wz-reiterleiste--anpassend' : ''}`}
      role="tablist"
      aria-label={beschriftung}
      aria-orientation="horizontal"
      onScroll={ueberlaufPruefen}
      style={weiterBreite > 0 ? { scrollPaddingInlineEnd: `${String(weiterBreite)}px` } : undefined}
    >
      {reiter.map((eintrag, index) => {
        const istAktiv = eintrag.id === aktiv
        return (
          <button
            key={eintrag.id}
            ref={(element) => {
              if (element === null) knoepfe.current.delete(eintrag.id)
              else knoepfe.current.set(eintrag.id, element)
            }}
            type="button"
            role="tab"
            id={reiterElementId(idPraefix, eintrag.id)}
            aria-selected={istAktiv}
            // Nur der aktive Reiter verweist auf einen Inhaltsbereich: der Aufrufer rendert nur den
            // aktiven Bereich, ein Verweis auf nicht vorhandene IDs wäre ungültig (hueter #157, 1).
            {...(istAktiv ? { 'aria-controls': reiterInhaltId(idPraefix, eintrag.id) } : {})}
            tabIndex={istAktiv ? 0 : -1}
            className={`wz-reiterleiste__reiter${istAktiv ? ' wz-reiterleiste__reiter--aktiv' : ''}`}
            onClick={() => aufWechsel(eintrag.id)}
            onKeyDown={(ereignis) => tastendruck(ereignis, index)}
          >
            <span className="wz-reiterleiste__beschriftung">{eintrag.beschriftung}</span>
            {eintrag.anzahl === undefined ? null : <Zaehler anzahl={eintrag.anzahl} />}
            {eintrag.offenerPunkt === true ? (
              <>
                <span className="wz-reiterleiste__punkt" aria-hidden="true" />
                <span className="wz-reiterleiste__verborgen">{t('reiter_offener_punkt')}</span>
              </>
            ) : null}
          </button>
        )
      })}
    </div>
  )

  if (!anpassend) return leiste
  return (
    <div className="wz-reiterleiste-huelle">
      {leiste}
      {weiter ? (
        // Außerhalb der `tablist` (eine Tabliste enthält nur Reiter), aber in der Tab-Reihenfolge.
        <div ref={weiterRef} className="wz-reiterleiste__weiter">
          <SchaltflaecheSymbol name="caret-right" beschriftung={t('reiter_weitere')} aufKlick={zumNaechstenVerdecktenChip} />
        </div>
      ) : null}
    </div>
  )
}
