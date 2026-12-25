// The leads are the one text of the model shown as such: each stands on a comment of the file, or it is withdrawn.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkLeads, leadMaterial, leadRequest, leadSchema, leadsOnScreen, leadsToKeep, type LeadStoreView } from '../src/write-leads.ts'

const rows = [
  { Offre: 'Solo', Avis: 'Les portions sont trop grandes pour une personne' },
  { Offre: 'Solo', Avis: 'Je jette la moitié des herbes fraîches' },
  { Offre: 'Solo', Avis: 'Tout va bien pour moi' },
  { Offre: 'Famille', Avis: 'Les enfants aiment les recettes du mercredi' },
  { Offre: 'Famille', Avis: '' },
]
const observation = { summary: '', narrative: '', status: 'pending' }
const study = (columns = ['Avis']): LeadStoreView => ({
  profiles: [{ source: 'repas.csv' }],
  rowsBySource: { 'repas.csv': rows },
  observations: {
    gap: { ...observation, id: 'gap', createdAt: '1', verdict: 'écart', thesis: 'Les personnes du groupe « Solo » donnent 4,2 sur 10, contre 8,1 pour « Famille »', quotes: { who: 'Ce que disent les 3 personnes du groupe « Solo », dans « Avis »', sourceLabel: 'repas.csv', columns, rowIndexes: [0, 1, 2], bearing: [0, 1] } },
    tie: { ...observation, id: 'tie', createdAt: '2', verdict: 'égalité', thesis: 'Pas de différence entre « Livraison matin » et « Livraison soir »' },
  },
})
const material = leadMaterial(study())!
const good = { commentaire: 'C1', piste: 'Les portions pourraient être prévues pour plusieurs personnes.', verifier: 'Demander aux personnes du groupe « Solo » ce qui reste après un repas.' }
const judge = (change: Partial<typeof good>) => checkLeads(JSON.stringify({ pistes: [{ ...good, ...change }] }), material)
const withdrawn = (change: Partial<typeof good>) => judge(change).withdrawn[0]?.reasons.join(', ') ?? ''

test('a gap whose group left no comment gets no request', () => {
  assert.equal(leadMaterial(study(['Remarque'])), null)
})

test('the model can only point at the comments of the people who make the gap', () => {
  assert.deepEqual(material.comments.map((c) => c.text), [rows[0].Avis, rows[1].Avis])
  assert.ok(JSON.stringify(leadSchema(material)).includes('"enum":["C1","C2"]'))
  assert.match(withdrawn({ commentaire: 'C9' }), /comment that does not exist/)
})

test('the request holds the comments and the findings, and no other column of the file', () => {
  const request = leadRequest(material)
  for (const text of [rows[0].Avis, rows[1].Avis, rows[3].Avis, '4,2 sur 10', 'Livraison matin']) assert.ok(request.includes(text), text)
  const own = leadMaterial({ ...study(), rowsBySource: { 'repas.csv': rows.map((r) => ({ ...r, Ville: 'Trifouilly' })) } })!
  assert.equal(leadRequest(own), request)
})

test('a comment is cut at 240 characters, and a group serves 12 of them at most', () => {
  const long = Array.from({ length: 30 }, (_, i) => ({ Avis: `${i} ${'x'.repeat(300)}` }))
  const view = study()
  Object.assign(view.observations.gap.quotes!, { rowIndexes: long.slice(0, 15).map((_, i) => i), bearing: undefined })
  const cut = leadMaterial({ ...view, rowsBySource: { 'repas.csv': long } })!
  assert.deepEqual([cut.comments.length, cut.others.length], [12, 12])
  assert.ok([...cut.comments.map((c) => c.text), ...cut.others].every((text) => text.length === 241 && text.endsWith('…')))
})

test('a good lead is kept as it is', () => {
  const { leads, withdrawn: none } = judge({})
  assert.deepEqual([leads.length, none.length], [1, 0])
  assert.equal(leads[0].texte, good.piste)
})

test('a lead with a figure, a cause given as a fact or an invented quote is withdrawn', () => {
  assert.match(withdrawn({ piste: 'Les portions pourraient être prévues pour 4 personnes.' }), /figure written by the model/)
  assert.match(withdrawn({ piste: 'Les portions sont prévues pour plusieurs personnes.' }), /cause stated as a fact/)
  assert.match(withdrawn({ piste: 'Les portions pourraient gêner : « on ne sait jamais quoi faire des restes ».' }), /quote not found/)
  assert.match(withdrawn({ verifier: 'Réduire les portions.' }), /no check announced/)
})

test('a lead that tells another comment, or explains a tie, is withdrawn', () => {
  assert.match(withdrawn({ piste: 'La moitié des herbes fraîches pourrait être perdue.' }), /tells what another comment says/)
  assert.match(withdrawn({ piste: 'Les portions pourraient changer entre la livraison du matin et la livraison du soir.' }), /explains a difference the code did not find/)
})

test('one comment carries one lead, and an answer that is not the object gives none', () => {
  assert.equal(checkLeads(JSON.stringify({ pistes: [good, { ...good, piste: 'Une personne seule pourrait recevoir des portions trop grandes.' }] }), material).leads.length, 1)
  assert.deepEqual(checkLeads('Voici mes pistes', material), { leads: [], withdrawn: [], unreadable: true })
})

test('the comment on screen is read again from the file, never copied from the answer', () => {
  const kept = leadsToKeep(judge({}).leads, material)
  assert.deepEqual([kept[0].observationId, kept[0].rowIndex], ['gap', 0])
  assert.equal(leadsOnScreen(kept, study())[0].leads[0].comment, rows[0].Avis)
})
