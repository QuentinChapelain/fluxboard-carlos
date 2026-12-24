// Runs the sorting of the application with a real model on this computer, on a text file with one comment per line.
// Prints the seconds, each topic with its count and tone, and every comment under its topics, to be read by a person.
// Usage: npm run bench -- [--model gemma4:12b] [--url http://localhost:11434] [--passes 1] [file.txt]
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { askLocalModel, readLocalModelConfig, type LocalModelRequest } from '../src/client.ts'
import { MIN_TEXTS, nameTopics, sortComments, textsOf } from '../src/sort-comments.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { model: { type: 'string', default: 'gemma4:12b' }, url: { type: 'string' }, passes: { type: 'string', default: '1' } },
})
const file = positionals[0] ?? 'bench/examples/meal-kits.txt'
const config = readLocalModelConfig(values.model, values.url)
if (!config) process.exit(2)

const comments = readFileSync(file, 'utf8').split('\n').map((line) => line.trim()).filter(Boolean)
const card = { sampledVerbatims: comments.map((text, i) => ({ k: i + 1, text, rowIndex: i, column: 'comment' })) }
if (textsOf(card).length < MIN_TEXTS) {
  console.error(`${file}: at least ${MIN_TEXTS} different comments are needed`)
  process.exit(2)
}

const ask = (request: LocalModelRequest) => askLocalModel(config, request, new AbortController().signal)
let failures = 0
for (let pass = 1; pass <= Number(values.passes); pass++) {
  const start = Date.now()
  const target = { componentId: file, card }
  try {
    const { enrichment, stats } = await sortComments(target, await nameTopics([target], ask), ask)
    console.log(`\n${config.model}, pass ${pass}: ${Math.round((Date.now() - start) / 1000)} s, ${stats.unitesLues - stats.nonClassees.length} of ${stats.unitesLues} comments sorted`)
    for (const topic of enrichment.themes) console.log(`  ${topic.label}: ${topic.mentionsCount}, ${topic.dominantPolarity}`)
    console.log()
    for (const { k, text } of card.sampledVerbatims) {
      const topics = enrichment.themes.filter((t) => t.unites?.includes(k)).map((t) => t.label)
      const unit = enrichment.unites?.find((u) => u.k === k)
      console.log(`  ${k}. [${unit?.polarite ?? 'not sorted'}${unit?.demandes ? ', asks' : ''}] ${topics.join(' + ') || '-'} | ${text}`)
    }
  } catch (error) {
    failures++
    console.log(`\n${config.model}, pass ${pass}: FAILED, ${error instanceof Error ? error.message : String(error)}`)
  }
}
process.exit(failures > 0 ? 1 : 0)
