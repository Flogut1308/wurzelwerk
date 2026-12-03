import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import { z } from 'zod'
import { fensterbreite, fensterbreiteAufheben } from './fixtures/fensterbreite'

/**
 * AP-1.30 (PR 15b), langsames Gate: Artboard 1d — im schmalen Fenster (< 1100 px) wird die rechte Spalte
 * „Zustand" zum Overlay (docs/80 §33 V-130-15-overlay, -zustand-knopf, -leiste, -umbruch).
 *
 * - 1099 px: Spalte verborgen, Knopf „Zustand" sichtbar; 1100 px: umgekehrt (Grenze in Bereichsschreibweise).
 * - „Zustand" öffnet einen Dialog, Escape schließt nur ihn, der Fokus geht an den Knopf zurück.
 * - Offener Punkt im Overlay: Overlay zu, Reiter gewählt, Feld (sonst Inhaltsbereich) fokussiert.
 * - Leiste „n offene Punkte · antippen zum Öffnen": n = Zahl der offenen Punkte der Abfrage, öffnet das Overlay.
 * - Verbreitern schließt das Overlay.
 * - Taste 2 wirkt bei offenem Overlay nicht (danach wieder).
 * - PR 15c-2 (V-130-15-chips, -weiter-knopf): unter 1100 px Chip-Reihe; bei 1099 px passen alle 8 Chips (kein „›"),
 *   bei 700 px erscheint „›", Klick scrollt, am Ende verborgen; der aktive Chip wird bei Pfeilwahl sichtbar.
 *
 * Die Breite wird ausdrücklich gesetzt (`fixtures/fensterbreite.ts`): lokal ist das Fenster ~1200 px, der
 * CI-Runner 1024 px breit. Zusicherungen an DOM-State und `abfrage:*`-Ergebnisse.
 */
const HAUPTPROZESS_EINSTIEG = join(__dirname, '../../out/main/index.js')
const FIXTURE_ERNA_WALTER = join(__dirname, '../../fixtures/import/v1/gueltig/eigenstaendig/import-erna-und-walter-wruck.json')

const listeSchema = z.object({ ok: z.literal(true), daten: z.object({ zeilen: z.array(z.object({ person_id: z.string(), anzeigename: z.string() })) }) })
const detailSchema = z.object({
  offene_punkte: z.array(z.object({ reiter: z.string(), feld: z.string() })),
})

test.describe('Ablauf 23 — Person bearbeiten: schmales Fenster, Overlay „Zustand"', () => {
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
  let offenePunkte: z.infer<typeof detailSchema>['offene_punkte'] = []

  test.beforeAll(async () => {
    elternordner = mkdtempSync(join(tmpdir(), 'wurzelwerk-e2e-schmales-fenster-'))
    app = await electron.launch({ args: [HAUPTPROZESS_EINSTIEG] })
    fenster = await app.firstWindow()
    await fenster.waitForLoadState('load')
  })

  test.afterAll(async () => {
    await fensterbreiteAufheben(fenster)
    await app.close()
    rmSync(elternordner, { recursive: true, force: true })
  })

  const editor = () => fenster.getByRole('dialog', { name: 'Person bearbeiten', exact: true })
  const spalte = () => editor().getByRole('complementary', { name: 'Zustand der Person' })
  const zustandKnopf = () => editor().getByRole('button', { name: 'Zustand', exact: true })
  const overlay = () => fenster.getByRole('dialog', { name: 'Zustand der Person', exact: true })
  const leiste = () => editor().getByRole('button', { name: /antippen zum Öffnen$/ })

  /** Drückt eine Ziffer der oberen Reihe wie eine echte Taste durch den Hauptprozess (s. `ablauf-08`). */
  async function ziffertasteNativ(ziffer: string): Promise<void> {
    await app.evaluate(({ BrowserWindow }, taste) => {
      const inhalt = BrowserWindow.getAllWindows()[0]?.webContents
      if (inhalt === undefined) throw new Error('kein Fenster')
      for (const type of ['keyDown', 'char', 'keyUp'] as const) inhalt.sendInputEvent({ type, keyCode: taste, modifiers: [] })
    }, ziffer)
  }

  test('1099 px: Spalte verborgen, Zustand sichtbar; 1100 px: umgekehrt', async () => {
    test.setTimeout(90_000)
    await fensterbreite(fenster, 1280, 800)
    await app.evaluate(({ dialog }, gewaehlt) => {
      dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [gewaehlt] })) as typeof dialog.showOpenDialog
    }, elternordner)
    await fenster.getByPlaceholder('Projektname').fill('Schmales Fenster')
    await fenster.getByRole('button', { name: 'Neues Projekt anlegen' }).click()
    await expect(fenster.getByRole('table')).toBeVisible()
    const importErgebnis = await fenster.evaluate(async (pfad) => window.wurzelwerk.aufrufen('befehl:import.ausfuehren', { pfad }), FIXTURE_ERNA_WALTER)
    expect(importErgebnis).toMatchObject({ ok: true })

    await fenster.locator('[role="row"]:has-text("Walter Wruck")').click()
    await fenster.getByRole('dialog', { name: 'Profil', exact: true }).getByRole('button', { name: 'Bearbeiten', exact: true }).click()
    await expect(editor()).toBeVisible()

    const liste = await fenster.evaluate(async () =>
      window.wurzelwerk.aufrufen('abfrage:person.liste', {
        sortierung: 'nachname',
        richtung: 'auf',
        seite: 1,
        proSeite: 50,
        filter: { platzhalter: 'alle', privat: 'alle', nurWiderspruch: false },
      }),
    )
    const personId = listeSchema.parse(liste).daten.zeilen.find((zeile) => zeile.anzeigename === 'Walter Wruck')?.person_id
    if (personId === undefined) throw new Error('Walter nicht gefunden')
    const detailRoh = await fenster.evaluate(async (id) => window.wurzelwerk.aufrufen('abfrage:person.detail', { personId: id }), personId)
    if (!detailRoh.ok) throw new Error('abfrage:person.detail fehlgeschlagen')
    offenePunkte = detailSchema.parse(detailRoh.daten).offene_punkte
    expect(offenePunkte.length).toBeGreaterThan(0)

    await fensterbreite(fenster, 1099, 700)
    await expect(spalte()).toBeHidden()
    await expect(zustandKnopf()).toBeVisible()
    await expect(leiste()).toBeVisible()

    await fensterbreite(fenster, 1100, 700)
    await expect(spalte()).toBeVisible()
    await expect(zustandKnopf()).toBeHidden()
    await expect(leiste()).toBeHidden()
  })

  test('Zustand öffnet Dialog, Escape schließt, Fokus zurück', async () => {
    await fensterbreite(fenster, 1000, 700)
    await expect(zustandKnopf()).toHaveAttribute('aria-haspopup', 'dialog')
    await zustandKnopf().click()
    await expect(overlay()).toBeVisible()
    await expect(overlay()).toBeFocused()
    await fenster.keyboard.press('Escape')
    await expect(overlay()).toHaveCount(0)
    // Escape hat nur das Overlay geschlossen, nicht den Editor.
    await expect(editor()).toBeVisible()
    await expect(zustandKnopf()).toBeFocused()
  })

  test('Offener Punkt im Overlay: Overlay zu, Reiter und Feld fokussiert', async () => {
    await fensterbreite(fenster, 1000, 700)
    const erster = offenePunkte[0]
    if (erster === undefined) throw new Error('Walter hat offene Punkte erwartet')
    // Anderer Reiter vorweg, damit der Sprung sichtbar wechselt (Walters erster Punkt liegt in einem anderen).
    await editor().getByRole('tab', { name: /^Notizen/ }).click()
    await zustandKnopf().click()
    await expect(overlay().locator('.wz-editor-rechte-spalte__punkt')).toHaveCount(offenePunkte.length)
    await overlay().locator('.wz-editor-rechte-spalte__punkt').first().click()
    await expect(overlay()).toHaveCount(0)
    const reiterDom = erster.reiter.replace(/_/g, '-')
    await expect(editor().locator(`#person-bearbeiten-reiter-${reiterDom}`)).toHaveAttribute('aria-selected', 'true')
    const fokusId = await fenster.evaluate(() => document.activeElement?.id ?? '')
    expect([`person-bearbeiten-feld-${erster.feld}`, `person-bearbeiten-inhalt-${reiterDom}`]).toContain(fokusId)
  })

  test('Leiste zeigt n = Zahl offener Punkte und öffnet das Overlay', async () => {
    await fensterbreite(fenster, 1000, 700)
    const n = offenePunkte.length
    await expect(leiste()).toHaveText(n === 1 ? '1 offener Punkt · antippen zum Öffnen' : `${String(n)} offene Punkte · antippen zum Öffnen`)
    await leiste().click()
    await expect(overlay()).toBeVisible()
    await expect(overlay().locator('.wz-editor-rechte-spalte__punkt')).toHaveCount(n)
    // Fokus liegt im Abschnitt „Offene Punkte" des Overlays.
    await expect(overlay().getByRole('region', { name: 'Offene Punkte' })).toBeFocused()
    await fenster.keyboard.press('Escape')
    await expect(overlay()).toHaveCount(0)
    await expect(leiste()).toBeFocused()
  })

  test('Verbreitern schließt das Overlay', async () => {
    await fensterbreite(fenster, 1000, 700)
    await zustandKnopf().click()
    await expect(overlay()).toBeVisible()
    await fensterbreite(fenster, 1200, 700)
    await expect(overlay()).toHaveCount(0)
    await expect(spalte()).toBeVisible()
    await expect(editor()).toBeVisible()
  })

  test('Taste 2 bei offenem Overlay wirkt nicht', async () => {
    await fensterbreite(fenster, 1000, 700)
    await editor().getByRole('tab', { name: /^Person/ }).click()
    await expect(editor().locator('#person-bearbeiten-reiter-person')).toHaveAttribute('aria-selected', 'true')
    await zustandKnopf().click()
    await expect(overlay()).toBeVisible()
    await ziffertasteNativ('2')
    // Kein Reiterwechsel hinter dem Overlay. Danach schließen und dieselbe Taste wirkt (Gegenprobe).
    await expect(editor().locator('#person-bearbeiten-reiter-person')).toHaveAttribute('aria-selected', 'true')
    await fenster.keyboard.press('Escape')
    await expect(overlay()).toHaveCount(0)
    await ziffertasteNativ('2')
    await expect(editor().locator('#person-bearbeiten-reiter-namen')).toHaveAttribute('aria-selected', 'true')
  })

  const reiterListe = () => editor().getByRole('tablist', { name: 'Bereiche' })
  const weiterKnopf = () => editor().getByRole('button', { name: 'Weitere Reiter', exact: true })
  const scrollLinks = () => reiterListe().evaluate((knoten) => knoten.scrollLeft)

  test('1099: 8 Tabs, „›" unsichtbar, Pfeil rechts wählt den nächsten', async () => {
    await fensterbreite(fenster, 1099, 700)
    await expect(editor().getByRole('tab')).toHaveCount(8)
    await expect(weiterKnopf()).toBeHidden()
    const erster = editor().getByRole('tab').first()
    await erster.click()
    await expect(erster).toHaveAttribute('aria-selected', 'true')
    await fenster.keyboard.press('ArrowRight')
    await expect(editor().getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(editor().getByRole('tab').nth(1)).toBeFocused()
  })

  test('700: „›" sichtbar, Klick erhöht scrollLeft, am Ende verborgen', async () => {
    await fensterbreite(fenster, 700, 700)
    await expect(weiterKnopf()).toBeVisible()
    // „›" liegt außerhalb der tablist.
    await expect(reiterListe().getByRole('button', { name: 'Weitere Reiter' })).toHaveCount(0)
    expect(await scrollLinks()).toBe(0)
    await weiterKnopf().click()
    expect(await scrollLinks()).toBeGreaterThan(0)
    // Jeder Klick springt zum nächsten verdeckten Chip: nach höchstens 8 Klicks ist das Ende erreicht.
    for (let versuch = 0; versuch < 8 && (await weiterKnopf().isVisible()); versuch += 1) await weiterKnopf().click()
    await expect(weiterKnopf()).toBeHidden()
    const masse = await reiterListe().evaluate((knoten) => ({ breite: knoten.scrollWidth, sichtbar: knoten.clientWidth, links: knoten.scrollLeft }))
    expect(masse.links + masse.sichtbar).toBeGreaterThanOrEqual(masse.breite - 1)
  })

  test('aktiver Chip wird bei Pfeilwahl in den sichtbaren Bereich gescrollt', async () => {
    await fensterbreite(fenster, 700, 700)
    await editor().getByRole('tab').first().click()
    await reiterListe().evaluate((knoten) => {
      knoten.scrollLeft = 0
    })
    await fenster.keyboard.press('End')
    const letzter = editor().getByRole('tab').last()
    await expect(letzter).toHaveAttribute('aria-selected', 'true')
    await expect
      .poll(async () => {
        const liste = await reiterListe().boundingBox()
        const chip = await letzter.boundingBox()
        if (liste === null || chip === null) return false
        return chip.x >= liste.x - 1 && chip.x + chip.width <= liste.x + liste.width + 1
      })
      .toBe(true)
    expect(await scrollLinks()).toBeGreaterThan(0)
  })

  test('„›" per Tastatur bis zum Ende: der Fokus geht auf den aktiven Reiter, nie auf body (WCAG 2.4.3)', async () => {
    await fensterbreite(fenster, 700, 700)
    await editor().getByRole('tab').first().click()
    await reiterListe().evaluate((knoten) => {
      knoten.scrollLeft = 0
    })
    await expect(weiterKnopf()).toBeVisible()
    await weiterKnopf().focus()
    for (let versuch = 0; versuch < 8 && (await weiterKnopf().isVisible()); versuch += 1) await fenster.keyboard.press('Enter')
    await expect(weiterKnopf()).toBeHidden()
    await expect(editor().getByRole('tab', { selected: true })).toBeFocused()
  })

  test('„›" scrollt den angesprungenen Chip ganz aus dem Bereich unter dem Knopf', async () => {
    await fensterbreite(fenster, 700, 700)
    await editor().getByRole('tab').first().click()
    await reiterListe().evaluate((knoten) => {
      knoten.scrollLeft = 0
    })
    await weiterKnopf().click()
    const knopfBox = await weiterKnopf().boundingBox()
    if (knopfBox === null) throw new Error('„›" fehlt')
    // Kein Chip ragt nach dem Klick unter den Knopf: jeder Chip endet links vom Knopf oder liegt ganz rechts davon.
    const chips = await editor().getByRole('tab').evaluateAll((knoten) => knoten.map((k) => k.getBoundingClientRect()).map((r) => ({ links: r.left, rechts: r.right })))
    for (const chip of chips) expect(chip.links < knopfBox.x && chip.rechts > knopfBox.x).toBe(false)
  })

  test('„›" bleibt nach einem Reiterwechsel sichtbar, solange rechts etwas fehlt', async () => {
    await fensterbreite(fenster, 1000, 600)
    await editor().getByRole('tab').first().click()
    await reiterListe().evaluate((knoten) => {
      knoten.scrollLeft = 0
    })
    await expect(weiterKnopf()).toBeVisible()
    await editor().getByRole('tab', { name: /^Namen/ }).click()
    await expect(editor().getByRole('tab', { name: /^Namen/ })).toHaveAttribute('aria-selected', 'true')
    await expect(weiterKnopf()).toBeVisible()
  })

  test('„›" folgt einem Dichtewechsel (Chips ändern die Breite, ohne dass die Leiste neu rendert)', async () => {
    await fensterbreite(fenster, 1000, 700)
    await editor().getByRole('tab').first().click()
    await reiterListe().evaluate((knoten) => {
      knoten.scrollLeft = 0
    })
    await expect(weiterKnopf()).toBeVisible()
    // Wie die Bildvergleichs-Aufnahme (`kombinationImDomSetzen`): nur ein Attribut auf <html>, React rendert nicht neu.
    await fenster.evaluate(() => document.documentElement.setAttribute('data-dichte', 'kompakt'))
    await expect(weiterKnopf()).toBeHidden()
    await fenster.evaluate(() => document.documentElement.removeAttribute('data-dichte'))
    await expect(weiterKnopf()).toBeVisible()
  })

  test('„›" nach Reiterwechsel im kompakten Zustand und Rückkehr zu standard', async () => {
    await fensterbreite(fenster, 1000, 700)
    await editor().getByRole('tab').first().click()
    await fenster.evaluate(() => document.documentElement.setAttribute('data-dichte', 'kompakt'))
    await expect(weiterKnopf()).toBeHidden()
    await editor().getByRole('tab', { name: /^Leben/ }).click()
    await expect(editor().getByRole('tab', { name: /^Leben/ })).toHaveAttribute('aria-selected', 'true')
    await fenster.evaluate(() => document.documentElement.removeAttribute('data-dichte'))
    await expect(weiterKnopf()).toBeVisible()
  })
})
