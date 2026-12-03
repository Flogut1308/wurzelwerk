// AP-0.10 PR-B — geschützter Prüfpfad (CLAUDE.md §5/§13, ADR-025). ADR-009 §2: "Undo(Aktion)
// stellt den Datenbestand bitgleich wieder her" — 55_Architektur.md §4.9 Punkt 5 nennt das
// bislang ungeprüft ("„Bitgleich" wird nie geprüft. [...] Das ist nur dann eine Zusicherung, wenn
// ein Test es tatsächlich vergleicht."). Dieser Test IST dieser Vergleich.
//
// WARUM NICHT nur "Folge ausführen, komplett zurücknehmen, mit dem Ausgangszustand vergleichen"
// (der im Auftrag skizzierte, dem 55_Architektur.md-Prototyp nachempfundene erste Entwurf dieses
// Tests): eine adversariale Selbstprüfung (Undo einer 'update'-Zeile testweise auf `wert_neu_json`
// statt `wert_alt_json` umgestellt, s. Auftragsbericht - NICHT committet) zeigte, dass dieser
// simplere Vergleich bei einer LEEREN Ausgangsdatenbank strukturell blind für genau diese Bugklasse
// ist: JEDE hier angelegte Person wird beim vollständigen Zurückrollen am Ende ohnehin über die
// Rücknahme ihrer eigenen `person.anlegen`-Transaktion gelöscht (`rohLoeschen` löscht nur über die
// ID, unabhängig vom Zeileninhalt) - ein kaputtes Zurückschreiben einer dazwischenliegenden
// `feldSetzen`-Rücknahme fällt beim reinen Vorher/Nachher-Vergleich der leeren Datenbank NIE auf,
// weil die betroffene Zeile am Ende sowieso komplett verschwindet. Der 55_Architektur.md-Prototyp
// selbst lädt darum eine gefüllte Fixture (`fixtureLaden('mehrfachehe')`, existiert erst ab
// AP-0.12) - mit einer leeren DB braucht es stattdessen die Prüfung SCHRITTWEISE (unten), damit
// `feldSetzen`/`loeschen`-Rücknahmen auf innerhalb derselben Folge erzeugten Personen ebenfalls
// wirksam geprüft werden, statt von der Rücknahme ihres eigenen `anlegen` überdeckt zu werden.
//
// Vorgehen:
// 1. Frische, leere migrierte `:memory:`-Datenbank (kein Fixture-Korpus — der existiert erst ab
//    AP-0.12, Entscheidung "Default 1" laut Auftrag). `schnappschuesse[0]` = ihr kanonischer Abzug.
// 2. Eine fast-check-generierte Befehlsfolge (`_befehlsfolge-generator.ts`) über die registrierten
//    Befehle über den ECHTEN Befehlsbus (`fuehreAus`) ausführen — nach jeder Aktion wird die `id`
//    von `undoZiel(db)` (der obersten anwendbaren Transaktion, `journal-repo.ts`) mit der vor der
//    Aktion verglichen:
//    - ändert sich die `id` (eine neue Transaktionszeile liegt jetzt oben), wird ein neuer
//      Schnappschuss ANGEHÄNGT — ein echter neuer Undo-Schritt.
//    - bleibt die `id` GLEICH, wird der ZULETZT aufgezeichnete Schnappschuss ERSETZT statt
//      angehängt. Das deckt zwei Fälle ab, die sich von außen nicht unterscheiden lassen und beide
//      denselben Umgang brauchen: (a) ein echter No-op (Aktion hat nichts verändert, der Ersatz
//      schreibt denselben Wert erneut) und (b) KOALESZENZ (AP-0.15, `versucheZusammenfassen()` in
//      `src/main/journal/koaleszenz.ts`) — zwei schnelle Änderungen mit demselben
//      Koaleszenz-Schlüssel (z. B. zwei `feldSetzen('notiz', …)` auf dieselbe Person, `bus.ts`
//      §4.8) werden zu EINEM Undo-Schritt verschmolzen; die resultierende Zeile behält die `id` der
//      ERSTEN der beiden (`kandidat.id`), ihr Inhalt (der Vorzustand, den ein Undo wiederherstellt)
//      ändert sich aber. Ein reiner `COUNT(*) FROM transaktion`-Vergleich (frühere Fassung dieses
//      Tests) übersieht Fall (b): die verworfene, neu angelegte Zeile hebt den Zählerstand wieder
//      exakt auf, obwohl sich die JETZT oberste Transaktion inhaltlich geändert hat — genau diese
//      Lücke hat die erhöhte Demote-Deckung in `_befehlsfolge-generator.ts` (AP-1.12 PR-B,
//      Kopfkommentar dort "DEMOTE-DECKUNG") real getroffen (zwei aufeinanderfolgende
//      `feldSetzen('notiz', …)` innerhalb des 2-Sekunden-Fensters).
//    `schnappschuesse` ist damit exakt die Folge der Zustände nach 0, 1, 2, … tatsächlich
//    ANWENDBAREN (nicht bloß tabellenweise gezählten) Undo-Schritten — unabhängig von No-ops
//    (Modul-Kommentar `_befehlsfolge-generator.ts`) und von Koaleszenz.
//
//    AP-1.30 PR 4b (KOALESZIERTE FOLGEN, `_befehlsfolge-koaleszenz.ts`): seit der Aktion „Serie"
//    (2–5 Aufrufe desselben Autosave-Befehls auf dasselbe Subjekt+Feld, feste Testuhr, Abstände
//    teils < 2000 ms, teils ≥ 2000 ms) kann EINE Aktion mehrere Undo-Schritte erzeugen. Die
//    Erfassung (`schrittErfassen`) läuft darum nach JEDEM Serienaufruf (`zwischenSchritt`) und nach
//    jeder Aktion, und sie führt je Schritt die tragende Transaktions-`id` mit (`schrittIds`)
//    statt nur „gleich wie vorher / anders". Drei Fälle:
//    (a) eine unbekannte `id` liegt oben → neuer Schritt, Schnappschuss ANGEHÄNGT;
//    (b) dieselbe `id` → No-op oder Koaleszenz, der letzte Schnappschuss wird ERSETZT. Der
//        Vorzustand des Schritts (`schnappschuesse[length - 2]`) bleibt dabei unangetastet — die
//        Zusicherung „Undo stellt den Vorzustand bitgleich her" gilt für einen koaleszierten Schritt
//        also gegen den Zustand VOR DEM ERSTEN zusammengefassten Aufruf, nicht vor dem letzten;
//    (c) eine FRÜHERE `id` (oder keine) liegt oben → ein Merge ist leer geworden
//        (`versucheZusammenfassen()` → `null`, beide Transaktionszeilen gelöscht): die Schritte
//        danach werden ENTFERNT statt ein neuer angehängt, und zusätzlich muss der jetzige Stand
//        bitgleich der vor dem verschwundenen Schritt sein. Die frühere Fassung hätte hier einen
//        Schnappschuss ANGEHÄNGT (die `id` hatte sich ja „geändert") und damit einen Schritt zu viel
//        gezählt. Mit dem heutigen Befehlsvorrat ist (c) laut `koaleszenz.ts` unerreichbar (jede
//        Transaktion mit Schlüssel ändert auch eine über beide bestehende Zeile) — der Zweig ist das
//        Sicherheitsnetz für einen künftigen Befehl, der es erreicht.
//    Keine bisherige Zusicherung entfällt: jeder Rücknahmeschritt wird weiter gegen genau seinen
//    Vorzustand verglichen, am Ende muss `undoZiel` leer sein.
// 3. `undo()` GENAU `schnappschuesse.length - 1`-mal aufrufen — nach dem i-ten `undo()`-Aufruf MUSS
//    der kanonische Abzug mit `schnappschuesse[schnappschuesse.length - 1 - i]` übereinstimmen: das
//    prüft nicht nur den Endzustand, sondern JEDEN einzelnen Rücknahmeschritt gegen den exakt
//    passenden Vorzustand (fängt genau die oben beschriebene Bugklasse).
// 4. Am Ende zusätzlich `undoZiel(db) === undefined` (nichts mehr rücknehmbar) als Gegenprobe, dass
//    die Zählung stimmt.
//
// FRÜHERE DECKUNGSGRENZE, JETZT GESCHLOSSEN (hueter-Auflage 1, PR-B; AP-1.12 PR-B zieht nach):
// Mit den drei ursprünglich registrierten Befehlen (`person.anlegen`/`feldSetzen`/`loeschen`)
// berührte jede Transaktion GENAU EINE `person`-Zeile — die Rücknahme-REIHENFOLGE innerhalb einer
// Transaktion (DESC) und `defer_foreign_keys` waren mit diesem Befehlsvorrat prinzipiell
// unerreichbar (Mutationsprobe M2/M3 überlebte — kein Invarianten-Defekt, sondern fehlende
// Angriffsfläche). AP-1.12 hat inzwischen `name`/`elternschaft`/`partnerschaft`/`ereignis`/
// `aussage` als Schreibbefehle eingeführt, jeder davon mit einer Mehrzeilen-Transaktion (Kante +
// Existenz-Aussage, Kante + N Beteiligungszeilen + Existenz-Aussage, ein `update` + ein `insert`
// beim "Fakt ändern"-Demote-Pfad, …) — `_befehlsfolge-generator.ts` deckt seit AP-1.12 PR-B genau
// diese Befehle mit ab (s. dortiger Kopfkommentar für die Generierungsregeln), DESC und
// `defer_foreign_keys` sind damit real geprüft, nicht mehr nur eine offene Lücke.
//
// DECKUNGSZÄHLER (AP-1.34 PR-B2, Eigentümer-Entscheidung E-B2-1 (c)): `aktionAusfuehren()` meldet
// die tatsächlich getroffenen Zweige (`Zweig`, `_befehlsfolge-beleg.ts`). Nach `fc.assert` gilt
// (hueter PR #119, H1/H7): jeder Befehl, Demote und Nachrücken erreichen mindestens 50 % ihres
// main-Werts (`MAIN_TREFFER`, gemessen auf d0a095b mit genau diesem Seed/`numRuns`); neue Befehle
// und das Undo eines Schritts, der einen Anker entwertet hat (`undo.entwertung`), eine feste
// Mindestzahl (`NEUE_MINDESTTREFFER`); und jeder beobachtete `befehl:*`-Zweig steht in einer der
// beiden Tabellen — ein neuer Generator-Befehl ohne Eintrag macht den Test rot. Dieser Test
// nutzt das Generator-Profil `bestand` (main-Gewichte, hueter PR #119 H1/H2); die feinen
// Beleg-Zweige prüft `textanker-gueltig.test.ts` mit dem Profil `beleg`. Früher standen solche Zahlen nur im PR-Bericht
// einer temporären, nicht committeten Zählung — ein später verdrängter Zweig (z. B. durch eine
// Gewichtsänderung) blieb dann still ungeprüft. Fällt ein Zähler auf 0: Gewichtung im Generator
// korrigieren, nie Seed oder `numRuns`. Ein abgelehnter Befehl (`belegAblehnen`, E-B2-2) erzeugt
// keine Transaktion und fällt in Punkt 2 unter „gleiche oberste Transaktion" (identischer
// Schnappschuss ersetzt den letzten).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { vi } from 'vitest'

// `sendeEreignis` wird gemockt (nicht `electron`/`BrowserWindow`): `src/main/ipc/ereignisse.ts`
// selbst importiert `electron`, aber ein kompletter Modul-Mock ersetzt die Datei, bevor dieser
// Import überhaupt läuft (dasselbe Muster wie `test/einheit/undo-redo-linear.test.ts` und
// `test/einheit/befehl-bus.test.ts`).
vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('../../src/main/protokoll/logger', () => ({
  protokollFehler: vi.fn(),
  protokollInfo: vi.fn(),
  protokollDebug: vi.fn(),
}))
vi.mock('../../src/main/ipc/ereignisse', () => ({ sendeEreignis: vi.fn() }))

import type { oeffnen } from '../../src/main/datenbank/verbindung'
import { undo } from '../../src/main/journal/undo'
import { undoZiel } from '../../src/main/repositories/journal-repo'
import { frischeMigrierteDatenbank } from './_frische-datenbank'
import { kanonischerAbzug } from './_kanonischer-abzug'
import { aktionAusfuehren, befehlsfolgeArbitrary, neuerZustand, type Zweig } from './_befehlsfolge-generator'

// Frische, leere, migrierte `:memory:`-Datenbank mit eingeschaltetem Journal (Punkt 1 oben). Seit
// U-130-undo-bitgleich-laufzeit (docs/80 §33) ein Klon einer einmal je Prozess migrierten Vorlage
// statt `oeffnen(':memory:')` + `migrieren(db)` je Lauf (`_frische-datenbank.ts`; Beleg der
// Gleichwertigkeit: `frische-datenbank-klon.test.ts`). Einziger Unterschied:
// `schema_migration.angewendet_am` trägt die Bauzeit der Vorlage — unkritisch, weil dieser Test nur
// Zustände INNERHALB eines Laufs vergleicht (jeder Undo-Schritt gegen einen Schnappschuss derselben
// Verbindung).
function neueTestDatenbank(): ReturnType<typeof oeffnen> {
  return frischeMigrierteDatenbank()
}

type Zaehlschluessel = Zweig | 'undo.entwertung'

/**
 * Treffer auf main (d0a095b) mit `{ seed: 20260910, numRuns: 300 }` — gemessen mit einer
 * temporären, nicht committeten Zählung im main-Generator (dieselbe Zählweise wie
 * `aktionAusfuehren()`: `befehl:<name>` je erfolgreich zurückgekehrtem `fuehreAus`, Demote/Nachrücken
 * am Vorzustand), zweimal gemessen, identisch (AP-1.34 PR-B2). Schwelle: ≥ 50 % davon
 * (aufgerundet). Neu messen nur mit ADR-009-Nachtrag, nie einen Wert senken, damit ein Test grün wird.
 */
const MAIN_TREFFER: readonly (readonly [Zweig, number])[] = [
  ['befehl:archiv.aendern', 63],
  ['befehl:archiv.anlegen', 367],
  ['befehl:aussage.aendern', 123],
  ['befehl:aussage.anlegen', 414],
  ['befehl:aussage.loeschen', 64],
  ['befehl:aussage_zitat.anlegen', 29],
  ['befehl:aussage_zitat.loeschen', 3],
  ['befehl:beteiligung.loeschen', 21],
  ['befehl:elternschaft.aendern', 13],
  ['befehl:elternschaft.anlegen', 65],
  ['befehl:elternschaft.loeschen', 10],
  ['befehl:ereignis.aendern', 38],
  ['befehl:ereignis.anlegen', 174],
  ['befehl:ereignis.loeschen', 37],
  ['befehl:hauptname.wechseln', 10],
  ['befehl:name.aendern', 29],
  ['befehl:name.anlegen', 264],
  ['befehl:name.loeschen', 28],
  ['befehl:negativbefund.aendern', 13],
  ['befehl:negativbefund.anlegen', 163],
  ['befehl:negativbefund.loeschen', 20],
  ['befehl:ort-externe-id.anlegen', 142],
  ['befehl:ort-externe-id.loeschen', 16],
  ['befehl:ort.aendern', 83],
  ['befehl:ort.anlegen', 390],
  ['befehl:ortsname.aendern', 72],
  ['befehl:ortsname.anlegen', 157],
  ['befehl:ortsname.loeschen', 74],
  ['befehl:ortszugehoerigkeit.aendern', 12],
  ['befehl:ortszugehoerigkeit.anlegen', 71],
  ['befehl:ortszugehoerigkeit.loeschen', 9],
  ['befehl:partnerschaft.aendern', 8],
  ['befehl:partnerschaft.anlegen', 87],
  ['befehl:partnerschaft.loeschen', 12],
  ['befehl:person.anlegen', 548],
  ['befehl:person.feldSetzen', 177],
  ['befehl:person.loeschen', 82],
  ['befehl:quelle.aendern', 91],
  ['befehl:quelle.anlegen', 365],
  ['befehl:zitat.aendern', 19],
  ['befehl:zitat.anlegen', 166],
  ['befehl:zitat.loeschen', 23],
  ['demote', 136],
  ['nachruecken', 6],
]

/** Neue Befehle/Zweige ohne main-Wert: feste Mindestzahl (Branch-Werte AP-1.34 PR-B2: 7 bzw. 1). */
const NEUE_MINDESTTREFFER: readonly (readonly [Zaehlschluessel, number])[] = [
  ['befehl:aussage_zitat.aendern', 3],
  ['undo.entwertung', 1],
  // AP-1.30 Vorarbeiten Teil 3, PR 4c (V-E5-erhalt): Branch-Wert 8 mit diesem Seed/`numRuns`.
  ['aussage.aendern.datumBeibehalten', 4],
  // AP-1.30 PR 3b (docs/80 §33 V-130-3-vatersname), am Datenbankergebnis gemessen: Form trägt nach
  // `name.anlegen`/`name.aendern` einen Vatersnamen-Teil (Branch-Wert 202) bzw. `name.aendern` hat
  // ihn gelöscht (Branch-Wert 4) — Schwelle je die Hälfte.
  ['name.vatersname.gesetzt', 101],
  ['name.vatersname.entfernt', 2],
  // AP-1.30 PR 4b (Prüfpfad-Folge zu #156, docs/80 §33 V-130-4-autosave), am Journal gemessen
  // (`_befehlsfolge-koaleszenz.ts`): zusammengefasst (Branch-Wert 102), dabei insert+delete-Paar
  // verdichtet (12), Serienaufruf nach Fensterablauf als neuer Schritt (41), Serienaufruf mit
  // unpassendem `feld` ohne Schlüssel (20) — Schwelle je die Hälfte.
  ['koaleszenz.zusammengefasst', 51],
  ['koaleszenz.verdichtet', 6],
  ['koaleszenz.fensterAbgelaufen', 20],
  ['koaleszenz.feldUnpassend', 10],
  // AP-1.30 PR 10a-b (docs/80 §33 V-130-10a-verdichtet): Teilwechsel-Serien (`mitTeilWechsel: true`,
  // `teilWechselSerieArbitrary()`) verdichten ein insert+delete-Paar, das nicht am Neuaufbau aller
  // `name_part` durch `name.aendern` hängt. Gemessen 158 mit dem heutigen Neuaufbau, 62 mit dem
  // geplanten Teil-Abgleich (U-130-10a-bruecke-erhaelt, lokal angewendet, nicht eingecheckt);
  // Schwelle die Hälfte des KLEINEREN Werts, damit sie den Abgleich trägt. `koaleszenz.verdichtet`
  // (Schwelle 6, oben) steigt damit auf 171 bzw. 63 (vorher 12 bzw. 0 mit Abgleich).
  ['koaleszenz.verdichtet.teilWechsel', 31],
  // AP-1.30 PR 9a-b (Prüfpfad-Folge zu #163, docs/80 §33 V-130-9-d1-datumswert), am Datenbankergebnis
  // gemessen (`_befehlsfolge-datumswert.ts`): Datumsaussage nur mit `datum` angelegt (Branch-Wert 57),
  // per `aussage.aendern` ohne Wert mit `datum` geändert (59) bzw. dabei eine Wertspalte entfernt (71),
  // mit `datumBeibehalten` ohne Wert, Datumsgruppe gleich (120); Ablehnungen mit bitgleichem Bestand:
  // `datumBeibehalten` ohne gespeichertes Datum (56), Nicht-Datumsprädikat ohne Wert mit `datum` (46)
  // bzw. mit `datumBeibehalten` (44), ohne Wert und Datum (39, Schema), Anlegen ohne Wert und Datum
  // (54, Schema) — Schwelle je die Hälfte.
  ['datumswert.anlegen.nurDatum', 28],
  ['datumswert.aendern.nurDatum', 29],
  ['datumswert.aendern.wertEntfernt', 35],
  ['datumswert.aendern.beibehalten', 60],
  ['ablehnung.datumswert.beibehaltenOhneDatum', 28],
  ['ablehnung.datumswert.fremdMitDatum', 23],
  ['ablehnung.datumswert.fremdBeibehalten', 22],
  ['ablehnung.datumswert.fremdOhneWert', 19],
  ['ablehnung.datumswert.anlegenOhneDatum', 27],
  // AP-1.30 PR 9c-b (Prüfpfad-Folge zu #170, docs/80 §33 V-130-9c-b), am Datenbankergebnis gemessen
  // (`_befehlsfolge-kurzbeschreibung.ts`): Kurzbeschreibung angelegt (Branch-Wert 368, auch im
  // Vorlauf), `aussage.aendern` mit `feld: 'wertText'` mit der obersten Transaktion zusammengefasst
  // (121) bzw. als neuer Undo-Schritt (207), gelöscht (140 — der Löschweg, den `undo-bitgleich` damit
  // Schritt für Schritt zurücknimmt) — Schwelle je die Hälfte.
  ['kurzbeschreibung.anlegen', 184],
  ['kurzbeschreibung.aendern.zusammengefasst', 60],
  ['kurzbeschreibung.aendern.neuerSchritt', 103],
  ['kurzbeschreibung.loeschen', 70],
  // AP-1.30 PR 10b (Prüfpfad-Folge zu #189/#193/#194, docs/80 §33 V-130-10b), `mitNamensteilen: true`
  // (`_befehlsfolge-namensteile.ts`), am Datenbankergebnis bzw. am Journal gemessen: die sieben granularen
  // Namensbefehle (Branch-Werte `namensform.anlegen` 275, `.aendern` 156, `.rufnameSetzen` 170,
  // `namensteil.anlegen` 610 — auch als Vorlauf —, `.loeschen` 68, `.aendern` 147, `.verschieben` 74);
  // Umschrift-Form (17); `namensform.aendern`/`namensteil.aendern` zusammengefasst (64/54) bzw. neuer
  // Schritt (90/81); Teil mitten in die Art eingefügt (20); Löschen mit Nachnummerieren (23); Verschieben
  // über den Parkwert (74); Rufname neu gesetzt (80), gewechselt (57), entfernt (33); Ablehnungen mit
  // bitgleichem Bestand: leerer Wert (26), Leerraum im Vornamen (29), Position außerhalb (32), Rufname auf
  // Nicht-Vorname (39), Teil einer fremden Form (35) — Schwelle je die Hälfte. Nebenwirkungen auf die
  // übrigen Zähler (Einschübe zuletzt gezogen, die Hauptfolge bleibt Zug um Zug dieselbe,
  // `befehlsfolge-namensteile-einflechtung.test.ts`): `hauptname.wechseln` 12 → 23 (eine per
  // `namensform.anlegen` angelegte erste Form ist bevorzugt), `nachruecken` 4 → 5,
  // `koaleszenz.zusammengefasst` 263 → 260 und `koaleszenz.verdichtet` 63 → 62 (eine dazwischen
  // eingeflochtene Namensteil-Aktion wird oberste Transaktion und trennt zwei sonst zusammengefasste
  // Aufrufe); alle übrigen unverändert.
  ['befehl:namensform.anlegen', 137],
  ['befehl:namensform.aendern', 78],
  ['befehl:namensform.rufnameSetzen', 85],
  ['befehl:namensteil.anlegen', 305],
  ['befehl:namensteil.loeschen', 34],
  ['befehl:namensteil.aendern', 73],
  ['befehl:namensteil.verschieben', 37],
  ['namensteile.formAnlegen.umschrift', 8],
  ['namensteile.formAendern.zusammengefasst', 32],
  ['namensteile.formAendern.neuerSchritt', 45],
  ['namensteile.teilAendern.zusammengefasst', 27],
  ['namensteile.teilAendern.neuerSchritt', 40],
  ['namensteile.teilAnlegen.eingeschoben', 10],
  ['namensteile.teilLoeschen.nachnummeriert', 11],
  ['namensteile.verschieben.geparkt', 37],
  ['namensteile.rufname.gesetzt', 40],
  ['namensteile.rufname.wechsel', 28],
  ['namensteile.rufname.null', 16],
  ['ablehnung.namensteile.leer', 13],
  ['ablehnung.namensteile.leerraum', 14],
  ['ablehnung.namensteile.position', 16],
  ['ablehnung.namensteile.keinVorname', 19],
  ['ablehnung.namensteile.fremdeForm', 17],
  // AP-1.30 PR 11-0b (Prüfpfad-Folge zu #200/#205/#206, docs/80 §33 V-130-11-0b), `mitUebernehmen: true`
  // (`_befehlsfolge-uebernehmen.ts`), an Zielliste und Stand vorher gemessen (Messwert in Klammern, Schwelle
  // je die Hälfte, abgerundet, mindestens 1): `namensform.uebernehmen` (477, davon Vorlauf 229); Wege gemischt
  // (75), neue Form mit `hauptname: true` (51), Kopf (35), No-op ohne Transaktion (26), E3-Grenzfälle geglättet
  // bzw. dritte Bedingung (13/9); Kopf mit fehlenden Feldern (95), `originalText: ''` an anderem Text (7);
  // umgeordnet (75), Rufname gewechselt (84), Hauptname gewechselt (59); leere Einträge verworfen (91), geleerter
  // Teil entfallen (35); `original_text` (E3 je Aufruf, V-130-fix-uebernehmen-e3): neue Form wortgetreu (57),
  // davon Montage nur der ersten Art (3), `''` (26), bestehende ausdrücklich ohne/mit Teiländerung (7/42),
  // unverändert mitgeschickt und nachgeführt (14), wortgetreu trotz Teiländerung geblieben (13), geglättet bei
  // geänderter Montage (35), neu montiert nach der dritten Bedingung (9); Ablehnungen mit bitgleichem Bestand:
  // Art-Wechsel (18), Leerraum (19), fremde/unbekannte Teil-ID (7/17), Rufname an Nicht-Vorname (23),
  // Umschrift-Bezug selbst/fremde Person/`rolle: null` ohne Ursprung (27/3/15), über die flache Brücke
  // fremde Person/Selbstbezug/Kreis (7/24/17).
  // Entfallen (#206): `uebernehmen.altbestand` — ein verbotener Bezug ist über Befehle nicht mehr herstellbar;
  // der Altbestand steht jetzt in `uebernehmen-altbestand.test.ts` (per Import geschrieben).
  // Nebenwirkungen auf die übrigen Zähler (Einschübe zuletzt gezogen, die übrige Folge bleibt Zug um Zug
  // dieselbe, `befehlsfolge-uebernehmen-einflechtung.test.ts`), gegenüber dem Stand vor diesem PR:
  // `hauptname.wechseln` 23 → 27, `name.anlegen` 200 → 217 (Kreis-Vorstufe), `namensteil.anlegen` 610 → 587,
  // `namensform.rufnameSetzen` 170 → 166, `namensteile.rufname.gesetzt` 80 → 76,
  // `namensteile.teilAendern.zusammengefasst` 54 → 55, `koaleszenz.zusammengefasst` 260 → 256,
  // `koaleszenz.fensterAbgelaufen` 60 → 59, `name.vatersname.entfernt` 6 → 5 (Schwelle 2), `nachruecken` 5 → 4
  // (Schwelle 3); alle übrigen unverändert, alle über ihrer Schwelle.
  ['befehl:namensform.uebernehmen', 238],
  ['uebernehmen.vorlauf', 114],
  ['uebernehmen.gemischt', 37],
  ['uebernehmen.neueForm', 25],
  ['uebernehmen.kopf', 17],
  ['uebernehmen.noop', 13],
  ['uebernehmen.kopf.fehltBleibt', 47],
  ['uebernehmen.kopf.originalTextLeer', 3],
  ['uebernehmen.umgeordnet', 37],
  ['uebernehmen.rufname.wechsel', 42],
  ['uebernehmen.hauptname.gewechselt', 29],
  ['uebernehmen.leer.verworfen', 45],
  ['uebernehmen.leer.entfallen', 17],
  ['uebernehmen.originalText.neueForm', 28],
  ['uebernehmen.originalText.praefixMontage', 1],
  ['uebernehmen.originalText.leer', 13],
  ['uebernehmen.originalText.explizit', 3],
  ['uebernehmen.originalText.explizitMitTeilen', 21],
  ['uebernehmen.originalText.mitgeschicktNachgefuehrt', 7],
  ['uebernehmen.originalText.wortgetreuBleibt', 6],
  ['uebernehmen.originalText.geglaettet', 17],
  ['uebernehmen.originalText.dritteBedingung', 4],
  ['uebernehmen.e3Grenzfall.geglaettet', 6],
  ['uebernehmen.e3Grenzfall.dritteBedingung', 4],
  ['ablehnung.uebernehmen.art', 9],
  ['ablehnung.uebernehmen.leerraum', 9],
  ['ablehnung.uebernehmen.fremd', 3],
  ['ablehnung.uebernehmen.unbekannt', 8],
  ['ablehnung.uebernehmen.keinVorname', 11],
  ['ablehnung.uebernehmen.umschriftSelbst', 13],
  ['ablehnung.uebernehmen.umschriftFremdePerson', 1],
  ['ablehnung.uebernehmen.umschriftOhneUrsprung', 7],
  ['ablehnung.uebernehmen.flachFremdePerson', 3],
  ['ablehnung.uebernehmen.flachSelbst', 12],
  ['ablehnung.uebernehmen.flachKreis', 8],
  // Nachtrag hueter #209 (H2/H3), gemessen mit diesem Seed/`numRuns`: Rufname-Markierung an einem bleibenden
  // Vornamen entfernt (12), `name.aendern` auf die Ursprungsform einer fremden Person (3), `namensform.uebernehmen`
  // mit der Form einer anderen Person (3) — Schwelle je die Hälfte (mindestens 1). Dadurch verschoben (alle über
  // ihrer Schwelle): `flachFremdePerson` 7 → 4, `fremd`/`unbekannt` 7/17 → 5/16, `originalText.explizit` 7 → 5,
  // `leer.entfallen` 35 → 33, `hauptname.gewechselt` 59 → 57, `hauptname.wechseln` 27 → 28.
  ['uebernehmen.rufname.entfernt', 6],
  ['ablehnung.uebernehmen.flachAendernFremdePerson', 1],
  ['ablehnung.uebernehmen.fremdePersonForm', 1],
  // Nach #212 (V-130-fix-uebernehmen-leerraum): jede zweite Leer-Aktion an einer flachen Form mit Leerraum-Teil
  // (Vatersname ' '), der unverändert bzw. „geleert" erhalten bleiben muss (16, Schwelle 8). Dadurch verschoben
  // (alle über ihrer Schwelle): `name.anlegen` 217 → 229, `leer.entfallen` 33 → 29, `noop` 26 → 30,
  // `originalText.geglaettet` 36 → 34, `originalText.wortgetreuBleibt` 15 → 14.
  ['uebernehmen.leerraumTeil.bleibt', 8],
  // Nach #213 (V-130-fix-randleerraum, Regel 3): jede Leer-Aktion arbeitet an einer frischen flachen Form, zur Hälfte
  // mit ungetrimmtem Vatersnamen `'Iwanowitsch '`; mit zusätzlichem Randleerraum zurückgeschickt bleibt er (3),
  // getrimmt wird er bereinigt (3); jede trägt einen angehängten mehrwortigen Rufnamen „Hans Peter“, der
  // unverändert bleibt (Regel 1, 21). Nachtrag hueter #209 H6: leere Einträge mit anderer Art bzw. fremder oder
  // unbekannter ID werden unter Last abgewiesen (je 8). Schwelle je die Hälfte (mindestens 1). Dadurch verschoben
  // (alle über ihrer Schwelle): `name.anlegen` 229 → 237, `hauptname.gewechselt` 57 → 58, `leer.entfallen` 29 → 30.
  ['uebernehmen.randleerraumAltbestand.bleibt', 1],
  ['uebernehmen.mehrwortVorname.bleibt', 10],
  ['uebernehmen.randleerraumAltbestand.bereinigt', 1],
  ['ablehnung.uebernehmen.artLeer', 4],
  ['ablehnung.uebernehmen.fremdLeer', 4],
  // AP-1.30 PR 14P (Prüfpfad-Folge zu #227, docs/80 §33 V-130-14-befehle, -kante, -platzhalter-bleibt, -undo),
  // `mitEntfernen: true` (`_befehlsfolge-entfernen.ts`), am Stand vor dem Befehl gemessen (Messwert in Klammern,
  // Schwelle je die Hälfte, abgerundet): `person.mitAngabenLoeschen` (245) bzw. `person.zumPlatzhalter` (226,
  // Befehl nach `entfernenArt()` auf dem Modellzustand); gelöscht mit Angaben (235), mit eigenem Ereignis (90), mit
  // einem eigenen Ereignis in zwei Rollen (53, keine Kante); zum Platzhalter mit Angaben (146), mit eigenem Ereignis
  // (58), einzige Kante ein geteiltes Ereignis (75), war schon Platzhalter (165), ohne Restangaben als No-op ohne
  // Transaktion und mit bitgleichem Bestand (77); Ablehnungen des jeweils anderen Befehls mit bitgleichem Bestand:
  // `KONFLIKT_PERSON_HAT_BEZIEHUNGEN` (46), `KONFLIKT_PERSON_OHNE_BEZIEHUNGEN` (100).
  // Die Einschübe stehen höchstens sechs Stellen vor dem Ende der Folge (`ENTFERNEN_STELLE_MAX`): uniform über die
  // ganze Folge verteilt entfernten sie früh die meisten Personen und drückten 13 Bestandszähler unter ihre Schwelle
  // (gemessen; u. a. `beteiligung.loeschen` 9, `person.loeschen` 37, `demote` 64). Die übrige Folge bleibt Zug um
  // Zug dieselbe (`befehlsfolge-entfernen-einflechtung.test.ts`); Nebenwirkungen gegenüber dem Stand vor diesem PR,
  // alle über ihrer Schwelle: u. a. `nachruecken` 4 → 3 (Schwelle 3), `beteiligung.loeschen` 16 → 14 (11),
  // `ereignis.aendern` 25 → 21 (19), `name.loeschen` 21 → 18 (14), `negativbefund.loeschen` 15 → 14 (10),
  // `partnerschaft.anlegen` 59 → 56 (44), `demote` 105 → 95 (68), `ereignis.anlegen` 160 → 335 (Vorläufe).
  ['befehl:person.mitAngabenLoeschen', 122],
  ['befehl:person.zumPlatzhalter', 113],
  ['entfernen.loeschen.mitAngaben', 117],
  ['entfernen.loeschen.eigenesEreignis', 45],
  ['entfernen.loeschen.zweiRollen', 26],
  ['entfernen.platzhalter.mitAngaben', 73],
  ['entfernen.platzhalter.eigenesEreignis', 29],
  ['entfernen.platzhalter.nurGeteiltesEreignis', 37],
  ['entfernen.platzhalter.warPlatzhalter', 82],
  ['entfernen.platzhalter.noop', 38],
  ['ablehnung.entfernen.hatBeziehungen', 23],
  ['ablehnung.entfernen.ohneBeziehungen', 50],
]

const zaehler = new Map<Zaehlschluessel, number>()

function zaehle(schluessel: Zaehlschluessel): void {
  zaehler.set(schluessel, (zaehler.get(schluessel) ?? 0) + 1)
}

describe('Invariante: Undo(Aktion) stellt den Datenbestand bitgleich wieder her (ADR-009 §2, 55_Architektur.md §4.9 Punkt 5)', () => {
  // AP-1.30 PR 4b: nur `Date` gefälscht (Timer laufen echt) — der Generator stellt die Uhr je Aufruf
  // (`_befehlsfolge-koaleszenz.ts`, Modul-Kommentar UHR).
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterAll(() => {
    vi.useRealTimers()
  })

  it('jeder einzelne Undo-Schritt einer beliebigen Befehlsfolge (alle registrierten Schreibbefehle, AP-1.12 PR-B) trifft exakt den passenden Vorzustand', () => {
    fc.assert(
      // `mitTeilWechsel` (AP-1.30 PR 10a-b): Hauptfolge und Einschübe Zug um Zug wie ohne die Option,
      // zusätzlich 1–2 Teilwechsel-Serien je Folge (`befehlsfolge-teilwechsel-einflechtung.test.ts`).
      // `mitNamensteilen` (AP-1.30 PR 10b): ebenso, zuletzt eingeflochten 3–6 Aktionen der granularen
      // Namensbefehle (`befehlsfolge-namensteile-einflechtung.test.ts`).
      // `mitUebernehmen` (AP-1.30 PR 11-0b): ebenso, danach eingeflochten 2–4 Aufrufe von
      // `namensform.uebernehmen` (`befehlsfolge-uebernehmen-einflechtung.test.ts`).
      // `mitEntfernen` (AP-1.30 PR 14P): ebenso, zuletzt eingeflochten 3–6 Aufrufe von `person.mitAngabenLoeschen`
      // bzw. `person.zumPlatzhalter` samt Vorläufen und Ablehnungen (`befehlsfolge-entfernen-einflechtung.test.ts`).
      fc.property(befehlsfolgeArbitrary({ profil: 'bestand', mitTeilWechsel: true, mitNamensteilen: true, mitUebernehmen: true, mitEntfernen: true }), (folge) => {
        const db = neueTestDatenbank()
        try {
          const schnappschuesse: string[] = [kanonischerAbzug(db)]
          // Zweige je Undo-Schritt: `schrittZweige[i]` gehört zum Übergang schnappschuesse[i] → [i + 1].
          const schrittZweige: Set<Zweig>[] = []
          // `schrittIds[i]`: `id` der Transaktion, die Undo-Schritt i trägt (Übergang schnappschuesse[i] → [i + 1]).
          // s. Modul-Kommentar Punkt 2 für die Fallunterscheidung (neu / gleich / zurückgefallen).
          const schrittIds: string[] = []

          // Nach jedem Befehl (Aktion, bzw. jedem Serienaufruf — `zwischenSchritt`) aufgerufen.
          const schrittErfassen = (zweige: readonly Zweig[]): void => {
            const jetzt = undoZiel(db)?.id
            const letzteId = schrittIds[schrittIds.length - 1]
            if (jetzt === letzteId) {
              if (jetzt === undefined) {
                return
              }
              // (b) No-op oder Koaleszenz: derselbe Schritt, neuer Nachzustand. Der Vorzustand
              // `schnappschuesse[length - 2]` bleibt der vor dem ERSTEN zusammengefassten Aufruf.
              schnappschuesse[schnappschuesse.length - 1] = kanonischerAbzug(db)
              const letzteZweige = schrittZweige[schrittZweige.length - 1]
              if (letzteZweige === undefined) {
                throw new Error('unerreichbar: eine oberste Transaktion existiert, also auch ein Schritt.')
              }
              for (const z of zweige) {
                letzteZweige.add(z)
              }
              return
            }
            const frueher = jetzt === undefined ? -1 : schrittIds.indexOf(jetzt)
            if (jetzt === undefined || frueher >= 0) {
              // (c) Zurückgefallen: ein Merge ist leer geworden (`versucheZusammenfassen()` → `null`),
              // der jüngste Schritt ist verschwunden, `undoZiel` zeigt auf einen älteren (oder keinen).
              // Die Schritte danach werden ENTFERNT statt ein neuer angehängt — und der jetzige Stand
              // muss der vor dem verschwundenen Schritt sein (bitgleich, zusätzliche Zusicherung).
              schrittIds.length = frueher + 1
              schrittZweige.length = frueher + 1
              schnappschuesse.length = frueher + 2
              expect(kanonischerAbzug(db), 'leerer Merge: Stand gleich dem vor dem verschwundenen Schritt').toBe(schnappschuesse[frueher + 1])
              return
            }
            // (a) Neue Transaktion oben: ein neuer Undo-Schritt.
            schrittIds.push(jetzt)
            schnappschuesse.push(kanonischerAbzug(db))
            schrittZweige.push(new Set(zweige))
          }

          const zustand = neuerZustand()
          for (const aktion of folge) {
            const zweige = aktionAusfuehren(db, zustand, aktion, () => schrittErfassen([]))
            for (const z of zweige) {
              zaehle(z)
            }
            schrittErfassen(zweige)
          }

          const anzahlSchritte = schnappschuesse.length - 1
          for (let schritt = 1; schritt <= anzahlSchritte; schritt += 1) {
            undo(db)
            const erwartet = schnappschuesse[anzahlSchritte - schritt]
            if (erwartet === undefined) {
              throw new Error('unerreichbar: Index liegt per Konstruktion innerhalb von schnappschuesse.')
            }
            expect(kanonischerAbzug(db)).toBe(erwartet)
            if (schrittZweige[anzahlSchritte - schritt]?.has('zitat.entwertet') === true) {
              zaehle('undo.entwertung')
            }
          }

          // Gegenprobe: die Zählung stimmt — nach genau `anzahlSchritte` Rücknahmen ist nichts mehr rücknehmbar.
          expect(undoZiel(db)).toBeUndefined()
        } finally {
          db.close()
        }
      }),
      // Fester Seed + Mindestlaufzahl 300 (CLAUDE.md §13: Determinismus ist Pflicht, Auftragsvorgabe).
      { seed: 20260910, numRuns: 300 },
    )

    // E-B2-1 (c), hueter PR #119 H1/H7 (s. Modul-Kommentar DECKUNGSZÄHLER).
    for (const [z, mainWert] of MAIN_TREFFER) {
      expect(zaehler.get(z) ?? 0, `Deckungszweig ${z} (main ${mainWert})`).toBeGreaterThanOrEqual(Math.ceil(mainWert / 2))
    }
    for (const [z, mindestens] of NEUE_MINDESTTREFFER) {
      expect(zaehler.get(z) ?? 0, `Deckungszweig ${z}`).toBeGreaterThanOrEqual(mindestens)
    }
    const bekannt = new Set<Zaehlschluessel>([...MAIN_TREFFER.map(([z]) => z), ...NEUE_MINDESTTREFFER.map(([z]) => z)])
    const unbekannt = [...zaehler.keys()].filter((z) => z.startsWith('befehl:') && !bekannt.has(z))
    expect(unbekannt, 'befehl:*-Zweige ohne Schwelle in MAIN_TREFFER/NEUE_MINDESTTREFFER').toEqual([])
  }, 180_000)
  // it()-Timeout 180s statt 60s (AP-1.12 PR-B, Nachzug): die erhöhte Demote-Deckung
  // (`minLength: 15`, `_befehlsfolge-generator.ts`) braucht auf dem Windows-CI-Runner
  // beobachtet 79286ms — deutlich über den vorherigen 60000ms, obwohl macOS lokal schneller
  // durchläuft. Das ist eine reine Laufzeit-/Runner-Frage, keine Abschwächung der Prüfung:
  // `numRuns: 300` und `minLength: 15` (Demote-Deckung, hueter-Auflage) bleiben unverändert;
  // 180s lässt auf dem langsameren Runner klaren Sicherheitsabstand samt CI-Lastreserve.
})
