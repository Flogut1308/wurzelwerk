// AP-1.30 PR 14a (V-130-14-kante, V-130-14-grund): Kernregel „Entfernen einer Person". Eine Person
// mit mindestens einer Kante (Elternschaft beidseitig, Partnerschaft, Assoziation, Merge-Protokoll,
// Beteiligung an einem Ereignis mit >= 2 Beteiligten) wird zum Platzhalter; sonst wird sie gelöscht.
// Dazu: Dateiname aus einem Import-Pfad (Windows- und macOS-Trenner), nie der ganze Pfad.
import { describe, expect, it } from 'vitest'
import {
  dateinameAusPfad,
  entfernenArt,
  PLATZHALTER_GRUND_BEIM_ENTFERNEN,
  type KantenZaehlung,
} from '../../src/core/person/entfernen'

const OHNE_KANTEN: KantenZaehlung = {
  elternschaftAlsElternteil: 0,
  elternschaftAlsKind: 0,
  partnerschaften: 0,
  assoziationen: 0,
  mergeProtokolle: 0,
  geteilteBeteiligungen: 0,
}

describe('entfernenArt', () => {
  it('ohne jede Kante: loeschen', () => {
    expect(entfernenArt(OHNE_KANTEN)).toBe('loeschen')
  })

  it.each([
    ['elternschaft als Elternteil', { elternschaftAlsElternteil: 1 }],
    ['elternschaft als Kind', { elternschaftAlsKind: 1 }],
    ['partnerschaft_person', { partnerschaften: 1 }],
    ['assoziation', { assoziationen: 1 }],
    ['merge_protokoll', { mergeProtokolle: 1 }],
    ['Beteiligung an Ereignis mit mindestens zwei Beteiligten', { geteilteBeteiligungen: 1 }],
  ] as const)('%s: zum_platzhalter', (_name, teil) => {
    expect(entfernenArt({ ...OHNE_KANTEN, ...teil })).toBe('zum_platzhalter')
  })

  it('Beteiligungen nur an eigenen Ereignissen zählen nicht als Kante (geteilteBeteiligungen = 0)', () => {
    expect(entfernenArt({ ...OHNE_KANTEN, geteilteBeteiligungen: 0 })).toBe('loeschen')
  })

  it('mehrere Kantenarten zugleich: zum_platzhalter', () => {
    expect(
      entfernenArt({ ...OHNE_KANTEN, elternschaftAlsKind: 2, partnerschaften: 1, assoziationen: 3 }),
    ).toBe('zum_platzhalter')
  })

  it('ist rein: gleiche Eingabe gleiches Ergebnis, Eingabe unverändert', () => {
    const eingabe: KantenZaehlung = Object.freeze({ ...OHNE_KANTEN, partnerschaften: 2 })
    const vorher = JSON.stringify(eingabe)
    expect(entfernenArt(eingabe)).toBe(entfernenArt(eingabe))
    expect(JSON.stringify(eingabe)).toBe(vorher)
  })
})

describe('PLATZHALTER_GRUND_BEIM_ENTFERNEN', () => {
  it('ist nicht_identifiziert', () => {
    expect(PLATZHALTER_GRUND_BEIM_ENTFERNEN).toBe('nicht_identifiziert')
  })
})

describe('dateinameAusPfad', () => {
  it.each([
    ['C:\\Users\\Jörg Müller\\Ahnen\\import erna.json', 'import erna.json'],
    ['/Users/x/Ahnen Daten/import-ü.json', 'import-ü.json'],
    ['C:\\Users\\x/Ahnen\\daten/import.json', 'import.json'],
    ['import.json', 'import.json'],
    ['/Users/x/Ahnen/', 'Ahnen'],
    ['C:\\Users\\x\\Ahnen\\', 'Ahnen'],
    ['', ''],
  ])('%s -> %s', (pfad, erwartet) => {
    expect(dateinameAusPfad(pfad)).toBe(erwartet)
  })
})
