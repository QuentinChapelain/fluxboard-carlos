// The code counts and quotes. Whatever the model answers, nothing invented reaches the screen.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recalibrateQualiCitations } from '../src/check-quotes.ts'
import { LocalModelUnanswered } from '../src/client.ts'
import { buildSorting, nameTopics, readTopics, slotsRequest, textsOf, topicsRequest } from '../src/sort-comments.ts'
import { runSort } from '../src/sort-run.ts'

const unit = (k: number, text: string) => ({ k, text, rowIndex: k + 100, column: 'avis' })
/** Eleven different comments, two of them written twice. */
const card = { sampledVerbatims: [...Array.from({ length: 11 }, (_, i) => unit(i + 1, `Avis ${i + 1}`)), unit(12, 'Avis  1'), unit(13, 'Avis 2')] }
const texts = textsOf(card)
const topics = ['Prix', 'Délai', 'Accueil']
type Slot = { plait: string[]; gene: string[]; demande?: string[] }
const sort = (slot: (i: number) => Slot) => buildSorting({ componentId: 'c', card }, texts, topics, Object.fromEntries(texts.map((_, i) => [`t${i + 1}`, slot(i)])))

test('an identical comment is shown once and counted twice', () => {
  assert.equal(texts.length, 11)
  assert.deepEqual(texts[0].units, [1, 12])
  assert.equal(sort(() => ({ plait: [], gene: ['Prix'] })).enrichment.themes[0].mentionsCount, 13)
})

test('a topic the model invents while sorting is ignored, and its comment stays unsorted', () => {
  const { enrichment, stats } = sort((i) => ({ plait: [], gene: [i === 4 ? 'Inventé' : 'Prix'] }))
  assert.deepEqual(enrichment.themes.map((t) => t.label), ['Prix'])
  assert.deepEqual(stats.nonClassees, [5])
})

test('every quote is a comment of the file', () => {
  const { enrichment } = sort((i) => ({ plait: i % 2 ? ['Accueil'] : [], gene: ['Prix'] }))
  for (const { citations } of enrichment.themes) for (const c of citations) assert.equal(c.verbatim, card.sampledVerbatims.find((v) => v.k === c.k)?.text)
})

test('a rewritten quote, or a comment number that does not exist, is removed', () => {
  const { enrichment, stats } = recalibrateQualiCitations({
    componentId: 'c', angle: 'subject', angleRationale: '', confidence: 100,
    themes: [{ label: 'Prix', unites: [1, 2, 99], citations: [{ k: 1, verbatim: 'Avis 1' }, { k: 2, verbatim: 'Un avis enjolivé' }, { k: 99, verbatim: 'Avis 1' }] }],
    unites: [{ k: 1, polarite: 'negative', gravite: 'aucune' }, { k: 99, polarite: 'negative', gravite: 'aucune' }],
  }, card)
  assert.deepEqual(enrichment.themes[0].citations.map((c) => c.verbatim), ['Avis 1'])
  assert.equal(enrichment.themes[0].mentionsCount, 2)
  assert.deepEqual([stats.droppedCitations, stats.droppedIndexes, stats.droppedUnites], [2, 1, 1])
})

test('a request is neither a praise nor a complaint', () => {
  const { enrichment } = sort(() => ({ plait: [], gene: [], demande: ['Accueil'] }))
  assert.equal(enrichment.themes[0].dominantPolarity, 'neutral')
  assert.deepEqual(enrichment.unites?.[0].demandes, ['Accueil'])
})

test('unusable topics are dropped, and too few stop the sorting', async () => {
  assert.deepEqual(readTopics({ sujets: ['Prix', 'prix', 'Autres', '', 'Top 3', 'Le prix est trop haut pour ce que cela vaut', 'Délai'] }), ['Prix', 'Délai'])
  assert.deepEqual(readTopics(null), [])
  await assert.rejects(nameTopics([{ componentId: 'c', card }], async () => ({ sujets: ['Prix'] })))
})

test('the requests hold the comments and the instructions, nothing else about the file', () => {
  for (const { message } of [topicsRequest(texts), slotsRequest(texts, topics)]) {
    assert.ok(texts.every((t) => message.includes(t.text)))
    assert.ok(!message.includes('avis\n') && !message.includes('101'))
  }
})

const cards = ['a', 'b', 'c'].map((componentId) => ({ componentId, card }))
async function run(answer: (n: number) => unknown) {
  const done: string[] = []
  let n = 0
  const result = await runSort(cards, cards, topics, {
    ask: async () => { const a = answer(++n); if (a instanceof Error) throw a; return a },
    aborted: () => false, active: () => true, onStart: () => {}, onTopics: () => {}, onCard: (c) => void done.push(c.componentId),
  })
  return { ...result, done }
}
const good = Object.fromEntries(texts.map((_, i) => [`t${i + 1}`, { plait: ['Prix'], gene: [], demande: [] }]))

test('a bad answer skips one card, a silent model stops the run', async (t) => {
  t.mock.method(console, 'error', () => {})
  assert.deepEqual(await run((n) => (n === 2 ? new Error('answer cut') : good)), { done: ['a', 'c'], left: 1, unanswered: false })
  assert.deepEqual(await run((n) => (n === 2 ? new LocalModelUnanswered('off') : good)), { done: ['a'], left: 2, unanswered: true })
})
