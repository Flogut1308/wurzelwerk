import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EditorFeld } from '../../../core/person/offene-punkte'
import type { ReiterId } from '../../../core/person/reiter'
import type { BeschreibungUebersetzer } from '../../../shared/i18n/transaktions-beschreibung'
import type { PersonDetailAus } from '../../../shared/schemata/person-detail'
import { Fortschritt } from '../../bausteine/fortschritt'
import { Text } from '../../bausteine/text'
import { Zaehler } from '../../bausteine/zaehler'
import { useJournalVerlauf } from '../../brücke/abfrage-hooks'
import {
  offenePunkteZeilen,
  verlaufTextUebersetzen,
  verlaufZeilen,
  verlaufZeitUebersetzen,
  vollstaendigkeitAnzeige,
  VERLAUF_ABFRAGE_GRENZE,
  type OffenerPunktZeile,
} from './editor-rechte-spalte-logik'
import { useMinutentakt } from './editor-speicherstatus'
import { reiterSchluessel } from './profil-schluessel'
import './editor-rechte-spalte.css'

export interface EditorRechteSpalteProps {
  readonly personId: string
  readonly daten: PersonDetailAus
  /** Sprung zu einem offenen Punkt: Reiter wählen, Feld (sonst Inhaltsbereich) fokussieren. */
  readonly aufSprung: (reiter: ReiterId, feld: EditorFeld) => void
  /** „Ganzen Verlauf öffnen“: Reiter „Verwaltung“ wählen, Fokus auf dessen Abschnitt „Verlauf“. */
  readonly aufVerlaufOeffnen: () => void
}

/**
 * Rechte Spalte von „Person bearbeiten" (AP-1.30 PR 8, Artboard 1a): Vollständigkeit, offene
 * Punkte, zuletzt geändert. Alle Zahlen kommen aus `abfrage:person.detail` bzw.
 * `abfrage:journal.verlauf` — hier wird nichts berechnet (ADR-031), nur dargestellt
 * (`editor-rechte-spalte-logik.ts`). Sichtbar ab 1100 px Fensterbreite (CSS); darunter ausgeblendet,
 * dort zeigt das Overlay „Zustand" (Seitenschublade, `person-bearbeiten-ansicht.tsx`) denselben
 * Inhalt (Vorgaben §3.4, AP-1.30 PR 15b).
 */
export function EditorRechteSpalte(props: EditorRechteSpalteProps) {
  const { t } = useTranslation('profil')
  return (
    <aside className="wz-editor-rechte-spalte" aria-label={t('rechte_spalte_beschriftung')}>
      <EditorZustandInhalt {...props} />
    </aside>
  )
}

/**
 * Die drei Abschnitte der Spalte, getrennt von ihrer Hülle: in der Spalte (ab 1100 px) und im Overlay
 * „Zustand" (darunter, AP-1.30 PR 15b) steht derselbe Inhalt. Überschriften-IDs über `useId`, weil beide
 * gleichzeitig im DOM stehen können (Spalte per CSS verborgen, Overlay offen).
 */
export function EditorZustandInhalt({ personId, daten, aufSprung, aufVerlaufOeffnen }: EditorRechteSpalteProps) {
  return (
    <>
      <Vollstaendigkeit daten={daten} />
      <OffenePunkte daten={daten} aufSprung={aufSprung} />
      <Verlauf personId={personId} aufVerlaufOeffnen={aufVerlaufOeffnen} />
    </>
  )
}

function Vollstaendigkeit({ daten }: { readonly daten: PersonDetailAus }) {
  const { t } = useTranslation('profil')
  const titelId = useId()
  const anzeige = vollstaendigkeitAnzeige(daten.kernangaben)
  return (
    <section className="wz-editor-rechte-spalte__abschnitt" aria-labelledby={titelId}>
      <Text rolle="beschriftung" als="h2" id={titelId}>
        {t('vollstaendigkeit_titel')}
      </Text>
      {anzeige === null ? (
        <Text rolle="hilfe" als="p">
          {t('vollstaendigkeit_platzhalter')}
        </Text>
      ) : (
        <>
          <div className="wz-editor-rechte-spalte__prozent" title={t('vollstaendigkeit_erklaerung')} data-prozent={anzeige.prozent}>
            <Text rolle="titel" als="span">
              {t('vollstaendigkeit_prozent', { prozent: anzeige.prozent })}
            </Text>
          </div>
          <Fortschritt art="bestimmt" prozent={anzeige.prozent} bezeichnung={t('vollstaendigkeit_titel')} />
          <Text rolle="koerper-klein" farbe="sekundaer" als="p">
            {t('vollstaendigkeit_zeile', { erfuellt: anzeige.erfuellt, anwendbar: anzeige.anwendbar, belegt: anzeige.belegt })}
          </Text>
          <Text rolle="hilfe" als="p">
            {t('vollstaendigkeit_erklaerung')}
          </Text>
          <ul className="wz-editor-rechte-spalte__kernangaben">
            {anzeige.zeilen.map((zeile, index) => (
              // Index im Schlüssel: `elternteil` kann zweimal vorkommen, die Reihenfolge ist fest.
              <li key={`${zeile.id}-${String(index)}`} className="wz-editor-rechte-spalte__kernangabe" data-kernangabe={zeile.id} data-zustand={zeile.zustand}>
                <Text rolle="koerper-klein" als="span">
                  {t(zeile.nameSchluessel)}
                </Text>
                <span className={`wz-editor-rechte-spalte__zustand wz-editor-rechte-spalte__zustand--${zeile.zustand}`}>{t(zeile.zustandSchluessel)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function OffenePunkte({ daten, aufSprung }: { readonly daten: PersonDetailAus; readonly aufSprung: EditorRechteSpalteProps['aufSprung'] }) {
  const { t } = useTranslation('profil')
  const titelId = useId()
  const zeilen = offenePunkteZeilen(daten.offene_punkte, daten.beziehungen)
  return (
    // `tabIndex={-1}` + `data-zustand-abschnitt`: Ziel des Fokus, wenn die Leiste unten das Overlay öffnet.
    <section className="wz-editor-rechte-spalte__abschnitt" aria-labelledby={titelId} tabIndex={-1} data-zustand-abschnitt="offene-punkte">
      <div className="wz-editor-rechte-spalte__kopfzeile">
        <Text rolle="beschriftung" als="h2" id={titelId}>
          {t('offene_punkte_titel')}
        </Text>
        <Zaehler anzahl={zeilen.length} />
      </div>
      {zeilen.length === 0 ? (
        <Text rolle="hilfe" als="p">
          {t('offene_punkte_leer')}
        </Text>
      ) : (
        <ul className="wz-editor-rechte-spalte__punkte">
          {zeilen.map((zeile, index) => (
            // Index im Schlüssel: Mehrfachpunkte derselben Regel ohne Bezug sind sonst gleich.
            <li key={`${zeile.meldungsschluessel}-${zeile.feld}-${String(index)}`}>
              <button type="button" className="wz-editor-rechte-spalte__punkt" onClick={() => aufSprung(zeile.reiter, zeile.feld)}>
                <span className="wz-editor-rechte-spalte__punkt-meldung">{punktMeldung(zeile, (schluessel, optionen) => (optionen === undefined ? t(schluessel) : t(schluessel, optionen)))}</span>
                <span className="wz-editor-rechte-spalte__punkt-reiter">{t('offener_punkt_reiter', { reiter: t(reiterSchluessel(zeile.reiter)) })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Meldung eines offenen Punkts, mit Namen der betroffenen Person, wenn bekannt. */
function punktMeldung(zeile: OffenerPunktZeile, t: BeschreibungUebersetzer): string {
  const meldung = t(zeile.meldungsschluessel)
  return zeile.bezugName === null ? meldung : t('offener_punkt_mit_bezug', { meldung, name: zeile.bezugName })
}

function Verlauf({ personId, aufVerlaufOeffnen }: { readonly personId: string; readonly aufVerlaufOeffnen: () => void }) {
  const { t, i18n } = useTranslation('profil')
  const titelId = useId()
  const abfrage = useJournalVerlauf({ grenze: VERLAUF_ABFRAGE_GRENZE, personId })
  // Adapter auf die einfache Übersetzerform (s. `menueUebersetzen` in `src/main/menue/menue.ts`).
  const uebersetzen: BeschreibungUebersetzer = (schluessel, optionen) => (optionen === undefined ? i18n.t(schluessel) : i18n.t(schluessel, optionen))
  // Minutentakt nur, solange ein Eintrag relativ angezeigt wird (unter 24 h).
  const [mitRelativerZeit, setMitRelativerZeit] = useState(false)
  const jetzt = useMinutentakt(mitRelativerZeit)
  const zeilen = abfrage.isSuccess ? verlaufZeilen(abfrage.data, jetzt) : []
  const relativ = zeilen.some((zeile) => zeile.zeit.art === 'relativ')
  if (relativ !== mitRelativerZeit) setMitRelativerZeit(relativ)
  return (
    <section className="wz-editor-rechte-spalte__abschnitt" aria-labelledby={titelId}>
      <Text rolle="beschriftung" als="h2" id={titelId}>
        {t('verlauf_titel')}
      </Text>
      {abfrage.isError ? (
        <Text rolle="hilfe" als="p">
          {t('verlauf_fehler')}
        </Text>
      ) : abfrage.isSuccess && zeilen.length === 0 ? (
        <Text rolle="hilfe" als="p">
          {t('verlauf_leer')}
        </Text>
      ) : (
        <ol className="wz-editor-rechte-spalte__verlauf">
          {zeilen.map((zeile) => (
            <li key={zeile.id} className="wz-editor-rechte-spalte__verlauf-eintrag">
              <span className="wz-editor-rechte-spalte__zeit">{verlaufZeitUebersetzen(zeile.zeit, uebersetzen)}</span>
              <span className="wz-editor-rechte-spalte__verlauf-text">{verlaufTextUebersetzen(zeile.text, uebersetzen)}</span>
            </li>
          ))}
        </ol>
      )}
      {zeilen.length === 0 ? null : (
        // Verweisstil wie „erneut versuchen“ im Speicherstatus (kein `Schaltflaeche`: keine Knopffläche).
        <button type="button" className="wz-editor-rechte-spalte__verweis" onClick={aufVerlaufOeffnen}>
          {t('verlauf_ganzen_oeffnen')}
        </button>
      )}
    </section>
  )
}
