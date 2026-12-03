import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import { kombinationImDomSetzen, VIER_KOMBINATIONEN } from '../../skripte/bilder-hilfen'
import { fensterbreite, fensterbreiteAufheben } from './fixtures/fensterbreite'

/**
 * AP-1.25 (57_Phase0_Arbeitspakete.md „AP-1.25 — Bildvergleichs-Gate"), geschützter Prüfpfad
 * (ADR-025) für die Referenzbilder unter `test/golden/bilder/`: „ohne dieses Gate kann ein
 * späteres Paket einen fertigen Bildschirm still verändern, und niemand sieht es, bis jemand
 * hinschaut". Deckt die fünf im Auftrag genannten Motive ab: Zustandsbibliothek (hell/dunkel ×
 * beide Dichten), Startansicht, Liste, Profil, Importansichten (je hell/dunkel — die
 * „sinnvolle Standardkombination", AP-1.25).
 *
 * **Nur macOS vergleicht pixelgenau** (ADR-012): Schriftrasterung unter Windows unterscheidet
 * sich, ein Vergleich dort wäre nichtdeterministisch rot und würde nach `CLAUDE.md` §13
 * „wegoptimiert". Der bestehende Windows-Screenshot (`skripte/screenshot-hauptfenster.mjs`,
 * `.github/workflows/ci.yml` Job „pruefen") bleibt unverändert ein reines Artefakt, ohne
 * Vergleich — bewusste MVP-/CI-Kosten-Entscheidung, s. `docs/80_Offene_Fragen.md` §22.
 *
 * **Nur der CI-macOS-Referenzrunner vergleicht pixelgenau, dev nicht** (PR #71, Nachzug):
 * selbst mit den deterministischen Rendering-Flags unten bleibt zwischen einem lokal (dev-)
 * erzeugten Screenshot und einem CI-erzeugten Screenshot eine Restrasterung von ~1–3 % — bei
 * `threshold: 0` (playwright.config.ts, nötig um einen Ein-Token-Regress zu fangen) reicht das,
 * um jeden dev-Lauf gegen eine CI-Baseline nichtdeterministisch rot zu machen. Die Baselines
 * unter `test/golden/bilder/` sind darum als **CI-Referenzrunner-erzeugt** deklariert
 * (`docs/80_Offene_Fragen.md` §22), und der Vergleich selbst läuft nur dort:
 * `test.skip(process.platform !== 'darwin' || !(process.env.CI || process.env.BILDER_ERNEUERN), …)`
 * überspringt lokal (weder `CI` noch `BILDER_ERNEUERN` gesetzt), lässt aber `pnpm bilder:erneuern`
 * (setzt `BILDER_ERNEUERN=1`) und jeden echten CI-Lauf (setzt `CI=true`) durch — auf macOS.
 *
 * **Determinismus:** feste Fenster-Inhaltsgröße (`setContentSize`, unabhängig von der
 * persistierten Fenstergeometrie aus `geometrie-speicher.ts`), `animations: 'disabled'`,
 * `caret: 'hide'`, `scrollTo(0, 0)` vor jeder Aufnahme (über `kombinationImDomSetzen`, dieselbe
 * Funktion wie `skripte/bilder.ts`/`zustandsbibliothek.spec.ts`). Die Zustandsbibliothek ist mit
 * allen Beispielabschnitten deutlich höher als Chromiums 16384-px-Bitmaplimit — deshalb **kein**
 * `fullPage: true`, sondern ein Viewport-Ausschnitt vom zurückgesetzten Seitenanfang (identische
 * Begründung wie in `skripte/bilder.ts`).
 *
 * **Zwei unabhängige Electron-Instanzen (PR #71, Nachzug):** Die zustandsfreien Motive (Start,
 * Zustandsbibliothek, Projekt anlegen, Importbericht-Trockenlauf) laufen in einer gemeinsamen
 * Instanz — sie berühren keine importierten Daten. Liste und Profil brauchen dagegen einen
 * ECHTEN, geladenen Import (Erna/Walter Wruck sichtbar) und liefen bisher in derselben Instanz,
 * NACH dem Trockenlauf-Motiv (Sondierung, `src/main/import/trockenlauf.ts`, endet mit
 * `ROLLBACK`). Beobachtet auf CI (PR #71): dieser geteilte Ablauf lud die Daten dort gelegentlich
 * nicht zuverlässig (Walter Wruck nicht gefunden), obwohl `ablauf-01-import-und-liste.spec.ts` im
 * selben CI-Lauf mit ihrer eigenen, frischen Instanz zuverlässig grün importiert. Liste/Profil
 * bekommen darum jetzt genau deren bewährte Sequenz: eine eigene, frische Electron-Instanz mit
 * eigenem Projekt, echter Import über den rohen Kanal `befehl:import.ausfuehren` (kein
 * UI-Assistent nötig, da hier nicht der Assistent selbst das Motiv ist) und
 * `expect(...).toBeVisible()`-Wartungen statt fester Pausen — Reliabilität vor Geschwindigkeit,
 * eine zusätzliche Instanz ist deren Preis.
 */
const HAUPTPROZESS_EINSTIEG = join(__dirname, '../../out/main/index.js')
const FIXTURE_ERNA_WALTER = join(__dirname, '../../fixtures/import/v1/gueltig/eigenstaendig/import-erna-und-walter-wruck.json')

/** Feste Fenster-Inhaltsgröße — unabhängig von der plattformübergreifend persistierten
 * Fenstergeometrie (`geometrie-speicher.ts`), sonst wäre die Bildgröße vom letzten `pnpm dev`/
 * `pnpm build`-Lauf auf dieser Maschine abhängig. Belegt (CI-Log, PR #71): dev-Fenster 1280×857,
 * CI-Fenster 1024×643 — beides Reste der persistierten Geometrie, nicht dieses Tests. 1000×600 ist
 * bewusst **kleiner** als beide beobachteten Größen, also reines Verkleinern statt eines
 * Bildschirm-Clampings (kein CI-Runner mit weniger als 1000×600 sichtbarer Fläche beobachtet).
 * Nur `setContentSize` zu rufen reicht NICHT — der Aufruf kehrt zurück, bevor der Renderer die
 * neue Größe tatsächlich übernommen hat; deshalb wird unten zusätzlich auf `window.innerWidth`
 * gewartet, bevor irgendetwas aufgenommen wird. */
const FENSTER_BREITE = 1000
const FENSTER_HOEHE = 600

const AUFNAHME_OPTIONEN = { animations: 'disabled', caret: 'hide' } as const

/**
 * Chromium-Startflags NUR für dieses Gate (eigener `electron.launch`-Aufruf je Instanz unten —
 * jede e2e-Spec-Datei startet ihre eigene Electron-Instanz, keine gemeinsame Launch-Hilfsfunktion
 * betroffen). Ohne diese Flags unterschieden sich auf CI (PR #71) 94–99 % der Pixel zwischen
 * dev-Lauf und CI-Lauf, trotz gepinnter 1000×600-Fenstergröße — eine klassische
 * Farbmanagement-/Subpixel-Differenz, die `threshold: 0` nie tolerieren würde:
 * - `--force-color-profile=srgb`: entfernt die Display-Farbprofil-Differenz (wahrscheinliche
 *   Hauptursache der ~99 %).
 * - `--disable-lcd-text` / `--font-render-hinting=none`: entfernt Subpixel-Text-Rasterisierung,
 *   die je nach Font-Backend der Maschine leicht abweicht.
 * - `--hide-scrollbars`: entfernt die (plattformabhängige) Scrollbalken-Darstellung aus der Aufnahme.
 * Reine Chromium-Kommandozeilenschalter, von Electron direkt durchgereicht — kein `src/main`-Code
 * nötig, um sie zu setzen.
 */
const DETERMINISTISCHES_RENDERING_FLAGS = ['--force-color-profile=srgb', '--disable-lcd-text', '--font-render-hinting=none', '--hide-scrollbars']

/** Setzt Thema/Dichte, scrollt zurück an den Seitenanfang, nimmt die Aufnahme. `clip` schneidet
 * bei Bedarf einen nichtdeterministischen Teilbereich heraus (s. Startansicht unten). Nimmt
 * `fenster` als Parameter statt eines Modul-weiten Zustands, damit beide Electron-Instanzen
 * (s. Kopfkommentar) dieselbe Aufnahmefunktion teilen. */
async function aufnahme(
  fenster: Awaited<ReturnType<Awaited<ReturnType<typeof electron.launch>>['firstWindow']>>,
  name: string,
  theme: 'hell' | 'dunkel',
  dichte: 'standard' | 'kompakt' = 'standard',
  clip?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  maske?: readonly ReturnType<typeof fenster.locator>[] | (() => Promise<readonly ReturnType<typeof fenster.locator>[]>),
): Promise<void> {
  await fenster.evaluate(kombinationImDomSetzen, { theme, dichte })
  // Eine Maske als Funktion wird erst NACH Thema/Dichte ausgewertet (die Dichte verschiebt das Layout).
  const masken = typeof maske === 'function' ? await maske() : maske
  // Maus auf eine neutrale, nicht-interaktive Position bewegen: Chromium blendet die
  // Spin-Buttons nativer `type="number"`-Felder nur bei Hover ein. Ohne diese Zeile hängt die
  // Aufnahme von der zufälligen Maus-Ruheposition nach vorherigen Interaktionen ab (z. B. nach
  // einem Klick, dessen Position sich mit dem Layout verschiebt) — sichtbar geworden an den
  // Filterfeldern „Geburtsjahr zwischen" der Liste.
  await fenster.mouse.move(0, 0)
  await expect(fenster).toHaveScreenshot(`${name}.png`, {
    ...AUFNAHME_OPTIONEN,
    ...(clip === undefined ? {} : { clip }),
    ...(masken === undefined ? {} : { mask: [...masken] }),
  })
}

/** `setContentSize` kehrt zurück, bevor der Renderer die neue Größe übernommen hat — ohne diese
 * Wartung entstünden die Aufnahmen weiter in der vorherigen (persistierten) Größe. Von beiden
 * Instanzen genutzt (s. Kopfkommentar), deshalb als gemeinsame Funktion statt Duplikat. */
async function fensterAufFesteGroesseSetzen(
  app: Awaited<ReturnType<typeof electron.launch>>,
  fenster: Awaited<ReturnType<Awaited<ReturnType<typeof electron.launch>>['firstWindow']>>,
  breite: number = FENSTER_BREITE,
  hoehe: number = FENSTER_HOEHE,
): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, groesse) => {
      for (const fensterHandle of BrowserWindow.getAllWindows()) {
        fensterHandle.setContentSize(groesse.breite, groesse.hoehe)
      }
    },
    { breite, hoehe },
  )

  await fenster.waitForFunction(
    (groesse) => window.innerWidth === groesse.breite && window.innerHeight === groesse.hoehe,
    { breite, hoehe },
  )
}

/** AP-1.30 PR 8: breite Ansicht für die rechte Spalte „Zustand" (sichtbar erst ab 1100 px). Alle
 * übrigen Motive bleiben bei 1000×600 — dort ist die Spalte ausgeblendet, ihre Bilder unverändert. */
const FENSTER_BREITE_SPALTE = 1280
const FENSTER_HOEHE_SPALTE = 800

type Fenster = Awaited<ReturnType<Awaited<ReturnType<typeof electron.launch>>['firstWindow']>>
/** Die Emulation der Ansichtsgröße steht in `fixtures/fensterbreite.ts` (gemeinsam mit den Ablauf-Specs, docs/80
 * §33 V-130-15-e2e-breite). Das echte Fenster bleibt die ganze Zeit bei 1000×600 — `ansichtsEmulationBeenden`
 * hebt die Emulation auf und weist die 1000×600 wieder nach, damit Folgemotive unberührt bleiben. */
async function ansichtsEmulationBeenden(app: Awaited<ReturnType<typeof electron.launch>>, fenster: Fenster): Promise<void> {
  await fensterbreiteAufheben(fenster)
  // Auch wenn der Hook vorher gescheitert ist: feste Größe erneut setzen und nachweisen.
  await fensterAufFesteGroesseSetzen(app, fenster)
}


type Editor = ReturnType<Fenster['getByRole']>

/** Maskiert nur, was im sichtbaren Inhaltsbereich des Editors liegt (docs/80 §33 V-130-15-bildanker): Playwright legt
 * die Maske auf die Bounding-Box, auch wenn der Inhaltsbereich das Element abschneidet — im schmalen Fenster hätte
 * eine Maske sonst sichtbar über der Leiste „offene Punkte" gelegen. Ragt ein Element nur teilweise hinein, scheitert
 * die Aufnahme laut (halb sichtbarer Text wäre nichtdeterministisch). Geprüft wird nur der senkrechte Bereich — scrollt die rechte
 * Spalte künftig eigenständig, muss das Motiv nachgezogen werden. */
function maskenImKoerper(editor: Editor, selektoren: readonly string[]): () => Promise<readonly ReturnType<Editor['locator']>[]> {
  return async () => {
    const koerper = await editor.locator('.wz-person-bearbeiten__koerper').boundingBox()
    if (koerper === null) throw new Error('Inhaltsbereich des Editors nicht sichtbar')
    const unten = koerper.y + koerper.height
    const treffer: ReturnType<Editor['locator']>[] = []
    for (const selektor of selektoren) {
      for (const knoten of await editor.locator(selektor).all()) {
        const box = await knoten.boundingBox()
        if (box === null) continue
        if (box.y >= unten || box.y + box.height <= koerper.y) continue // ganz außerhalb: abgeschnitten, nichts zu maskieren
        if (box.y < koerper.y - 0.5 || box.y + box.height > unten + 0.5) throw new Error(`Maskenziel ${selektor} ragt in die Leiste/den Rand`)
        treffer.push(knoten)
      }
    }
    return treffer
  }
}

/** Scrollt den Inhaltsbereich ans untere Ende (unabhängig von Klick-Scrolls) bzw. an den Anfang. */
async function koerperScrollen(editor: Editor, unten: boolean): Promise<void> {
  await editor.locator('.wz-person-bearbeiten__koerper').evaluate((knoten, ans) => {
    knoten.scrollTop = ans ? knoten.scrollHeight : 0
  }, unten)
}

/** Schmales Layout knapp unter der Grenze (V-130-15-umbruch). */
const FENSTER_BREITE_SCHMAL = 1099
const FENSTER_HOEHE_SCHMAL = 600

test.describe('Bildvergleich — Referenzmotive (AP-1.25)', () => {
  test.skip(process.platform !== 'darwin', 'nur macOS vergleicht pixelgenau (ADR-012)')
  test.skip(
    !(process.env['CI'] !== undefined || process.env['BILDER_ERNEUERN'] !== undefined),
    'Bildvergleich läuft nur auf dem CI-macOS-Referenzrunner (Rasterung dev↔CI nicht bitgleich, ADR-012)',
  )

  const einstiegFehlt = !existsSync(HAUPTPROZESS_EINSTIEG)
  // Analog den übrigen ablauf-*-Specs: in der CI baut `test:e2e` selbst (`electron-vite build`) —
  // ein fehlender Einstieg wäre dort ein stillschweigend übersprungenes Gate (ADR-025).
  if (einstiegFehlt && process.env['CI'] !== undefined) {
    throw new Error(
      'out/main/index.js fehlt im CI-Lauf — das E2E-Gate würde stillschweigend überspringen. ' +
        '`test:e2e` muss zuvor bauen (electron-vite build).',
    )
  }
  test.skip(einstiegFehlt, 'out/main/index.js fehlt — lokal `pnpm test:e2e` (baut selbst) oder vorher `pnpm build`.')

  test.describe('Zustandsfreie Motive — Start, Zustandsbibliothek, Projekt anlegen, Importbericht', () => {
    let app: Awaited<ReturnType<typeof electron.launch>>
    let fenster: Awaited<ReturnType<typeof app.firstWindow>>
    let elternordner: string

    test.beforeAll(async () => {
      elternordner = mkdtempSync(join(tmpdir(), 'wurzelwerk-e2e-bildvergleich-'))
      app = await electron.launch({ args: [HAUPTPROZESS_EINSTIEG, ...DETERMINISTISCHES_RENDERING_FLAGS] })
      fenster = await app.firstWindow()
      await fenster.waitForLoadState('load')

      // Feste Inhaltsgröße setzen, bevor irgendetwas aufgenommen wird (bleibt für die gesamte
      // Sitzung unverändert — kein weiterer OS-Fenstereingriff in diesem Test).
      await fensterAufFesteGroesseSetzen(app, fenster)
    })

    test.afterAll(async () => {
      await app.close()
      rmSync(elternordner, { recursive: true, force: true })
    })

    /** Stubbt den nativen Öffnen-Dialog im Hauptprozess (wie `ablauf-import-trockenlauf.spec.ts`). */
    async function dialogLiefert(pfad: string): Promise<void> {
      await app.evaluate(({ dialog }, gewaehlt) => {
        dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [gewaehlt] })) as typeof dialog.showOpenDialog
      }, pfad)
    }

    test.describe('Startansicht', () => {
      // Der Abschnitt „Zuletzt geöffnet" (`start-ansicht.tsx`) liest `abfrage:projekt.zuletzt" aus
      // einem echten, plattformweiten `electron-store` (kein Test-Fixture, keine isolierte
      // `userData`) — jeder frühere lokale Testlauf UND jeder andere e2e-Spec in derselben CI-Sitzung
      // (`ablauf-01`/`ablauf-02`/`ablauf-import-trockenlauf` legen je ein eigenes Projekt an) trägt
      // dort einen weiteren Eintrag mit einem zufälligen `mkdtemp`-Pfad ein. Nicht über eine feste
      // Fixture stillstellbar, ohne `src/` anzufassen (kein Kanal/keine Umgebungsvariable für eine
      // isolierte `userData` in Tests) — s. docs/80_Offene_Fragen.md §22. Der Ausweg bleibt
      // GANZ innerhalb dieses Tests: ein `clip` auf den oberen, vollständig statischen Teil der
      // Ansicht (Titel + „Neues Projekt" + „Projekt öffnen"), exakt bis zur Überschrift „Zuletzt
      // geöffnet" — deren eigene Y-Position hängt nur von den FESTEN Abschnitten darüber ab, nicht
      // von der (wechselnden) Listenlänge darunter. Zwei Einzeltests (hell/dunkel) teilen sich den
      // einmal berechneten `clip` über `beforeAll` — je genau eine Aufnahme pro Test (PR #71,
      // Nachzug: Playwright bricht bei einer fehlgeschlagenen `toHaveScreenshot` ab, ein Test mit
      // mehreren Aufnahmen verliert damit alle weiteren).
      let clip: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

      test.beforeAll(async () => {
        // Absolute y-Position ist wegen der vertikalen Zentrierung der Startspalte
        // (`margin: auto` in `start-ansicht.css`, bewusst für den Scroll-Bug-Fix aus AP-1.26)
        // nichtdeterministisch — sie hängt von der Gesamt-Inhaltshöhe ab, und die schwankt mit
        // der Zahl der „Zuletzt geöffnet"-Einträge im echten, testübergreifend geteilten
        // electron-store (s. Kommentar oben, §22). Der Abstand zwischen Titel „Wurzelwerk" (H1)
        // und der Überschrift „Zuletzt geöffnet" (H2) ist dagegen KONSTANT: die Einträge liegen
        // unter der H2, nicht dazwischen, und der statische Block Titel→Tagline→Namensfeld→
        // Buttons dazwischen ändert sich nicht. Der Clip wird darum relativ zum Titel verankert.
        const titelUeberschrift = fenster.getByRole('heading', { name: 'Wurzelwerk', level: 1 })
        const titelBox = await titelUeberschrift.boundingBox()
        if (titelBox === null) {
          throw new Error('Überschrift „Wurzelwerk" nicht gefunden — Startansicht-Struktur hat sich geändert.')
        }
        const zuletztUeberschrift = fenster.getByRole('heading', { name: 'Zuletzt geöffnet', level: 2 })
        const box = await zuletztUeberschrift.boundingBox()
        if (box === null) {
          throw new Error('Überschrift „Zuletzt geöffnet" nicht gefunden — Startansicht-Struktur hat sich geändert.')
        }
        clip = {
          x: 0,
          y: Math.floor(titelBox.y),
          width: FENSTER_BREITE,
          height: Math.floor(box.y - titelBox.y),
        }
      })

      // Order-Unabhängigkeit (PR #71, Nachzug): jeder Einzeltest weist die statische Überschrift,
      // auf der `clip` beruht, selbst nach — unabhängig davon, ob das jeweilige Geschwister zuvor
      // gelaufen ist oder fehlgeschlagen ist. `aufnahme()` setzt Theme/Dichte ohnehin selbst.
      test('startansicht-hell', async () => {
        await expect(fenster.getByRole('heading', { name: 'Zuletzt geöffnet', level: 2 })).toBeVisible()
        await aufnahme(fenster, 'startansicht-hell', 'hell', 'standard', clip)
      })

      test('startansicht-dunkel', async () => {
        await expect(fenster.getByRole('heading', { name: 'Zuletzt geöffnet', level: 2 })).toBeVisible()
        await aufnahme(fenster, 'startansicht-dunkel', 'dunkel', 'standard', clip)
      })
    })

    test.describe('Zustandsbibliothek — vier Kombinationen', () => {
      // Je ein Einzeltest pro Kombination (PR #71, Nachzug) statt einer Schleife in einem
      // gemeinsamen Test — Öffnen/Schließen der Bibliothek bleiben gemeinsames `beforeAll`/`afterAll`,
      // damit weiterhin nur EIN `evaluate`/Klick-Paar je Instanz nötig ist.
      test.beforeAll(async () => {
        await app.evaluate(({ BrowserWindow }) => {
          for (const fensterHandle of BrowserWindow.getAllWindows()) {
            fensterHandle.webContents.send('ereignis:zustandsbibliothekOeffnen', null)
          }
        })
        await fenster.locator('[data-testid="wz-zustandsbibliothek"]').waitFor({ state: 'visible' })
      })

      test.afterAll(async () => {
        // Die Bibliothek zeigt auch eine Beispiel-Beleg-Schublade mit eigenem „Schließen"-Knopf —
        // gezielt der Kopfzeilen-Knopf (`role="banner"`) schließt die ganze Ansicht.
        await fenster.getByRole('banner').getByRole('button', { name: 'Schließen', exact: true }).click()
        await fenster.locator('[data-testid="wz-zustandsbibliothek"]').waitFor({ state: 'detached' })
      })

      for (const kombination of VIER_KOMBINATIONEN) {
        test(`zustandsbibliothek-${kombination.theme}-${kombination.dichte}`, async () => {
          // Order-Unabhängigkeit (PR #71, Nachzug): weist die geöffnete Bibliothek selbst nach,
          // statt sich blind auf die (einmalige) `beforeAll` und ein zuvor erfolgreiches
          // Geschwister zu verlassen. `aufnahme()` setzt Theme/Dichte für diesen Test ohnehin selbst.
          await expect(fenster.locator('[data-testid="wz-zustandsbibliothek"]')).toBeVisible()
          await aufnahme(fenster, `zustandsbibliothek-${kombination.theme}-${kombination.dichte}`, kombination.theme, kombination.dichte)
        })
      }
    })

    test('Projekt anlegen', async () => {
      // „Neues Projekt" wählt den übergeordneten Ordner seit AP-1.26 über den Systemdialog
      // (`src/main/dialoge.ts`), nicht mehr über ein Pfadtextfeld — derselbe Stub wie oben
      // (Importansicht), hier für den Elternordner-Dialog wiederverwendet.
      await dialogLiefert(elternordner)
      await fenster.getByPlaceholder('Projektname').fill('Bildvergleichstest')
      await fenster.getByRole('button', { name: 'Neues Projekt anlegen' }).click()
      await expect(fenster.getByRole('table')).toBeVisible()
    })

    test.describe('Importansicht — Bericht (Trockenlauf)', () => {
      // Aufbau (Dialog-Stub, Klicks bis zum Bericht) einmalig im `beforeAll` — je ein Einzeltest
      // pro Theme nimmt anschließend genau eine Aufnahme vom bereits stehenden Bericht (PR #71,
      // Nachzug).
      test.beforeAll(async () => {
        // Nur der Bericht wird hier aufgenommen — kein echter Import mehr in dieser Instanz (s.
        // Kopfkommentar): Liste/Profil brauchen den echten, geladenen Import und laufen in einer
        // eigenen, isolierten Instanz weiter unten, damit dieses Trockenlauf-Motiv (Sondierung mit
        // `ROLLBACK`) den dortigen echten Import nicht mehr stören kann (PR #71).
        //
        // `test.setTimeout(...)` (PR #71, Nachzug): beobachtet auf CI ein
        // `"beforeAll" hook timeout of 30000ms exceeded` — der Standard-Hook-Timeout (30 s, aus
        // `test.timeout`, da `playwright.config.ts` keinen eigenen setzt) reicht auf dem
        // langsameren CI-Runner nicht für Dialog-Stub + drei Klicks + Bericht-Rendering. Erhöht
        // NUR den Timeout dieses einen Hooks (Playwright-API, s. `test.d.ts` „Changing timeout for
        // a beforeAll or afterAll hook"), nicht den globalen Test-Timeout.
        test.setTimeout(90_000)
        await dialogLiefert(FIXTURE_ERNA_WALTER)
        await fenster.getByRole('button', { name: 'Importieren …' }).click()
        await fenster.getByRole('button', { name: 'Datei wählen …' }).click()
        await expect(fenster.getByText(FIXTURE_ERNA_WALTER)).toBeVisible()
        await fenster.getByRole('button', { name: 'Prüfen' }).click()
        await expect(fenster.getByRole('heading', { name: 'Zusammenfassung' })).toBeVisible()
      })

      // Order-Unabhängigkeit (PR #71, Nachzug): jeder Einzeltest weist den bereits stehenden
      // Bericht selbst nach, unabhängig vom Ausgang seines Geschwisters. `aufnahme()` setzt
      // Theme/Dichte für diesen Test ohnehin selbst.
      test('importansicht-hell', async () => {
        await expect(fenster.getByRole('heading', { name: 'Zusammenfassung' })).toBeVisible()
        await aufnahme(fenster, 'importansicht-hell', 'hell')
      })

      test('importansicht-dunkel', async () => {
        await expect(fenster.getByRole('heading', { name: 'Zusammenfassung' })).toBeVisible()
        await aufnahme(fenster, 'importansicht-dunkel', 'dunkel')
      })
    })
  })

  test.describe('Liste und Profil — isolierte Instanz mit echtem Import', () => {
    let app: Awaited<ReturnType<typeof electron.launch>>
    let fenster: Awaited<ReturnType<typeof app.firstWindow>>
    let elternordner: string

    test.beforeAll(async () => {
      // `test.setTimeout(...)` (PR #71, Nachzug): diese datentragende Gruppe startet eine eigene
      // Electron-Instanz, legt ein Projekt an UND führt einen echten Import aus — auf dem
      // langsameren CI-Runner zusammen deutlich näher am 30-s-Standard-Hook-Timeout als lokal.
      // Gleiche Begründung wie beim Importansicht-Hook oben, hier zusätzlich mit dem
      // Instanzstart selbst.
      test.setTimeout(90_000)
      elternordner = mkdtempSync(join(tmpdir(), 'wurzelwerk-e2e-bildvergleich-liste-'))
      app = await electron.launch({ args: [HAUPTPROZESS_EINSTIEG, ...DETERMINISTISCHES_RENDERING_FLAGS] })
      fenster = await app.firstWindow()
      await fenster.waitForLoadState('load')
      await fensterAufFesteGroesseSetzen(app, fenster)

      // Eigenes, frisches Projekt — wie `ablauf-01-import-und-liste.spec.ts`, echte Oberfläche für
      // Anlegen/Navigation. „Neues Projekt" wählt den übergeordneten Ordner seit AP-1.26 über den
      // Systemdialog (`src/main/dialoge.ts`), nicht mehr über ein Pfadtextfeld — eigene
      // Electron-Instanz, darum ein eigener, lokaler Stub statt des `dialogLiefert()` oben.
      await app.evaluate(({ dialog }, gewaehlt) => {
        dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [gewaehlt] })) as typeof dialog.showOpenDialog
      }, elternordner)
      await fenster.getByPlaceholder('Projektname').fill('Bildvergleichstest Liste')
      await fenster.getByRole('button', { name: 'Neues Projekt anlegen' }).click()
      await expect(fenster.getByRole('table')).toBeVisible()

      // Echter Import über den rohen Kanal, exakt die auf CI bewährte Sequenz aus
      // `ablauf-01-import-und-liste.spec.ts` (s. Kopfkommentar) — kein UI-Assistent nötig, da hier
      // nicht der Assistent selbst das Motiv ist, sondern Liste/Profil mit geladenen Daten.
      const importErgebnis = await fenster.evaluate(
        async (pfad) => window.wurzelwerk.aufrufen('befehl:import.ausfuehren', { pfad }),
        FIXTURE_ERNA_WALTER,
      )
      expect(importErgebnis).toMatchObject({
        ok: true,
        daten: { zusammenfassung: { fehlerAnzahl: 0 }, importGesperrt: false },
      })

      // `ereignis:datenGeaendert` (ausgelöst vom Import) invalidiert den Query-Cache — die Liste
      // lädt die neu importierten Personen von selbst.
      await expect(fenster.getByText('Erna Wruck')).toBeVisible()
      await expect(fenster.getByText('Walter Wruck')).toBeVisible()
    })

    test.afterAll(async () => {
      await app.close()
      rmSync(elternordner, { recursive: true, force: true })
    })

    // Order-Unabhängigkeit (PR #71, Nachzug): jeder Einzeltest weist die geladenen Daten selbst
    // nach, unabhängig vom Ausgang seines Geschwisters. `aufnahme()` setzt Theme/Dichte für
    // diesen Test ohnehin selbst.
    test('liste-hell', async () => {
      await expect(fenster.getByText('Walter Wruck')).toBeVisible()
      await aufnahme(fenster, 'liste-hell', 'hell')
    })

    test('liste-dunkel', async () => {
      await expect(fenster.getByText('Walter Wruck')).toBeVisible()
      await aufnahme(fenster, 'liste-dunkel', 'dunkel')
    })

    test.describe('Profil', () => {
      // Walter Wruck (bereits importiert, s. „Liste" oben) statt August Wruck
      // (`beispiel-2-widersprueche.json`, wie in `ablauf-02-profil.spec.ts`): Augusts
      // „Grunddaten"-Geburtsort trägt in der Aussage nur `wert_ref_id` (Verweis auf die `ort`-Zeile),
      // keinen `wert_text` — `aussageWertAnzeige()` (`src/main/abfragen/person-detail.ts`) fällt dann
      // auf die rohe UUID zurück, sichtbar im Profil. Eine echte, vorbestehende Anzeige-Lücke,
      // unabhängig von AP-1.25, aber sichtbar als **nichtdeterministischer Inhalt** (UUID v7, ändert
      // sich mit jedem Import) — nicht über eine Fixture stillstellbar, ohne `src/` anzufassen
      // (`docs/80_Offene_Fragen.md` §22). Walters explizit importierte Aussage (`beruf: Bergmann`)
      // trägt `wert_text` und ist frei davon — daneben erzeugt `schreiben.ts` aus Walters
      // „tod"-Ereignis (1 Beleg) ZUSÄTZLICH eine synthetische `todesdatum`-Aussage mit derselben
      // Belegzahl (AP-1.17c1-Nachbesserung): zwei Grunddaten-Felder mit je `belegzahl: 1` tragen
      // damit denselben generischen Knopftext „1 Belege" (`beleg_abzeichen_beschriftung`,
      // `profil.json`) — ein Locator allein auf diesen Text matcht darum zwei Knöpfe. Öffnen/
      // Schließen des Profils bleiben gemeinsames `beforeAll`/`afterAll` (PR #71, Nachzug) — je ein
      // Einzeltest pro Theme nimmt anschließend genau eine Aufnahme vom bereits offenen Profil.
      let profil: ReturnType<typeof fenster.getByRole>

      test.beforeAll(async () => {
        // Gleiche Begründung wie die beiden Hooks oben (CI-Runner langsamer als lokal) — auch
        // dieser Hook gehört zur datentragenden Gruppe.
        test.setTimeout(60_000)
        const walterZeile = fenster.locator('[role="row"]:has-text("Walter Wruck")')
        await walterZeile.click()
        profil = fenster.getByRole('dialog', { name: 'Profil', exact: true })
        await expect(profil).toBeVisible()
        await expect(profil.getByRole('heading', { name: 'Walter Wruck', level: 1 })).toBeVisible()
        // Der „Bearbeiten"-Umschalter in der Kopfzeile erscheint erst, sobald die Profildaten
        // geladen sind (`abfrage.isSuccess`, `profil-ansicht.tsx`). Ohne diesen Wait konnte die
        // Aufnahme entstehen, bevor der Knopf gemalt war — ein nichtdeterministisches Golden.
        await expect(profil.getByRole('button', { name: 'Bearbeiten', exact: true })).toBeVisible()
      })

      test.afterAll(async () => {
        await profil.getByRole('button', { name: 'Schließen', exact: true }).click()
      })

      // Order-Unabhängigkeit (PR #71, Nachzug): jeder Einzeltest weist das bereits offene Profil
      // selbst nach, unabhängig vom Ausgang seines Geschwisters. `aufnahme()` setzt Theme/Dichte
      // für diesen Test ohnehin selbst.
      test('profil-hell', async () => {
        await expect(profil.getByRole('heading', { name: 'Walter Wruck', level: 1 })).toBeVisible()
        await aufnahme(fenster, 'profil-hell', 'hell')
      })

      test('profil-dunkel', async () => {
        await expect(profil.getByRole('heading', { name: 'Walter Wruck', level: 1 })).toBeVisible()
        await aufnahme(fenster, 'profil-dunkel', 'dunkel')
      })

      // AP-1.29 PR-A: „Person bearbeiten" und „Orte" bekamen ihre ersten Referenzbilder.
      // AP-1.30 PR 7b (docs/80 §33 V-130-7-ansicht): der Editor ist eine EIGENE Ansicht mit acht
      // Reitern (`PersonBearbeitenAnsicht`, Dialog „Person bearbeiten"). Das Motiv
      // `person-bearbeiten-*` zeigt darum jetzt den Editor mit Reiter „Person" (bewusst erneuert);
      // neu sind die gefüllten Reiter Namen, Leben und Notizen sowie EIN leerer Reiter
      // (Verwaltung) als Beleg der Hülle — die übrigen leeren Reiter zeigen denselben Leerzustand
      // und prüften nichts Zusätzliches. „Orte" öffnet sich weiter aus dem Ereignis-Neu-Formular,
      // das jetzt im Reiter „Leben" steht (kein globaler Header-„Orte"-Eintrag, S-35/Phase 2/3).
      // `beforeAll`/`afterAll` öffnen den Editor EINMAL und kehren mit „Fertig" in die Lesesicht
      // zurück, damit die Geschwister-Blöcke („Quelle bearbeiten"/„Negativbefund-Abschnitt")
      // unverändert weiterlaufen.
      test.describe('Editor — Person bearbeiten, Reiter und Orte', () => {
        let editor: ReturnType<typeof fenster.getByRole>

        /** Wählt einen Reiter und weist ihn als aktiv nach (jeder Einzeltest selbst, Order-Unabhängigkeit). */
        async function reiterWaehlen(beschriftung: RegExp): Promise<void> {
          const reiter = editor.getByRole('tab', { name: beschriftung })
          await reiter.click()
          await expect(reiter).toHaveAttribute('aria-selected', 'true')
        }

        test.beforeAll(async () => {
          test.setTimeout(60_000)
          await profil.getByRole('button', { name: 'Bearbeiten', exact: true }).click()
          editor = fenster.getByRole('dialog', { name: 'Person bearbeiten', exact: true })
          await expect(editor.getByRole('heading', { name: 'Eckdaten', exact: true, level: 2 })).toBeVisible()
        })

        test.afterAll(async () => {
          await editor.getByRole('button', { name: 'Fertig', exact: true }).click()
          // Zurück in der Lesesicht — die feste Negativbefund-Formularüberschrift (nur dort gerendert,
          // `ProfilInhalt`) belegt den Rückweg, bevor die nächsten Geschwister-Blöcke starten.
          await expect(profil.getByRole('heading', { name: 'Negativbefunde', level: 2 })).toBeVisible()
        })

        test.describe('Person bearbeiten (Reiter Person) — vier Kombinationen', () => {
          for (const kombination of VIER_KOMBINATIONEN) {
            test(`person-bearbeiten-${kombination.theme}-${kombination.dichte}`, async () => {
              await reiterWaehlen(/^Person/)
              await expect(editor.getByRole('heading', { name: 'Eckdaten', exact: true, level: 2 })).toBeVisible()
              await aufnahme(fenster, `person-bearbeiten-${kombination.theme}-${kombination.dichte}`, kombination.theme, kombination.dichte)
            })
          }
        })

        test.describe('Reiter Namen — vier Kombinationen', () => {
          for (const kombination of VIER_KOMBINATIONEN) {
            test(`person-bearbeiten-namen-${kombination.theme}-${kombination.dichte}`, async () => {
              await reiterWaehlen(/^Namen/)
              // AP-1.30 PR 11c-1: Karten + Modal statt der flachen Maske (Überschrift „Namensformen").
              await expect(editor.getByRole('heading', { name: 'Namensformen', exact: true, level: 2 })).toBeVisible()
              await expect(editor.locator('article.wz-namensform-karte').first()).toBeVisible()
              await aufnahme(fenster, `person-bearbeiten-namen-${kombination.theme}-${kombination.dichte}`, kombination.theme, kombination.dichte)
            })
          }
        })

        test.describe('Reiter Leben — vier Kombinationen', () => {
          for (const kombination of VIER_KOMBINATIONEN) {
            test(`person-bearbeiten-leben-${kombination.theme}-${kombination.dichte}`, async () => {
              await reiterWaehlen(/^Leben/)
              // AP-1.30 PR 13c: Stationenliste statt flacher Ereignisliste (Überschrift „Lebensstationen“).
              await expect(editor.getByRole('heading', { name: 'Lebensstationen', exact: true, level: 2 })).toBeVisible()
              await aufnahme(fenster, `person-bearbeiten-leben-${kombination.theme}-${kombination.dichte}`, kombination.theme, kombination.dichte)
            })
          }
        })

        test.describe('Reiter Notizen — vier Kombinationen', () => {
          for (const kombination of VIER_KOMBINATIONEN) {
            test(`person-bearbeiten-notizen-${kombination.theme}-${kombination.dichte}`, async () => {
              await reiterWaehlen(/^Notizen/)
              await expect(editor.getByRole('textbox', { name: 'Notiz', exact: true })).toBeVisible()
              await aufnahme(fenster, `person-bearbeiten-notizen-${kombination.theme}-${kombination.dichte}`, kombination.theme, kombination.dichte)
            })
          }
        })

        // AP-1.30 PR 14b: eigener Leerzustand je Reiter (benennt, was der Zähler zählt); beide Reiter hatten bisher kein Motiv.
        test.describe('Reiter Belege & Medien (Leerzustand) — vier Kombinationen', () => {
          for (const kombination of VIER_KOMBINATIONEN) {
            test(`person-bearbeiten-belege-medien-${kombination.theme}-${kombination.dichte}`, async () => {
              await reiterWaehlen(/^Belege & Medien/)
              await expect(editor.getByRole('tabpanel')).toContainText('Belege und Medien folgen')
              await aufnahme(fenster, `person-bearbeiten-belege-medien-${kombination.theme}-${kombination.dichte}`, kombination.theme, kombination.dichte)
            })
          }
        })

        // AP-1.30 PR 14b: eigener Leerzustand je Reiter (benennt, was der Zähler zählt); beide Reiter hatten bisher kein Motiv.
        test.describe('Reiter Gesundheit (Leerzustand) — vier Kombinationen', () => {
          for (const kombination of VIER_KOMBINATIONEN) {
            test(`person-bearbeiten-gesundheit-${kombination.theme}-${kombination.dichte}`, async () => {
              await reiterWaehlen(/^Gesundheit/)
              await expect(editor.getByRole('tabpanel')).toContainText('Diagnosen und Risikofaktoren folgen')
              await aufnahme(fenster, `person-bearbeiten-gesundheit-${kombination.theme}-${kombination.dichte}`, kombination.theme, kombination.dichte)
            })
          }
        })

        // AP-1.30 PR 14f: der Reiter trägt jetzt Inhalt (Kennung, Herkunft, Verlauf, Zusammenführen gesperrt,
        // Person löschen) statt des Leerzustands — die vier Referenzbilder sind bewusst erneuert. Maskiert sind
        // die Herkunftszeile (trägt das Importdatum des Runners) und die Zeiten im Verlauf; alles andere ist fester
        // Inhalt.
        test.describe('Reiter Verwaltung (Kennung, Herkunft, Verlauf, Löschen) — vier Kombinationen', () => {
          for (const kombination of VIER_KOMBINATIONEN) {
            test(`person-bearbeiten-verwaltung-${kombination.theme}-${kombination.dichte}`, async () => {
              await reiterWaehlen(/^Verwaltung/)
              await expect(editor.getByRole('tabpanel').getByRole('button', { name: 'Person löschen', exact: true })).toBeVisible()
              await expect(editor.getByRole('tabpanel')).toContainText('Importiert aus')
              await aufnahme(fenster, `person-bearbeiten-verwaltung-${kombination.theme}-${kombination.dichte}`, kombination.theme, kombination.dichte, undefined, maskenImKoerper(editor, ['.wz-reiter-verwaltung__herkunft', '.wz-reiter-verwaltung__zeit']))
            })
          }
        })

        // AP-1.30 PR 14f (V-130-14-dialog): Bestätigungsdialog „Person löschen?" im Platzhalter-Fall (Walter hat
        // Beziehungen), Fokus auf „Abbrechen". NEU, nur Standarddichte. Der Hintergrund trägt dieselben Masken wie
        // das Motiv Verwaltung.
        test.describe('Dialog „Person löschen?" (Platzhalter-Fall) — hell und dunkel', () => {
          let dialog: ReturnType<typeof fenster.getByRole>

          test.beforeAll(async () => {
            await reiterWaehlen(/^Verwaltung/)
            await editor.getByRole('tabpanel').getByRole('button', { name: 'Person löschen', exact: true }).click()
            dialog = fenster.getByRole('dialog', { name: 'Person löschen?', exact: true })
            await expect(dialog.getByRole('button', { name: 'Abbrechen', exact: true })).toBeFocused()
          })

          test.afterAll(async () => {
            await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click()
            await expect(dialog).toHaveCount(0)
            // Kein Zurückscrollen mehr nötig (U-130-14f-scrollposition, PR 15b): der Reiterwechsel scrollt den
            // Inhaltsbereich selbst an den Anfang; das nächste Motiv verankert seine Lage ohnehin ausdrücklich.
          })

          for (const theme of ['hell', 'dunkel'] as const) {
            test(`person-bearbeiten-entfernen-dialog-${theme}`, async () => {
              await expect(dialog).toContainText('Zum Platzhalter machen')
              // Nur die Verlaufszeit ist maskiert. Die Herkunftszeile (trägt das Importdatum) bleibt unmaskiert: ihr
              // Datum liegt hinter dem Dialog, links davon steht nur der Dateiname — eine Maske läge sichtbar über
              // dem Dialog (hueter-Auflage #229).
              await aufnahme(fenster, `person-bearbeiten-entfernen-dialog-${theme}`, theme, 'standard', undefined, [
                editor.locator('.wz-reiter-verwaltung__zeit'),
              ])
            })
          }
        })

        // AP-1.30 PR 14f (hueter-Auflage #229): der untere Teil des Reiters — Zusammenführen (gesperrt, Hinweis
        // „Phase 4") und Entfernen (Gefahr-Knopf, Fallzeile) —, den das Motiv Verwaltung unterhalb der Falz nicht
        // zeigt. NEU, nur Standarddichte. Verankert am unteren Ende des Inhaltsbereichs (`scrollTop = scrollHeight`,
        // unabhängig von Klick-Scrolls), danach wieder am Anfang, damit die folgenden Motive unverändert bleiben.
        // Maskiert: die Zeiten im Verlauf und die Herkunftszeile, falls sie noch ins Bild ragen.
        test.describe('Reiter Verwaltung unten (Zusammenführen, Entfernen) — hell und dunkel', () => {
          test.beforeAll(async () => {
            await reiterWaehlen(/^Verwaltung/)
            await editor.locator('.wz-person-bearbeiten__koerper').evaluate((knoten) => {
              knoten.scrollTop = knoten.scrollHeight
            })
            const panel = editor.getByRole('tabpanel')
            await expect(panel.getByRole('button', { name: 'Zusammenführen', exact: true })).toBeInViewport()
            await expect(panel.getByRole('button', { name: 'Person löschen', exact: true })).toBeInViewport()
          })

          test.afterAll(async () => {
            await editor.locator('.wz-person-bearbeiten__koerper').evaluate((knoten) => {
              knoten.scrollTop = 0
            })
          })

          for (const theme of ['hell', 'dunkel'] as const) {
            test(`person-bearbeiten-verwaltung-unten-${theme}`, async () => {
              await expect(editor.getByRole('tabpanel')).toContainText('Phase 4')
              await aufnahme(fenster, `person-bearbeiten-verwaltung-unten-${theme}`, theme, 'standard', undefined, [
                editor.locator('.wz-reiter-verwaltung__herkunft'),
                editor.locator('.wz-reiter-verwaltung__zeit'),
              ])
            })
          }
        })

        // AP-1.30 PR 15b (V-130-15-overlay, Artboard 1d): Overlay „Zustand" im schmalen Fenster (1000 px), geöffnet
        // über den Knopf im Kopf, als Seitenschublade über dem Reiter Person. NEU, nur Standarddichte. Die
        // Verlaufszeiten („gerade eben"/„vor n Minuten") hängen an der Laufzeit des Runners und sind maskiert.
        test.describe('Overlay „Zustand" (1000 px) — hell und dunkel', () => {
          let overlay: ReturnType<typeof fenster.getByRole>

          test.beforeAll(async () => {
            await reiterWaehlen(/^Person/)
            await editor.getByRole('button', { name: 'Zustand', exact: true }).click()
            overlay = fenster.getByRole('dialog', { name: 'Zustand der Person', exact: true })
            await expect(overlay).toBeVisible()
            await expect(overlay.locator('[data-kernangabe]').first()).toBeVisible()
            await expect(overlay.locator('.wz-editor-rechte-spalte__verlauf-eintrag').first()).toBeAttached()
          })

          test.afterAll(async () => {
            await fenster.keyboard.press('Escape')
            await expect(overlay).toHaveCount(0)
          })

          for (const theme of ['hell', 'dunkel'] as const) {
            test(`person-bearbeiten-zustand-overlay-${theme}`, async () => {
              await aufnahme(fenster, `person-bearbeiten-zustand-overlay-${theme}`, theme, 'standard', undefined, [
                overlay.locator('.wz-editor-rechte-spalte__zeit'),
              ])
            })
          }
        })

        // AP-1.30 PR 8: rechte Spalte „Zustand" (Vollständigkeit, offene Punkte, Verlauf) bei 1280 px.
        // Walter: Kernangaben mit gemischten Zuständen, offene Punkte (Sterbeort, Eltern, Kind ohne
        // Partnerschaft mit Namen). Die Verlaufszeiten („gerade eben"/„vor n Minuten") hängen an der
        // Laufzeit des Runners und sind maskiert; alles andere ist fester Inhalt. Die 1280×800 sind
        // emuliert (`fensterbreite`, bildschirmunabhängig); danach gilt wieder 1000×600,
        // damit die folgenden Motive unverändert bleiben.
        test.describe('Rechte Spalte (1280 px) — vier Kombinationen', () => {
          test.beforeAll(async () => {
            await fensterbreite(fenster, FENSTER_BREITE_SPALTE, FENSTER_HOEHE_SPALTE)
          })

          test.afterAll(async () => {
            await ansichtsEmulationBeenden(app, fenster)
          })

          for (const kombination of VIER_KOMBINATIONEN) {
            test(`person-bearbeiten-spalte-${kombination.theme}-${kombination.dichte}`, async () => {
              await reiterWaehlen(/^Person/)
              const spalte = editor.getByRole('complementary', { name: 'Zustand der Person' })
              await expect(spalte).toBeVisible()
              await expect(spalte.locator('[data-kernangabe]').first()).toBeVisible()
              await expect(spalte.locator('.wz-editor-rechte-spalte__verlauf-eintrag').first()).toBeAttached()
              await aufnahme(fenster, `person-bearbeiten-spalte-${kombination.theme}-${kombination.dichte}`, kombination.theme, kombination.dichte, undefined, [
                spalte.locator('.wz-editor-rechte-spalte__zeit'),
              ])
            })
          }
        })

        // AP-1.30 PR 15e (V-130-15-bildsatz): breite Motive (1280 px, rechte Spalte sichtbar) der übrigen Reiter, hell/dunkel,
        // Standarddichte. Beziehungen und Leben (eigene Daten) stehen in ihren Blöcken unten. Die Spalte selbst ist durch
        // `person-bearbeiten-spalte-*` belegt; hier zählt, dass der Reiterinhalt NEBEN der Spalte steht.
        test.describe('Breite Reiter (1280 px) — hell und dunkel', () => {
          test.beforeAll(async () => {
            await fensterbreite(fenster, FENSTER_BREITE_SPALTE, FENSTER_HOEHE_SPALTE)
          })

          test.afterAll(async () => {
            await ansichtsEmulationBeenden(app, fenster)
          })

          const reiterMotive = [
            { name: 'namen', reiter: /^Namen/, ueberschrift: 'Namensformen' },
            { name: 'notizen', reiter: /^Notizen/, ueberschrift: undefined },
            { name: 'belege-medien', reiter: /^Belege & Medien/, ueberschrift: undefined },
            { name: 'gesundheit', reiter: /^Gesundheit/, ueberschrift: undefined },
            { name: 'verwaltung', reiter: /^Verwaltung/, ueberschrift: 'Verwaltung' },
          ] as const
          for (const motiv of reiterMotive) {
            for (const theme of ['hell', 'dunkel'] as const) {
              test(`person-bearbeiten-${motiv.name}-breit-${theme}-standard`, async () => {
                await reiterWaehlen(motiv.reiter)
                const spalte = editor.getByRole('complementary', { name: 'Zustand der Person' })
                await expect(spalte).toBeVisible()
                await expect(spalte.locator('.wz-editor-rechte-spalte__verlauf-eintrag').first()).toBeAttached()
                if (motiv.ueberschrift !== undefined) await expect(editor.getByRole('heading', { name: motiv.ueberschrift, exact: true, level: 2 })).toBeVisible()
                await koerperScrollen(editor, false)
                await aufnahme(fenster, `person-bearbeiten-${motiv.name}-breit-${theme}-standard`, theme, 'standard', undefined, maskenImKoerper(editor, [
                  '.wz-editor-rechte-spalte__zeit',
                  '.wz-reiter-verwaltung__herkunft',
                  '.wz-reiter-verwaltung__zeit',
                ]))
              })
            }
          }
        })

        // AP-1.30 PR 15e (V-130-15-bildsatz): schmales Layout knapp unter der Grenze (1099 px) — Knopf „Zustand" im Kopf,
        // Leiste „n offene Punkte · antippen zum Öffnen" über der Fußleiste, Reiterreihe (mit dem Überlauf-Knopf „›",
        // soweit die Breite ihn braucht). Reiter Person, Walter, hell/dunkel, Standarddichte.
        test.describe('Schmales Layout (1099 px) — hell und dunkel', () => {
          test.beforeAll(async () => {
            await fensterbreite(fenster, FENSTER_BREITE_SCHMAL, FENSTER_HOEHE_SCHMAL)
          })

          test.afterAll(async () => {
            await ansichtsEmulationBeenden(app, fenster)
          })

          for (const theme of ['hell', 'dunkel'] as const) {
            test(`person-bearbeiten-schmal-1099-${theme}-standard`, async () => {
              await reiterWaehlen(/^Person/)
              await expect(editor.getByRole('button', { name: 'Zustand', exact: true })).toBeVisible()
              await expect(editor.getByRole('button', { name: /antippen zum Öffnen$/ })).toBeVisible()
              await expect(editor.getByRole('complementary', { name: 'Zustand der Person' })).toBeHidden()
              await koerperScrollen(editor, false)
              await aufnahme(fenster, `person-bearbeiten-schmal-1099-${theme}-standard`, theme, 'standard', undefined, maskenImKoerper(editor, ['.wz-editor-rechte-spalte__zeit']))
            })
          }
        })

        // AP-1.30 PR 15e: Überlauf der Reiterreihe — bei 1099 px passen alle 8 Chips, der Knopf „Weitere Reiter“ („›“)
        // ist dort unsichtbar (V-130-15-weiter-knopf). 900 px belegt ihn im Bild, hell/dunkel, Standarddichte.
        test.describe('Reiterreihe mit Überlauf (900 px) — hell und dunkel', () => {
          test.beforeAll(async () => {
            await fensterbreite(fenster, 900, FENSTER_HOEHE_SCHMAL)
          })

          test.afterAll(async () => {
            await ansichtsEmulationBeenden(app, fenster)
          })

          for (const theme of ['hell', 'dunkel'] as const) {
            test(`person-bearbeiten-schmal-900-${theme}-standard`, async () => {
              await reiterWaehlen(/^Person/)
              await expect(editor.getByRole('button', { name: 'Weitere Reiter', exact: true })).toBeVisible()
              await koerperScrollen(editor, false)
              await aufnahme(fenster, `person-bearbeiten-schmal-900-${theme}-standard`, theme, 'standard', undefined, maskenImKoerper(editor, ['.wz-editor-rechte-spalte__zeit']))
            })
          }
        })

        // Kontextueller Einstieg (docs/80_Offene_Fragen.md), Muster `ablauf-06-ort-pflegen.spec.ts`
        // (bewährte Locators: `.wz-ortsfeld input`/`.wz-ortsfeld__zeile--neuAnlegen` statt einer
        // Rollen-Abfrage — das native `<input type="search">` bekäme sonst eine weniger stabile
        // `searchbox`-Rolle über zwei Bibliotheksversionen hinweg).
        test.describe('Orte — vier Kombinationen', () => {
          let ortSchublade: ReturnType<typeof fenster.getByRole>

          test.beforeAll(async () => {
            test.setTimeout(60_000)
            await reiterWaehlen(/^Leben/)
            const ereignisFelder = editor.locator('.wz-profil-bearbeiten-ereignisse__felder')
            await ereignisFelder.locator('.wz-ortsfeld input').fill('Bildvergleichsort')
            const ortNeuAnlegenZeile = editor.locator('.wz-ortsfeld__zeile--neuAnlegen')
            await expect(ortNeuAnlegenZeile).toBeVisible()
            await ortNeuAnlegenZeile.click()
            const ortBearbeitenLink = ereignisFelder.getByRole('button', { name: 'Ort bearbeiten', exact: true })
            await expect(ortBearbeitenLink).toBeVisible()
            await ortBearbeitenLink.click()
            ortSchublade = fenster.getByRole('dialog', { name: 'Ort bearbeiten', exact: true })
            await expect(ortSchublade).toBeVisible()
          })

          test.afterAll(async () => {
            await ortSchublade.getByRole('button', { name: 'Schließen', exact: true }).click()
            await expect(ortSchublade).toHaveCount(0)
          })

          for (const kombination of VIER_KOMBINATIONEN) {
            test(`orte-${kombination.theme}-${kombination.dichte}`, async () => {
              // Order-Unabhängigkeit (PR #71, Nachzug): weist die geöffnete Schublade selbst nach.
              await expect(ortSchublade).toBeVisible()
              // Scrollstand des Editorkörpers festlegen: der Klick auf „Ort bearbeiten" (Knopf am
              // unteren Rand, halb unter der Fußleiste) scrollt den Körper nicht reproduzierbar mit:
              // im alten Referenzbild aus #160 um einige Pixel, im Lauf 36194961731 um 23 px, lokal
              // (main wie PR 8) um 29 px — Playwrights Scroll-ins-Bild vor dem Klick, kein Bildinhalt. Referenzstand: 0.
              await editor.locator('.wz-person-bearbeiten__koerper').evaluate((koerper) => {
                koerper.scrollTop = 0
              })
              await aufnahme(fenster, `orte-${kombination.theme}-${kombination.dichte}`, kombination.theme, kombination.dichte)
            })
          }
        })
      })

      // AP-1.17 PR-C1 (docs/80_Offene_Fragen.md §29): Motiv für die Quelle/Zitat/Archiv-Pflege-
      // Ansicht, erreicht über den kontextuellen „Quelle bearbeiten"-Link am Belegapparat (Walters
      // einziger Beleg, `beruf: Bergmann`, ist eine MÜNDLICHE Quelle mit Informant/Gesprächsdatum/
      // Form/Unmittelbarkeit — zeigt darum den mündlich-Block gleich mit, statt eines zweiten,
      // eigens dafür importierten Motivs). Vier Kombinationen wie „Zustandsbibliothek" oben,
      // gemeinsames beforeAll/afterAll öffnet/schließt Beleg- UND Quelle-Schublade EINMAL.
      test.describe('Quelle bearbeiten — vier Kombinationen', () => {
        let belegSchublade: ReturnType<typeof fenster.getByRole>
        let quelleSchublade: ReturnType<typeof fenster.getByRole>

        test.beforeAll(async () => {
          test.setTimeout(60_000)
          // Nicht `profil.getByRole('button', { name: '1 Belege' })` allein: Walters synthetische
          // `todesdatum`-Aussage (s. Kommentar oben) hat dieselbe Belegzahl und denselben
          // generischen Knopftext — zwei Treffer, strict-mode-Fehler. Die Grunddaten-Zeile mit
          // „Bergmann" (dem Beruf-Wert) grenzt eindeutig auf die richtige Zeile ein.
          const berufZeile = profil.locator('.wz-profil-ansicht__grunddaten-zeile', { hasText: 'Bergmann' })
          await berufZeile.getByRole('button', { name: '1 Belege', exact: true }).click()
          belegSchublade = fenster.getByRole('dialog', { name: 'Belege: Beruf', exact: true })
          await expect(belegSchublade).toBeVisible()
          await belegSchublade.getByRole('button', { name: 'Quelle bearbeiten', exact: true }).click()
          quelleSchublade = fenster.getByRole('dialog', { name: 'Quelle bearbeiten', exact: true })
          await expect(quelleSchublade).toBeVisible()
          // Der Informant (Erna Wruck, `informant_person`) löst beim Öffnen eine ECHTE
          // `abfrage:suche` aus (die Personenwähler-Sucheingabe startet vorbefüllt mit ihrem
          // Anzeigenamen, `quelle-bearbeiten.tsx`) — ohne diesen Wait wäre die Aufnahme von der
          // Ankunftszeit dieser Abfrage abhängig (nichtdeterministisches Golden, dieselbe
          // Begründung wie der „Bearbeiten"-Wait bei „Profil" oben). Seit AP-1.33 findet die Suche
          // die Person zuverlässig über ihre zerlegte Namensform — der Treffer erscheint im
          // Vorschlags-Listbox; auf die Listbox scopen, damit der Wait eindeutig das Suchergebnis
          // (nicht das bereits sofort sichtbare „Ausgewählt: …"-Label) abwartet.
          await expect(
            quelleSchublade.getByRole('listbox', { name: 'Person suchen' }).getByText('Erna Wruck'),
          ).toBeVisible()
        })

        test.afterAll(async () => {
          await quelleSchublade.getByRole('button', { name: 'Schließen', exact: true }).click()
          await belegSchublade.getByRole('button', { name: 'Schließen', exact: true }).click()
        })

        for (const kombination of VIER_KOMBINATIONEN) {
          test(`quelle-bearbeiten-${kombination.theme}-${kombination.dichte}`, async () => {
            // Order-Unabhängigkeit (PR #71, Nachzug): weist die geöffnete Schublade selbst nach.
            await expect(quelleSchublade).toBeVisible()
            await aufnahme(fenster, `quelle-bearbeiten-${kombination.theme}-${kombination.dichte}`, kombination.theme, kombination.dichte)
          })
        }
      })

      // AP-1.17 PR-C2 (S-23): Motiv für den Negativbefund-Abschnitt des Profils — anders als
      // „Quelle bearbeiten" (eigene Seitenschublade) ist dieser Abschnitt ein fester, IMMER
      // sichtbarer Teil der Profilseite selbst (`profil-ansicht.tsx`, ganz am Fuß, nach „Notiz"),
      // kein zusätzlicher Dialog. Walters Fixture (`import-erna-und-walter-wruck.json`) trägt
      // KEINEN Negativbefund — das Motiv zeigt darum bewusst den (fachlich echten) Leerzustand
      // „Noch kein Negativbefund erfasst." zusammen mit dem festen „Negativbefund hinzufügen"-
      // Formular, statt eigens für dieses Golden einen Negativbefund über den rohen Kanal zu
      // seeden (kein zusätzlicher, unbegründeter Datenpfad nur fürs Bild).
      test.describe('Negativbefund-Abschnitt — vier Kombinationen', () => {
        test.beforeAll(async () => {
          test.setTimeout(60_000)
          const negativbefundUeberschrift = profil.getByRole('heading', { name: 'Negativbefunde', level: 2 })
          await expect(negativbefundUeberschrift).toBeVisible()
          // `abfrage:negativbefund.liste` löst beim Einhängen des Abschnitts eine ECHTE Abfrage
          // aus — ohne diesen Wait wäre die Aufnahme von deren Ankunftszeit abhängig
          // (nichtdeterministisches Golden, dieselbe Begründung wie der Informant-Wait bei
          // „Quelle bearbeiten" oben).
          await expect(profil.getByText('Noch kein Negativbefund erfasst.')).toBeVisible()
          // `.wz-profil-ansicht` ist SELBST der scrollende Container (`position: fixed;
          // overflow-y: auto`, `profil-ansicht.css`) — `window.scrollTo` (in
          // `kombinationImDomSetzen`, innerhalb `aufnahme()` oben) wirkt auf das ÄUSSERE Dokument,
          // nicht auf diesen inneren Scroll-Kontext. Der Abschnitt liegt am Fuß einer bereits
          // längeren Profilseite und ist beim Öffnen außerhalb des sichtbaren Bereichs — ein
          // einmaliger manueller Scroll ans Seitenende bleibt darum über alle vier Aufnahmen
          // hinweg stabil erhalten (kein Reset zwischen den Kombinationen, anders als beim
          // äußeren Fenster).
          await fenster.evaluate(() => {
            const container = document.querySelector('.wz-profil-ansicht')
            container?.scrollTo(0, container.scrollHeight)
          })
          await expect(negativbefundUeberschrift).toBeVisible()
        })

        for (const kombination of VIER_KOMBINATIONEN) {
          test(`negativbefund-abschnitt-${kombination.theme}-${kombination.dichte}`, async () => {
            // Order-Unabhängigkeit (PR #71, Nachzug): weist die Überschrift selbst nach.
            await expect(profil.getByRole('heading', { name: 'Negativbefunde', level: 2 })).toBeVisible()
            await aufnahme(fenster, `negativbefund-abschnitt-${kombination.theme}-${kombination.dichte}`, kombination.theme, kombination.dichte)
          })
        }
      })
    })

    // AP-1.30 PR 9b (E6, Design-Review der Feldwarnungs-Zuordnung U-1.34-C2b-feldzuordnung): der
    // Reiter „Person" mit einer Feldwarnung (Feldzustand „Widerspruch"). Walter trägt keine; eine
    // eigene Person entsteht über die Befehle (kein geschütztes Hilfsmittel): verstorben, Geburt 1901,
    // Tod 1899 → „Tod vor Geburt" am Todesdatum. Steht NACH allen Walter-Motiven, damit Liste und
    // Profil dort unverändert bleiben. Nur Standarddichte (Motiv prüft den Zustand, nicht die Dichte).
    test.describe('Reiter Person mit Feldwarnung — hell und dunkel', () => {
      let editor: ReturnType<typeof fenster.getByRole>

      test.beforeAll(async () => {
        test.setTimeout(60_000)
        const personId = await fenster.evaluate(async () => {
          const person = await window.wurzelwerk.aufrufen('befehl:person.anlegen', { privat: 0, ist_platzhalter: 0, geschlecht: 'M', lebend_status: 'verstorben' })
          if (!person.ok) throw new Error('person.anlegen fehlgeschlagen')
          const daten: unknown = person.daten
          if (typeof daten !== 'object' || daten === null || !('id' in daten) || typeof daten.id !== 'string') throw new Error('person.anlegen ohne id')
          return daten.id
        })
        const befehle = await fenster.evaluate(async (id) => {
          const ergebnisse = [
            await window.wurzelwerk.aufrufen('befehl:name.anlegen', { personId: id, typ: 'geburtsname', vornamen: 'Wilhelm', nachname: 'Warnke' }),
            await window.wurzelwerk.aufrufen('befehl:aussage.anlegen', {
              subjektTyp: 'person',
              subjektId: id,
              praedikat: 'geburtsdatum',
              datum: { kalender: 'gregorian', modifikator: 'exakt', praezision: 'jahr', wert1: '1901' },
              konfidenz: 3,
            }),
            await window.wurzelwerk.aufrufen('befehl:aussage.anlegen', {
              subjektTyp: 'person',
              subjektId: id,
              praedikat: 'todesdatum',
              datum: { kalender: 'gregorian', modifikator: 'exakt', praezision: 'jahr', wert1: '1899' },
              konfidenz: 2,
            }),
          ]
          return ergebnisse.map((ergebnis) => ergebnis.ok)
        }, personId)
        expect(befehle).toEqual([true, true, true])

        const zeile = fenster.locator('[role="row"]:has-text("Wilhelm Warnke")')
        await zeile.click()
        const profil = fenster.getByRole('dialog', { name: 'Profil', exact: true })
        await profil.getByRole('button', { name: 'Bearbeiten', exact: true }).click()
        editor = fenster.getByRole('dialog', { name: 'Person bearbeiten', exact: true })
        const todesdatum = editor.locator('#person-bearbeiten-feld-todesdatum')
        await expect(todesdatum).toHaveValue('1899')
        await expect(editor.getByText('Tod vor Geburt', { exact: true })).toBeVisible()
        // Die Tod-Gruppe liegt bei 600 px Höhe unter dem sichtbaren Bereich des Formulars.
        await todesdatum.scrollIntoViewIfNeeded()
      })

      test.afterAll(async () => {
        await editor.getByRole('button', { name: 'Schließen', exact: true }).click()
        await expect(editor).toHaveCount(0)
      })

      for (const theme of ['hell', 'dunkel'] as const) {
        test(`person-bearbeiten-warnungen-${theme}-standard`, async () => {
          await expect(editor.getByText('Tod vor Geburt', { exact: true })).toBeVisible()
          await aufnahme(fenster, `person-bearbeiten-warnungen-${theme}-standard`, theme, 'standard')
        })
      }
    })

    // AP-1.30 PR 11c-1 (docs/80 §33 V-130-11c-1, hueter #204): Reiter „Namen" einer Person mit drei
    // Sprachformen (Deutsch als Hauptname, Russisch mit Vatersname, Ossetisch mit `nachname_zuerst`) —
    // deckt die Segmente der Vorschau samt nicht gewählter Knöpfe, die Karten und das Modal „Namensform
    // bearbeiten" ab. Eigene Person über die Befehle, NACH allen übrigen Motiven (Liste und Profil bleiben
    // unverändert). Nur Standarddichte (Motiv prüft Karten und Modal, nicht die Dichte).
    test.describe('Reiter Namen mit Sprachformen und Modal — hell und dunkel', () => {
      let editor: ReturnType<typeof fenster.getByRole>

      test.beforeAll(async () => {
        test.setTimeout(60_000)
        const ergebnisse = await fenster.evaluate(async () => {
          const person = await window.wurzelwerk.aufrufen('befehl:person.anlegen', { privat: 0, ist_platzhalter: 0, geschlecht: 'M' })
          if (!person.ok) throw new Error('person.anlegen fehlgeschlagen')
          const daten: unknown = person.daten
          if (typeof daten !== 'object' || daten === null || !('id' in daten) || typeof daten.id !== 'string') throw new Error('person.anlegen ohne id')
          const personId = daten.id
          const formen = [
            {
              kopf: { rolle: 'geburtsname', rollenNotiz: 'amtlich ab 1946', sprache: 'de', schrift: 'latn', reihenfolge: 'vorname_zuerst' },
              teile: [
                { art: 'vorname', wert: 'Karl', istRufname: true },
                { art: 'vorname', wert: 'Friedrich', istRufname: false },
                { art: 'nachname', wert: 'Gutnoff', istRufname: false },
              ],
            },
            {
              kopf: { rolle: 'sonstiges', sprache: 'ru', schrift: 'cyrl' },
              teile: [
                { art: 'vorname', wert: 'Карл', istRufname: false },
                { art: 'vatersname', wert: 'Фридрихович', istRufname: false },
                { art: 'nachname', wert: 'Гутнов', istRufname: false },
              ],
            },
            {
              kopf: { rolle: 'sonstiges', sprache: 'os', schrift: 'cyrl', reihenfolge: 'nachname_zuerst' },
              teile: [
                { art: 'vorname', wert: 'Карл', istRufname: false },
                { art: 'nachname', wert: 'Гуытнаты', istRufname: false },
              ],
            },
          ]
          const ok: boolean[] = []
          for (const form of formen) {
            const ergebnis = await window.wurzelwerk.aufrufen('befehl:namensform.uebernehmen', { personId, formId: null, kopf: form.kopf, teile: form.teile })
            ok.push(ergebnis.ok)
          }
          return ok
        })
        expect(ergebnisse).toEqual([true, true, true])

        await fenster.locator('[role="row"]:has-text("Karl Friedrich Gutnoff")').click()
        const profil = fenster.getByRole('dialog', { name: 'Profil', exact: true })
        await profil.getByRole('button', { name: 'Bearbeiten', exact: true }).click()
        editor = fenster.getByRole('dialog', { name: 'Person bearbeiten', exact: true })
        const reiter = editor.getByRole('tab', { name: /^Namen/ })
        await reiter.click()
        await expect(reiter).toHaveAttribute('aria-selected', 'true')
        await expect(editor.locator('.wz-namensform-karte__titel')).toHaveText(['Karl Friedrich Gutnoff', 'Гуытнаты Карл', 'Карл Фридрихович Гутнов'])
      })

      test.afterAll(async () => {
        await editor.getByRole('button', { name: 'Schließen', exact: true }).click()
        await expect(editor).toHaveCount(0)
      })

      for (const theme of ['hell', 'dunkel'] as const) {
        test(`person-bearbeiten-namen-sprachen-${theme}-standard`, async () => {
          await expect(editor.getByRole('radiogroup', { name: 'Vorschau in' }).getByRole('radio')).toHaveText(['Deutsch', 'Ирон', 'Русский'])
          await aufnahme(fenster, `person-bearbeiten-namen-sprachen-${theme}-standard`, theme, 'standard')
        })
      }

      test.describe('Modal „Namensform bearbeiten" (ossetische Form)', () => {
        let modal: ReturnType<typeof fenster.getByRole>

        test.beforeAll(async () => {
          await editor.getByRole('article', { name: 'Гуытнаты Карл', exact: true }).getByRole('button', { name: 'Bearbeiten', exact: true }).click()
          modal = fenster.getByRole('dialog', { name: 'Namensform bearbeiten', exact: true })
          await expect(modal.locator('.wz-namensform-modal__vorschau-text')).toHaveText('Гуытнаты Карл')
        })

        test.afterAll(async () => {
          await modal.getByRole('button', { name: 'Abbrechen', exact: true }).click()
          await expect(modal).toHaveCount(0)
        })

        for (const theme of ['hell', 'dunkel'] as const) {
          test(`person-bearbeiten-namen-modal-${theme}-standard`, async () => {
            await expect(modal.getByRole('textbox', { name: /^Nachname/ })).toHaveValue('Гуытнаты')
            await aufnahme(fenster, `person-bearbeiten-namen-modal-${theme}-standard`, theme, 'standard')
          })
        }
      })
    })

    // AP-1.30 PR 12c (docs/80 §33 V-130-12-*, hueter-Review je PR): Reiter „Beziehungen" einer EIGENEN Person
    // (die gemeinsame Person der übrigen Motive bleibt ohne Beziehungen, sonst änderte der Reiterzähler jedes
    // Referenzbild). Vater ohne Mutter (offener Platz gestrichelt), Halbschwester über eine zweite Mutter samt
    // Hinweis „weitere Geschwister …", Partnerin mit Kind, ein Kind ohne Partnerschaft mit Hinweis. Eigene
    // Person über die Befehle, NACH allen übrigen Motiven. Nur Standarddichte. Referenzbilder folgen über
    // `referenzbilder.yml` vom CI-Runner (bis dahin schlägt der Vergleich dort fehl, lokal wird er übersprungen).
    test.describe('Reiter Beziehungen mit Partnerschaft, Geschwistern und offenem Elternplatz — hell und dunkel', () => {
      let editor: ReturnType<typeof fenster.getByRole>

      test.beforeAll(async () => {
        test.setTimeout(60_000)
        const ergebnisse = await fenster.evaluate(async () => {
          const ok: boolean[] = []
          const neuePerson = async (vornamen: string, nachname: string, geschlecht: 'M' | 'F'): Promise<string> => {
            const person = await window.wurzelwerk.aufrufen('befehl:person.anlegen', { privat: 0, ist_platzhalter: 0, geschlecht })
            if (!person.ok) throw new Error('person.anlegen fehlgeschlagen')
            const daten: unknown = person.daten
            if (typeof daten !== 'object' || daten === null || !('id' in daten) || typeof daten.id !== 'string') throw new Error('person.anlegen ohne id')
            const name = await window.wurzelwerk.aufrufen('befehl:name.anlegen', { personId: daten.id, typ: 'geburtsname', vornamen, nachname })
            ok.push(name.ok)
            return daten.id
          }
          const eltern = async (elternteilId: string, kindId: string, notiz?: string): Promise<void> => {
            const ergebnis = await window.wurzelwerk.aufrufen('befehl:elternschaft.anlegen', {
              elternteilId,
              kindId,
              typ: 'biologisch',
              konfidenz: 3,
              ...(notiz === undefined ? {} : { notiz }),
            })
            ok.push(ergebnis.ok)
          }
          const ludwig = await neuePerson('Ludwig', 'Lenz', 'M')
          const otto = await neuePerson('Otto', 'Lenz', 'M')
          const gerda = await neuePerson('Gerda', 'Vogt', 'F')
          const hedwig = await neuePerson('Hedwig', 'Lenz', 'F')
          const ida = await neuePerson('Ida', 'Roth', 'F')
          const konrad = await neuePerson('Konrad', 'Lenz', 'M')
          const lotte = await neuePerson('Lotte', 'Lenz', 'F')
          await eltern(otto, ludwig)
          await eltern(otto, hedwig)
          await eltern(gerda, hedwig)
          const partnerschaft = await window.wurzelwerk.aufrufen('befehl:partnerschaft.anlegen', {
            typ: 'ehe_kirchlich',
            beteiligte: [{ personId: ludwig }, { personId: ida }],
            konfidenz: 3,
          })
          ok.push(partnerschaft.ok)
          await eltern(ludwig, konrad)
          await eltern(ida, konrad)
          await eltern(ludwig, lotte)
          return ok
        })
        expect(ergebnisse.every((ok) => ok)).toBe(true)

        await fenster.locator('[role="row"]:has-text("Ludwig Lenz")').click()
        const profil = fenster.getByRole('dialog', { name: 'Profil', exact: true })
        await profil.getByRole('button', { name: 'Bearbeiten', exact: true }).click()
        editor = fenster.getByRole('dialog', { name: 'Person bearbeiten', exact: true })
        const reiter = editor.getByRole('tab', { name: /^Beziehungen/ })
        await reiter.click()
        await expect(reiter).toHaveAttribute('aria-selected', 'true')
        await expect(editor.getByRole('region', { name: 'Eltern', exact: true })).toContainText('nicht zugeordnet')
        await expect(editor.getByRole('region', { name: 'Geschwister', exact: true })).toContainText('Hedwig Lenz')
        await expect(editor.locator('.wz-reiter-beziehungen__karte')).toContainText('Konrad Lenz')
      })

      test.afterAll(async () => {
        await editor.getByRole('button', { name: 'Schließen', exact: true }).click()
        await expect(editor).toHaveCount(0)
      })

      for (const theme of ['hell', 'dunkel'] as const) {
        test(`person-bearbeiten-beziehungen-${theme}-standard`, async () => {
          await expect(editor.getByRole('region', { name: 'Partnerschaften', exact: true })).toContainText('Lotte Lenz ist als Kind erfasst')
          await aufnahme(fenster, `person-bearbeiten-beziehungen-${theme}-standard`, theme, 'standard')
        })
      }

      // AP-1.30 PR 15e (Randfall 12f): das Motiv oben zeigt nur Eltern und den Anfang der Partnerschaften; die Karte mit
      // den Kindern, die Geschwister und der Hinweis „Lotte Lenz ist als Kind erfasst" liegen darunter. Verankert am
      // unteren Ende des Inhaltsbereichs, danach wieder oben.
      test.describe('Unterer Teil (Partnerschaft, Kinder, Geschwister)', () => {
        test.beforeAll(async () => {
          await koerperScrollen(editor, true)
          await expect(editor.getByRole('region', { name: 'Geschwister', exact: true })).toBeInViewport()
          await expect(editor.locator('.wz-reiter-beziehungen__karte')).toBeInViewport()
        })

        test.afterAll(async () => {
          await koerperScrollen(editor, false)
        })

        for (const theme of ['hell', 'dunkel'] as const) {
          test(`person-bearbeiten-beziehungen-unten-${theme}-standard`, async () => {
            await aufnahme(fenster, `person-bearbeiten-beziehungen-unten-${theme}-standard`, theme, 'standard')
          })
        }
      })

      test.describe('Breit (1280 px)', () => {
        test.beforeAll(async () => {
          await fensterbreite(fenster, FENSTER_BREITE_SPALTE, FENSTER_HOEHE_SPALTE)
        })

        test.afterAll(async () => {
          await ansichtsEmulationBeenden(app, fenster)
        })

        for (const theme of ['hell', 'dunkel'] as const) {
          test(`person-bearbeiten-beziehungen-breit-${theme}-standard`, async () => {
            await koerperScrollen(editor, false)
            await expect(editor.getByRole('complementary', { name: 'Zustand der Person' })).toBeVisible()
            await aufnahme(fenster, `person-bearbeiten-beziehungen-breit-${theme}-standard`, theme, 'standard', undefined, maskenImKoerper(editor, ['.wz-editor-rechte-spalte__zeit']))
          })
        }
      })
    })

    // AP-1.30 PR 13d (docs/80 §33 V-130-13-*): Reiter „Leben" mit Zeitspur. Eigene Person über die Befehle, NACH
    // allen übrigen Motiven (Walter und die gemeinsame Person bleiben unverändert): Geburt 1900 (Aussage), Beruf
    // „Schmied" 1920–1958 (Datumsgruppe), Militärdienst „zwischen 1941 und 1945" (unscharf), Umzug 1945 mit Ort,
    // Tod 1980 (Ereignis, Verstorbener), Konfession ohne Datum. Bewusst KEINE Wohnort-Aussage mit Datum
    // (gueltig-Einheit offen). Die Spur der Zeilen liegt im ersten Bildschirm; die Maus steht per `aufnahme` auf 0,0.
    // Nur Standarddichte. Referenzbilder folgen über `referenzbilder.yml` vom CI-Runner.
    test.describe('Reiter Leben mit Stationen und Zeitspur — hell und dunkel', () => {
      let editor: ReturnType<typeof fenster.getByRole>

      test.beforeAll(async () => {
        test.setTimeout(60_000)
        const ergebnisse = await fenster.evaluate(async () => {
          const ok: boolean[] = []
          const id = async (kanal: 'befehl:person.anlegen' | 'befehl:ort.anlegen', nutzlast: object): Promise<string> => {
            const ergebnis = await window.wurzelwerk.aufrufen(kanal, nutzlast)
            if (!ergebnis.ok) throw new Error(`${kanal} fehlgeschlagen`)
            const daten: unknown = ergebnis.daten
            if (typeof daten !== 'object' || daten === null || !('id' in daten) || typeof daten.id !== 'string') throw new Error(`${kanal} ohne id`)
            return daten.id
          }
          const personId = await id('befehl:person.anlegen', { privat: 0, ist_platzhalter: 0, geschlecht: 'M', lebend_status: 'verstorben' })
          const jahr = (wert1: string) => ({ kalender: 'gregorian' as const, modifikator: 'exakt' as const, praezision: 'jahr' as const, wert1 })
          ok.push((await window.wurzelwerk.aufrufen('befehl:name.anlegen', { personId, typ: 'geburtsname', vornamen: 'Siegfried', nachname: 'Sommer' })).ok)
          ok.push((await window.wurzelwerk.aufrufen('befehl:aussage.anlegen', { subjektTyp: 'person', subjektId: personId, praedikat: 'geburtsdatum', datum: jahr('1900'), konfidenz: 3 })).ok)
          ok.push(
            (
              await window.wurzelwerk.aufrufen('befehl:aussage.anlegen', {
                subjektTyp: 'person',
                subjektId: personId,
                praedikat: 'beruf',
                wertText: 'Schmied',
                datum: { kalender: 'gregorian', modifikator: 'von_bis', praezision: 'jahr', wert1: '1920', wert2: '1958', original_text: '1920–1958' },
                konfidenz: 3,
              })
            ).ok,
          )
          ok.push((await window.wurzelwerk.aufrufen('befehl:aussage.anlegen', { subjektTyp: 'person', subjektId: personId, praedikat: 'konfession', wertText: 'evangelisch', konfidenz: 3 })).ok)
          const ortId = await id('befehl:ort.anlegen', { name: 'Stolp' })
          ok.push(
            (
              await window.wurzelwerk.aufrufen('befehl:ereignis.anlegen', {
                typ: 'militaerdienst',
                datum: { kalender: 'gregorian', modifikator: 'zwischen', praezision: 'jahr', wert1: '1941', wert2: '1945', original_text: 'zwischen 1941 und 1945' },
                beteiligungen: [{ personId, rolle: 'hauptperson' }],
                konfidenz: 3,
              })
            ).ok,
          )
          ok.push((await window.wurzelwerk.aufrufen('befehl:ereignis.anlegen', { typ: 'umzug', ortId, datum: jahr('1945'), beteiligungen: [{ personId, rolle: 'hauptperson' }], konfidenz: 3 })).ok)
          ok.push((await window.wurzelwerk.aufrufen('befehl:ereignis.anlegen', { typ: 'tod', datum: jahr('1980'), beteiligungen: [{ personId, rolle: 'verstorbener' }], konfidenz: 3 })).ok)
          return ok
        })
        expect(ergebnisse.every((ok) => ok)).toBe(true)

        await fenster.locator('[role="row"]:has-text("Siegfried Sommer")').click()
        const profil = fenster.getByRole('dialog', { name: 'Profil', exact: true })
        await profil.getByRole('button', { name: 'Bearbeiten', exact: true }).click()
        editor = fenster.getByRole('dialog', { name: 'Person bearbeiten', exact: true })
        const reiter = editor.getByRole('tab', { name: /^Leben/ })
        await reiter.click()
        await expect(reiter).toHaveAttribute('aria-selected', 'true')
        await expect(editor.locator('.wz-reiter-leben__station')).toHaveCount(5)
        await expect(editor.locator('.wz-reiter-leben__achse')).toContainText('1900 – 1980')
      })

      test.afterAll(async () => {
        await editor.getByRole('button', { name: 'Schließen', exact: true }).click()
        await expect(editor).toHaveCount(0)
      })

      for (const theme of ['hell', 'dunkel'] as const) {
        test(`person-bearbeiten-leben-stationen-${theme}-standard`, async () => {
          await expect(editor.locator('.wz-reiter-leben__balken').first()).toBeVisible()
          await aufnahme(fenster, `person-bearbeiten-leben-stationen-${theme}-standard`, theme, 'standard')
        })
      }

      // AP-1.30 PR 15e (Randfall 13f): das Motiv oben zeigt nur die ersten Stationen; die letzte (Tod 1980) und das Ende
      // der Zeitspur liegen darunter. Verankert an der letzten Station (nicht am Reiterende: dort steht das Formular),
      // danach wieder oben.
      test.describe('Unterer Teil (letzte Stationen)', () => {
        test.beforeAll(async () => {
          // Am Ende der Liste verankern, nicht am Ende des Reiters: darunter steht das Formular „Neues Ereignis“, das
          // die letzten Stationen aus dem Bild schöbe. Die letzte Station schließt unten bündig mit dem Inhaltsbereich ab.
          await editor.locator('.wz-reiter-leben__station').last().evaluate((station) => station.scrollIntoView({ block: 'end' }))
          await expect(editor.locator('.wz-reiter-leben__station').last()).toBeInViewport({ ratio: 1 })
        })

        test.afterAll(async () => {
          await koerperScrollen(editor, false)
        })

        for (const theme of ['hell', 'dunkel'] as const) {
          test(`person-bearbeiten-leben-stationen-unten-${theme}-standard`, async () => {
            await aufnahme(fenster, `person-bearbeiten-leben-stationen-unten-${theme}-standard`, theme, 'standard')
          })
        }
      })

      test.describe('Breit (1280 px)', () => {
        test.beforeAll(async () => {
          await fensterbreite(fenster, FENSTER_BREITE_SPALTE, FENSTER_HOEHE_SPALTE)
        })

        test.afterAll(async () => {
          await ansichtsEmulationBeenden(app, fenster)
        })

        for (const theme of ['hell', 'dunkel'] as const) {
          test(`person-bearbeiten-leben-breit-${theme}-standard`, async () => {
            await koerperScrollen(editor, false)
            await expect(editor.getByRole('complementary', { name: 'Zustand der Person' })).toBeVisible()
            await expect(editor.locator('.wz-reiter-leben__balken').first()).toBeVisible()
            await aufnahme(fenster, `person-bearbeiten-leben-breit-${theme}-standard`, theme, 'standard', undefined, maskenImKoerper(editor, ['.wz-editor-rechte-spalte__zeit']))
          })
        }
      })
    })
  })
})
