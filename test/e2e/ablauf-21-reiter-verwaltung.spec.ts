import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type Locator } from '@playwright/test'
import { z } from 'zod'

/**
 * A-07, C-26, AP-1.30 PR 14f (docs/80 §33 V-130-14-dialog, -dialog-texte, -platzhalter-bleibt, -nach-loeschen,
 * -herkunft, -verlauf), langsames Gate: der Reiter „Verwaltung" über die echte App.
 *
 * - Walter (Erna/Walter-Import, hat Beziehungen): Kennung, Herkunft („Importiert aus {Dateiname}", nie der Pfad),
 *   Verlauf der Person, „Zusammenführen" gesperrt mit „Phase 4".
 * - „Person löschen" bei Walter = Platzhalter-Fall: Dialog mit Fokus auf „Abbrechen", Abbrechen ändert nichts,
 *   Bestätigen = ein Undo-Schritt, Kopf zeigt Platzhalter, Eintrag danach gesperrt, ⌘Z stellt bitgleich her.
 * - Neu angelegte Person ohne Kanten = Löschen-Fall: Editor und Profil schließen, die Liste ohne die Person und
 *   mit dem Fokus, ⌘Z bringt sie zurück.
 *
 * Menü-Undo über den Menüpunkt im Hauptprozess, per `setImmediate` als eigene Aufgabe (Muster ablauf-13/19).
 * Daten über `window.wurzelwerk.aufrufen`. Zusicherungen an DOM-State und `abfrage:*`-Ergebnisse (kein Log-Lesen).
 */
const HAUPTPROZESS_EINSTIEG = join(__dirname, '../../out/main/index.js')
const FIXTURE_ERNA_WALTER = join(__dirname, '../../fixtures/import/v1/gueltig/eigenstaendig/import-erna-und-walter-wruck.json')
const FIXTURE_DATEINAME = 'import-erna-und-walter-wruck.json'

const DetailSchema = z.object({
  kopf: z.object({ person_id: z.string(), anzeigename: z.string(), ist_platzhalter: z.boolean(), kennung: z.number().nullable() }),
  namen: z.array(z.object({ id: z.string() })),
  beziehungen: z.array(z.object({ person_id: z.string(), kante_id: z.string() })),
  herkunft_datensatz: z.array(z.object({ import_lauf_id: z.string(), datei_name: z.string().nullable(), zeitpunkt: z.number().nullable() })),
  entfernen_art: z.enum(['loeschen', 'zum_platzhalter']),
})
type Detail = z.infer<typeof DetailSchema>

test.describe('Ablauf 21 — Reiter Verwaltung: Kennung, Herkunft, Verlauf, Löschen', () => {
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
  let walterId = ''
  let ernaId = ''

  test.beforeAll(async () => {
    elternordner = mkdtempSync(join(tmpdir(), 'wurzelwerk-e2e-reiter-verwaltung-'))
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

  async function detail(personId: string): Promise<Detail> {
    return DetailSchema.parse(await aufrufen('abfrage:person.detail', { personId }))
  }

  /** Klickt einen Menüpunkt im Hauptprozess als eigene Aufgabe der Ereignisschleife (ablauf-13). */
  async function menuepunktKlicken(kuerzel: string): Promise<void> {
    await app.evaluate(({ Menu }, gesucht) => {
      const menue = Menu.getApplicationMenu()
      if (menue === null) throw new Error('kein Anwendungsmenü')
      const eintrag = menue.items.flatMap((oben) => oben.submenu?.items ?? []).find((unten) => unten.accelerator === gesucht)
      if (eintrag === undefined) throw new Error(`Menüpunkt ${gesucht} fehlt`)
      if (!eintrag.enabled) throw new Error(`Menüpunkt ${gesucht} ist deaktiviert`)
      return new Promise<void>((fertig, fehlgeschlagen) => {
        setImmediate(() => {
          try {
            eintrag.click()
            fertig()
          } catch (fehler: unknown) {
            fehlgeschlagen(fehler)
          }
        })
      })
    }, kuerzel)
  }

  const profil = (): Locator => fenster.getByRole('dialog', { name: 'Profil', exact: true })
  const editor = (): Locator => fenster.getByRole('dialog', { name: 'Person bearbeiten', exact: true })
  const loeschenKnopf = (): Locator => editor().getByRole('button', { name: 'Person löschen', exact: true })
  const loeschenDialog = (): Locator => fenster.getByRole('dialog', { name: 'Person löschen?', exact: true })

  async function editorOeffnen(zeilenText: string): Promise<void> {
    await fenster.locator(`[role="row"]:has-text("${zeilenText}")`).click()
    await profil().getByRole('button', { name: 'Bearbeiten', exact: true }).click()
    await expect(editor()).toBeVisible()
    const reiter = editor().getByRole('tab', { name: /^Verwaltung/ })
    await reiter.click()
    await expect(reiter).toHaveAttribute('aria-selected', 'true')
  }

  test('Walter: Kennung, Herkunft ohne Pfad, Verlauf der Person, Zusammenführen gesperrt', async () => {
    test.setTimeout(90_000)
    await app.evaluate(({ dialog }, gewaehlt) => {
      dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [gewaehlt] })) as typeof dialog.showOpenDialog
    }, elternordner)
    await fenster.getByPlaceholder('Projektname').fill('Reiter-Verwaltung-Test')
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
    const finde = (teil: string): string => {
      const id = liste.zeilen.find((p) => p.anzeigename.includes(teil))?.person_id
      if (id === undefined) throw new Error(`${teil} fehlt in der Liste`)
      return id
    }
    walterId = finde('Walter')
    ernaId = finde('Erna')
    const walter = await detail(walterId)
    expect(walter.entfernen_art).toBe('zum_platzhalter')
    expect(walter.kopf.kennung).not.toBeNull()

    await editorOeffnen('Walter Wruck')
    const panel = editor().getByRole('tabpanel')
    await expect(panel.getByRole('heading', { name: 'Verwaltung', level: 2 })).toBeVisible()

    // Kennung: die technische Anzeige „P-0001".
    const kennung = `P-${String(walter.kopf.kennung).padStart(4, '0')}`
    await expect(panel.getByRole('region', { name: 'Kennung', exact: true })).toContainText(kennung)

    // Herkunft: nur der Dateiname, nie der Pfad (Datenschutz, Benutzername im Pfad).
    const herkunft = panel.getByRole('region', { name: 'Herkunft', exact: true })
    await expect(herkunft).toContainText(`Importiert aus ${FIXTURE_DATEINAME}`)
    const herkunftText = await herkunft.innerText()
    expect(herkunftText).not.toContain('fixtures')
    expect(herkunftText).not.toContain('/')

    // Verlauf: Einträge dieser Person (Import), ohne Dateipfad.
    const verlauf = panel.getByRole('region', { name: 'Verlauf', exact: true })
    await expect(verlauf.getByRole('listitem').first()).toContainText('Import')
    const verlaufText = await verlauf.innerText()
    expect(verlaufText).not.toContain('fixtures')
    expect(verlaufText).not.toContain(FIXTURE_DATEINAME)

    // Zusammenführen: gesperrt, der Grund hängt per aria-describedby daran.
    const zusammen = panel.getByRole('button', { name: 'Zusammenführen', exact: true })
    await expect(zusammen).toBeDisabled()
    const beschreibungId = await zusammen.getAttribute('aria-describedby')
    expect(beschreibungId).not.toBeNull()
    await expect(fenster.locator(`[id="${String(beschreibungId)}"]`)).toContainText('Phase 4')

    // Löschen-Eintrag: bedienbar, die Zeile darunter nennt den Fall (Platzhalter).
    await expect(loeschenKnopf()).toBeEnabled()
    await expect(panel).toContainText('Platzhalter')
  })

  test('Walter: Abbrechen im Dialog ändert nichts, Fokus startet auf „Abbrechen"', async () => {
    const vorher = await detail(walterId)
    await loeschenKnopf().click()
    const dialog = loeschenDialog()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Abbrechen', exact: true })).toBeFocused()
    await expect(dialog).toContainText('Walter Wruck ist mit anderen Personen oder gemeinsamen Ereignissen verbunden.')
    await expect(dialog).toContainText('Beziehungen und Stellung im Baum bleiben als Platzhalter')
    await expect(dialog.getByRole('button', { name: 'Zum Platzhalter machen', exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(loeschenKnopf()).toBeFocused()
    expect(await detail(walterId)).toEqual(vorher)

    // Auch Escape schreibt nichts.
    await loeschenKnopf().click()
    await expect(dialog).toBeVisible()
    await fenster.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect(await detail(walterId)).toEqual(vorher)
  })

  test('Walter zum Platzhalter machen: ein Undo-Schritt, Kopf zeigt Platzhalter, Eintrag gesperrt, ⌘Z stellt her', async () => {
    const vorher = await detail(walterId)
    expect(vorher.namen.length).toBeGreaterThan(0)

    await loeschenKnopf().click()
    await loeschenDialog().getByRole('button', { name: 'Zum Platzhalter machen', exact: true }).click()
    await expect(loeschenDialog()).toHaveCount(0)

    // Editor bleibt, Fokus auf der Überschrift des Reiters.
    await expect(editor()).toBeVisible()
    await expect(editor().getByRole('tabpanel').getByRole('heading', { name: 'Verwaltung', level: 2 })).toBeFocused()
    await expect(editor().getByRole('heading', { name: 'Walter Wruck', level: 1 })).toHaveCount(0)

    const nach = await detail(walterId)
    expect(nach.kopf.ist_platzhalter).toBe(true)
    expect(nach.namen).toEqual([])
    expect(nach.kopf.kennung).toBe(vorher.kopf.kennung)
    expect(nach.beziehungen).toEqual(vorher.beziehungen)

    // Platzhalter mit Beziehungen: Eintrag gesperrt, der Grund steht dabei.
    await expect(loeschenKnopf()).toBeDisabled()
    await expect(editor().getByRole('tabpanel')).toContainText('Ein Platzhalter mit Beziehungen bleibt bestehen')

    // Ein einziges ⌘Z stellt alles her (ein Undo-Schritt).
    await menuepunktKlicken('CmdOrCtrl+Z')
    await expect(editor().getByRole('heading', { name: 'Walter Wruck', level: 1 })).toBeVisible()
    expect(await detail(walterId)).toEqual(vorher)
    await expect(loeschenKnopf()).toBeEnabled()

    // Auch die Angehörige sehen Walter wieder mit Namen (Erna ist mit Walter verbunden).
    expect((await detail(ernaId)).beziehungen.some((b) => b.person_id === walterId)).toBe(true)
  })

  test('Person ohne Beziehungen löschen: Editor und Profil schließen, Liste ohne Person mit Fokus, ⌘Z bringt sie zurück', async () => {
    test.setTimeout(90_000)
    // Walter schließen, damit die neue Person der einzige offene Editor ist.
    await editor().getByRole('button', { name: 'Schließen', exact: true }).click()
    await expect(editor()).toHaveCount(0)
    await expect(profil()).toHaveCount(0)

    const neu = z.object({ id: z.string() }).parse(await aufrufen('befehl:person.anlegen', { privat: 0, ist_platzhalter: 0, geschlecht: 'F' })).id
    await aufrufen('befehl:name.anlegen', { personId: neu, typ: 'geburtsname', vornamen: 'Paula', nachname: 'Solo' })
    expect((await detail(neu)).entfernen_art).toBe('loeschen')
    await expect(fenster.locator('[role="row"]:has-text("Paula Solo")')).toBeVisible()

    await editorOeffnen('Paula Solo')
    const panel = editor().getByRole('tabpanel')
    await expect(panel.getByRole('region', { name: 'Herkunft', exact: true })).toContainText('Manuell angelegt')
    await expect(panel.getByRole('region', { name: 'Verlauf', exact: true }).getByRole('listitem').first()).toBeVisible()
    await expect(panel).toContainText('Person angelegt')

    await loeschenKnopf().click()
    const dialog = loeschenDialog()
    await expect(dialog).toContainText('Paula Solo und alle Angaben zu ihr werden gelöscht.')
    await expect(dialog).not.toContainText('⌘')
    await expect(dialog.getByRole('button', { name: 'Abbrechen', exact: true })).toBeFocused()
    await dialog.getByRole('button', { name: 'Löschen', exact: true }).click()

    await expect(dialog).toHaveCount(0)
    await expect(editor()).toHaveCount(0)
    await expect(profil()).toHaveCount(0)
    await expect(fenster.locator('[role="row"]:has-text("Paula Solo")')).toHaveCount(0)
    await expect(fenster.locator('.wz-listen-ansicht__tabelle-bereich')).toBeFocused()
    // Die Angabe ist wirklich weg.
    const abfrage = await fenster.evaluate(async (id) => window.wurzelwerk.aufrufen('abfrage:person.detail', { personId: id }), neu)
    expect(abfrage.ok).toBe(false)

    await menuepunktKlicken('CmdOrCtrl+Z')
    await expect(fenster.locator('[role="row"]:has-text("Paula Solo")')).toBeVisible()
    expect((await detail(neu)).kopf.anzeigename).toContain('Paula')
  })
  test('Lage ändert sich bei offenem Dialog: Bestätigen meldet den Konflikt im Dialog, nichts wird gelöscht', async () => {
    test.setTimeout(90_000)
    // Der vorige Test hat Editor und Profil mit dem Löschen schon geschlossen.
    await expect(editor()).toHaveCount(0)

    const solo = z.object({ id: z.string() }).parse(await aufrufen('befehl:person.anlegen', { privat: 0, ist_platzhalter: 0, geschlecht: 'M' })).id
    await aufrufen('befehl:name.anlegen', { personId: solo, typ: 'geburtsname', vornamen: 'Quirin', nachname: 'Konflikt' })
    expect((await detail(solo)).entfernen_art).toBe('loeschen')
    await expect(fenster.locator('[role="row"]:has-text("Quirin Konflikt")')).toBeVisible()

    await editorOeffnen('Quirin Konflikt')
    await loeschenKnopf().click()
    const dialog = loeschenDialog()
    await expect(dialog).toContainText('Quirin Konflikt und alle Angaben zu ihr werden gelöscht.')

    // Hinter dem offenen Dialog bekommt die Person eine Kante: der bestätigte Fall (Löschen) gilt nicht mehr.
    await aufrufen('befehl:elternschaft.anlegen', { elternteilId: ernaId, kindId: solo, typ: 'biologisch', konfidenz: 3 })
    const vorher = await detail(solo)
    expect(vorher.entfernen_art).toBe('zum_platzhalter')

    await dialog.getByRole('button', { name: 'Löschen', exact: true }).click()
    const fehler = dialog.getByRole('alert')
    await expect(fehler).toContainText('Person ist mit anderen verbunden')
    await expect(fehler).toContainText('Zum Platzhalter machen')
    // Der Dialog bleibt, und er tut nichts anderes als bestätigt: weder gelöscht noch zum Platzhalter gemacht.
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('Quirin Konflikt und alle Angaben zu ihr werden gelöscht.')
    expect(await detail(solo)).toEqual(vorher)
    expect(vorher.kopf.ist_platzhalter).toBe(false)
    expect(vorher.namen.length).toBeGreaterThan(0)

    await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(await detail(solo)).toEqual(vorher)
  })
})
