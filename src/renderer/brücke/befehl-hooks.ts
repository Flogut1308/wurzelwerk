// AP-0.9: vorausschauende Renderer-Verdrahtung für den Befehlsbus. Es gibt in AP-0.9 noch KEINEN
// Consumer — die erste Ansicht, die diese Hooks nutzt, kommt mit AP-1.6 (Personenansicht). Analog
// zu `EREIGNIS_KANAELE`, das in AP-0.2 ebenfalls leer angelegt wurde, bevor Phase 1 die ersten
// Kanäle ergänzte (`src/shared/ipc/kanaele.ts`).
//
// Bewusst KEIN Unit-Test im Node-Testlauf: die Hooks hängen an `@tanstack/react-query` (Hook-
// Regeln, brauchen eine React-Render-Umgebung) und an `window.wurzelwerk` (nur im echten Renderer
// über den Preload vorhanden) — beides lässt sich ohne eine echte React-/Browser-Umgebung nicht
// sinnvoll ausführen. `pnpm typen` prüft diese Datei trotzdem mit, `tsconfig.json` schließt
// `src/renderer` ein.
//
// Architekturgrenzen (CLAUDE.md §2/§11): kein `metaKey`, keine Zeichenkettenliterale in JSX (hier
// ohnehin kein JSX), kein direkter Zugriff auf `main`/better-sqlite3/Node — nur `./aufrufen` (die
// typisierte IPC-Brücke) und `window.wurzelwerk.abonnieren` (vom Preload freigegeben).
import { useContext, useEffect } from 'react'
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query'
import type { AppFehler } from '../../shared/fehler/app-fehler'
import type { Ergebnis } from '../../shared/ipc/ergebnis'
import type { Aus, Ein, JournalStatusNutzlast, KontexttasteNutzlast, ProjektGeschlossenNutzlast, UndoErgebnis } from '../../shared/ipc/vertrag'
import {
  datenGeaendertNutzlastSchema,
  journalStatusNutzlastSchema,
  kontexttasteNutzlastSchema,
  projektGeschlossenNutzlastSchema,
  zustandsbibliothekOeffnenNutzlastSchema,
} from '../../shared/schemata/ereignisse'
import { aufrufen } from './aufrufen'
import {
  SchreibBeobachterKontext,
  beobachtetAusfuehren,
  schreibFeldAussageAendern,
  schreibFeldElternschaftAendern,
  schreibFeldEreignisAendern,
  schreibFeldNameAendern,
  schreibFeldPersonFeldSetzen,
} from './schreib-beobachter'
import { NACHLADEN_ZEITGRENZE_MS, istRuecknahme, type NachladenMelder } from './nachladen-stand'

/**
 * Entpackt ein `Ergebnis<T>` zu `T` oder wirft den enthaltenen `AppFehler` — TanStack Query fängt
 * einen geworfenen Fehler sowohl in einer `mutationFn` (hier) als auch in einer `queryFn`
 * (`../brücke/abfrage-hooks.ts`) selbst und reicht ihn als `error` durch, das ist hier der
 * gewünschte Weg, ohne ein zweites Ergebnis-Protokoll im Renderer nachzubilden. Benannt exportiert,
 * damit `abfrage-hooks.ts` (AP-1.6) dieselbe Entpackung verwendet statt sie zu verdoppeln.
 */
export async function ergebnisEntpacken<T>(versprechen: Promise<Ergebnis<T>>): Promise<T> {
  const ergebnis = await versprechen
  if (!ergebnis.ok) {
    throw ergebnis.fehler
  }
  return ergebnis.daten
}

export function usePersonAnlegen(): UseMutationResult<{ readonly id: string }, AppFehler, Ein<'befehl:person.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:person.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:person.anlegen', ein)),
  })
}

/** `befehl:person.feldSetzen`. Ein Autosave-Schreibweg: meldet sich beim `SchreibBeobachter` der
 * umgebenden Ansicht (Speicherstatus im Editor, AP-1.30 PR 7c), ohne einen läuft er unverändert. */
export function usePersonFeldSetzen(): UseMutationResult<null, AppFehler, Ein<'befehl:person.feldSetzen'>> {
  const beobachter = useContext(SchreibBeobachterKontext)
  return useMutation({
    mutationFn: (ein: Ein<'befehl:person.feldSetzen'>) =>
      beobachtetAusfuehren(beobachter, schreibFeldPersonFeldSetzen(ein), () => ergebnisEntpacken(aufrufen('befehl:person.feldSetzen', ein))),
  })
}

export function usePersonLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:person.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:person.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:person.loeschen', ein)),
  })
}

/** `befehl:person.mitAngabenLoeschen` (AP-1.30 PR 14d; Hook PR 14f) — „Person löschen" einer Person OHNE Beziehungen nach
 * Bestätigung. Bewusst OHNE `SchreibBeobachter` wie `useElternschaftLoeschen`: „erneut versuchen" im Kopf würde ein
 * gescheitertes Löschen ohne die Bestätigung wiederholen (hueter #218). */
export function usePersonMitAngabenLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:person.mitAngabenLoeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:person.mitAngabenLoeschen'>) => ergebnisEntpacken(aufrufen('befehl:person.mitAngabenLoeschen', ein)),
  })
}

/** `befehl:person.zumPlatzhalter` (AP-1.30 PR 14d; Hook PR 14f) — „Person löschen" einer Person MIT Beziehungen: sie wird
 * zum Platzhalter. Nach Bestätigung, ohne `SchreibBeobachter` (Begründung wie `usePersonMitAngabenLoeschen`). */
export function usePersonZumPlatzhalter(): UseMutationResult<null, AppFehler, Ein<'befehl:person.zumPlatzhalter'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:person.zumPlatzhalter'>) => ergebnisEntpacken(aufrufen('befehl:person.zumPlatzhalter', ein)),
  })
}

/** `befehl:name.anlegen` (AP-1.12, AP-1.14a: erster Konsument — die Kernfelder-Schreibmaske). */
export function useNameAnlegen(): UseMutationResult<{ readonly id: string }, AppFehler, Ein<'befehl:name.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:name.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:name.anlegen', ein)),
  })
}

/** `befehl:name.aendern` (AP-1.12, AP-1.14a). Autosave-Schreibweg mit `SchreibBeobachter` wie
 * `usePersonFeldSetzen` (AP-1.30 PR 7c). */
export function useNameAendern(): UseMutationResult<null, AppFehler, Ein<'befehl:name.aendern'>> {
  const beobachter = useContext(SchreibBeobachterKontext)
  return useMutation({
    mutationFn: (ein: Ein<'befehl:name.aendern'>) =>
      beobachtetAusfuehren(beobachter, schreibFeldNameAendern(ein), () => ergebnisEntpacken(aufrufen('befehl:name.aendern', ein))),
  })
}

/** `befehl:name.loeschen` (AP-1.12, AP-1.14a). */
export function useNameLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:name.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:name.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:name.loeschen', ein)),
  })
}

/** `befehl:hauptname.wechseln` (AP-1.33; Hook AP-1.30 PR 11c-1) — „Als Hauptname" auf einer Karte im Reiter
 * „Namen". Ein Einzelschritt ohne `SchreibBeobachter` wie `useNameLoeschen`. */
export function useHauptnameWechseln(): UseMutationResult<null, AppFehler, Ein<'befehl:hauptname.wechseln'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:hauptname.wechseln'>) => ergebnisEntpacken(aufrufen('befehl:hauptname.wechseln', ein)),
  })
}

/** `befehl:namensform.uebernehmen` (AP-1.30 PR 11-0; Hook PR 11c-1) — „Übernehmen" im Modal „Namensform
 * bearbeiten": die ganze Form in einem Schritt (V-130-11-E1). Kein Autosave-Wert (das Modal schreibt nur auf
 * ausdrücklichen Wunsch), darum ohne `SchreibBeobachter` wie `useAussageAnlegen`. */
export function useNamensformUebernehmen(): UseMutationResult<{ readonly id: string }, AppFehler, Ein<'befehl:namensform.uebernehmen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:namensform.uebernehmen'>) => ergebnisEntpacken(aufrufen('befehl:namensform.uebernehmen', ein)),
  })
}

/** `befehl:elternschaft.aendern` (AP-1.12; Hook AP-1.30 PR 12c, Reiter „Beziehungen") — Typwechsel einer Kante.
 * Mit `SchreibBeobachter`, damit der Speicherstatus im Kopf den Schreibvorgang zeigt. Der Befehl ersetzt die
 * ganze Zeile: der Aufrufer schickt die Notiz immer mit (V-130-12-notiz-erhalten). */
export function useElternschaftAendern(): UseMutationResult<null, AppFehler, Ein<'befehl:elternschaft.aendern'>> {
  const beobachter = useContext(SchreibBeobachterKontext)
  return useMutation({
    mutationFn: (ein: Ein<'befehl:elternschaft.aendern'>) =>
      beobachtetAusfuehren(beobachter, schreibFeldElternschaftAendern(ein), () => ergebnisEntpacken(aufrufen('befehl:elternschaft.aendern', ein))),
  })
}

/** `befehl:elternschaft.loeschen` (AP-1.12; Hook AP-1.30 PR 12c) — „Trennen" einer Elternkante nach Bestätigung.
 * Bewusst OHNE `SchreibBeobachter` wie `useNameLoeschen`: „erneut versuchen" im Kopf würde ein gescheitertes
 * Löschen ohne die Bestätigung wiederholen (docs/80 §33 V-130-12-schreibwege). */
export function useElternschaftLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:elternschaft.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:elternschaft.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:elternschaft.loeschen', ein)),
  })
}

/** `befehl:partnerschaft.loeschen` (AP-1.12; Hook AP-1.30 PR 12c) — „Trennen" einer Partnerschaft nach Bestätigung,
 * ohne `SchreibBeobachter` (Begründung wie `useElternschaftLoeschen`). */
export function usePartnerschaftLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:partnerschaft.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:partnerschaft.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:partnerschaft.loeschen', ein)),
  })
}

/** `befehl:ort.anlegen` (AP-1.13 PR-C, docs/71 §3.2) — die feste Schlusszeile des `Ortsfeld`s. */
export function useOrtAnlegen(): UseMutationResult<{ readonly id: string }, AppFehler, Ein<'befehl:ort.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ort.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:ort.anlegen', ein)),
  })
}

/** `befehl:ort.aendern` (AP-1.16 PR-C, Orte-Pflege-Ansicht). */
export function useOrtAendern(): UseMutationResult<null, AppFehler, Ein<'befehl:ort.aendern'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ort.aendern'>) => ergebnisEntpacken(aufrufen('befehl:ort.aendern', ein)),
  })
}

/** `befehl:ortsname.anlegen` (AP-1.16 PR-C, Orte-Pflege-Ansicht: „Namen hinzufügen"). */
export function useOrtsnameAnlegen(): UseMutationResult<{ readonly id: string }, AppFehler, Ein<'befehl:ortsname.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ortsname.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:ortsname.anlegen', ein)),
  })
}

/** `befehl:ortsname.aendern` (AP-1.16 PR-C, Orte-Pflege-Ansicht: Inline-Bearbeiten einer Namenszeile). */
export function useOrtsnameAendern(): UseMutationResult<null, AppFehler, Ein<'befehl:ortsname.aendern'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ortsname.aendern'>) => ergebnisEntpacken(aufrufen('befehl:ortsname.aendern', ein)),
  })
}

/** `befehl:ortsname.loeschen` (AP-1.16 PR-C, Orte-Pflege-Ansicht: „Entfernen"). */
export function useOrtsnameLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:ortsname.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ortsname.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:ortsname.loeschen', ein)),
  })
}

/** `befehl:ortszugehoerigkeit.anlegen` (AP-1.16 PR-C, Orte-Pflege-Ansicht: „Zugehörigkeit hinzufügen"). */
export function useOrtszugehoerigkeitAnlegen(): UseMutationResult<{ readonly id: string }, AppFehler, Ein<'befehl:ortszugehoerigkeit.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ortszugehoerigkeit.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:ortszugehoerigkeit.anlegen', ein)),
  })
}

/** `befehl:ortszugehoerigkeit.aendern` (AP-1.16 PR-C, Orte-Pflege-Ansicht: Inline-Bearbeiten der Gültigkeit). */
export function useOrtszugehoerigkeitAendern(): UseMutationResult<null, AppFehler, Ein<'befehl:ortszugehoerigkeit.aendern'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ortszugehoerigkeit.aendern'>) => ergebnisEntpacken(aufrufen('befehl:ortszugehoerigkeit.aendern', ein)),
  })
}

/** `befehl:ortszugehoerigkeit.loeschen` (AP-1.16 PR-C, Orte-Pflege-Ansicht: „Entfernen"). */
export function useOrtszugehoerigkeitLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:ortszugehoerigkeit.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ortszugehoerigkeit.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:ortszugehoerigkeit.loeschen', ein)),
  })
}

/** `befehl:ort-externe-id.anlegen` (AP-1.16 PR-C, Orte-Pflege-Ansicht: „Externe Kennung hinzufügen"). */
export function useOrtExterneIdAnlegen(): UseMutationResult<null, AppFehler, Ein<'befehl:ort-externe-id.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ort-externe-id.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:ort-externe-id.anlegen', ein)),
  })
}

/** `befehl:ort-externe-id.loeschen` (AP-1.16 PR-C, Orte-Pflege-Ansicht: „Entfernen"). */
export function useOrtExterneIdLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:ort-externe-id.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ort-externe-id.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:ort-externe-id.loeschen', ein)),
  })
}

/** `befehl:archiv.anlegen` (AP-1.17 PR-A1, PR-C1) — die feste Schlusszeile des `Archivfeld`s. */
export function useArchivAnlegen(): UseMutationResult<{ readonly id: string }, AppFehler, Ein<'befehl:archiv.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:archiv.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:archiv.anlegen', ein)),
  })
}

/** `befehl:archiv.aendern` (AP-1.17 PR-A1, PR-C1, Quelle-Pflege-Ansicht). */
export function useArchivAendern(): UseMutationResult<null, AppFehler, Ein<'befehl:archiv.aendern'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:archiv.aendern'>) => ergebnisEntpacken(aufrufen('befehl:archiv.aendern', ein)),
  })
}

/** `befehl:quelle.anlegen` (AP-1.17 PR-A2, PR-C1) — Einstiegspunkt „Quelle anlegen" am
 * Belegapparat des Profils (`beleg-liste.tsx`). */
export function useQuelleAnlegen(): UseMutationResult<{ readonly id: string }, AppFehler, Ein<'befehl:quelle.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:quelle.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:quelle.anlegen', ein)),
  })
}

/** `befehl:quelle.aendern` (AP-1.17 PR-A2, PR-C1, Quelle-Pflege-Ansicht). */
export function useQuelleAendern(): UseMutationResult<null, AppFehler, Ein<'befehl:quelle.aendern'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:quelle.aendern'>) => ergebnisEntpacken(aufrufen('befehl:quelle.aendern', ein)),
  })
}

/** `befehl:zitat.anlegen` (AP-1.17 PR-A3, PR-C1, Quelle-Pflege-Ansicht: „Zitat hinzufügen"). */
export function useZitatAnlegen(): UseMutationResult<{ readonly id: string }, AppFehler, Ein<'befehl:zitat.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:zitat.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:zitat.anlegen', ein)),
  })
}

/** `befehl:zitat.aendern` (AP-1.17 PR-A3, PR-C1, Quelle-Pflege-Ansicht: Inline-Bearbeiten eines Zitats). */
export function useZitatAendern(): UseMutationResult<null, AppFehler, Ein<'befehl:zitat.aendern'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:zitat.aendern'>) => ergebnisEntpacken(aufrufen('befehl:zitat.aendern', ein)),
  })
}

/** `befehl:zitat.loeschen` (AP-1.17 PR-A3, PR-C1, Quelle-Pflege-Ansicht: „Entfernen"). */
export function useZitatLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:zitat.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:zitat.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:zitat.loeschen', ein)),
  })
}

/** `befehl:negativbefund.anlegen` (AP-1.17 PR-A4, PR-C2) — das „Negativbefund hinzufügen"-Formular
 * im Profil (`negativbefund-abschnitt.tsx`). */
export function useNegativbefundAnlegen(): UseMutationResult<{ readonly id: string }, AppFehler, Ein<'befehl:negativbefund.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:negativbefund.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:negativbefund.anlegen', ein)),
  })
}

/** `befehl:negativbefund.aendern` (AP-1.17 PR-A4, PR-C2, Negativbefund-Abschnitt: Inline-Bearbeiten). */
export function useNegativbefundAendern(): UseMutationResult<null, AppFehler, Ein<'befehl:negativbefund.aendern'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:negativbefund.aendern'>) => ergebnisEntpacken(aufrufen('befehl:negativbefund.aendern', ein)),
  })
}

/** `befehl:negativbefund.loeschen` (AP-1.17 PR-A4, PR-C2, Negativbefund-Abschnitt: „Entfernen"). */
export function useNegativbefundLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:negativbefund.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:negativbefund.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:negativbefund.loeschen', ein)),
  })
}

/** `befehl:ereignis.anlegen` (AP-1.12, AP-1.15 PR-A: erster Konsument — das Ereignis-Neu-Formular
 * der Profil-Bearbeitungsseite schreibt ALLE gesammelten Beteiligten in EINEM Aufruf, Variante A). */
export function useEreignisAnlegen(): UseMutationResult<{ readonly id: string }, AppFehler, Ein<'befehl:ereignis.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ereignis.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:ereignis.anlegen', ein)),
  })
}

/** `befehl:ereignis.aendern` (AP-1.12; Hook AP-1.30 PR 9a, für den Reiter Person). Autosave-Schreibweg
 * mit `SchreibBeobachter` wie `useNameAendern`; der Befehl ersetzt die ganze Ereigniszeile. */
export function useEreignisAendern(): UseMutationResult<null, AppFehler, Ein<'befehl:ereignis.aendern'>> {
  const beobachter = useContext(SchreibBeobachterKontext)
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ereignis.aendern'>) =>
      beobachtetAusfuehren(beobachter, schreibFeldEreignisAendern(ein), () => ergebnisEntpacken(aufrufen('befehl:ereignis.aendern', ein))),
  })
}

/** `befehl:aussage.anlegen` (AP-1.12; Hook AP-1.30 PR 9a). Kein Autosave-Schreibweg — Anlegen ist ein
 * einzelner Schritt, darum ohne `SchreibBeobachter` (U-130-7c-status-umfang). */
export function useAussageAnlegen(): UseMutationResult<{ readonly id: string }, AppFehler, Ein<'befehl:aussage.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:aussage.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:aussage.anlegen', ein)),
  })
}

/** `befehl:aussage.aendern` (AP-1.29 PR-A; Hook AP-1.30 PR 9a). Autosave-Schreibweg mit
 * `SchreibBeobachter`; den Befehl baut `aussageAendernEinAus` (profil-aussage-logik.ts) aus dem
 * Lesemodell, damit kein Feld verloren geht. */
export function useAussageAendern(): UseMutationResult<null, AppFehler, Ein<'befehl:aussage.aendern'>> {
  const beobachter = useContext(SchreibBeobachterKontext)
  return useMutation({
    mutationFn: (ein: Ein<'befehl:aussage.aendern'>) =>
      beobachtetAusfuehren(beobachter, schreibFeldAussageAendern(ein), () => ergebnisEntpacken(aufrufen('befehl:aussage.aendern', ein))),
  })
}

/** `befehl:aussage.loeschen` (AP-1.12; Hook AP-1.30 PR 9a). Ohne `SchreibBeobachter` wie Anlegen. */
export function useAussageLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:aussage.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:aussage.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:aussage.loeschen', ein)),
  })
}

/** `befehl:aussage_zitat.anlegen` (AP-1.29 PR-A; Hook AP-1.30 PR 9d, Beleg-Wähler im Reiter Person).
 * Ein Einzelschritt je Verknüpfung (V-130-9d E2), kein Autosave-Wert — darum ohne `SchreibBeobachter`
 * wie `useAussageAnlegen`. */
export function useAussageZitatAnlegen(): UseMutationResult<null, AppFehler, Ein<'befehl:aussage_zitat.anlegen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:aussage_zitat.anlegen'>) => ergebnisEntpacken(aufrufen('befehl:aussage_zitat.anlegen', ein)),
  })
}

/** `befehl:aussage_zitat.aendern` (AP-1.34 PR-C1b; Hook AP-1.30 PR 9d-2) — im Beleg-Wähler nur, um eine
 * Verknüpfung an der Existenz-Aussage eines Ereignisses von `datum`/`ort` auf NULL zu erweitern
 * (V-130-9d2 F3). Einzelschritt ohne `SchreibBeobachter` wie `useAussageZitatAnlegen`. */
export function useAussageZitatAendern(): UseMutationResult<null, AppFehler, Ein<'befehl:aussage_zitat.aendern'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:aussage_zitat.aendern'>) => ergebnisEntpacken(aufrufen('befehl:aussage_zitat.aendern', ein)),
  })
}

/** `befehl:aussage_zitat.loeschen` (AP-1.29 PR-A; Hook AP-1.30 PR 9d) — „Verknüpfung entfernen": nur
 * die Verknüpfung, das Zitat bleibt (V-130-9d E10). Einzelschritt ohne `SchreibBeobachter`. */
export function useAussageZitatLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:aussage_zitat.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:aussage_zitat.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:aussage_zitat.loeschen', ein)),
  })
}

/** `befehl:ereignis.loeschen` (AP-1.12, AP-1.15 PR-A) — löscht das gesamte Ereignis (alle
 * Beteiligungen), anders als `useBeteiligungLoeschen` unten (nur die eigene Teilnahme). */
export function useEreignisLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:ereignis.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:ereignis.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:ereignis.loeschen', ein)),
  })
}

/** `befehl:beteiligung.loeschen` (AP-1.15 PR-A, Variante A) — entfernt NUR die Teilnahme EINER
 * Person an EINEM Ereignis; das Ereignis selbst bleibt bestehen. */
export function useBeteiligungLoeschen(): UseMutationResult<null, AppFehler, Ein<'befehl:beteiligung.loeschen'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:beteiligung.loeschen'>) => ergebnisEntpacken(aufrufen('befehl:beteiligung.loeschen', ein)),
  })
}

/**
 * Invalidiert pauschal den gesamten `@tanstack/react-query`-Cache nach jedem `ereignis:
 * datenGeaendert`-Push (D-EREIGNIS: die Nutzlast trägt kein `betroffen`-Feld, es gibt also nichts
 * Selektives nachzuführen). Kein Consumer vor AP-1.6, siehe Modul-Kommentar. Meldet zusätzlich an
 * `nachladen` (U-130-nachladen-undo-vor-echo), wann eine Rücknahme im Cache angekommen ist. `nutzlast` kommt als
 * `unknown` vom Preload — `datenGeaendertNutzlastSchema.parse(...)` prüft sie, bevor invalidiert
 * wird (AP-0.20: dieselbe Härtung wie bei `useJournalStatusAbo` unten, jetzt für jeden
 * `ereignis:`-Hook Regel statt Ausnahme).
 */
export function useDatenGeaendertAbo(nachladen: NachladenMelder): void {
  const queryClient = useQueryClient()
  useEffect(() => {
    return window.wurzelwerk.abonnieren('ereignis:datenGeaendert', (nutzlast) => {
      const ereignis = datenGeaendertNutzlastSchema.parse(nutzlast)
      // U-130-nachladen-undo-vor-echo: Rücknahmen und das Ende jeder Invalidierung melden, damit der
      // Autosave-Hook ein Undo auch dann erkennt, wenn der nachgeladene Wert gleich bleibt
      // (`nachladen-stand.ts`). `invalidateQueries` löst sich erst nach dem Neuladen der aktiven Abfragen.
      // `fertig` kommt IMMER (hueter PR #174 H2): bei Erfolg, Fehlschlag, synchronem Wurf und
      // spätestens nach `NACHLADEN_ZEITGRENZE_MS` — sonst bliebe der Autosave dauerhaft im
      // Wartezustand. `fertig` ist idempotent; ein synchroner Wurf wird nach dem Aufräumen
      // weitergeworfen (sichtbar wie vorher, nicht verschluckt).
      const fertig = nachladen.invalidierungBegonnen(istRuecknahme(ereignis.ursache))
      const zeitgrenze = setTimeout(fertig, NACHLADEN_ZEITGRENZE_MS)
      const abschliessen = (): void => {
        clearTimeout(zeitgrenze)
        fertig()
      }
      try {
        void queryClient.invalidateQueries().then(abschliessen, abschliessen)
      } catch (fehler) {
        abschliessen()
        throw fehler
      }
    })
  }, [queryClient, nachladen])
}

/**
 * Reicht jeden `ereignis:journalStatus`-Push an `setter` weiter (Grundlage für den Undo/Redo-
 * Menüzustand, AP-0.10). `nutzlast` kommt als `unknown` vom Preload (`global.d.ts`) — ein
 * `ereignis:`-Push durchläuft (anders als `befehl:`/`abfrage:`) nie `src/main/ipc/huelle.ts`,
 * darum prüft `journalStatusNutzlastSchema.parse(...)` hier selbst, statt einem unbegründeten
 * `as` zu vertrauen (CLAUDE.md §4, AP-0.9-Hüter-Auflage).
 */
export function useJournalStatusAbo(setter: (status: JournalStatusNutzlast) => void): void {
  useEffect(() => {
    return window.wurzelwerk.abonnieren('ereignis:journalStatus', (nutzlast) => {
      setter(journalStatusNutzlastSchema.parse(nutzlast))
    })
  }, [setter])
}

/**
 * Reicht jeden `ereignis:projektGeschlossen`-Push an `bei` weiter (AP-0.20) — u. a. für die
 * Start-Ansicht, die dann auf den Startzustand zurückfällt, auch wenn `projektSchliessen()` nicht
 * über ihren eigenen Button, sondern hinter ihrem Rücken ausgelöst wurde (z. B. eine spätere
 * Wiederherstellung). `nutzlast` kommt als `unknown` vom Preload, `projektGeschlossenNutzlastSchema.parse`
 * prüft sie — dieselbe Begründung wie bei `useJournalStatusAbo` oben.
 */
export function useProjektGeschlossenAbo(bei: (nutzlast: ProjektGeschlossenNutzlast) => void): void {
  useEffect(() => {
    return window.wurzelwerk.abonnieren('ereignis:projektGeschlossen', (nutzlast) => {
      bei(projektGeschlossenNutzlastSchema.parse(nutzlast))
    })
  }, [bei])
}

/**
 * Reicht jeden `ereignis:zustandsbibliothekOeffnen`-Push an `bei` weiter (AP-1.11) — der
 * Menüpunkt „Entwicklung → Zustandsbibliothek" (nur `!app.isPackaged`) schaltet damit die Ansicht
 * im Renderer um, analog zu `useProjektGeschlossenAbo` oben. `nutzlast` ist immer `null`
 * (`ZustandsbibliothekOeffnenNutzlast`); `zustandsbibliothekOeffnenNutzlastSchema.parse` prüft das
 * trotzdem, aus derselben Begründung wie bei den anderen `ereignis:`-Hooks (kein `as`, CLAUDE.md §4).
 */
export function useZustandsbibliothekOeffnenAbo(bei: () => void): void {
  useEffect(() => {
    return window.wurzelwerk.abonnieren('ereignis:zustandsbibliothekOeffnen', (nutzlast) => {
      zustandsbibliothekOeffnenNutzlastSchema.parse(nutzlast)
      bei()
    })
  }, [bei])
}

/**
 * Reicht jeden `ereignis:kontexttaste`-Push an `bei` weiter (AP-1.30 PR 7c, Tasten 1…8 im Editor).
 * Der Hauptprozess hat Modifikatoren, Wiederholung und IME bereits ausgeschlossen; ob die Taste
 * wirkt (Fokus, offene Schublade), entscheidet der Abonnent. `kontexttasteNutzlastSchema.parse`
 * prüft die Nutzlast wie bei den anderen `ereignis:`-Hooks (kein `as`, CLAUDE.md §4).
 */
export function useKontexttasteAbo(bei: (nutzlast: KontexttasteNutzlast) => void): void {
  useEffect(() => {
    return window.wurzelwerk.abonnieren('ereignis:kontexttaste', (nutzlast) => {
      bei(kontexttasteNutzlastSchema.parse(nutzlast))
    })
  }, [bei])
}

/** `befehl:journal.undo` (55_Architektur.md §4.7/§4.9, AP-0.10) — nimmt die neueste rücknehmbare Transaktion zurück. */
export function useJournalUndo(): UseMutationResult<UndoErgebnis, AppFehler, void> {
  return useMutation({
    mutationFn: () => ergebnisEntpacken(aufrufen('befehl:journal.undo', null)),
  })
}

/** `befehl:journal.redo` (55_Architektur.md §4.7/§4.9, AP-0.10) — wiederholt die älteste zurückgenommene Transaktion. */
export function useJournalRedo(): UseMutationResult<UndoErgebnis, AppFehler, void> {
  return useMutation({
    mutationFn: () => ergebnisEntpacken(aufrufen('befehl:journal.redo', null)),
  })
}

/** `befehl:import.dateiWaehlen` (AP-1.4b, S-10) — öffnet den nativen Datei-Öffnen-Dialog, liefert den Pfad oder `null`. */
export function useImportDateiWaehlen(): UseMutationResult<Aus<'befehl:import.dateiWaehlen'>, AppFehler, void> {
  return useMutation({
    mutationFn: () => ergebnisEntpacken(aufrufen('befehl:import.dateiWaehlen', null)),
  })
}

/** `befehl:import.trockenlauf` (AP-1.4a/1.4b, S-11) — echter Import in einer zurückgerollten Transaktion, liefert den Bericht. */
export function useImportTrockenlauf(): UseMutationResult<Aus<'befehl:import.trockenlauf'>, AppFehler, Ein<'befehl:import.trockenlauf'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:import.trockenlauf'>) => ergebnisEntpacken(aufrufen('befehl:import.trockenlauf', ein)),
  })
}

/** `befehl:import.ausfuehren` (AP-1.5/1.4b, S-13) — schreibt den Import wirklich, liefert denselben Berichtstyp wie der Trockenlauf. */
export function useImportAusfuehren(): UseMutationResult<Aus<'befehl:import.ausfuehren'>, AppFehler, Ein<'befehl:import.ausfuehren'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:import.ausfuehren'>) => ergebnisEntpacken(aufrufen('befehl:import.ausfuehren', ein)),
  })
}

/** `befehl:import.berichtSpeichern` (AP-1.4b, S-11/S-13, F-03) — schreibt den gehaltenen Bericht als Text, liefert den Zielpfad oder `null`. */
export function useImportBerichtSpeichern(): UseMutationResult<Aus<'befehl:import.berichtSpeichern'>, AppFehler, Ein<'befehl:import.berichtSpeichern'>> {
  return useMutation({
    mutationFn: (ein: Ein<'befehl:import.berichtSpeichern'>) => ergebnisEntpacken(aufrufen('befehl:import.berichtSpeichern', ein)),
  })
}
