// The first reading of a file, in one short request: what each column is, a readable name, and the question the file answers.
// A name with another figure, unit or an opposite meaning is refused. In the application, the code then drops a role that the
// values contradict; that part is not in this repository.

import type { LocalModelRequest } from './client.ts'
import { MAX_WORDS, sameWords } from './name-columns.ts'
import { READ_ROLES, type ColumnReading, type RawStats } from './types.ts'

type Role = keyof typeof READ_ROLES

const ROLES = Object.keys(READ_ROLES) as Role[]

/** Beyond this, the answer would take minutes: the first columns are read, the code reads the others. */
const MAX_COLUMNS = 40

const MAX_QUESTION_WORDS = 14

const figuresOf = (text: string) => (text.match(/\d+/g) ?? []).join(' ')

/** Words that change what a figure means, in French and in English: the name keeps exactly those of the column. */
const UNITS: Record<string, string> = Object.fromEntries(
  ['min minute minutes', 'sec secs seconde secondes second seconds s', 'ms', 'h heure heures hour hours', 'jour jours day days', 'semaine semaines week weeks', 'mois month months', 'an ans annee annees year years', 'eur euro euros', 'usd dollar dollars', 'keur k', 'km kilometre kilometres kilometer kilometers', 'metre metres meter meters', 'kg kilo kilos kilogramme kilogrammes', 'g gramme grammes gram grams', 'max maximum maximal maximale', 'minimum minimal minimale', 'ht excl excluding hors', 'ttc incl including toutes', 'pct percent pourcent pourcentage percentage', 'pas non sans jamais aucun aucune no not without never']
    .flatMap((words) => words.split(' ').map((word) => [word, words])),
)

const plainWords = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase().replace(/k€/g, ' keur ').replace(/€/g, ' eur ').replace(/\$/g, ' usd ').replace(/%/g, ' pct ').split(/[^\p{L}\p{N}]+/u).filter(Boolean)

// « s'inscrire » is no second: a lone letter is a unit at the end only.
const unitsOf = (text: string) => plainWords(text).filter((w, i, all) => w.length > 1 || i === all.length - 1).flatMap((w) => UNITS[w] ?? []).sort().join('|')

/** « satisfaction » and « insatisfaction », either way. */
const opposite = (a: string, b: string) => plainWords(a).some((w) => { const root = w.match(/^(?:in|im|dis|mal|non|un)(\p{L}{5,})$/u)?.[1]; return root !== undefined && !plainWords(b).includes(w) && plainWords(b).some((other) => other.startsWith(root.slice(0, 4))) })

/** The code cannot check a translation. It refuses what it can see: another figure, unit or tax, an opposite, a sentence made into a label. */
const faithful = (original: string, name: string) =>
  sameWords(original, name) ||
  (figuresOf(original) === figuresOf(name) && unitsOf(original) === unitsOf(name) && !opposite(original, name) && !opposite(name, original) && original.split(/[\s_]+/).length <= MAX_WORDS && !/[_—]/.test(name))

const toRead = (rawStats: RawStats) => rawStats.columns.filter((c) => c.family !== 'identifier').slice(0, MAX_COLUMNS)

/** `examples`: first values of each column, for those whose frequent values the statistics do not hold. */
export function readingRequest(rawStats: RawStats, rows: Record<string, string>[]): LocalModelRequest {
  const columns = toRead(rawStats)
  const lines = columns.map((c, i) => {
    const seen = c.topValues.length > 0 ? c.topValues.map((v) => v.value) : [...new Set(rows.slice(0, 20).map((r) => r[c.name]?.trim()).filter(Boolean))]
    const span = c.min !== null && c.max !== null ? `, de ${c.min} à ${c.max}` : ''
    return `c${i + 1}. ${c.name} (${c.uniqueCount} valeurs différentes${span}) : ${seen.slice(0, 4).map((v) => v.slice(0, 60)).join(' | ')}`
  })
  const column = { type: 'object', properties: { role: { type: 'string', enum: ROLES }, nom: { type: 'string' } }, required: ['role', 'nom'], additionalProperties: false }
  const properties = { ...Object.fromEntries(columns.map((_, i) => [`c${i + 1}`, column])), question: { type: 'string' } }
  return {
    schema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
    message: `Tu découvres un fichier de ${rawStats.rowCount} lignes. Ses colonnes, avec quelques valeurs :
${lines.join('\n')}

Ta tâche : pour chaque colonne, dis ce qu'elle est (« role ») et donne-lui un nom lisible (« nom »). Puis écris la question à laquelle ce fichier permet de répondre (« question »).

Les rôles :
- note : un jugement chiffré donné par une personne, sur une échelle courte.
- mesure : une quantité ou un rang (montant, durée, volume, taux, âge en années).
- groupe : une catégorie qui range les lignes et revient souvent (profil, région, appareil, campagne, oui ou non).
- commentaire : un texte libre où une personne donne son avis.
- reponse_courte : un texte court qui décrit un fait ou un usage, sans revenir assez pour former des groupes.
- date : un jour, un mois ou une année.
- identifiant : ce qui désigne une ligne ou une personne (numéro, code, nom).

Les noms : en français. Remets les accents, les articles et les espaces ; traduis un nom écrit dans une autre langue, mot à mot. Un mot déjà français reste ce mot : pas de synonyme. N'ajoute rien et n'interprète pas. Garde l'unité, les chiffres, les sigles et les noms propres. Minuscule au début, six mots au plus.
La question : une seule, en français, douze mots au plus, avec un point d'interrogation. Elle nomme le résultat étudié et ce qui pourrait le faire varier, pas les colonnes.

Réponds par un seul objet JSON, sans texte autour : une clé par colonne, de c1 à c${columns.length}, puis « question ».`,
  }
}

export interface FileReading {
  roles: Record<string, ColumnReading>
  names: Record<string, string>
  question: string
}

export function readReading(rawStats: RawStats, answer: unknown): FileReading {
  const given = (answer ?? {}) as Record<string, { role?: unknown; nom?: unknown } | undefined> & { question?: unknown }
  const roles: FileReading['roles'] = {}
  const names: FileReading['names'] = {}
  toRead(rawStats).forEach(({ name }, i) => {
    const column = given[`c${i + 1}`]
    const role = ROLES.find((r) => r === column?.role)
    if (role) roles[name] = { role }
    const readable = typeof column?.nom === 'string' ? column.nom.replace(/\s+/g, ' ').trim().replace(/ s$/, ' (s)') : ''
    if (readable && readable.split(' ').length <= MAX_WORDS && faithful(name, readable)) names[name] = readable
  })
  // Two columns under one name would be read as one.
  const count = (text: string) => Object.values(names).filter((n) => n.toLowerCase() === text.toLowerCase()).length
  const twice = Object.keys(names).filter((name) => count(names[name]) > 1)
  for (const name of twice) delete names[name]
  const question = typeof given.question === 'string' ? given.question.replace(/\s+/g, ' ').trim() : ''
  // No figure, no raw column name: the question is shown as a title.
  const usable = question.endsWith('?') && question.split(' ').length <= MAX_QUESTION_WORDS && !/[\d_—]/.test(question)
  return { roles, names, question: usable ? question : '' }
}
