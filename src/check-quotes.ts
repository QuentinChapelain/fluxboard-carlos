// Checks what the model answered against the comments it was given. A comment number that does not exist, a repeat or
// a quote that is not in the file is removed and counted. The code counts the comments; the model never gives a figure.

import type { FactCardQualiPending, QualiCitationsRaw, ThematicCitation, ThematicEnrichment, ThematicTheme, ThematicUnite, ThemePolarity, UniteGravite } from './types.ts'

/** Same text whatever the spaces, and without the ellipsis of a shortened comment. */
function normalizeVerbatimText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().replace(/[…]+$/, '').trim()
}

/** A quote is kept when it is the comment, or when one is the beginning of the other: the application may hold a shortened
 * comment. The local sorting never relies on this tolerance: it copies the comments of the file. */
function citationMatchesSample(citation: string, sampled: string): boolean {
  const c = normalizeVerbatimText(citation)
  const s = normalizeVerbatimText(sampled)
  if (c.length === 0) return false
  return c === s || s.startsWith(c) || c.startsWith(s)
}

export interface QualiCitationsStats {
  /** `k` rattachés à un thème mais hors échantillon (ou non entiers). */
  droppedIndexes: number
  /** Citations retirées (`k` hors du thème ou texte non traçable). */
  droppedCitations: number
  /** Entrées de `unites` hors échantillon ou en double. */
  droppedUnites: number
  /** `k` de l'échantillon sans polarité après recalage (triés). */
  nonClassees: number[]
  /** Unités de l'échantillon (lues). */
  unitesLues: number
  /** Lignes distinctes de l'échantillon (lues). */
  lignesLues: number
  /** Lignes distinctes rattachées à au moins un thème. */
  lignesRattachees: number
  /** Unités `bloquant` que le modèle n'avait pas classées négatives, redressées par `regleGravite`. */
  bloquantsRedresses: number
}

/** A comment that says the task could not be done is negative, whatever the model says. */
export function regleGravite<T extends { polarite: ThemePolarity; gravite: UniteGravite }>(u: T): T {
  return u.gravite === 'bloquant' && u.polarite !== 'negative' ? { ...u, polarite: 'negative' } : u
}

/** Share of the comments a tone needs to become the tone of the topic. */
export const MAJORITE_THEME = 2 / 3

/** The tone of a topic: the one of two thirds of its comments, or `mixed`. */
export function polariteDuTheme(polarites: readonly ThemePolarity[]): ThemePolarity {
  if (polarites.length === 0) return 'neutral'
  const parClasse = new Map<ThemePolarity, number>()
  for (const p of polarites) parClasse.set(p, (parClasse.get(p) ?? 0) + 1)
  const [tete, n] = [...parClasse.entries()].sort((a, b) => b[1] - a[1])[0]
  return n >= MAJORITE_THEME * polarites.length ? tete : 'mixed'
}

/** From the raw answer to what the screen may show, with the count of what was removed. */
export function recalibrateQualiCitations(
  raw: QualiCitationsRaw,
  factCard: Pick<FactCardQualiPending, 'sampledVerbatims'>,
): { enrichment: ThematicEnrichment; stats: QualiCitationsStats } {
  const sample = new Map<number, { text: string; rowIndex: number; column: string }>()
  for (const v of factCard.sampledVerbatims ?? []) {
    if (typeof v.k === 'number') sample.set(v.k, { text: v.text, rowIndex: v.rowIndex, column: v.column ?? '' })
  }

  let droppedUnites = 0
  let bloquantsRedresses = 0
  const classees = new Map<number, ThematicUnite>()
  for (const u of raw.unites) {
    const s = Number.isInteger(u.k) ? sample.get(u.k) : undefined
    if (!s || classees.has(u.k)) { droppedUnites++; continue }
    const unite = regleGravite({ k: u.k, rowIndex: s.rowIndex, column: s.column, polarite: u.polarite, gravite: u.gravite })
    if (unite.polarite !== u.polarite) bloquantsRedresses++
    classees.set(u.k, unite)
  }

  let droppedIndexes = 0
  let droppedCitations = 0
  const rattachees = new Set<number>()
  const themes: ThematicTheme[] = raw.themes.map((theme) => {
    const ks: number[] = []
    const seen = new Set<number>()
    for (const k of theme.unites) {
      if (!Number.isInteger(k) || !sample.has(k)) { droppedIndexes++; continue }
      if (seen.has(k)) continue
      seen.add(k)
      ks.push(k)
    }
    const lignes: number[] = []
    for (const k of ks) {
      const r = sample.get(k)!.rowIndex
      rattachees.add(r)
      if (!lignes.includes(r)) lignes.push(r)
    }
    const citations: ThematicCitation[] = []
    for (const c of theme.citations) {
      const s = seen.has(c.k) ? sample.get(c.k) : undefined
      if (!s || !citationMatchesSample(c.verbatim, s.text)) { droppedCitations++; continue }
      citations.push({ verbatim: c.verbatim, rowIndex: s.rowIndex, column: s.column, k: c.k })
    }
    return {
      label: theme.label,
      verbatimRowIndexes: lignes,
      mentionsCount: ks.length,
      dominantPolarity: polariteDuTheme(ks.flatMap((k) => { const u = classees.get(k); return u ? [u.polarite] : [] })),
      citations,
      unites: ks,
    }
  })

  const nonClassees = [...sample.keys()].filter((k) => !classees.has(k)).sort((a, b) => a - b)
  const lignesLues = new Set([...sample.values()].map((s) => s.rowIndex)).size
  return {
    enrichment: {
      componentId: raw.componentId,
      angle: raw.angle,
      angleRationale: raw.angleRationale,
      confidence: raw.confidence,
      themes,
      unites: [...classees.values()].sort((a, b) => a.k - b.k),
      ...(nonClassees.length > 0 ? { unitesNonClassees: nonClassees.map((k) => ({ k, rowIndex: sample.get(k)!.rowIndex, column: sample.get(k)!.column })) } : {}),
    },
    stats: { droppedIndexes, droppedCitations, droppedUnites, nonClassees, unitesLues: sample.size, lignesLues, lignesRattachees: rattachees.size, bloquantsRedresses },
  }
}
