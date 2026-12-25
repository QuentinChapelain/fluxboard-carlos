// Sorts the comments of a study by topic, in two requests: the topics are named once, from the comments of every card, then
// each comment gets one mandatory slot (what it likes, what it complains about, what it asks for). The code counts, quotes
// and derives the tone. The requests are in French, like the comments.

import type { LocalModelRequest } from './client.ts'
import { MAJORITE_THEME, polariteDuTheme, recalibrateQualiCitations, type QualiCitationsStats } from './check-quotes.ts'
import type { FactCardQualiPending, ThematicEnrichment, ThemePolarity } from './types.ts'

/** Under this many different comments, five topics would be one per comment: they are read faster than sorted. */
export const MIN_TEXTS = 10

/** Quotes under a topic on the card. The others are in the full-screen view of the card. */
const MAX_QUOTES = 5

/** Topics a comment can have on one side. */
const MAX_TOPICS_PER_SIDE = 3

/** Four are asked for; an article or two more is still a label, a sentence is not. */
const MAX_TOPIC_WORDS = 6

/** Characters served for all the comments together, so that they fit in the context with room for the answer. */
const MAX_CHARS = 45_000

export interface CommentCard {
  componentId: string
  card: FactCardQualiPending
}

/** A comment as the model sees it: identical ones are shown once and keep the numbers of all their units. */
interface Text {
  text: string
  units: number[]
}

type Side = 'plait' | 'gene' | 'demande'

export type Ask = (request: LocalModelRequest) => Promise<unknown>

export function textsOf(...cards: FactCardQualiPending[]): Text[] {
  const texts = new Map<string, Text>()
  for (const { text, k } of cards.flatMap((card) => card.sampledVerbatims ?? [])) {
    const clean = text.replace(/\s+/g, ' ').trim()
    if (typeof k !== 'number' || !clean) continue
    const known = texts.get(clean)
    if (known) known.units.push(k)
    else texts.set(clean, { text: clean, units: [k] })
  }
  return [...texts.values()]
}

const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })

/** Same opening for both requests: the server does not read the comments twice. */
function opening(texts: Text[]): string {
  const room = Math.floor(MAX_CHARS / texts.length)
  const shown = texts.map(({ text }, i) => `t${i + 1}. ${text.length > room ? `${text.slice(0, room)}…` : text}`)
  return `Tu ranges des textes par sujets. Des personnes ont donné leur avis. Les textes, numérotés :\n${shown.join('\n')}`
}

export function topicsRequest(texts: Text[]): LocalModelRequest {
  const schema = object({
    sujets: { type: 'array', minItems: 5, maxItems: 8, items: { type: 'string', description: 'Un sujet, en 1 à 4 mots, sans jugement ni chiffre.' } },
  })
  return {
    schema,
    message: [
      opening(texts),
      `Ta tâche : nomme de cinq à huit sujets qui, ensemble, couvrent ces textes. On rangera ensuite chaque texte sous ces sujets.`,
      `Règles :
- Un sujet se nomme en 1 à 4 mots, par la chose concrète dont on parle. Il ne juge pas et ne contient aucun chiffre.
- Deux sujets ne se recouvrent pas. Pas de sujet fourre-tout comme « Avis général » ou « Autres ».
- Français, majuscule au premier mot seulement, pas de tiret cadratin.`,
      `Réponds par un seul objet JSON, sans texte autour, conforme à ce schéma :\n${JSON.stringify(schema)}`,
    ].join('\n\n'),
  }
}

/** The usable topics: not empty, no figure, no repeat, no catch-all. */
export function readTopics(answer: unknown): string[] {
  const seen = new Set<string>()
  const raw = (answer as { sujets?: unknown } | null)?.sujets
  return (Array.isArray(raw) ? raw : []).map((s) => String(s).trim()).filter((topic) => {
    const key = topic.toLowerCase()
    if (!topic || topic.split(/\s+/).length > MAX_TOPIC_WORDS || /[\d—]/.test(topic) || seen.has(key) || /^(aucun|avis général|autres?( sujets)?|divers)$/.test(key)) return false
    seen.add(key)
    return true
  })
}

/** The third side is what a comment asks to add: without it, « add an offline mode » counted as a complaint, or as a praise. */
export function slotsRequest(texts: Text[], topics: string[]): LocalModelRequest {
  const side = { type: 'array', maxItems: MAX_TOPICS_PER_SIDE, items: { type: 'string', enum: topics } }
  return {
    schema: object(Object.fromEntries(texts.map((_, i) => [`t${i + 1}`, object({ plait: side, gene: side, demande: side })]))),
    message: [
      opening(texts),
      `Les sujets :\n${topics.map((t) => `- ${t}`).join('\n')}`,
      `Ta tâche : pour chaque texte, dis de quels sujets il est content (« plait »), de quels sujets il se plaint (« gene ») et sur quels sujets il demande quelque chose de plus (« demande »).`,
      `Règles :
- Chaque côté est une liste de sujets, recopiés tels quels, trois au plus.
- Mets tous les sujets dont le texte parle clairement, même en quelques mots, et aucun autre. Un texte qui ne dit qu'une chose n'a qu'un sujet.
- La plupart des textes n'ont qu'un côté : les autres valent []. Un texte qui aime une chose et en regrette une autre remplit les deux, parfois avec le même sujet.
- Signaler un problème, une difficulté ou une déception, c'est se plaindre.
- Proposer un ajout, ou souhaiter une possibilité nouvelle, sans raconter de problème, c'est demander.
- [] des trois côtés seulement si aucun sujet ne convient.`,
      `Réponds par un seul objet JSON, sans texte autour, avec une clé par texte, de t1 à t${texts.length}, chacune de la forme {"plait":[…],"gene":[…],"demande":[…]}.`,
    ].join('\n\n'),
  }
}

/** A comment, or a topic, that only carries a request is neither praise nor complaint. */
const polarityOf = (gene: boolean, plait: boolean): ThemePolarity => (gene && plait ? 'mixed' : gene ? 'negative' : plait ? 'positive' : 'neutral')

/**
 * The tone of a topic from what each comment says of it. Two thirds of requests make a topic of requests; fewer do not
 * soften it: a complaint next to a wish is not a divided opinion. Nor is a complaint with a good word next to it: five
 * people who complain, two of whom like the idea, make a topic people complain about. People who only praise still divide it.
 */
function toneOfTopic(votes: readonly ThemePolarity[]): ThemePolarity {
  if (polariteDuTheme(votes) === 'neutral') return 'neutral'
  const opinions = votes.filter((v) => v !== 'neutral')
  const complaints = opinions.filter((v) => v !== 'positive').length
  const praises = opinions.filter((v) => v !== 'negative').length
  return complaints > praises && complaints >= MAJORITE_THEME * opinions.length ? 'negative' : polariteDuTheme(opinions)
}

/** From the slots to the sorted card. A comment with no topic on either side stays unsorted, and the card says so. */
export function buildSorting({ componentId, card }: CommentCard, texts: Text[], topics: string[], answer: unknown): { enrichment: ThematicEnrichment; stats: QualiCitationsStats } {
  const slots = (answer ?? {}) as Record<string, Partial<Record<Side, unknown>> | undefined>
  const placed = texts.flatMap((t, i) => {
    const slot = slots[`t${i + 1}`]
    const on = (side: Side) => topics.filter((topic) => [slot?.[side]].flat().includes(topic)).slice(0, MAX_TOPICS_PER_SIDE)
    const [gene, plait, demande] = [on('gene'), on('plait'), on('demande')]
    const about = [...new Set([...gene, ...plait, ...demande])]
    if (about.length === 0) return []
    return [{ ...t, about, demande, polarity: polarityOf(gene.length > 0, plait.length > 0), on: (topic: string) => polarityOf(gene.includes(topic), plait.includes(topic)) }]
  })
  const wording = new Map((card.sampledVerbatims ?? []).map((v) => [v.k, v.text]))
  // What a topic's comments say of that topic: a praise of the installer in the same comment does not soften a complaint
  // about the after-sales service.
  const tones = new Map<string, ThemePolarity>()
  const themes = topics.flatMap((label) => {
    const members = placed.filter((t) => t.about.includes(label))
    const units = members.flatMap((t) => t.units)
    if (units.length === 0) return []
    // The first quotes speak for the topic: its most frequent polarity first, then the comments that say little else.
    const weight = (polarity: string) => members.filter((t) => t.on(label) === polarity).reduce((n, t) => n + t.units.length, 0)
    tones.set(label, toneOfTopic(members.flatMap((t) => t.units.map(() => t.on(label)))))
    const quoted = [...members].sort((a, b) => weight(b.on(label)) - weight(a.on(label)) || a.about.length - b.about.length).slice(0, MAX_QUOTES)
    return [{ label, unites: units, citations: quoted.map((t) => ({ k: t.units[0], verbatim: wording.get(t.units[0]) ?? t.text })) }]
  })
  const units = placed.flatMap((t) => t.units.map((k) => ({ k, polarite: t.polarity, gravite: 'aucune' as const })))
  const total = card.sampledVerbatims?.length ?? 0
  const { enrichment, stats } = recalibrateQualiCitations(
    {
      componentId,
      angle: 'subject',
      angleRationale: 'Les sujets viennent des commentaires eux-mêmes. Chacun y est rangé selon ce qui plaît, ce qui gêne et ce qui est demandé.',
      confidence: total > 0 ? Math.round((100 * units.length) / total) : 0,
      themes,
      unites: units,
    },
    card,
  )
  // A comment can praise one topic and complain about another: the synthesis counts complaints topic by topic.
  const kept = new Map(placed.flatMap((t) => t.units.map((k) => [k, { ...(t.demande.length > 0 ? { demandes: t.demande } : {}), tons: Object.fromEntries(t.about.map((topic) => [topic, t.on(topic)])) }] as const)))
  return {
    enrichment: {
      ...enrichment,
      themes: enrichment.themes.map((t) => ({ ...t, dominantPolarity: tones.get(t.label) ?? t.dominantPolarity })),
      unites: enrichment.unites?.map((u) => ({ ...u, ...kept.get(u.k) })),
    },
    stats,
  }
}

/** The topics of the study, named from the comments of all these cards together. */
export async function nameTopics(cards: CommentCard[], ask: Ask): Promise<string[]> {
  const topics = readTopics(await ask(topicsRequest(textsOf(...cards.map((c) => c.card)))))
  if (topics.length < 3) throw new Error(`local model: ${topics.length} usable topic(s)`)
  return topics
}

/** Sorts one card under these topics. An unusable answer throws: nothing half-sorted reaches the screen. */
export async function sortComments(target: CommentCard, topics: string[], ask: Ask) {
  const texts = textsOf(target.card)
  const result = buildSorting(target, texts, topics, await ask(slotsRequest(texts, topics)))
  if (result.enrichment.themes.length === 0) throw new Error(`local model: no comment sorted for ${target.componentId}`)
  return result
}
