// AP-0.9: Handler für `person.loeschen`. Läuft innerhalb der vom Befehlsbus bereits geöffneten
// und armierten Transaktion (CLAUDE.md §2: kein `BEGIN`/`COMMIT` hier).
import type { PersonLoeschenEin } from '../../shared/schemata/befehle'
import { WurzelFehler } from '../../shared/fehler/wurzel-fehler'
import { datensatzExistiert, type Tx } from '../repositories/basis'
import { entfernenArt } from '../../core/person/entfernen'
import { eigeneEreignisIds, kantenZaehlen } from '../repositories/person-angaben-repo'
import { loeschen } from '../repositories/person-repo'

export function personLoeschen(tx: Tx, ein: PersonLoeschenEin): null {
  if (!datensatzExistiert(tx, 'person', ein.id)) {
    throw new WurzelFehler('NICHT_GEFUNDEN_PERSON')
  }
  // Vorabprüfung (U-130-14-sammel): die RESTRICT-Fremdschlüssel auf `person` (Elternschaft, Partnerschaft,
  // Assoziation, Merge-Protokoll, Beteiligung) würden sonst als roher SQLITE_CONSTRAINT_FOREIGNKEY
  // hochkommen. Kante: Beziehungen; nur eigene Beteiligung: Angaben (Entfernen über Reiter Verwaltung).
  if (entfernenArt(kantenZaehlen(tx, ein.id)) !== 'loeschen') {
    throw new WurzelFehler('KONFLIKT_PERSON_HAT_BEZIEHUNGEN')
  }
  if (eigeneEreignisIds(tx, ein.id).length > 0) {
    throw new WurzelFehler('KONFLIKT_PERSON_HAT_ANGABEN')
  }
  loeschen(tx, ein.id)
  return null
}
