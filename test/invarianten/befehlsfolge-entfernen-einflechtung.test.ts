// AP-1.30 PR 14P (docs/80 §33 V-130-14-befehle) — geschützter Prüfpfad (CLAUDE.md §5/§13, ADR-025).
// Nachweis zur ENTFERNEN-EINFLECHTUNG (`befehlsfolgeArbitrary({ …, mitEntfernen: true })`,
// `_befehlsfolge-generator.ts`; Aktionen in `_befehlsfolge-entfernen.ts`): die eingeflochtenen `entfernen`-Aktionen
// verschieben den Zufallsstrom der übrigen Folge NICHT. Für Seed und Laufzahl der Aufrufer mit bestehenden
// Deckungsschwellen bzw. Zusicherungen (`undo-bitgleich`, `kennung-nie-neu-vergeben` K2) ist jede erzeugte Folge
// ohne ihre `entfernen`-Aktionen gleich der Folge ohne die Option. Damit gelten die gemessenen Deckungswerte
// (ADR-009-Nachtrag) weiter für dieselben Befehlsfolgen; was sich ändern kann, ist nur, was eine Entfernen-Aktion im
// Bestand hinterlässt (weniger Personen, Formen, Aussagen — s. Nebenwirkungen in `undo-bitgleich.test.ts`).
//
// GEGENPROBE: dieselben Einschübe als ERSTES Tupelelement gezogen verschieben den Strom — die Gleichheit hängt an der
// Reihenfolge der Ziehung, sie ist keine Eigenschaft jeder beliebigen Einflechtung.
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { befehlsfolgeArbitrary, einflechtenVonHinten, entfernenEinschuebeArbitrary, type Aktion } from './_befehlsfolge-generator'

/** Seed, Laufzahl und übrige Optionen der Aufrufer mit `mitEntfernen: true` (s. dort). */
const AUFRUFER = [
  { name: 'undo-bitgleich', seed: 20260910, numRuns: 300, basis: { profil: 'bestand', mitTeilWechsel: true, mitNamensteilen: true, mitUebernehmen: true } },
  { name: 'kennung-nie-neu-vergeben K2', seed: 20260924, numRuns: 100, basis: { profil: 'bestand' } },
] as const

/** Die Folgen, die `fc.assert` mit genau diesen Optionen erzeugt — über denselben Weg wie der Aufrufer
 * (`fc.property`, samt Bias je Lauf), nicht über `fc.sample`. */
function folgenWieImAufrufer<T>(arbitrary: fc.Arbitrary<T>, seed: number, numRuns: number): readonly T[] {
  const folgen: T[] = []
  fc.assert(
    fc.property(arbitrary, (folge) => {
      folgen.push(folge)
    }),
    { seed, numRuns },
  )
  return folgen
}

function ohneEntfernen(folge: readonly Aktion[]): readonly Aktion[] {
  return folge.filter((aktion) => aktion.art !== 'entfernen')
}

describe('Einflechtung der Entfernen-Aktionen lässt die übrige Befehlsfolge unverändert', () => {
  for (const aufrufer of AUFRUFER) {
    it(`${aufrufer.name}: ohne die Entfernen-Aktionen dieselbe Folge wie ohne die Option`, () => {
      const mit = folgenWieImAufrufer(befehlsfolgeArbitrary({ ...aufrufer.basis, mitEntfernen: true }), aufrufer.seed, aufrufer.numRuns)
      const ohne = folgenWieImAufrufer(befehlsfolgeArbitrary(aufrufer.basis), aufrufer.seed, aufrufer.numRuns)
      expect(mit).toHaveLength(aufrufer.numRuns)
      expect(mit.map(ohneEntfernen)).toEqual(ohne)
      // Gegenprobe: in jeder Folge wurde etwas eingeflochten (sonst wäre die Gleichheit trivial) …
      expect(mit.every((folge) => folge.filter((aktion) => aktion.art === 'entfernen').length >= 3)).toBe(true)
      // … und ohne die Option trägt keine Folge eine Entfernen-Aktion.
      expect(ohne.some((folge) => folge.some((aktion) => aktion.art === 'entfernen'))).toBe(false)
    })
  }

  it('Gegenprobe: an ERSTER Stelle gezogen verschieben dieselben Einschübe die übrige Folge', () => {
    const [aufrufer] = AUFRUFER
    const vorn = folgenWieImAufrufer(
      fc.tuple(entfernenEinschuebeArbitrary(), befehlsfolgeArbitrary(aufrufer.basis)).map(([einschuebe, folge]) => einflechtenVonHinten(folge, einschuebe)),
      aufrufer.seed,
      aufrufer.numRuns,
    )
    const ohne = folgenWieImAufrufer(befehlsfolgeArbitrary(aufrufer.basis), aufrufer.seed, aufrufer.numRuns)
    const abweichend = vorn.filter((folge, i) => JSON.stringify(ohneEntfernen(folge)) !== JSON.stringify(ohne[i])).length
    expect(abweichend).toBeGreaterThan(aufrufer.numRuns / 2)
  })

  it('jeder Weg der Entfernen-Aktionen kommt vor', () => {
    const [aufrufer] = AUFRUFER
    const mit = folgenWieImAufrufer(befehlsfolgeArbitrary({ ...aufrufer.basis, mitEntfernen: true }), aufrufer.seed, aufrufer.numRuns)
    const wege = new Set(mit.flatMap((folge) => folge.flatMap((aktion) => (aktion.art === 'entfernen' ? [aktion.weg] : []))))
    expect([...wege].sort()).toEqual(['ablehnung', 'erneut', 'geteiltesEreignis', 'passend', 'zweiRollen'])
  })
})
