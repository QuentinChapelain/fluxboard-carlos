// The plug for an open model installed on the user's own computer. Runs in the browser and talks to this computer only.
//   - Ollama is recognised by `/api/version` and called on its own API: the standard one cannot set the context size,
//     and Ollama's default (4k tokens on most machines) silently cuts a long list of comments;
//   - any other server (LM Studio, llama.cpp) is called on the standard `/v1/chat/completions`.
// The answer is streamed: a local model can take longer than a browser waits for a first byte.

import { isLoopback, readAccess } from './browser-access.ts'

export interface LocalModelConfig {
  model: string
  /** Origin of the server, always on this computer. */
  origin: string
}

export interface LocalModelRequest {
  message: string
  /** JSON Schema the answer must follow. */
  schema: Record<string, unknown>
}

export const DEFAULT_ORIGIN = 'http://localhost:11434'
/** Context and answer sizes of the 23/12/2026 bench. */
export const CONTEXT_TOKENS = 24_576
const MAX_ANSWER_TOKENS = 14_000
/** Three leads of two sentences each: far under this. */
const MAX_SHORT_TOKENS = 2_500
const TIMEOUT_MS = 10 * 60_000
/** How long the server keeps the model in memory after an answer. The leads are the last request of an analysis:
 * the memory is freed a minute later, and asking for them again stays quick meanwhile. */
const KEEP_BETWEEN_REQUESTS = '5m'
const KEEP_AFTER_LEADS = '1m'

/** Null when nothing is set. An address outside this computer is refused: the comments would leave it. */
export function readLocalModelConfig(model: string | undefined, url: string | undefined): LocalModelConfig | null {
  const name = (model ?? '').trim()
  if (!name) return null
  // Ollama runs these on its own servers, behind the address of this computer.
  if (/[:-]cloud$/i.test(name)) {
    console.error('[local-model] a cloud model of Ollama is not on this computer; the local model is ignored')
    return null
  }
  try {
    const { hostname, origin } = new URL((url ?? '').trim() || DEFAULT_ORIGIN)
    if (isLoopback(hostname)) return { model: name, origin }
  } catch {
    // Not an address: same refusal as below.
  }
  console.error('[local-model] NEXT_PUBLIC_LOCAL_MODEL_URL must be an address on this computer; the local model is ignored')
  return null
}

const CHOICE_KEY = 'fluxboard-local-model'

/** Kept once the model answered this browser, forgotten when the person disconnects it. */
export function setLocalModelChoice(on: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'>): void {
  if (on) storage.setItem(CHOICE_KEY, 'on')
  else storage.removeItem(CHOICE_KEY)
}

/** `?gemma=1` on any page of the app turns the local model on in this browser, `?gemma=0` turns it off. */
export function rememberLocalModelChoice(search: string, storage: Pick<Storage, 'setItem' | 'removeItem'>): void {
  const choice = new URLSearchParams(search).get('gemma')
  if (choice === '1' || choice === '0') setLocalModelChoice(choice === '1', storage)
}

/** On a public site, the first call makes the browser ask the visitor for access to their computer, and the import waits
 *  for the answer. Only someone who turned the local model on gets that. A page served by this computer asks nothing. */
export function mayCallLocalModel(hostname: string, storage: Pick<Storage, 'getItem'>): boolean {
  return isLoopback(hostname) || storage.getItem(CHOICE_KEY) === 'on'
}

/** For a browser whose storage is blocked or full: the choice then lasts as long as the page. */
let chosenThisVisit = false

/** « Connecter Carlos » and « Déconnecter ». */
export function chooseLocalModel(on: boolean): void {
  try {
    setLocalModelChoice(on, window.localStorage)
    // The storage alone decides when it works: turned off in one tab means off in all.
    chosenThisVisit = false
  } catch {
    chosenThisVisit = on
  }
}

/** Whether an analysis of this page may call the model. */
export function isLocalModelChosen(): boolean {
  // First, because a full storage refuses the choice and then reads as « never chosen », without an error.
  if (chosenThisVisit) return true
  try {
    return mayCallLocalModel(window.location.hostname, window.localStorage)
  } catch {
    return false
  }
}

/** The model this site offers to connect, whatever the person chose. Next inlines these two names at build time: they
 *  must be written in full. */
export function offeredLocalModel(): LocalModelConfig | null {
  return readLocalModelConfig(process.env.NEXT_PUBLIC_LOCAL_MODEL, process.env.NEXT_PUBLIC_LOCAL_MODEL_URL)
}

/** The model an analysis may call: offered by the site and connected by the person. */
export function localModelConfig(): LocalModelConfig | null {
  return isLocalModelChosen() ? offeredLocalModel() : null
}

/** Throws when nothing can be read at this address. */
export async function isOllama(origin: string, signal: AbortSignal, call: typeof fetch = fetch): Promise<boolean> {
  const response = await call(`${origin}/api/version`, { signal, redirect: 'error' })
  // LM Studio answers 200 on any path: only the content tells.
  const body = (await response.json().catch(() => null)) as { version?: unknown } | null
  // Headers, then nothing until the limit: not an answer.
  signal.throwIfAborted()
  return response.ok && typeof body?.version === 'string'
}

async function* linesOf(response: Response): AsyncGenerator<string> {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = rest.split('\n')
    rest = done ? '' : lines.pop()!
    for (const line of lines) if (line.trim()) yield line.trim()
    if (done) return
  }
}

interface Chunk {
  error?: string | { message?: string }
  message?: { content?: string }
  done?: boolean
  done_reason?: string
  choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null }>
}

/** What is sent to the server, and what is done with each piece of the answer as it arrives. */
interface Exchange {
  message: string
  /** JSON Schema the answer must follow; absent for an answer in prose. */
  schema?: Record<string, unknown>
  /** A short written answer: the lower ceiling of tokens, with or without a schema. */
  short?: boolean
  /** Called with the whole answer so far, each time it grows. */
  onText?: (soFar: string) => void
}

/**
 * The server gave no answer at all: unreachable, refusing the request, or gone before the end. The next request would
 * end the same way, so a caller with several requests stops there. What belongs to ONE request is an ordinary error, and
 * the next request may be fine: an answer cut for length or not the JSON asked for, an error the server reports while it
 * answers, a request that runs past the time limit (a server that is down fails at once, it does not wait).
 */
export class LocalModelUnanswered extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause))
    this.name = 'LocalModelUnanswered'
  }
}

/** The whole answer. Throws `LocalModelUnanswered` when the server does not answer, a plain error on a bad answer. */
async function answerOf(config: LocalModelConfig, asked: Exchange, signal: AbortSignal): Promise<string> {
  // The browser would open its question in the middle of an analysis: only « Connecter Carlos » may do that.
  if ((await readAccess()) === 'prompt') throw new LocalModelUnanswered('local model: the browser has not been asked for access yet')
  const { text, stopped } = await exchange(config, asked, signal).catch((error: unknown) => {
    if (error instanceof RequestFailed) throw new Error(error.message)
    if (error instanceof Error && error.name === 'TimeoutError' && !signal.aborted) throw new Error('local model: no answer within the time limit')
    throw new LocalModelUnanswered(error)
  })
  if (stopped === null) throw new LocalModelUnanswered('local model: answer cut (connection lost)')
  if (stopped !== 'stop') throw new Error(`local model: answer cut (${stopped})`)
  return text
}

/** Asks for one JSON object. Throws like `answerOf`. */
export async function askLocalModel(config: LocalModelConfig, request: LocalModelRequest, signal: AbortSignal): Promise<unknown> {
  return JSON.parse(await answerOf(config, request, signal))
}

/** Asks for a short written answer, in prose or as the text of one JSON object when a schema is given, and tells
 * `onText` what is written so far. Throws like `answerOf`. */
export async function askLocalModelForText(config: LocalModelConfig, message: string, signal: AbortSignal, onText?: (soFar: string) => void, schema?: Record<string, unknown>): Promise<string> {
  return answerOf(config, { message, onText, schema, short: true }, signal)
}

/** The server answered this request with an error of its own: about this request, not about the server. */
class RequestFailed extends Error {}

/** The exchange with the server. Any throw here means it did not answer, except `RequestFailed` and the time limit. */
async function exchange(config: LocalModelConfig, asked: Exchange, signal: AbortSignal): Promise<{ text: string; stopped: string | null }> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
  const ollama = await isOllama(config.origin, limit)
  const messages = [{ role: 'user', content: asked.message }]
  const { schema } = asked
  const maxTokens = asked.short || !schema ? MAX_SHORT_TOKENS : MAX_ANSWER_TOKENS
  // Thinking is off in both: the bench measured it slower and no better for sorting, and the trial of a written
  // reading on 24/12/2026 lost one answer in two with it.
  const response = await fetch(`${config.origin}${ollama ? '/api/chat' : '/v1/chat/completions'}`, {
    method: 'POST',
    // A redirection could take the comments out of this computer.
    redirect: 'error',
    signal: limit,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(
      ollama
        ? { model: config.model, messages, stream: true, think: false, ...(schema ? { format: schema } : {}), keep_alive: asked.short ? KEEP_AFTER_LEADS : KEEP_BETWEEN_REQUESTS, options: { num_ctx: CONTEXT_TOKENS, num_predict: maxTokens } }
        : {
            model: config.model, messages, stream: true, max_tokens: maxTokens, reasoning_effort: 'none',
            ...(schema ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } } } : {}),
          },
    ),
  })
  if (!response.ok) throw new Error(`local model ${response.status}: ${(await response.text()).slice(0, 300)}`)

  let text = ''
  let stopped: string | null = null
  for await (const line of linesOf(response)) {
    const data = ollama ? line : line.startsWith('data:') ? line.slice(5).trim() : ''
    if (!data || data === '[DONE]') continue
    const chunk = JSON.parse(data) as Chunk
    if (chunk.error) throw new RequestFailed(`local model: ${typeof chunk.error === 'string' ? chunk.error : chunk.error.message}`)
    const piece = (ollama ? chunk.message?.content : chunk.choices?.[0]?.delta?.content) ?? ''
    text += piece
    if (piece) asked.onText?.(text)
    stopped = (ollama ? (chunk.done ? (chunk.done_reason ?? 'stop') : null) : chunk.choices?.[0]?.finish_reason) ?? stopped
  }
  return { text, stopped }
}
