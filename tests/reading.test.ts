// What the model is told of a file, and which names it may give to the columns.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { columnsToName, namesRequest, readNames, sameWords } from '../src/name-columns.ts'
import { readingRequest, readReading } from '../src/read-file.ts'
import type { DataProfile, RawStats } from '../src/types.ts'

const profile: DataProfile = {
  source: 'csv',
  columns: [
    { name: 'nom', family: 'identifier', sample: ['Camille Durand'] },
    { name: 'code_interne', family: 'dimension', sample: ['ZX-81'] },
    { name: 'temps_tache_s', family: 'metric', sample: ['12', '15'] },
    { name: 'commentaire', family: 'text', sample: ['Je ne trouve pas le bouton'] },
  ],
  semanticProfile: { columns: [{ name: 'code_interne', semanticRole: 'identifier' }] },
}

test('to name the columns: no identifier, and no comment', () => {
  const { message } = namesRequest(columnsToName(profile))
  assert.ok(message.includes('temps_tache_s : 12 | 15') && message.includes('- commentaire\n'))
  for (const hidden of ['Camille', 'nom :', 'ZX-81', 'bouton']) assert.ok(!message.includes(hidden), hidden)
})

test('a readable name says the same words', () => {
  assert.ok(sameWords('effort_retrouver_commande', 'effort pour retrouver la commande'))
  assert.ok(!sameWords('effort_retrouver_commande', 'facilité à retrouver la commande'))
  assert.ok(!sameWords('tache_reussie', 'tâche non réussie'))
  assert.deepEqual(readNames(profile.columns, null), {})
})

const column = (name: string, family = 'metric') => ({ name, family, uniqueCount: 5, min: 1, max: 9, topValues: [] })
const stats = (...columns: RawStats['columns']): RawStats => ({ rowCount: 20, columns })

test('the first reading leaves out the columns the code reads as identifiers', () => {
  const { message } = readingRequest(stats(column('nom', 'identifier'), column('ville', 'dimension')), [{ nom: 'Camille Durand', ville: 'Lyon' }])
  assert.ok(message.includes('c1. ville') && message.includes('Lyon'))
  assert.ok(!message.includes('Camille'))
})

test('a name that changes a unit, a figure or the meaning is refused', () => {
  const named = (name: string, answer: string) => readReading(stats(column(name)), { c1: { role: 'mesure', nom: answer } }).names[name]
  assert.equal(named('duration_min', 'durée en minutes'), 'durée en minutes')
  assert.equal(named('not_resolved', 'non résolu'), 'non résolu')
  for (const [name, wrong] of [['duree_min', 'durée en heures'], ['prix_ht', 'prix TTC'], ['question', 'question 2'], ['insatisfaction', 'satisfaction'], ['not_resolved', 'résolu']]) {
    assert.equal(named(name, wrong), undefined, `${name}: ${wrong}`)
  }
})

test('the question is shown only when it is one, without a figure or a raw name', () => {
  const question = (text: string) => readReading(stats(column('a')), { question: text }).question
  assert.equal(question('La note change-t-elle selon la ville ?'), 'La note change-t-elle selon la ville ?')
  assert.equal(question('Que vaut nps_score ?'), '')
  assert.equal(question('Un titre'), '')
})
