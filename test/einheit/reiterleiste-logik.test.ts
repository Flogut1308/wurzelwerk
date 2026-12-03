// AP-1.30 PR 15c-2: reine Überlauf-Logik der anpassenden `Reiterleiste` (V-130-15-weiter-knopf).
import { describe, expect, it } from 'vitest'
import { maxScrollLinks, rechtsAbgeschnitten, scrollZielZumNaechstenChip, type ChipMass } from '../../src/renderer/bausteine/reiterleiste-logik'

// Vier Chips à 100 px, Abstand 10 px → Inhalt 430 px.
const CHIPS: readonly ChipMass[] = [
  { links: 0, breite: 100 },
  { links: 110, breite: 100 },
  { links: 220, breite: 100 },
  { links: 330, breite: 100 },
]

describe('rechtsAbgeschnitten', () => {
  it('genau passend: nicht abgeschnitten', () => {
    expect(rechtsAbgeschnitten({ scrollWidth: 300, clientWidth: 300, scrollLeft: 0 })).toBe(false)
  })
  it('Rest von 1 px (Rundung) zählt nicht, 2 px schon', () => {
    expect(rechtsAbgeschnitten({ scrollWidth: 301, clientWidth: 300, scrollLeft: 0 })).toBe(false)
    expect(rechtsAbgeschnitten({ scrollWidth: 302, clientWidth: 300, scrollLeft: 0 })).toBe(true)
  })
  it('Inhalt breiter: am Anfang abgeschnitten, am Ende nicht mehr', () => {
    expect(rechtsAbgeschnitten({ scrollWidth: 430, clientWidth: 300, scrollLeft: 0 })).toBe(true)
    expect(rechtsAbgeschnitten({ scrollWidth: 430, clientWidth: 300, scrollLeft: 129 })).toBe(false)
    expect(rechtsAbgeschnitten({ scrollWidth: 430, clientWidth: 300, scrollLeft: 130 })).toBe(false)
  })
  it('Bruchteil-scrollLeft am Ende (Zoom) bleibt unabgeschnitten', () => {
    expect(rechtsAbgeschnitten({ scrollWidth: 430, clientWidth: 300, scrollLeft: 129.5 })).toBe(false)
  })
})

describe('maxScrollLinks', () => {
  it('Differenz, nie negativ', () => {
    expect(maxScrollLinks({ scrollWidth: 430, clientWidth: 300, scrollLeft: 0 })).toBe(130)
    expect(maxScrollLinks({ scrollWidth: 200, clientWidth: 300, scrollLeft: 0 })).toBe(0)
  })
})

describe('scrollZielZumNaechstenChip', () => {
  const masse = (scrollLeft: number) => ({ scrollWidth: 430, clientWidth: 300, scrollLeft })

  it('Anfang: der dritte Chip (Rand 320) ragt hinaus, sein rechter Rand wird sichtbar', () => {
    expect(scrollZielZumNaechstenChip(masse(0), CHIPS)).toBe(20)
  })
  it('weiter rechts: der letzte Chip, Ziel auf das Ende geklemmt', () => {
    expect(scrollZielZumNaechstenChip(masse(20), CHIPS)).toBe(130)
  })
  it('Ende erreicht: kein Ziel', () => {
    expect(scrollZielZumNaechstenChip(masse(130), CHIPS)).toBeNull()
  })
  it('alle Chips sichtbar, nur Innenabstand rechts übrig: ans Ende', () => {
    const chips: readonly ChipMass[] = [{ links: 0, breite: 100 }, { links: 110, breite: 190 }]
    expect(scrollZielZumNaechstenChip({ scrollWidth: 316, clientWidth: 300, scrollLeft: 0 }, chips)).toBe(16)
  })
  it('alles passt: kein Ziel', () => {
    expect(scrollZielZumNaechstenChip({ scrollWidth: 300, clientWidth: 300, scrollLeft: 0 }, CHIPS)).toBeNull()
  })
  it('Chip breiter als der sichtbare Bereich: linke Kante steht links', () => {
    const breit: readonly ChipMass[] = [{ links: 0, breite: 100 }, { links: 110, breite: 400 }]
    expect(scrollZielZumNaechstenChip({ scrollWidth: 510, clientWidth: 300, scrollLeft: 0 }, breit)).toBe(110)
  })
  it('Chip genau am rechten Rand zählt als sichtbar', () => {
    const chips: readonly ChipMass[] = [{ links: 0, breite: 300 }, { links: 310, breite: 100 }]
    expect(scrollZielZumNaechstenChip({ scrollWidth: 410, clientWidth: 300, scrollLeft: 0 }, chips)).toBe(110)
    expect(scrollZielZumNaechstenChip({ scrollWidth: 300, clientWidth: 300, scrollLeft: 0 }, [{ links: 0, breite: 300 }])).toBeNull()
  })

  it('Reserve rechts (Knopf „›"): die Chipkante liegt links vom Knopf, nicht darunter', () => {
    // Sichtbar 300, davon rechts 60 px vom Knopf belegt: Chip 3 (Rand 320) muss bis 240 sichtbar werden → Ziel 80.
    expect(scrollZielZumNaechstenChip(masse(0), CHIPS, 60)).toBe(80)
  })
  it('Reserve rechts: ein Chip, der nur unter dem Knopf liegt, gilt als verdeckt', () => {
    // Chip 2 endet bei 210 ≤ 300, aber 210 > 300 - 100 → verdeckt; sein Rand wird auf 200 gelegt.
    expect(scrollZielZumNaechstenChip(masse(0), CHIPS, 100)).toBe(10)
  })
})
