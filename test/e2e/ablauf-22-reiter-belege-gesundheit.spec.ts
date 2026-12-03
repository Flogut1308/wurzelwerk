import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type Locator } from '@playwright/test'
import { z } from 'zod'

/**
 * A-07, M-08, AP-1.30 PR 14b (docs/80 §33 V-130-14-medien-zaehler / V-130-14-design-review (6), V-130-7-zaehler), langsames Gate: die Reiter
 * „Belege & Medien" und „Gesundheit" über die echte App, mit dem Erna/Walter-Import (Walter trägt zwei Diagnosen
 * und zwei Risikofaktoren).
 *
 * - Reiterzähler Gesundheit = Diagnosen + Risikofaktoren aus `abfrage:person.detail` (nur die Zahl).
 * - Reiterzähler Belege & Medien = `belege_anzahl` aus `abfrage:person.detail` (Medien zählen bis AP-1.31b 0).
 * - Kein Schloss und kein „sensibel"-Zeichen an der Reiterleiste (Zähler statt Schloss). Wirksam prüfen dabei nur
 *   Text und `aria-label`/`title`: `Symbol` rendert nur `wz-symbol wz-symbol--N` mit `aria-hidden`, ohne Namen — ein
 *   Klassen-Selektor könnte ein Schloss-Symbol nie treffen und steht darum nicht im Test.
 * - Leerzustand je Reiter benennt, was der Zähler zählt; der Paneltext nennt keinen Diagnose-Inhalt (M-08).
 *
 * Daten über `window.wurzelwerk.aufrufen`; Zusicherungen an DOM-State und `abfrage:*`-Ergebnisse (kein Log-Lesen).
 */
const HAUPTPROZESS_EINSTIEG = join(__dirname, '../../out/main/index.js')
const FIXTURE_ERNA_WALTER = join(__dirname, '../../fixtures/import/v1/gueltig/eigenstaendig/import-erna-und-walter-wruck.json')

const DetailSchema = z.object({
  belege_anzahl: z.number(),
  gesundheit: z.array(z.object({ art: z.string() })),
})

/** Inhalte der Gesundheitsangaben aus der Fixture — dürfen in keinem Reitertext stehen (M-08). */
const DIAGNOSE_INHALTE = [
  'Staublunge',
  'Herzen',
  'Herzinfarkt',
  'Bergbau',
  'Steinkohle',
  'Zollverein',
  'rauchen',
  'Rauchen',
  'Geraucht',
  'geraucht',
  'beruf_exposition',
  'Onkel Paul',
  'atemwege',
  'herz_kreislauf',
  'todesursache',
]

test.describe('Ablauf 22 — Reiter Belege & Medien und Gesundheit: Zähler, Leerzustand, M-08', () => {
  const einstiegFehlt = !existsSync(HAUPTPROZESS_EINSTIEG)
  if (einstiegFehlt && process.env['CI'] !== undefined) {
    throw new Error(
      'out/main/index.js fehlt im CI-Lauf — das E2E-Gate würde stillschweigend überspringen. ' +
        '`test:e2e` muss zuvor bauen (electron-vite build).',
    )
  }
  test.skip(einstiegFehlt, 'out/main/index.js fehlt — lokal `pnpm test:e2e` (baut selbst) oder vorher `pnpm build`.')
  test.describe.configure({ mode: 'serial' })

  let app: Awaited<ReturnType<typeof electron.launch>>
  let fenster: Awaited<ReturnType<typeof app.firstWindow>>
  let elternordner: string
  let editor: Locator

  test.beforeAll(async () => {
    elternordner = mkdtempSync(join(tmpdir(), 'wurzelwerk-e2e-reiter-belege-gesundheit-'))
    app = await electron.launch({ args: [HAUPTPROZESS_EINSTIEG] })
    fenster = await app.firstWindow()
  })

  test.afterAll(async () => {
    await app.close()
    rmSync(elternordner, { recursive: true, force: true })
  })

  async function aufrufen(kanal: string, nutzlast: unknown): Promise<unknown> {
    const ergebnis = await fenster.evaluate(async ({ k, n }) => window.wurzelwerk.aufrufen(k, n), { k: kanal, n: nutzlast })
    if (!ergebnis.ok) throw new Error(`${kanal} fehlgeschlagen`)
    return ergebnis.daten
  }

  const reiter = (name: RegExp): Locator => editor.getByRole('tab', { name })

  test('Walter: Zähler Gesundheit und Belege & Medien stimmen mit person.detail überein, kein Schloss', async () => {
    test.setTimeout(90_000)
    await app.evaluate(({ dialog }, gewaehlt) => {
      dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [gewaehlt] })) as typeof dialog.showOpenDialog
    }, elternordner)
    await fenster.getByPlaceholder('Projektname').fill('Reiter-Belege-Gesundheit-Test')
    await fenster.getByRole('button', { name: 'Neues Projekt anlegen' }).click()
    await expect(fenster.getByRole('table')).toBeVisible()
    await aufrufen('befehl:import.ausfuehren', { pfad: FIXTURE_ERNA_WALTER })
    await expect(fenster.getByText('Walter Wruck')).toBeVisible()

    const liste = z
      .object({ zeilen: z.array(z.object({ person_id: z.string(), anzeigename: z.string() })) })
      .parse(
        await aufrufen('abfrage:person.liste', {
          sortierung: 'nachname',
          richtung: 'auf',
          seite: 1,
          proSeite: 100,
          filter: { platzhalter: 'alle', privat: 'alle', nurWiderspruch: false },
        }),
      )
    const walterId = liste.zeilen.find((p) => p.anzeigename.includes('Walter'))?.person_id
    if (walterId === undefined) throw new Error('Walter fehlt in der Liste')
    const detail = DetailSchema.parse(await aufrufen('abfrage:person.detail', { personId: walterId }))
    const gesundheitErwartet = detail.gesundheit.filter((g) => g.art === 'diagnose' || g.art === 'risikofaktor').length
    expect(gesundheitErwartet).toBe(4)

    await fenster.locator('[role="row"]:has-text("Walter Wruck")').click()
    await fenster.getByRole('dialog', { name: 'Profil', exact: true }).getByRole('button', { name: 'Bearbeiten', exact: true }).click()
    editor = fenster.getByRole('dialog', { name: 'Person bearbeiten', exact: true })

    await expect(reiter(/^Gesundheit/).locator('.wz-zaehler')).toHaveText(String(gesundheitErwartet))
    await expect(reiter(/^Belege & Medien/).locator('.wz-zaehler')).toHaveText(String(detail.belege_anzahl))

    // Zähler statt Schloss (V-130-14-design-review (6)): kein Schloss, kein „sensibel" an der Reiterleiste.
    const leiste = editor.getByRole('tablist')
    await expect(leiste.locator('[aria-label*="Schloss" i], [title*="Schloss" i]')).toHaveCount(0)
    await expect(leiste).not.toContainText(/schloss|sensibel/i)
  })

  test('Leerzustand Gesundheit: benennt, was der Zähler zählt; kein Diagnose-Inhalt im Panel (M-08)', async () => {
    await reiter(/^Gesundheit/).click()
    await expect(reiter(/^Gesundheit/)).toHaveAttribute('aria-selected', 'true')
    const panel = editor.getByRole('tabpanel')
    await expect(panel).toContainText('Diagnosen und Risikofaktoren')
    await expect(panel).not.toContainText('Gesundheit kommt in einem späteren Schritt')
    const text = await panel.innerText()
    for (const inhalt of DIAGNOSE_INHALTE) expect(text).not.toContain(inhalt)
    await expect(panel.locator('[aria-label*="Schloss" i], [title*="Schloss" i]')).toHaveCount(0)
  })

  test('Leerzustand Belege & Medien: benennt Zitate und Medien, Medien zählen noch nicht', async () => {
    await reiter(/^Belege & Medien/).click()
    await expect(reiter(/^Belege & Medien/)).toHaveAttribute('aria-selected', 'true')
    const panel = editor.getByRole('tabpanel')
    await expect(panel).toContainText('Zitate')
    await expect(panel).toContainText('Medien')
    await expect(panel).not.toContainText('Belege & Medien kommt in einem späteren Schritt')
    const text = await panel.innerText()
    for (const inhalt of DIAGNOSE_INHALTE) expect(text).not.toContain(inhalt)
  })
})
