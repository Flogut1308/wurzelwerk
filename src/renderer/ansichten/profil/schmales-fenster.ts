import { useSyncExternalStore } from 'react'

/**
 * Schmales Fenster (AP-1.30 PR 15b, Artboard 1d, docs/80 §33 V-130-15-umbruch): unter 1100 px
 * Fensterbreite wird die rechte Spalte „Zustand" zum Overlay. Die Grenze steht hier und in
 * `editor-rechte-spalte.css` / `person-bearbeiten-ansicht.css` — dort durchgehend in Bereichsschreibweise
 * `(width < 1100px)` / `(width >= 1100px)`, nie `max-width: 1099px` (das ließe bei Bruchteilbreiten
 * zwischen 1099 und 1100 px eine Lücke, in der weder das eine noch das andere gilt).
 */
export const SCHMALES_FENSTER_ABFRAGE = '(width < 1100px)'

function abonnieren(aufAenderung: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined
  const abfrage = window.matchMedia(SCHMALES_FENSTER_ABFRAGE)
  abfrage.addEventListener('change', aufAenderung)
  return () => abfrage.removeEventListener('change', aufAenderung)
}

function momentaufnahme(): boolean {
  // Ohne `matchMedia` (jsdom in Einheitstests) gilt das breite Fenster: die Spalte, kein Overlay.
  return typeof window.matchMedia === 'function' && window.matchMedia(SCHMALES_FENSTER_ABFRAGE).matches
}

/** `true`, solange das Fenster schmaler als 1100 px ist; folgt Größenänderungen. */
export function useSchmalesFenster(): boolean {
  return useSyncExternalStore(abonnieren, momentaufnahme, () => false)
}
