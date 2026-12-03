// AP-1.30 PR 14a (V-130-14-kante [Fachregel], V-130-14-grund): Kernregel „Entfernen einer Person".
//
// Eine Person ohne Beziehungen wird gelöscht (samt ihren Angaben). Eine Person mit mindestens einer
// **Kante** wird nicht gelöscht, sondern zum Platzhalter: die Angaben gehen, Kennung, Kanten und
// Stellung im Baum bleiben. Kanten sind:
//   - Elternschaft (als Elternteil und als Kind),
//   - Partnerschaft (partnerschaft_person),
//   - Assoziation,
//   - Merge-Protokoll,
//   - Beteiligung an einem Ereignis mit mindestens zwei Beteiligten.
// Eine Beteiligung an einem Ereignis, an dem nur die Person selbst beteiligt ist, ist eine Angabe
// und keine Kante.
//
// Rein (CLAUDE.md §4): keine Mutation der Eingabe, gleiche Eingabe → gleiches Ergebnis.

/** Zähler je Kantenart; main (AP-1.30 PR 14c/14e) füllt ihn aus SQL. */
export interface KantenZaehlung {
  readonly elternschaftAlsElternteil: number
  readonly elternschaftAlsKind: number
  readonly partnerschaften: number
  readonly assoziationen: number
  readonly mergeProtokolle: number
  /** Beteiligungen der Person an Ereignissen mit mindestens zwei Beteiligten. */
  readonly geteilteBeteiligungen: number
}

export type EntfernenArt = 'loeschen' | 'zum_platzhalter'

/** `person.platzhalter_grund`, wenn eine Person beim Entfernen zum Platzhalter wird (V-130-14-grund). */
export const PLATZHALTER_GRUND_BEIM_ENTFERNEN = 'nicht_identifiziert' as const

export function entfernenArt(kanten: KantenZaehlung): EntfernenArt {
  const hatKante =
    kanten.elternschaftAlsElternteil > 0 ||
    kanten.elternschaftAlsKind > 0 ||
    kanten.partnerschaften > 0 ||
    kanten.assoziationen > 0 ||
    kanten.mergeProtokolle > 0 ||
    kanten.geteilteBeteiligungen > 0
  return hatKante ? 'zum_platzhalter' : 'loeschen'
}

/**
 * Dateiname aus einem Pfad mit `/` und/oder `\` als Trenner (Importpfade stammen von macOS und
 * Windows, unabhängig vom laufenden System). Ein abschließender Trenner wird ignoriert; ein
 * leerer Pfad ergibt einen leeren Namen. Nie der ganze Pfad (Datenschutz im Verlauf).
 */
export function dateinameAusPfad(pfad: string): string {
  const teile = pfad.split(/[\\/]+/).filter((teil) => teil !== '')
  return teile[teile.length - 1] ?? ''
}
