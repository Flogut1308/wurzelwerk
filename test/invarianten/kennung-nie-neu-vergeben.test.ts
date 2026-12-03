// AP-1.34 PR-B — geschützter Prüfpfad (CLAUDE.md §5/§13, ADR-025, ADR-009-Nachtrag 24.09.2026).
// Invariante: Eine vergebene Kennung wird nie neu vergeben (AP-1.34, E14; E12 „ausnahmslos").
//
// `kennung_zaehler` ist die einzige FACHLICHE Ausnahme im kanonischen Abzug der
// Undo-Bitgleich-Invariante (`_kanonischer-abzug.ts`). Eine Ausnahme ist nur dann ehrlich, wenn sie
// auch tatsächlich gebraucht wird und ihr Grund geprüft ist:
//
// - K1: nach person.anlegen + undo ist der kanonische Abzug gleich dem Vorzustand, der ROHE Inhalt
//       von kennung_zaehler aber NICHT — der Zähler bleibt bewusst stehen. Ohne die Ausnahme wäre
//       die Undo-Bitgleich-Invariante hier rot; mit ihr ist sie grün, aus dem richtigen Grund.
// - K2: Property über beliebige Befehlsfolgen: nach vollständiger Rücknahme bekommt eine neue
//       Person eine Kennung, die größer ist als JEDE je in der Folge gesehene.
// - K3: undo + redo von person.anlegen stellt dieselbe Kennung wieder her.
// - K4 (AP-1.30 PR 14P, docs/80 §33 V-130-14-bleibt): über Befehlsfolgen MIT `person.mitAngabenLoeschen` und
//       `person.zumPlatzhalter` (`mitEntfernen: true`) behält jede Person ihre Kennung, solange sie existiert (der
//       Platzhalter behält sie), und eine danach angelegte Person bekommt — ohne jede Rücknahme — eine Kennung,
//       die größer ist als jede je gesehene (die Kennung einer gelöschten Person kommt nicht wieder).
//       K2 läuft seit PR 14P ebenfalls mit `mitEntfernen: true`.
import { afterAll, describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { vi } from 'vitest'

// Mocks wie in undo-bitgleich.test.ts (s. dortige Begründung).
vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('../../src/main/protokoll/logger', () => ({
  protokollFehler: vi.fn(),
  protokollInfo: vi.fn(),
  protokollDebug: vi.fn(),
}))
vi.mock('../../src/main/ipc/ereignisse', () => ({ sendeEreignis: vi.fn() }))

import { fuehreAus } from '../../src/main/befehle/bus'
import type { oeffnen } from '../../src/main/datenbank/verbindung'
import { redo, undo } from '../../src/main/journal/undo'
import { undoZiel } from '../../src/main/repositories/journal-repo'
import { frischeMigrierteDatenbank } from './_frische-datenbank'
import { kanonischerAbzug } from './_kanonischer-abzug'
import type { AktionAnlegen } from './_befehlsfolge-generator'
import { aktionAusfuehren, befehlsfolgeArbitrary, neuerZustand } from './_befehlsfolge-generator'

type Db = ReturnType<typeof oeffnen>

// Frische, leere, migrierte `:memory:`-Datenbank mit eingeschaltetem Journal. Seit
// U-130-undo-bitgleich-laufzeit (docs/80 §33, PR C) ein Klon einer einmal je Prozess migrierten
// Vorlage statt `oeffnen(':memory:')` + `migrieren(db)` je Lauf (`_frische-datenbank.ts`; Beleg der
// Gleichwertigkeit: `frische-datenbank-klon.test.ts`). Einziger Unterschied:
// `schema_migration.angewendet_am` trägt die Bauzeit der Vorlage — unkritisch, weil dieser Test
// nur Zustände DERSELBEN Verbindung vergleicht (K1: Abzug gegen den eigenen
// Vorzustand; K2/K3: Kennungen innerhalb eines Laufs).
function neueTestDatenbank(): Db {
  return frischeMigrierteDatenbank()
}

/** Roher, sortierter Inhalt von kennung_zaehler — bewusst am kanonischen Abzug vorbei gelesen. */
function zaehlerRoh(db: Db): string {
  return JSON.stringify(
    db.prepare<[], { readonly bereich: string; readonly naechste: number }>('SELECT bereich, naechste FROM kennung_zaehler ORDER BY bereich').all(),
  )
}

function kennungVon(db: Db, id: string): number | null | undefined {
  return db.prepare<{ readonly id: string }, { readonly kennung: number | null }>('SELECT kennung FROM person WHERE id = @id').get({ id })?.kennung
}

function alleKennungen(db: Db): readonly number[] {
  return db
    .prepare<[], { readonly kennung: number | null }>('SELECT kennung FROM person')
    .all()
    .flatMap((zeile) => (zeile.kennung === null ? [] : [zeile.kennung]))
}

/** Alle Personen mit Kennung, als (ID, Kennung). */
function kennungenJeId(db: Db): readonly { readonly id: string; readonly kennung: number }[] {
  return db
    .prepare<[], { readonly id: string; readonly kennung: number | null }>('SELECT id, kennung FROM person ORDER BY id')
    .all()
    .flatMap((zeile) => (zeile.kennung === null ? [] : [{ id: zeile.id, kennung: zeile.kennung }]))
}

/** K4: gemessene Treffer mit `{ seed: 20261203, numRuns: 100 }` (AP-1.30 PR 14P). */
const ENTFERNEN_MESSWERTE_K4: readonly (readonly ['befehl:person.mitAngabenLoeschen' | 'befehl:person.zumPlatzhalter', number])[] = [
  ['befehl:person.mitAngabenLoeschen', 81],
  ['befehl:person.zumPlatzhalter', 141],
]

describe('Invariante: eine vergebene Kennung wird nie neu vergeben (AP-1.34, E14)', () => {
  // AP-1.30 PR 4b: der Generator stellt `Date` über `vi.setSystemTime()` (Testuhr,
  // `_befehlsfolge-koaleszenz.ts`) — danach wieder die echte Uhr.
  afterAll(() => {
    vi.useRealTimers()
  })

  it('K1: person.anlegen + undo — kanonischer Abzug gleich dem Vorzustand, kennung_zaehler roh abweichend', () => {
    const db = neueTestDatenbank()
    try {
      const abzugVorher = kanonischerAbzug(db)
      const zaehlerVorher = zaehlerRoh(db)

      fuehreAus(db, 'person.anlegen', { privat: 0, ist_platzhalter: 0 })
      undo(db)

      expect(kanonischerAbzug(db)).toBe(abzugVorher)
      expect(zaehlerRoh(db)).not.toBe(zaehlerVorher)
    } finally {
      db.close()
    }
  })

  it('K2: nach beliebiger Befehlsfolge und vollständiger Rücknahme ist die nächste Kennung größer als jede je gesehene', () => {
    fc.assert(
      fc.property(befehlsfolgeArbitrary({ profil: 'bestand', mitEntfernen: true }), (folge) => {
        const db = neueTestDatenbank()
        try {
          const gesehen = new Set<number>()
          const zustand = neuerZustand()
          // Eine Anlage vorweg: die generierte Folge enthält nicht zwingend ein person.anlegen,
          // ohne gesehene Kennung wäre die Zusicherung unten leer.
          const erste: AktionAnlegen = { art: 'anlegen', ein: { privat: 0, ist_platzhalter: 0 } }
          for (const aktion of [erste, ...folge]) {
            aktionAusfuehren(db, zustand, aktion)
            for (const kennung of alleKennungen(db)) {
              gesehen.add(kennung)
            }
          }
          // Gegenprobe zur Vorweg-Anlage: die Zusicherung unten ist nicht leer.
          expect(gesehen.size).toBeGreaterThan(0)

          // Obergrenze: ein Undo, das nicht weiterkommt, soll klar rot werden statt im Timeout.
          let schritte = 0
          while (undoZiel(db) !== undefined) {
            if (++schritte > folge.length + 1) {
              throw new Error(`Undo kommt nach ${String(schritte)} Schritten nicht zum Ende`)
            }
            undo(db)
          }
          expect(alleKennungen(db)).toEqual([])

          const { id } = fuehreAus(db, 'person.anlegen', { privat: 0, ist_platzhalter: 0 })
          const neu = kennungVon(db, id)
          if (neu === null || neu === undefined) {
            throw new Error('person.anlegen hat keine Kennung vergeben.')
          }
          expect(neu).toBeGreaterThan(Math.max(...gesehen))
        } finally {
          db.close()
        }
      }),
      // Fester Seed (CLAUDE.md §13); kleine Laufzahl wegen der Windows-CI-Laufzeit (s. undo-bitgleich.test.ts).
      { seed: 20260924, numRuns: 100 },
    )
  }, 180_000)

  it('K4: Entfernen — Kennung bleibt beim Platzhalter, eine gelöschte Kennung kommt nicht wieder', () => {
    const zaehler = new Map<string, number>()
    fc.assert(
      fc.property(befehlsfolgeArbitrary({ profil: 'bestand', mitEntfernen: true }), (folge) => {
        const db = neueTestDatenbank()
        try {
          const gesehen = new Set<number>()
          // Kennung je Person-ID, sobald zum ersten Mal gesehen.
          const kennungJeId = new Map<string, number>()
          const zustand = neuerZustand()
          const erste: AktionAnlegen = { art: 'anlegen', ein: { privat: 0, ist_platzhalter: 0 } }
          for (const aktion of [erste, ...folge]) {
            for (const zweig of aktionAusfuehren(db, zustand, aktion)) {
              if (zweig === 'befehl:person.mitAngabenLoeschen' || zweig === 'befehl:person.zumPlatzhalter') {
                zaehler.set(zweig, (zaehler.get(zweig) ?? 0) + 1)
              }
            }
            for (const { id, kennung } of kennungenJeId(db)) {
              const frueher = kennungJeId.get(id)
              if (frueher === undefined) {
                // Neu: größer als jede je gesehene — auch als die einer inzwischen gelöschten Person.
                if (gesehen.size > 0) {
                  expect(kennung).toBeGreaterThan(Math.max(...gesehen))
                }
                kennungJeId.set(id, kennung)
              } else {
                expect(kennung, `Kennung der Person ${id}`).toBe(frueher)
              }
              gesehen.add(kennung)
            }
          }
          const { id } = fuehreAus(db, 'person.anlegen', { privat: 0, ist_platzhalter: 0 })
          const neu = kennungVon(db, id)
          if (neu === null || neu === undefined) {
            throw new Error('person.anlegen hat keine Kennung vergeben.')
          }
          expect(neu).toBeGreaterThan(Math.max(...gesehen))
        } finally {
          db.close()
        }
      }),
      { seed: 20261203, numRuns: 100 },
    )
    // Deckung (ADR-009-Nachtrag): je die Hälfte des gemessenen Werts mit diesem Seed/`numRuns` (Messwert in
    // `ENTFERNEN_MESSWERTE_K4`), sonst prüfte K4 das Entfernen nicht.
    for (const [zweig, gemessen] of ENTFERNEN_MESSWERTE_K4) {
      expect(zaehler.get(zweig) ?? 0, zweig).toBeGreaterThanOrEqual(Math.floor(gemessen / 2))
    }
  }, 180_000)

  it('K3: undo + redo von person.anlegen stellt dieselbe Kennung wieder her', () => {
    const db = neueTestDatenbank()
    try {
      fuehreAus(db, 'person.anlegen', { privat: 0, ist_platzhalter: 0 })
      const { id } = fuehreAus(db, 'person.anlegen', { privat: 0, ist_platzhalter: 0 })
      const kennungVorher = kennungVon(db, id)
      expect(kennungVorher).toBe(2)

      undo(db)
      expect(kennungVon(db, id)).toBeUndefined()
      redo(db)

      expect(kennungVon(db, id)).toBe(kennungVorher)
    } finally {
      db.close()
    }
  })
})
