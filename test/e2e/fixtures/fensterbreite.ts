import type { CDPSession, Page } from '@playwright/test'

/**
 * Gemeinsame Hilfe der E2E-Specs (AP-1.30 PR 15b, docs/80 §33 V-130-15-e2e-breite): Ansichtsgröße über CDP
 * emulieren (`Emulation.setDeviceMetricsOverride`) statt das echte Fenster zu vergrößern. Belegt
 * (Referenzbilder-Lauf 36194961731): 1280×800 passt NICHT auf den Bildschirm des macOS-CI-Runners — macOS
 * klemmt das Fenster auf die Arbeitsfläche (Standardfenster 1200×800 ergibt dort 1024×643 Inhaltsfläche),
 * `window.innerWidth === 1280` wurde nie wahr. Die Emulation ist bildschirmunabhängig; Medienabfragen
 * (`(width >= 1100px)`) greifen auf die emulierte Breite.
 *
 * Wichtig für Specs: lokal ist das Fenster ~1200 px breit, der CI-Runner hat 1024 px — ohne Emulation läuft
 * dieselbe Spec lokal breit und in der CI schmal (Spalte „Zustand" verborgen, Knopf „Zustand" sichtbar).
 * Wer eines von beiden braucht, setzt die Breite ausdrücklich.
 */

/** Je Seite eine offene CDP-Sitzung: die Emulation gilt nur, solange ihre Sitzung verbunden ist. */
const sitzungen = new WeakMap<Page, CDPSession>()

/** Setzt die Ansichtsgröße und wartet, bis der Renderer sie sieht. Wiederholbar (gleiche Sitzung). */
export async function fensterbreite(seite: Page, breite: number, hoehe = 800): Promise<void> {
  let sitzung = sitzungen.get(seite)
  if (sitzung === undefined) {
    sitzung = await seite.context().newCDPSession(seite)
    sitzungen.set(seite, sitzung)
  }
  await sitzung.send('Emulation.setDeviceMetricsOverride', { width: breite, height: hoehe, deviceScaleFactor: 0, mobile: false })
  await seite.waitForFunction((groesse) => window.innerWidth === groesse.breite && window.innerHeight === groesse.hoehe, { breite, hoehe })
}

/** Hebt die Emulation auf (echte Fenstergröße gilt wieder) und schließt die Sitzung. */
export async function fensterbreiteAufheben(seite: Page): Promise<void> {
  const sitzung = sitzungen.get(seite)
  if (sitzung === undefined) return
  sitzungen.delete(seite)
  await sitzung.send('Emulation.clearDeviceMetricsOverride')
  await sitzung.detach()
}
