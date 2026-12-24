// The comments never leave this computer: the address, the redirection, and the browser's question.
import assert from 'node:assert/strict'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import type { Access } from '../src/browser-access.ts'
import { askLocalModel, LocalModelUnanswered, readLocalModelConfig } from '../src/client.ts'
import { allowCommand, connect, look, type ConnectionPorts } from '../src/connection.ts'

const never = new AbortController().signal
const request = { message: 'Q', schema: { type: 'object' } }

async function serve(listener: RequestListener) {
  const server = createServer(listener)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() }
}

test('an address outside this computer is refused', (t) => {
  t.mock.method(console, 'error', () => {})
  for (const url of ['https://example.com', 'http://192.168.1.10:11434', 'http://localhost.example.com', 'http://localhost@example.com', 'nonsense']) {
    assert.equal(readLocalModelConfig('m', url), null, url)
  }
  assert.equal(readLocalModelConfig('m', undefined)?.origin, 'http://localhost:11434')
})

test('a model that Ollama runs on its own servers is refused', (t) => {
  t.mock.method(console, 'error', () => {})
  for (const model of ['qwen3.5:cloud', 'gpt-oss:120b-cloud']) assert.equal(readLocalModelConfig(model, undefined), null, model)
})

test('a redirection is not followed, before or with the comments', async () => {
  let reached = 0
  const outside = await serve((_, res) => { reached++; res.end('{"version":"1"}') })
  const atOnce = await serve((_, res) => { res.writeHead(307, { location: outside.origin }); res.end() })
  const onTheComments = await serve((req, res) => {
    if (req.url === '/api/version') return void res.end('{"version":"1"}')
    res.writeHead(307, { location: outside.origin })
    res.end()
  })
  for (const { origin } of [atOnce, onTheComments]) {
    await assert.rejects(askLocalModel(readLocalModelConfig('m', origin)!, request, never))
  }
  assert.equal(reached, 0)
  for (const s of [outside, atOnce, onTheComments]) s.close()
})

test('a streamed answer is put back together, and only this computer is called', async () => {
  const asked: string[] = []
  const server = await serve((req, res) => {
    asked.push(req.url ?? '')
    if (req.url === '/api/version') return void res.end('{"version":"0.40.25"}')
    req.resume()
    res.write('{"message":{"content":"{\\"mot\\":"},"done":false}\n')
    res.end('{"message":{"content":"\\"délai\\"}"},"done":true,"done_reason":"stop"}\n')
  })
  assert.deepEqual(await askLocalModel(readLocalModelConfig('m', server.origin)!, request, never), { mot: 'délai' })
  assert.deepEqual(asked, ['/api/version', '/api/chat'])
  server.close()
  await assert.rejects(askLocalModel(readLocalModelConfig('m', server.origin)!, request, never), LocalModelUnanswered)
})

function browser(start: Access, answer: Access = 'granted') {
  let access = start
  let calls = 0
  const ports: ConnectionPorts = {
    access: async () => access,
    closedBrowser: () => false,
    fetch: (async (url: string) => {
      calls++
      if (access === 'prompt') access = answer
      if (access !== 'granted') throw new TypeError('Failed to fetch')
      return Response.json(url.endsWith('/api/tags') ? { models: [{ name: 'gemma4:12b' }] } : { version: '1' })
    }) as typeof fetch,
  }
  return { ports, calls: () => calls }
}
const config = { model: 'gemma4:12b', origin: 'http://localhost:11434' }

test('on arrival, nothing is called while the browser could open its question', async () => {
  for (const [access, chosen, expected] of [['prompt', false, 'to-connect'], ['prompt', true, 'to-connect'], ['unknown', false, 'to-connect'], ['granted', false, 'to-connect'], ['denied', true, 'blocked']] as const) {
    const page = browser(access)
    assert.equal(await look(config, chosen, page.ports, never), expected)
    assert.equal(page.calls(), 0)
  }
})

test('a click connects, a refusal is kept', async () => {
  assert.equal(await connect(config, browser('prompt').ports, never), 'ready')
  assert.equal(await connect(config, browser('prompt', 'denied').ports, never), 'blocked')
})

test('an analysis on a public page never opens the question', async (t) => {
  const call = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch') })
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hostname: 'fluxboard.co' } } })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { permissions: { query: async () => ({ state: 'prompt' }) } } })
  try {
    await assert.rejects(askLocalModel(config, request, never), LocalModelUnanswered)
    assert.equal(call.mock.callCount(), 0)
  } finally {
    Reflect.deleteProperty(globalThis, 'window')
    Object.defineProperty(globalThis, 'navigator', real)
  }
})

test('the line for Ollama allows one site, never all of them', () => {
  assert.equal(allowCommand('mac', 'https://fluxboard.co'), 'launchctl setenv OLLAMA_ORIGINS "https://fluxboard.co"')
})
