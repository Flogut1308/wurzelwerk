// @vitest-environment jsdom
//
// AP-1.30 PR 12c, hueter-Auflage (docs/80 §33 V-130-12-schreibwege): „Trennen" läuft NICHT über den
// SchreibBeobachter. Scheitert ein Löschen und bricht der Nutzer danach das Bestätigungs-Modal ab, darf der
// Kopf weder „erneut versuchen" anbieten noch ein Wiederholungsaufruf ohne Bestätigung löschen.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../src/renderer/i18n/einrichten'
import type { PersonDetailBeziehung, PersonDetailKopf } from '../../src/shared/schemata/person-detail'
import type { BeziehungenEingabe } from '../../src/renderer/ansichten/profil/reiter-beziehungen-logik'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const kanal: string[] = []
vi.mock('../../src/renderer/brücke/aufrufen', () => ({
  aufrufen: (name: string) => {
    kanal.push(name)
    return Promise.resolve({ ok: false, fehler: { code: 'NICHT_GEFUNDEN_ELTERNSCHAFT', textSchluessel: 'NICHT_GEFUNDEN_ELTERNSCHAFT', vorgangsId: 'v' } })
  },
}))

import { ReiterBeziehungen } from '../../src/renderer/ansichten/profil/reiter-beziehungen'
import { useEditorSpeicherstatus } from '../../src/renderer/ansichten/profil/editor-speicherstatus'
import { SchreibBeobachterKontext } from '../../src/renderer/brücke/schreib-beobachter'

const KOPF: PersonDetailKopf = { person_id: 'p', anzeigename: 'Paul', konfidenz_min: null, ist_platzhalter: false, privat: false, geschlecht: 'M', platzhalter_grund: null, kennung: 1, lebend_status: null }
const KIND: PersonDetailBeziehung = { person_id: 'k', anzeigename: 'Anna', richtung: 'kind', kantentyp: 'biologisch', ist_platzhalter: false, kante_id: 'e-k', kante_notiz: null, geschlecht: null }

let letzterStatus: ReturnType<typeof useEditorSpeicherstatus> | null = null

const PARTNER: PersonDetailBeziehung = { person_id: 'q', anzeigename: 'Emma', richtung: 'partner', kantentyp: 'ehe_zivil', ist_platzhalter: false, kante_id: 'pk-q', kante_notiz: null, geschlecht: 'F' }

const MIT_KIND: BeziehungenEingabe = { beziehungen: [KIND], geschwister: [], partnerschaften: [], kinder_ohne_partnerschaft: ['k'] }
const MIT_PARTNER: BeziehungenEingabe = { beziehungen: [PARTNER], geschwister: [], partnerschaften: [{ id: 'pk-q', typ: 'ehe_zivil', partner_ids: ['q'], kind_ids: [] }], kinder_ohne_partnerschaft: [] }

function Huelle({ daten }: { readonly daten: BeziehungenEingabe }) {
  const status = useEditorSpeicherstatus()
  letzterStatus = status
  return (
    <SchreibBeobachterKontext.Provider value={status.beobachter}>
      <ReiterBeziehungen kopf={KOPF} daten={daten} idPraefix="x" />
    </SchreibBeobachterKontext.Provider>
  )
}

async function jetzt(aktion: () => void): Promise<void> {
  await act(async () => {
    aktion()
    await new Promise((fertig) => setTimeout(fertig, 0))
  })
}

function knopf(name: string): HTMLButtonElement {
  const treffer = Array.from(document.querySelectorAll('button')).find((k) => (k.getAttribute('aria-label') ?? k.textContent) === name)
  if (treffer === undefined) throw new Error(`Knopf fehlt: ${name}`)
  return treffer
}

describe('Trennen und Speicherstatus (12m: Elternkante und Partnerschaft)', () => {
  let container: HTMLDivElement
  let root: Root
  beforeEach(() => {
    kanal.length = 0
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it.each([
    { art: 'elternschaft', knopfName: 'Trennen: Anna', daten: MIT_KIND, kanal: 'befehl:elternschaft.loeschen' },
    { art: 'partnerschaft', knopfName: 'Trennen: Emma', daten: MIT_PARTNER, kanal: 'befehl:partnerschaft.loeschen' },
  ])('$art: gescheitertes Löschen, dann Abbrechen: kein offener Fehler im Kopf, kein Wiederholungsaufruf', async ({ knopfName, daten, kanal: erwartet }) => {
    act(() => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <Huelle daten={daten} />
        </QueryClientProvider>,
      )
    })
    await jetzt(() => knopf(knopfName).click())
    await jetzt(() => knopf('Verbindung trennen').click())
    expect(kanal).toEqual([erwartet])
    // Der Fehler bleibt im Modal.
    expect(document.querySelector('[role="dialog"] [role="alert"]')).not.toBeNull()
    await jetzt(() => knopf('Abbrechen').click())
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(letzterStatus?.anzeige.zustand).not.toBe('fehler')
    await jetzt(() => letzterStatus?.erneutVersuchen())
    expect(kanal).toEqual([erwartet])
  })
})
