// AP-1.30 PR 14d (V-130-14-befehle, -vollstaendig): Handler für `person.mitAngabenLoeschen` — löscht eine
// Person OHNE Beziehungen samt ihrer Angaben (Namensformen, Diagnosen, eigene Ereignisse ...). Läuft in
// der vom Befehlsbus bereits geöffneten und armierten Transaktion (CLAUDE.md §2: kein `BEGIN`/`COMMIT`
// hier). Die Vorbedingung prüft dieselbe Kernregel wie die UI (`entfernenArt`); hat die Person eine Kante,
// ist `person.zumPlatzhalter` der richtige Befehl. Kein Koaleszenzschlüssel: ein Aufruf = ein Undo-Schritt.
import { entfernenArt } from '../../core/person/entfernen'
import { WurzelFehler } from '../../shared/fehler/wurzel-fehler'
import type { PersonMitAngabenLoeschenEin } from '../../shared/schemata/befehle'
import { datensatzExistiert, type Tx } from '../repositories/basis'
import { angabenLoeschen, kantenZaehlen } from '../repositories/person-angaben-repo'
import { loeschen } from '../repositories/person-repo'

export function personMitAngabenLoeschen(tx: Tx, ein: PersonMitAngabenLoeschenEin): null {
  if (!datensatzExistiert(tx, 'person', ein.id)) {
    throw new WurzelFehler('NICHT_GEFUNDEN_PERSON')
  }
  if (entfernenArt(kantenZaehlen(tx, ein.id)) !== 'loeschen') {
    throw new WurzelFehler('KONFLIKT_PERSON_HAT_BEZIEHUNGEN')
  }
  // Eigene Ereignisse (RESTRICT-Beteiligung) müssen vor dem Löschen der Person weg sein.
  angabenLoeschen(tx, ein.id, Date.now())
  loeschen(tx, ein.id)
  return null
}
