// AP-1.30 PR 14d (V-130-14-befehle, -grund, -bleibt, -platzhalter-bleibt): Handler für `person.zumPlatzhalter`
// — löscht die Angaben einer Person MIT Beziehungen und macht sie zum Platzhalter; Kennung, Kanten und
// Stellung im Baum bleiben. Läuft in der vom Befehlsbus geöffneten Transaktion (kein `BEGIN` hier).
// War die Person schon Platzhalter, bleibt ihr Grund; ohne Restangaben ändert der Befehl nichts, der Bus
// verwirft die leere Transaktion (No-op, kein Undo-Schritt). Kein Koaleszenzschlüssel.
import { entfernenArt, PLATZHALTER_GRUND_BEIM_ENTFERNEN } from '../../core/person/entfernen'
import { WurzelFehler } from '../../shared/fehler/wurzel-fehler'
import type { PersonZumPlatzhalterEin } from '../../shared/schemata/befehle'
import type { Tx } from '../repositories/basis'
import { angabenLoeschen, kantenZaehlen } from '../repositories/person-angaben-repo'
import { lesen, platzhalterSetzen } from '../repositories/person-repo'

export function personZumPlatzhalter(tx: Tx, ein: PersonZumPlatzhalterEin): null {
  const person = lesen(tx, ein.id)
  if (person === undefined) {
    throw new WurzelFehler('NICHT_GEFUNDEN_PERSON')
  }
  if (entfernenArt(kantenZaehlen(tx, ein.id)) !== 'zum_platzhalter') {
    throw new WurzelFehler('KONFLIKT_PERSON_OHNE_BEZIEHUNGEN')
  }
  const jetzt = Date.now()
  angabenLoeschen(tx, ein.id, jetzt)
  if (person.ist_platzhalter === 0) {
    platzhalterSetzen(tx, ein.id, PLATZHALTER_GRUND_BEIM_ENTFERNEN, jetzt)
  }
  return null
}
