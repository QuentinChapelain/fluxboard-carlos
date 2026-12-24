// Asks for readable names of the columns: accents, articles and spaces, nothing else. The code keeps a name only when it says
// the same words as the original (`sameWords`). The columns read as identifiers are not sent, and a column of text goes without its values.

import type { LocalModelRequest } from './client.ts'
import type { DataProfile } from './types.ts'

/** The columns read as identifiers (name, number, code): left out when the model names the columns. */
export function getIdentifierColumns(
  semanticProfile?: { columns?: Array<{ name: string; semanticRole?: string }> }
): Set<string> {
  if (!semanticProfile?.columns) return new Set()
  return new Set(
    semanticProfile.columns
      .filter((col) => col.semanticRole === 'identifier')
      .map((col) => col.name)
  )
}

/** Source label, then original column name, to the readable name. */
export type ColumnNames = Record<string, Record<string, string>>

export const MAX_WORDS = 6

/** Small words a readable name may add or drop. A negation is not one: it changes the meaning. */
const SMALL = new Set(['a', 'au', 'aux', 'd', 'de', 'des', 'du', 'en', 'et', 'l', 'la', 'le', 'les', 'par', 'pour', 'sur', 'un', 'une'])

const wordsOf = (name: string) =>
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !SMALL.has(word))
    // The same unit, short or in full.
    .map((word) => (/^(sec|secondes?)$/.test(word) ? 's' : word))

export function sameWords(original: string, name: string): boolean {
  const words = wordsOf(original)
  return words.length > 0 && words.join(' ') === wordsOf(name).join(' ')
}

/** Identifiers are left out. A column read as text is kept, without its values (`namesRequest`): the sniffer files some
 *  grades and short answers there, and the analysis names them. */
export function columnsToName(profile: DataProfile) {
  const identifiers = getIdentifierColumns(profile.semanticProfile)
  return profile.columns.filter((c) => c.family !== 'identifier' && !identifiers.has(c.name))
}

export function namesRequest(columns: DataProfile['columns']): LocalModelRequest {
  const lines = columns.map((c) => (c.family === 'text' ? `- ${c.name}` : `- ${c.name} : ${c.sample.slice(0, 5).map((v) => v.slice(0, 60)).join(' | ')}`))
  return {
    schema: { type: 'object', properties: Object.fromEntries(columns.map((c) => [c.name, { type: 'string' }])), required: columns.map((c) => c.name), additionalProperties: false },
    message: `Voici les colonnes d'un fichier, chacune avec son nom d'origine, et souvent cinq valeurs d'exemple au plus :\n${lines.join('\n')}

Ta tâche : donne à chaque colonne un nom lisible en français.

Règles :
- Remets les accents, les articles et les espaces. N'ajoute rien et n'interprète pas.
- Garde l'unité si elle est dans le nom.
- Minuscule au début, six mots au plus.
- Si tu n'es pas sûr, rends le nom d'origine tel quel.

Réponds par un seul objet JSON, avec une clé par nom d'origine et le nom lisible en valeur.`,
  }
}

export function readNames(columns: DataProfile['columns'], answer: unknown): Record<string, string> {
  const given = (answer ?? {}) as Record<string, unknown>
  return Object.fromEntries(
    columns.flatMap(({ name }) => {
      const value = Object.hasOwn(given, name) ? given[name] : null
      // A lone « s » at the end reads as a typo: it is the unit, in brackets.
      const readable = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().replace(/ s$/, ' (s)') : ''
      return readable && readable.split(' ').length <= MAX_WORDS && sameWords(name, readable) ? [[name, readable]] : []
    }),
  )
}

/** The names of every file. A file whose request fails keeps its original names: the analysis never waits on a failure. */
export async function nameColumns(profiles: DataProfile[], ask: (request: LocalModelRequest) => Promise<unknown>): Promise<ColumnNames> {
  const names: ColumnNames = {}
  for (const profile of profiles) {
    const columns = columnsToName(profile)
    if (columns.length === 0) continue
    try {
      names[profile.sourceLabel ?? String(profile.source)] = readNames(columns, await ask(namesRequest(columns)))
    } catch (error) {
      console.error('[local-model] column names', error)
    }
  }
  return names
}
