// @vitest-environment jsdom
//
// AP-1.30 PR 15a (docs/80 §33 V-130-15-verlauf-sprung, Artboard 1a: „Ganzen Verlauf öffnen"): der Verweis
// unter „Zuletzt geändert" steht nur, wenn mindestens ein Eintrag da ist, und ruft den Sprung in den
// Reiter „Verwaltung" auf. Hook-Modul gestummelt (kein QueryClient, kein IPC), jsdom + `act`.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../src/renderer/i18n/einrichten'
import type { VerlaufEintrag } from '../../src/shared/ipc/vertrag'
import type { PersonDetailAus } from '../../src/shared/schemata/person-detail'

// React-19-Schalter für `act(...)` unter Vitest+jsdom (s. `profil-bearbeiten-debounce.test.tsx`).
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const verlauf: { aktuell: readonly VerlaufEintrag[] } = { aktuell: [] }

vi.mock('../../src/renderer/brücke/abfrage-hooks', () => ({
  useJournalVerlauf: () => ({ data: verlauf.aktuell, isPending: false, isSuccess: true, isError: false }),
}))

import { EditorRechteSpalte } from '../../src/renderer/ansichten/profil/editor-rechte-spalte'

function eintrag(id: string): VerlaufEintrag {
  return { id, zeitpunkt: Date.now(), art: 'nutzer', status: 'angewendet', beschreibung: 'journal.person_feld_gesetzt', rueckgaengigMoeglich: true, anzahl: 1 }
}

function detail(): PersonDetailAus {
  return {
    kopf: {
      person_id: 'p-1',
      anzeigename: 'Anna Beispiel',
      konfidenz_min: null,
      ist_platzhalter: true,
      privat: false,
      geschlecht: null,
      platzhalter_grund: null,
      kennung: 142,
      lebend_status: null,
    },
    namen: [],
    grunddaten: [],
    ereignisse: [],
    beziehungen: [],
    geschwister: [],
    partnerschaften: [],
    kinder_ohne_partnerschaft: [],
    gesundheit: [],
    notiz: '',
    sterbeort: null,
    lebensdaten: [],
    ereignis_existenz: [],
    warnungen: [],
    offene_punkte: [],
    kernangaben: null,
    belege_anzahl: 0,
    herkunft_datensatz: [],
    erstellt_am: null,
    entfernen_art: 'loeschen',
  }
}

let wurzel: Root
let behaelter: HTMLDivElement
const aufVerlaufOeffnen = vi.fn()

function verweis(): HTMLButtonElement | undefined {
  return Array.from(behaelter.querySelectorAll('button')).find((knopf) => knopf.textContent === 'Ganzen Verlauf öffnen')
}

function zeichnen(): void {
  act(() => wurzel.render(<EditorRechteSpalte personId="p-1" daten={detail()} aufSprung={vi.fn()} aufVerlaufOeffnen={aufVerlaufOeffnen} />))
}

beforeEach(() => {
  behaelter = document.createElement('div')
  document.body.append(behaelter)
  wurzel = createRoot(behaelter)
  aufVerlaufOeffnen.mockClear()
})

afterEach(() => {
  act(() => wurzel.unmount())
  behaelter.remove()
})

describe('EditorRechteSpalte — „Ganzen Verlauf öffnen" (AP-1.30 PR 15a)', () => {
  it('leerer Verlauf: kein Verweis, der Leertext bleibt', () => {
    verlauf.aktuell = []
    zeichnen()
    expect(verweis()).toBeUndefined()
    expect(behaelter.textContent).toContain('Noch keine Änderungen an dieser Person.')
  })

  it('nur zurückgenommene Einträge zählen nicht: kein Verweis', () => {
    verlauf.aktuell = [{ ...eintrag('e-1'), status: 'zurueckgenommen' }]
    zeichnen()
    expect(verweis()).toBeUndefined()
  })

  it('mindestens ein Eintrag: Verweis als Knopf, Klick ruft den Sprung auf', () => {
    verlauf.aktuell = [eintrag('e-1')]
    zeichnen()
    const knopf = verweis()
    expect(knopf).toBeDefined()
    act(() => knopf?.click())
    expect(aufVerlaufOeffnen).toHaveBeenCalledTimes(1)
  })
})
