// The leads under the analysis: what could explain a gap the code found, and what to check to know. The model points by
// number at a comment of the group the gap is about, and the screen reads that comment again from the file. A gap whose
// group left no comment gets no lead, and a file without any gets no request. The answer is judged lead by lead: a lead that
// fails is withdrawn whole, never rewritten. Not checked: whether the cause is plausible, a number written in letters,
// and a quote under 25 characters or between single marks. The request is in French, like the comments.

import { EMOTIONAL_FORBIDDEN, findForbidden } from './forbidden-words.ts'
import type { ModelLead, ObservationLabel, ObservationQuotes } from './types.ts'

type Rows = readonly Readonly<Record<string, string>>[]

/** The part of the store the leads are drawn from: what the code's analysis shows on screen. */
export interface LeadStoreView {
  profiles: readonly { source: unknown; sourceLabel?: string }[]
  observations: Readonly<Record<string, { id: string; thesis: string; summary: string; narrative: string; verdict: ObservationLabel; status: string; createdAt: string; quotes?: ObservationQuotes }>>
  rowsBySource: Readonly<Record<string, Rows>>
}

export interface LeadMaterial {
  study: string
  /** Gaps the code retains whose group left comments: `E1`, `E2`… `title` is the headline on screen. */
  gaps: { id: string; observationId: string; title: string; text: string; who: string; speakers: string }[]
  /** Everything else the code found, served as context. */
  context: string[]
  /** Comments of those groups, word for word: `C1`, `C2`… each under its gap. `row`: where it is in the file. */
  comments: { id: string; gap: string; row: number; text: string }[]
  /** Comments of the people outside the first group: the model sees what is not particular to it, and cannot point at them. */
  others: string[]
  /** The names each equality carries, as the screen writes them. */
  ties: string[][]
}

export interface Lead {
  gap: string
  comment: string
  texte: string
  verifier: string
}

export interface LeadCheck {
  leads: Lead[]
  withdrawn: { lead: unknown; reasons: string[] }[]
  /** The answer is not the object asked for. */
  unreadable: boolean
}

export const MAX_LEADS = 3

const CHECK_VERB = /^(vérifier|demander|comparer|observer|regarder|mesurer|tester)(?![a-zà-ÿ])/i

/** Comments served for one group, and characters kept of each. */
const MAX_COMMENTS = 12

const MAX_COMMENT_CHARS = 240

const OTHERS = 'Ce que disent les autres personnes'

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

const plain = (text: string) =>
  text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[’']/g, "'").replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim()

const numbersOf = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ').match(/\d+(?:[.,]\d+)?/g) ?? []

/** Names between « » in a fact: columns and groups, as the screen writes them. */
const namesIn = (text: string) => [...text.matchAll(/«\s*([^»]+?)\s*»/g)].map((m) => plain(m[1]))

/** The column of the comments (« , dans « Commentaire » ») comes after the group: it is not one of its names. */
const groupOnly = (who: string) => who.replace(/,\s*dans\s*«[^»]*»\s*$/, '')

/** What makes a cause a possibility. Read on the text without accents (`plain`). */
const HEDGE = /(?<![a-z])(peut|peuvent|semble|semblent|sans doute|probablement|possible|hypothese|suggere)(?![a-z])/

/** Any verb in the conditional (« serait », « créerait », « pourraient »). « montrait » and « extrait » are not. */
const CONDITIONAL = /(?<![a-z])[a-z]*(?:er|ir|dr|ur|vr|rr)(?:ait|aient)(?![a-z])/

/** Words of the voice rules that the shared list does not catch in all their forms. Read on the text without accents. */
const VOICE_STEMS = ['significati', 'echou'].map((stem) => new RegExp(`(?<![a-z])${stem}`))

/** A quote this long is checked against the comments; a shorter one is a word, or a name of the screen. */
const MIN_QUOTE_CHARS = 25

/** What the answer puts between quotation marks, whichever marks; « » may hold another pair. */
function quotedSpans(text: string): string[] {
  const spans: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '«' && depth++ === 0) start = i + 1
    else if (text[i] === '»' && depth > 0 && --depth === 0) spans.push(text.slice(start, i))
  }
  // An opening mark left open: what follows is still a quote.
  if (depth > 0) spans.push(text.slice(start))
  for (const m of text.matchAll(/"([^"]+)"|“([^”]+)”/g)) spans.push(m[1] ?? m[2])
  return spans.map((span) => span.trim())
}

/** Words that carry a name: the short ones (« de », « à », a grade) match by accident. A plural reads as its singular. */
const everyWordOf = (text: string) => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(/s$/, ''))

const wordsOf = (text: string) => everyWordOf(text).filter((w) => w.length >= 4)

/** A name is in a text when all its long words are; a name made of short words only (« Âge », « NPS ») when they all are. */
const carries = (words: ReadonlySet<string>, name: string) => {
  const needed = wordsOf(name).length > 0 ? wordsOf(name) : everyWordOf(name)
  return needed.length > 0 && needed.every((w) => words.has(w))
}

/** Same family of words: « déplacé » and « déplacement » meet, « réponse » and « répondre » do not. */
const familiesOf = (text: string, shortest: number) => new Set(everyWordOf(text).filter((w) => w.length >= shortest).map((w) => w.slice(0, 6)))

/** Words that say nothing of what a comment is about. */
const EMPTY_WORDS = familiesOf('avant après avec dans depuis entre être leur mais moins plus pour pourrait pourraient sans très trop toujours cette comme groupe personne utilisateur', 4)

/**
 * The lead tells what another person wrote: nothing in common with the comment it cites, two families of words with
 * another one. Under the cited comment it would make that person say what they did not (measure of 24/12/2026, 3 of 50).
 */
function tellsAnother(texte: string, cited: ServedComment, comments: readonly ServedComment[]): boolean {
  const lead = [...familiesOf(texte, 4)].filter((w) => !EMPTY_WORDS.has(w))
  const own = familiesOf(cited.text, 4)
  if (lead.some((w) => own.has(w))) return false
  return comments.some((c) => c.text !== cited.text && [...familiesOf(c.text, 5)].filter((w) => lead.includes(w)).length >= 2)
}

/** One person's comment, as it is served to the model and shown on screen. Empty when the row holds none. */
export function commentAt(quotes: ObservationQuotes, rows: Rows, row: number): string {
  const text = oneLine(quotes.columns.map((c) => rows[row]?.[c] ?? '').filter((v) => v.trim() !== '').join(' '))
  return text.length > MAX_COMMENT_CHARS ? `${text.slice(0, MAX_COMMENT_CHARS)}…` : text
}

/**
 * The first comments of the group (`inside`) or of everybody else, the same words once. Of the group, only the people
 * who make the gap: a person who succeeded says nothing of why the others did not. Analyses kept before `bearing`
 * existed serve the whole group.
 */
function commentsOf(quotes: ObservationQuotes, rows: Rows, inside: boolean): { row: number; text: string }[] {
  const own = new Set(quotes.rowIndexes)
  const served = inside ? new Set(quotes.bearing ?? quotes.rowIndexes) : null
  const seen = new Set<string>()
  const kept: { row: number; text: string }[] = []
  for (let row = 0; row < rows.length && kept.length < MAX_COMMENTS; row++) {
    const text = (served ? served.has(row) : !own.has(row)) ? commentAt(quotes, rows, row) : ''
    if (!text || seen.has(text)) continue
    seen.add(text)
    kept.push({ row, text })
  }
  return kept
}

/** Null when no gap comes with comments: there is nothing to stand on, so nothing is asked. */
export function leadMaterial(store: LeadStoreView): LeadMaterial | null {
  // The code writes its detail in one of the two fields; the card shows whichever is filled.
  const told = (o: LeadStoreView['observations'][string]) => oneLine([o.thesis, o.summary.trim() || o.narrative.trim()].filter(Boolean).join('. ')).replace(/\.\.$/, '.')
  const shown = Object.values(store.observations).filter((o) => o.status !== 'discarded').sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const voiced = shown.flatMap((o) => {
    const texts = o.verdict === 'écart' && o.quotes ? commentsOf(o.quotes, store.rowsBySource[o.quotes.sourceLabel] ?? [], true) : []
    return texts.length > 0 && o.quotes ? [{ o, quotes: o.quotes, texts }] : []
  })
  if (voiced.length === 0) return null
  const first = voiced[0].quotes
  return {
    study: store.profiles.map((p) => p.sourceLabel ?? String(p.source)).join(', '),
    gaps: voiced.map(({ o, quotes }, i) => ({ id: `E${i + 1}`, observationId: o.id, title: oneLine(o.thesis), text: told(o), who: quotes.who, speakers: speakersOf(quotes) })),
    context: shown.filter((o) => !voiced.some((v) => v.o === o)).map(told),
    comments: voiced.flatMap(({ texts }, i) => texts.map((c) => ({ gap: `E${i + 1}`, ...c }))).map((c, i) => ({ id: `C${i + 1}`, ...c })),
    others: commentsOf(first, store.rowsBySource[first.sourceLabel] ?? [], false).map((c) => c.text),
    ties: shown.filter((o) => o.verdict === 'égalité').map((o) => namesIn(o.thesis)),
  }
}

/** Who the served comments come from, in the request: fewer people than the screen shows under the same gap. */
function speakersOf({ who, bearing }: ObservationQuotes): string {
  const name = groupOnly(who).match(/«\s*[^»]+?\s*»/g)?.pop()
  return name && bearing ? `Personnes du groupe ${oneLine(name)} qui vont dans le sens de l'écart` : who
}

export function leadRequest(material: LeadMaterial): string {
  const gaps = material.gaps.map((g) => `[${g.id}] ${g.text}\n${g.speakers} :\n${material.comments.filter((c) => c.gap === g.id).map((c) => `[${c.id}] « ${c.text} »`).join('\n')}`).join('\n\n')
  const bullets = (title: string, texts: string[]) => (texts.length > 0 ? `\n${title}\n${texts.map((t) => `- ${t}`).join('\n')}\n` : '')
  return `Tu es analyste. Tu aides quelqu'un à comprendre une étude : ${material.study}.
Un programme a déjà tout calculé et a déjà raconté les résultats. Ne les raconte pas une seconde fois. Ton travail est la suite : proposer ce qui pourrait expliquer un écart, à partir de ce que les gens ont écrit, et dire comment le savoir.

ÉCARTS ÉTABLIS, avec les commentaires du groupe concerné (extraits exacts)
${gaps}
${bullets(`${OTHERS.toUpperCase()}, pour comparer`, material.others.map((t) => `« ${t} »`))}${bullets('AUTRES CONSTATS, pour ne pas te tromper de piste', material.context)}
CE QUE TU ÉCRIS : un objet JSON avec un champ "pistes", une liste de deux ou trois pistes différentes, chacune sur un commentaire différent. Une seule si tu n'en vois pas d'autre de solide. Chaque piste a trois champs, dans cet ordre.

"commentaire" : le numéro du commentaire qui met sur cette piste. Choisis ceux qui parlent d'un problème précis, en rapport avec ce que l'écart mesure.

"piste" : une phrase au conditionnel, avec « pourrait » ou « peut-être », qui propose une cause précise de l'écart au-dessus de ce commentaire. Une cause est quelque chose qu'on peut aller voir : un élément de l'écran, une étape, une habitude, un service rendu. « L'interface est trop complexe » ne dit rien : dis quoi, et où. La piste parle du problème raconté dans le commentaire que tu as choisi, jamais de celui d'un autre commentaire.

"verifier" : une phrase qui commence par « Vérifier », « Demander », « Comparer » ou « Observer » et dit ce qu'il faut regarder, et auprès de qui, pour savoir si la piste est bonne. Elle parle du même groupe que la piste.

RÈGLES
- N'écris aucun chiffre : l'écart et le commentaire seront affichés à côté de ta piste.
- Ne propose pas de solution : on ne sait pas encore si la piste est bonne.
- Garde le sens de l'écart : le groupe en difficulté est celui que le programme dit en difficulté.
- Un nom de groupe dit qui a répondu, ou comment la réponse est arrivée. Ce n'est pas un endroit du produit : ne situe pas un problème « dans » un groupe, sauf si le commentaire le dit.
- Un commentaire est la voix d'une personne, pas celle du groupe.
- N'explique pas une différence que les constats disent absente ou pas fiable.
- Un nom de colonne ou de groupe s'écrit comme dans les faits, entre guillemets « », sans le traduire.
- Français simple, pas de jargon, pas de tiret long.`
}

/** The numbers are listed in the schema: the model cannot point at a comment that was not served. */
export function leadSchema(material: LeadMaterial): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      pistes: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_LEADS,
        items: {
          type: 'object',
          properties: { commentaire: { type: 'string', enum: material.comments.map((c) => c.id) }, piste: { type: 'string' }, verifier: { type: 'string' } },
          required: ['commentaire', 'piste', 'verifier'],
        },
      },
    },
    required: ['pistes'],
  }
}

type ServedComment = LeadMaterial['comments'][number]

const ownText = (material: LeadMaterial, comment: ServedComment) => plain(`${material.gaps.find((g) => g.id === comment.gap)?.text ?? ''} ${comment.text}`)

/**
 * The comment a lead stands on. The same person can be in the groups of two gaps, so the same comment is served twice:
 * the model then gives either number, and the group it names says which gap it means.
 */
function placeOf(material: LeadMaterial, id: unknown, body: string): ServedComment | undefined {
  const chosen = material.comments.find((c) => c.id === id)
  if (!chosen) return undefined
  const twins = [chosen, ...material.comments.filter((c) => c !== chosen && c.text === chosen.text)]
  if (twins.length === 1) return chosen
  const quoted = namesIn(body).filter((name) => name.length < MIN_QUOTE_CHARS)
  const words = new Set(everyWordOf(body))
  const fitting = twins.filter((c) => quoted.every((name) => ownText(material, c).includes(name)))
  const named = (c: ServedComment) => namesIn(groupOnly(material.gaps.find((g) => g.id === c.gap)?.who ?? '')).some((name) => carries(words, name))
  return fitting.find((c) => c === chosen && named(c)) ?? fitting.find(named) ?? fitting[0] ?? chosen
}

/** The group each gap is told about, one name per gap. */
const groupsOf = (material: LeadMaterial) => [...new Set(material.gaps.flatMap((g) => namesIn(groupOnly(g.who)).slice(-1)))]

/** The leads as the store keeps them: an address for the gap and the comment, read again from the screen's own data. */
export function leadsToKeep(leads: readonly Lead[], material: LeadMaterial): ModelLead[] {
  return leads.flatMap(({ gap, comment, texte, verifier }) => {
    const observationId = material.gaps.find((g) => g.id === gap)?.observationId
    const rowIndex = material.comments.find((c) => c.id === comment)?.row
    return observationId === undefined || rowIndex === undefined ? [] : [{ observationId, rowIndex, texte, verifier }]
  })
}

export interface ShownLeads {
  observationId: string
  /** The gap, in the code's words. */
  title: string
  leads: { comment: string; who: string; texte: string; verifier: string }[]
}

/** The model types plain spaces: a line must not end on « or start with ». */
const unbroken = (text: string) => text.replace(/«\s/g, '«\u00a0').replace(/\s(?=[»:;?!])/g, '\u00a0')

/** What the screen shows: the leads under their gap. A lead whose observation or comment is gone is not shown. */
export function leadsOnScreen(leads: readonly ModelLead[], store: Pick<LeadStoreView, 'observations' | 'rowsBySource'>): ShownLeads[] {
  const groups: ShownLeads[] = []
  for (const { observationId, rowIndex, texte, verifier } of leads) {
    const o = store.observations[observationId]
    if (!o?.quotes || o.status === 'discarded') continue
    const comment = commentAt(o.quotes, store.rowsBySource[o.quotes.sourceLabel] ?? [], rowIndex)
    if (!comment) continue
    let group = groups.find((g) => g.observationId === observationId)
    if (!group) groups.push((group = { observationId, title: o.thesis, leads: [] }))
    // « Ce que disent 37 des 55 personnes du groupe « plus de 5 ans » » : the group is the last name it carries.
    const name = groupOnly(o.quotes.who).match(/«\s*[^»]+?\s*»/g)?.pop()
    group.leads.push({ comment, who: name ? `Une personne du groupe ${name}` : 'Une personne de ce groupe', texte: unbroken(texte), verifier: unbroken(verifier) })
  }
  return groups
}

/** Judges each lead on its own. Not checked: whether the cause is plausible, and a number written in letters. */
export function checkLeads(answer: string, material: LeadMaterial): LeadCheck {
  let raw: unknown
  try {
    raw = (JSON.parse(answer) as { pistes?: unknown } | null)?.pistes
  } catch {
    raw = undefined
  }
  if (!Array.isArray(raw)) return { leads: [], withdrawn: [], unreadable: true }

  const servedText = [material.study, ...material.gaps.map((g) => g.text), ...material.context, ...material.comments.map((c) => c.text), ...material.others].join(' ')
  const served = plain(servedText)
  const names = [...new Set([...material.gaps.map((g) => g.text), ...material.context].flatMap(namesIn))]
  const leads: Lead[] = []
  const withdrawn: LeadCheck['withdrawn'] = []
  const used = new Set<string>()
  for (const item of raw) {
    const { commentaire, piste, verifier } = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const comment = placeOf(material, commentaire, `${String(piste)} ${String(verifier)}`)
    const lead: Lead = {
      gap: comment?.gap ?? '',
      comment: comment?.id ?? '',
      texte: typeof piste === 'string' ? oneLine(piste) : '',
      verifier: typeof verifier === 'string' ? oneLine(verifier) : '',
    }
    const body = `${lead.texte} ${lead.verifier}`
    const reasons: string[] = []
    if (!lead.texte || !lead.verifier) reasons.push('incomplete')
    if (!comment) reasons.push(`comment that does not exist: ${String(commentaire)}`)
    // A figure is only the code's to give. A number that belongs to a name (« plus de 5 ans ») or a quote is not a figure.
    let bare = plain(body)
    for (const span of quotedSpans(body)) if (span.length >= MIN_QUOTE_CHARS && !served.includes(plain(span).replace(/[.…]+$/, ''))) reasons.push(`quote not found: ${span.slice(0, 40)}`)
    // A name between « » that neither the gap nor its comment carries: the lead has slipped to another group.
    const own = comment ? ownText(material, comment) : ''
    for (const name of namesIn(body)) if (comment && name.length < MIN_QUOTE_CHARS && !own.includes(name)) reasons.push(`name that is not in the gap: ${name}`)
    // The same slip without « »: only a group of several words, one word alone can be an ordinary one.
    const said = plain(body)
    if (comment) for (const name of groupsOf(material)) if (name.includes(' ') && !own.includes(name) && said.includes(name)) reasons.push(`group of another gap: ${name}`)
    // A figure between quotation marks is still a figure, unless a group is really named so (a grade, a year).
    for (const span of quotedSpans(body).map(plain)) if (!/\p{L}/u.test(span) && !names.includes(span)) reasons.push(`figure written by the model: ${span}`)
    for (const span of quotedSpans(body).map(plain)) if (served.includes(span)) bare = bare.replaceAll(span, ' ')
    for (const name of [...names].sort((a, b) => b.length - a.length)) bare = bare.replaceAll(name, ' ')
    for (const n of numbersOf(bare)) reasons.push(`figure written by the model: ${n}`)
    if (!HEDGE.test(plain(lead.texte)) && !CONDITIONAL.test(plain(lead.texte))) reasons.push('cause stated as a fact')
    if (comment && tellsAnother(lead.texte, comment, material.comments)) reasons.push('tells what another comment says')
    if (lead.verifier && !CHECK_VERB.test(lead.verifier)) reasons.push('no check announced')
    const words = new Set(everyWordOf(lead.texte))
    // A tie over many groups names its column alone: that word on its own proves nothing.
    if (material.ties.some((tie) => tie.length > 1 && tie.every((name) => carries(words, name)))) reasons.push('explains a difference the code did not find')
    for (const word of EMOTIONAL_FORBIDDEN) if (findForbidden(body, [word], 'prefix') && !findForbidden(servedText, [word], 'prefix')) reasons.push(`word the product does not use: ${word}`)
    for (const stem of VOICE_STEMS) if (stem.test(plain(body)) && !stem.test(served)) reasons.push(`word the product does not use: ${stem.source}`)
    if (body.includes('—')) reasons.push('long dash')
    if (leads.some((kept) => plain(kept.texte) === plain(lead.texte))) reasons.push('said twice')
    // The same comment can be served under two gaps: quoted twice, one person reads as two.
    if (comment && used.has(comment.text)) reasons.push('comment already used')
    if (reasons.length > 0) {
      withdrawn.push({ lead: item, reasons })
      continue
    }
    if (comment) used.add(comment.text)
    leads.push(lead)
  }
  return { leads: leads.slice(0, MAX_LEADS), withdrawn, unreadable: false }
}
