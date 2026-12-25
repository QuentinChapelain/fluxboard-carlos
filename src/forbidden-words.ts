// The words Carlos never uses, and how they are found whatever their accents and endings.

export const EMOTIONAL_FORBIDDEN = [
  'désastre',
  'catastrophique',
  'inacceptable',
  'brûle',
  'détruit',
  'échec',
  "s'effondre",
  'significatif',
  'significativement',
] as const

export type ForbiddenMatchMode = 'phrase' | 'prefix'

/** Lower case, no accents, one kind of apostrophe. */
export function normalizeForMatch(text: string): string {
  return text
    .toLocaleLowerCase('fr-FR')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[’‘]/g, "'")
}

/** The words of a text, normalized. */
export function wordsOf(text: string): string[] {
  return normalizeForMatch(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The first word of `list` found in `text` and not in `tolerated`, else null. A `phrase` is a whole expression; a `prefix`
 * also finds its plurals and other endings. The longest entries come first. */
export function findForbidden(
  text: string,
  list: readonly string[],
  mode: ForbiddenMatchMode,
  tolerated: ReadonlySet<string> = new Set(),
): string | null {
  const haystack = normalizeForMatch(text)
  const byLength = [...list].sort((a, b) => b.length - a.length)
  for (const entry of byLength) {
    const needle = normalizeForMatch(entry)
    const tail = mode === 'phrase' ? '(?=$|[^\\p{L}\\p{N}])' : ''
    const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRe(needle)}${tail}`, 'u')
    if (!re.test(haystack)) continue
    const isTolerated =
      mode === 'phrase'
        ? wordsOf(needle).every((w) => tolerated.has(w))
        : [...tolerated].some((w) => w.startsWith(needle.replace(/[^\p{L}\p{N}']/gu, '')))
    if (isTolerated) continue
    return entry
  }
  return null
}
