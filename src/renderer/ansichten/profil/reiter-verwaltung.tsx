import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { kennungAnzeige } from '../../../core/person/kennung'
import type { AppFehler } from '../../../shared/fehler/app-fehler'
import type { BeschreibungUebersetzer } from '../../../shared/i18n/transaktions-beschreibung'
import type { PersonDetailAus } from '../../../shared/schemata/person-detail'
import { Modal } from '../../bausteine/modal'
import { personennameText } from '../../bausteine/personenname-anzeige'
import { Schaltflaeche } from '../../bausteine/schaltflaeche'
import { Text } from '../../bausteine/text'
import { useJournalVerlauf } from '../../brücke/abfrage-hooks'
import { usePersonMitAngabenLoeschen, usePersonZumPlatzhalter } from '../../brücke/befehl-hooks'
import { verlaufTextUebersetzen, verlaufZeilen, verlaufZeitUebersetzen } from './editor-rechte-spalte-logik'
import { useMinutentakt } from './editor-speicherstatus'
import { herkunftZeilen, loeschenAnsicht, verlaufGrenzeErreicht, VERLAUF_VERWALTUNG_GRENZE, VERWALTUNG_VERLAUF_ID, type LoeschenAnsicht } from './reiter-verwaltung-logik'
import './reiter-verwaltung.css'

export interface ReiterVerwaltungProps {
  readonly personId: string
  readonly daten: PersonDetailAus
  /**
   * Die Person ist gelöscht (nicht: zum Platzhalter gemacht): der Aufrufer schließt Editor und Profil-Überlagerung
   * und legt den Fokus auf die Liste (V-130-14-nach-loeschen). Der Reiter hängt dabei selbst aus.
   */
  readonly aufGeloescht: () => void
}

/**
 * Reiter „Verwaltung" (AP-1.30 PR 14f; docs/80 §33 V-130-14-dialog, -dialog-texte, -platzhalter-bleibt,
 * -nach-loeschen, -herkunft, -verlauf, -design-review): Kennung, Herkunft des Datensatzes, Verlauf der Person,
 * „Zusammenführen" (gesperrt bis Phase 4) und „Person löschen".
 *
 * **Löschen:** ein Eintrag für beide Fälle, die Zeile darunter nennt ihn. Welcher Fall gilt, sagt
 * `person.detail.entfernen_art` (dieselbe Kernregel wie die Vorbedingung der Befehle): ohne Beziehungen
 * `person.mitAngabenLoeschen`, mit Beziehungen `person.zumPlatzhalter`. Der Dialog friert den Fall beim Öffnen ein: was
 * bestätigt wird, ist genau das, was er zeigt — ändert sich die Lage dahinter (z. B. per Rückgängig im Menü), lehnt
 * der Server mit `KONFLIKT_*` ab und der Fehler steht im Dialog, statt etwas anderes zu tun als bestätigt.
 * Beide Befehle laufen OHNE `SchreibBeobachter`: „erneut versuchen" im Kopf würde sonst ohne Bestätigung wiederholen.
 *
 * Kein Dateipfad: die Herkunft zeigt nur den Dateinamen (`person.detail`), der Verlauf bildet seinen Text über
 * `verlaufText` (ein Import ist „Import · n Änderungen", seine Beschreibung mit dem Pfad wird nie gelesen).
 */
export function ReiterVerwaltung({ personId, daten, aufGeloescht }: ReiterVerwaltungProps) {
  const { t, i18n } = useTranslation('profil')
  const { t: tAllgemein } = useTranslation('allgemein')
  const { t: tFehler } = useTranslation('fehler')
  const ueberschriftRef = useRef<HTMLHeadingElement | null>(null)
  const kennungTitelId = useId()
  const herkunftTitelId = useId()
  const zusammenfuehrenTitelId = useId()
  const loeschenTitelId = useId()
  const zusammenfuehrenHinweisId = useId()
  const loeschenHinweisId = useId()

  const mitAngabenLoeschen = usePersonMitAngabenLoeschen()
  const zumPlatzhalter = usePersonZumPlatzhalter()
  const [dialog, setDialog] = useState<LoeschenAnsicht | null>(null)
  const [fehler, setFehler] = useState<AppFehler | null>(null)
  const fokusAufUeberschrift = useRef(false)

  // Fokus nach „zum Platzhalter" (V-130-14-nach-loeschen): als Effekt auf das Schließen des Dialogs, damit er NACH
  // dessen Fokusrückgabe wirkt (das Aufräumen des Dialogs läuft im selben Commit zuerst) — die Rückgabe ginge an
  // den inzwischen gesperrten Knopf und liefe ins Leere. Ein Ref statt eines Zustands: nichts muss neu zeichnen.
  useEffect(() => {
    if (dialog !== null || !fokusAufUeberschrift.current) return
    fokusAufUeberschrift.current = false
    ueberschriftRef.current?.focus()
  }, [dialog])

  const uebersetzen: BeschreibungUebersetzer = (schluessel, optionen) => (optionen === undefined ? i18n.t(schluessel) : i18n.t(schluessel, optionen))
  const datumText = (zeitpunkt: number): string => verlaufZeitUebersetzen({ art: 'absolut', zeitpunkt }, uebersetzen)

  const verlaufAbfrage = useJournalVerlauf({ grenze: VERLAUF_VERWALTUNG_GRENZE, personId })
  const [mitRelativerZeit, setMitRelativerZeit] = useState(false)
  const jetzt = useMinutentakt(mitRelativerZeit)
  const zeilen = verlaufAbfrage.isSuccess ? verlaufZeilen(verlaufAbfrage.data, jetzt, VERLAUF_VERWALTUNG_GRENZE) : []
  const relativ = zeilen.some((zeile) => zeile.zeit.art === 'relativ')
  if (relativ !== mitRelativerZeit) setMitRelativerZeit(relativ)

  const loeschen = loeschenAnsicht(daten.entfernen_art, daten.kopf.ist_platzhalter)
  const name = personennameText(daten.kopf, tAllgemein)
  const laeuft = mitAngabenLoeschen.isPending || zumPlatzhalter.isPending

  function schliessen(): void {
    setDialog(null)
    setFehler(null)
  }

  function bestaetigen(): void {
    if (dialog === null) return
    const nachher = dialog.nachher
    const optionen = {
      onSuccess: () => {
        if (nachher === 'liste') {
          aufGeloescht()
          return
        }
        fokusAufUeberschrift.current = true
        schliessen()
      },
      onError: (grund: AppFehler) => setFehler(grund),
    }
    if (dialog.fall === 'loeschen') mitAngabenLoeschen.mutate({ id: personId }, optionen)
    else zumPlatzhalter.mutate({ id: personId }, optionen)
  }

  const fehlertext = fehler === null ? null : t('verwaltung_fehler', { titel: tFehler(`${fehler.code}.titel`), was_tun: tFehler(`${fehler.code}.was_tun`) })

  return (
    <div className="wz-reiter-verwaltung">
      <h2 ref={ueberschriftRef} tabIndex={-1} className="wz-reiter-verwaltung__titel wz-text wz-text--titel-klein wz-text--farbe-primaer">
        {t('verwaltung_titel')}
      </h2>

      <section className="wz-reiter-verwaltung__abschnitt" aria-labelledby={kennungTitelId}>
        <Text rolle="beschriftung" als="h3" id={kennungTitelId}>
          {t('verwaltung_kennung_titel')}
        </Text>
        <Text rolle="technisch" farbe="primaer" als="p">
          {kennungAnzeige(daten.kopf.kennung)}
        </Text>
        <Text rolle="hilfe" als="p">
          {t('verwaltung_kennung_text')}
        </Text>
      </section>

      <section className="wz-reiter-verwaltung__abschnitt" aria-labelledby={herkunftTitelId}>
        <Text rolle="beschriftung" als="h3" id={herkunftTitelId}>
          {t('verwaltung_herkunft_titel')}
        </Text>
        <ul className="wz-reiter-verwaltung__liste">
          {herkunftZeilen(daten.herkunft_datensatz, daten.erstellt_am).map((zeile) => (
            <li key={zeile.id} className="wz-reiter-verwaltung__herkunft">
              <Text rolle="koerper" als="span">
                {t(zeile.schluessel, { datei: zeile.datei ?? '', datum: zeile.zeitpunkt === null ? '' : datumText(zeile.zeitpunkt) })}
              </Text>
            </li>
          ))}
        </ul>
      </section>

      <section className="wz-reiter-verwaltung__abschnitt" aria-labelledby={VERWALTUNG_VERLAUF_ID}>
        {/* Kein `Text`-Baustein: die Überschrift ist Sprungziel von „Ganzen Verlauf öffnen“ (rechte Spalte) und
            braucht `tabIndex={-1}` (Fokus per Skript, kein Tabstopp) — Klassen wie `Text rolle="beschriftung"`. */}
        <h3 id={VERWALTUNG_VERLAUF_ID} tabIndex={-1} className="wz-text wz-text--beschriftung wz-text--farbe-sekundaer">
          {t('verwaltung_verlauf_titel')}
        </h3>
        {verlaufAbfrage.isError ? (
          <Text rolle="hilfe" als="p">
            {t('verlauf_fehler')}
          </Text>
        ) : verlaufAbfrage.isSuccess && zeilen.length === 0 ? (
          <Text rolle="hilfe" als="p">
            {t('verlauf_leer')}
          </Text>
        ) : (
          <ol className="wz-reiter-verwaltung__verlauf">
            {zeilen.map((zeile) => (
              <li key={zeile.id} className="wz-reiter-verwaltung__verlauf-eintrag">
                <span className="wz-reiter-verwaltung__zeit">{verlaufZeitUebersetzen(zeile.zeit, uebersetzen)}</span>
                <span className="wz-reiter-verwaltung__verlauf-text">{verlaufTextUebersetzen(zeile.text, uebersetzen)}</span>
              </li>
            ))}
          </ol>
        )}
        {verlaufAbfrage.isSuccess && verlaufGrenzeErreicht(verlaufAbfrage.data.length) ? (
          <Text rolle="hilfe" als="p">
            {t('verwaltung_verlauf_grenze', { anzahl: VERLAUF_VERWALTUNG_GRENZE })}
          </Text>
        ) : null}
      </section>

      <section className="wz-reiter-verwaltung__abschnitt" aria-labelledby={zusammenfuehrenTitelId}>
        <Text rolle="beschriftung" als="h3" id={zusammenfuehrenTitelId}>
          {t('verwaltung_zusammenfuehren_titel')}
        </Text>
        <div className="wz-reiter-verwaltung__aktion">
          <Schaltflaeche variante="sekundaer" gesperrt ariaBeschriebenDurch={zusammenfuehrenHinweisId}>
            {t('verwaltung_zusammenfuehren')}
          </Schaltflaeche>
          <Text rolle="hilfe" als="span" id={zusammenfuehrenHinweisId}>
            {t('verwaltung_zusammenfuehren_spaeter')}
          </Text>
        </div>
      </section>

      <section className="wz-reiter-verwaltung__abschnitt" aria-labelledby={loeschenTitelId}>
        <Text rolle="beschriftung" als="h3" id={loeschenTitelId}>
          {t('verwaltung_loeschen_titel')}
        </Text>
        <div className="wz-reiter-verwaltung__aktion">
          <Schaltflaeche variante="gefaehrlich" gesperrt={loeschen.gesperrt} ariaBeschriebenDurch={loeschenHinweisId} aufKlick={() => setDialog(loeschen)}>
            {t('verwaltung_loeschen')}
          </Schaltflaeche>
          <Text rolle="hilfe" als="span" id={loeschenHinweisId}>
            {t(loeschen.hinweisSchluessel)}
          </Text>
        </div>
      </section>

      {dialog === null ? null : (
        <Modal
          titel={t('verwaltung_loeschen_dialog_titel')}
          offen
          breite="schmal"
          anfangsfokusAufFuss
          beiSchliessen={schliessen}
          fussaktionen={
            <>
              <Schaltflaeche variante="sekundaer" aufKlick={schliessen}>
                {t('verwaltung_loeschen_abbrechen')}
              </Schaltflaeche>
              <Schaltflaeche variante="gefaehrlich" ladend={laeuft} aufKlick={bestaetigen}>
                {t(dialog.bestaetigenSchluessel)}
              </Schaltflaeche>
            </>
          }
        >
          <Text rolle="koerper" als="p">
            {t(dialog.dialogTextSchluessel, { name })}
          </Text>
          {fehlertext === null ? null : (
            <p className="wz-reiter-verwaltung__fehler" role="alert">
              {fehlertext}
            </p>
          )}
        </Modal>
      )}
    </div>
  )
}
