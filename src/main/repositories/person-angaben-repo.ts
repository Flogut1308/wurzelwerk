// AP-1.30 PR 14c (V-130-14-kante, -angaben, -bleibt, -vollstaendig): Repository für das Entfernen
// einer Person. Zählt Kanten, nennt eigene Ereignisse und löscht die Angabenmenge einer Person.
// Läuft in einer bereits offenen Transaktion (`Tx`) - kein `BEGIN` hier (CLAUDE.md §2); die
// `jrn_*`-Trigger schreiben das Journal, solange die Transaktion armiert ist (Undo bitgleich).
//
// Gelöscht wird (V-130-14-angaben): name_form/name_part; aussage (Subjekt Person, Namensform,
// Diagnose, Risikofaktor, eigenes Ereignis; aussage_zitat per CASCADE); feld_wert (Subjekt Person,
// eigenes Ereignis); diagnose, risikofaktor (M-08); negativbefund; medium_zuordnung (Subjekt Person,
// Namensform, eigenes Ereignis), medium_region; eigene Ereignisse samt Beteiligung; persona.person_id
// samt zuordnung_* sowie person.notiz und person.unsicherheit werden NULL. Alles andere (V-130-14-bleibt) bleibt unberührt.
import type { KantenZaehlung } from '../../core/person/entfernen'
import type { Tx } from './basis'
import { mitHauptnameConstraintAus } from './name-form-repo'

interface PersonParameter {
  readonly personId: string
}

interface ZahlZeile {
  readonly n: number
}

interface IdZeile {
  readonly id: string
}

function zaehlen(tx: Tx, sql: string, personId: string): number {
  return tx.prepare<PersonParameter, ZahlZeile>(sql).get({ personId })?.n ?? 0
}

/**
 * Zählt die Beziehungs-Kanten einer Person je Art (V-130-14-kante). Eine geteilte Beteiligung ist
 * ein Ereignis, an dem die Person und mindestens eine ANDERE `person_id` beteiligt ist; zwei Rollen
 * derselben Person am selben Ereignis zählen nicht.
 */
export function kantenZaehlen(tx: Tx, personId: string): KantenZaehlung {
  return {
    elternschaftAlsElternteil: zaehlen(tx, 'SELECT COUNT(*) AS n FROM elternschaft WHERE elternteil_id = @personId', personId),
    elternschaftAlsKind: zaehlen(tx, 'SELECT COUNT(*) AS n FROM elternschaft WHERE kind_id = @personId', personId),
    partnerschaften: zaehlen(tx, 'SELECT COUNT(*) AS n FROM partnerschaft_person WHERE person_id = @personId', personId),
    assoziationen: zaehlen(tx, 'SELECT COUNT(*) AS n FROM assoziation WHERE person_a_id = @personId OR person_b_id = @personId', personId),
    mergeProtokolle: zaehlen(
      tx,
      'SELECT COUNT(*) AS n FROM merge_protokoll WHERE ziel_person_id = @personId OR quell_person_id = @personId',
      personId,
    ),
    geteilteBeteiligungen: zaehlen(
      tx,
      `SELECT COUNT(DISTINCT eigene.ereignis_id) AS n
       FROM beteiligung AS eigene
       WHERE eigene.person_id = @personId
         AND EXISTS (
           SELECT 1 FROM beteiligung AS andere
           WHERE andere.ereignis_id = eigene.ereignis_id AND andere.person_id <> @personId
         )`,
      personId,
    ),
  }
}

/** Ereignisse, an denen nur diese Person (ggf. mit mehreren Rollen) beteiligt ist, sortiert nach `id`. */
export function eigeneEreignisIds(tx: Tx, personId: string): readonly string[] {
  return tx
    .prepare<PersonParameter, IdZeile>(
      `SELECT DISTINCT eigene.ereignis_id AS id
       FROM beteiligung AS eigene
       WHERE eigene.person_id = @personId
         AND NOT EXISTS (
           SELECT 1 FROM beteiligung AS andere
           WHERE andere.ereignis_id = eigene.ereignis_id AND andere.person_id <> @personId
         )
       ORDER BY eigene.ereignis_id`,
    )
    .all({ personId })
    .map((zeile) => zeile.id)
}

/** Zähler aller bisher von dieser Verbindung geänderten Zeilen (SQLite `total_changes()`). */
function gesamtAenderungen(tx: Tx): number {
  return tx.prepare<[], ZahlZeile>('SELECT total_changes() AS n').get()?.n ?? 0
}

/**
 * Löscht die Angaben einer Person (V-130-14-angaben) und lässt die Person selbst samt aller Kanten
 * stehen. Die Reihenfolge ist wichtig: Aussagen, Feldwerte und Zuordnungen werden gelöscht, solange
 * ihre Subjekte (Namensformen, Diagnosen, Risikofaktoren, eigene Ereignisse) noch existieren.
 */
export function angabenLoeschen(tx: Tx, personId: string, geaendertAm: number): void {
  const eigene = eigeneEreignisIds(tx, personId)
  const aenderungenVorher = gesamtAenderungen(tx)
  mitHauptnameConstraintAus(tx, () => {
    const p = { personId }
    tx.prepare<PersonParameter>(
      `DELETE FROM aussage WHERE
         (subjekt_typ = 'person' AND subjekt_id = @personId)
         OR (subjekt_typ = 'name' AND subjekt_id IN (SELECT id FROM name_form WHERE person_id = @personId))
         OR (subjekt_typ = 'diagnose' AND subjekt_id IN (SELECT id FROM diagnose WHERE person_id = @personId))
         OR (subjekt_typ = 'risikofaktor' AND subjekt_id IN (SELECT id FROM risikofaktor WHERE person_id = @personId))`,
    ).run(p)
    tx.prepare<PersonParameter>("DELETE FROM feld_wert WHERE subjekt_typ = 'person' AND subjekt_id = @personId").run(p)
    tx.prepare<PersonParameter>(
      `DELETE FROM medium_zuordnung WHERE
         (subjekt_typ = 'person' AND subjekt_id = @personId)
         OR (subjekt_typ = 'name' AND subjekt_id IN (SELECT id FROM name_form WHERE person_id = @personId))`,
    ).run(p)
    tx.prepare<PersonParameter>('DELETE FROM medium_region WHERE person_id = @personId').run(p)
    tx.prepare<PersonParameter>('DELETE FROM negativbefund WHERE gesuchte_person_id = @personId').run(p)
    tx.prepare<PersonParameter>('DELETE FROM diagnose WHERE person_id = @personId').run(p)
    tx.prepare<PersonParameter>('DELETE FROM risikofaktor WHERE person_id = @personId').run(p)

    for (const ereignisId of eigene) {
      const e = { ereignisId }
      tx.prepare<typeof e>("DELETE FROM aussage WHERE subjekt_typ = 'ereignis' AND subjekt_id = @ereignisId").run(e)
      tx.prepare<typeof e>("DELETE FROM feld_wert WHERE subjekt_typ = 'ereignis' AND subjekt_id = @ereignisId").run(e)
      tx.prepare<typeof e>("DELETE FROM medium_zuordnung WHERE subjekt_typ = 'ereignis' AND subjekt_id = @ereignisId").run(e)
      // beteiligung.ereignis_id ist CASCADE; die RESTRICT-Kante auf person verschwindet damit.
      tx.prepare<typeof e>('DELETE FROM ereignis WHERE id = @ereignisId').run(e)
    }

    tx.prepare<PersonParameter>(
      'DELETE FROM name_part WHERE name_form_id IN (SELECT id FROM name_form WHERE person_id = @personId)',
    ).run(p)
    tx.prepare<PersonParameter>('DELETE FROM name_form WHERE person_id = @personId').run(p)
    // V-130-14-persona: die Feststellung „Quellenfigur ist Person X" ist eine Angabe zur Identität.
    // Die Persona (Quellenrohdaten) bleibt, ihre Zuordnung fällt weg.
    tx.prepare<PersonParameter>(
      `UPDATE persona SET person_id = NULL, zuordnung_konfidenz = NULL, zuordnung_begruendung = NULL, zuordnung_datum = NULL
       WHERE person_id = @personId`,
    ).run(p)
    // `geaendert_am` nur, wenn sich etwas geändert hat: eine Person ohne Restangaben bleibt unberührt
    // (No-op, der Bus verwirft die leere Transaktion).
    tx.prepare<PersonParameter & { readonly geaendertAm: number; readonly etwasGeloescht: 0 | 1 }>(
      `UPDATE person SET notiz = NULL, unsicherheit = NULL, geaendert_am = @geaendertAm
       WHERE id = @personId AND (notiz IS NOT NULL OR unsicherheit IS NOT NULL OR @etwasGeloescht = 1)`,
    ).run({ ...p, geaendertAm, etwasGeloescht: gesamtAenderungen(tx) > aenderungenVorher ? 1 : 0 })
  })
}
