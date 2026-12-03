/**
 * Reine Logik der anpassenden `Reiterleiste` (AP-1.30 PR 15c-2, Artboard 1d, docs/80 §33
 * V-130-15-weiter-knopf): erkennt, ob rechts etwas abgeschnitten ist, und berechnet das Scrollziel zum
 * nächsten verdeckten Chip. Maße kommen als Eingabe (kein DOM, CLAUDE.md §11 „keine Annahmen über
 * Schriftmetriken"); die Komponente liest sie zur Laufzeit.
 */

/** Maße des scrollbaren Bereichs (`scrollWidth`/`clientWidth`/`scrollLeft`). */
export interface Scrollmasse {
  readonly scrollWidth: number
  readonly clientWidth: number
  readonly scrollLeft: number
}

/** Ein Chip im Koordinatensystem des Scrollinhalts (linke Kante, Breite — beides in px). */
export interface ChipMass {
  readonly links: number
  readonly breite: number
}

/** Rundungstoleranz in px: Bruchteilbreiten (Zoom, 125 %-Skalierung) lassen `scrollLeft` knapp vor dem
 * rechnerischen Ende stehen; ein Rest unter 1 px zählt nicht als abgeschnitten. */
export const ABSCHNITT_TOLERANZ = 1

/** Größtmögliches `scrollLeft` (nie negativ). */
export function maxScrollLinks(masse: Scrollmasse): number {
  return Math.max(0, masse.scrollWidth - masse.clientWidth)
}

/** `true`, solange rechts etwas abgeschnitten ist: der Inhalt reicht über den sichtbaren Bereich hinaus. */
export function rechtsAbgeschnitten(masse: Scrollmasse): boolean {
  return masse.scrollWidth - masse.clientWidth - masse.scrollLeft > ABSCHNITT_TOLERANZ
}

/**
 * `reserveRechts`: Breite des Knopfs „›" über dem rechten Rand (px). Neues `scrollLeft`, damit der nächste (nicht vollständig sichtbare) Chip rechts ganz sichtbar wird;
 * ist er breiter als der sichtbare Bereich, steht seine linke Kante links. Bleibt nur Innenabstand
 * rechts, geht es ans Ende. `null`, wenn nichts abgeschnitten ist (Ende erreicht, oder alles passt). Das Ziel wird in `0…maxScrollLinks` geklemmt.
 */
export function scrollZielZumNaechstenChip(masse: Scrollmasse, chips: readonly ChipMass[], reserveRechts = 0): number | null {
  if (!rechtsAbgeschnitten(masse)) return null
  // Rechts liegt der Knopf „›" über der Reihe: dort endet der nutzbare sichtbare Bereich.
  const sichtbareBreite = masse.clientWidth - reserveRechts
  const sichtbarBis = masse.scrollLeft + sichtbareBreite
  const verdeckt = chips.find((chip) => chip.links + chip.breite > sichtbarBis + ABSCHNITT_TOLERANZ)
  // Nur noch Innenabstand rechts vom letzten Chip übrig: ganz ans Ende, damit „›" verschwindet.
  if (verdeckt === undefined) return maxScrollLinks(masse)
  const ziel = Math.min(verdeckt.links + verdeckt.breite - sichtbareBreite, verdeckt.links)
  return Math.min(maxScrollLinks(masse), Math.max(0, ziel))
}
