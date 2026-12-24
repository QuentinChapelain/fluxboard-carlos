// Is the model installed on the person's computer within reach, and if not, what is the one thing missing?
//
// `connect` is the only place that may open the browser's question, and it runs on a click. `look` finds the state on its
// own, without showing anything. As long as the browser has not said yes, « Ollama is not there » and « Ollama refuses
// this site » look the same: the permission is read first.

import { DEFAULT_ORIGIN, isOllama, type LocalModelConfig } from './client.ts'
import type { Access } from './browser-access.ts'

export type Connection =
  /** Nothing asked yet: a click connects. */
  | 'to-connect'
  /** The browser's question was closed without an answer. */
  | 'closed'
  /** The browser refuses, and will not ask again. */
  | 'blocked'
  /** This browser lets no public page reach the computer. */
  | 'browser'
  /** Nothing answers at the address of the model. */
  | 'absent'
  /** Ollama is there and does not accept this site. */
  | 'refused'
  /** Ollama accepts this site, the model is not downloaded. */
  | 'no-model'
  /** No answer, in a browser that does not say whether it allowed the call. */
  | 'unreachable'
  | 'ready'

/** States that a gesture outside the page can change, and that can be read again without the browser asking anything. */
export const WATCHED: ReadonlySet<Connection> = new Set(['absent', 'refused', 'no-model'])

export interface ConnectionPorts {
  access: () => Promise<Access>
  /** Safari on a public https page (WebKit bug 171934): no call can pass, whatever the person answers. */
  closedBrowser: () => boolean
  fetch: typeof fetch
}

/** Once the browser has said yes, a server that keeps the line open without answering counts as absent. */
const ANSWER_MS = 5_000

/** While the browser's question is open, the person has all their time: the limit starts once they have said yes. */
function afterAnswer(ports: ConnectionPorts, signal: AbortSignal, answerMs: number): { signal: AbortSignal; done: () => void } {
  const late = new AbortController()
  let limit: ReturnType<typeof setTimeout> | undefined
  const watch = setInterval(async () => {
    if (limit === undefined && (await ports.access()) === 'granted') limit ??= setTimeout(() => late.abort(), answerMs)
  }, Math.min(1_000, answerMs))
  return { signal: AbortSignal.any([signal, late.signal]), done: () => { clearInterval(watch); clearTimeout(limit) } }
}

/** Calls the model. Opens the browser's question when it has not been answered yet. */
export async function connect(config: LocalModelConfig, ports: ConnectionPorts, signal: AbortSignal, answerMs = ANSWER_MS): Promise<Connection> {
  if (ports.closedBrowser()) return 'browser'
  const limited = () => AbortSignal.any([signal, AbortSignal.timeout(answerMs)])
  let answered = false
  const first = afterAnswer(ports, signal, answerMs)
  try {
    // Another server than Ollama (LM Studio, llama.cpp) has its model chosen in its own window.
    if (!(await isOllama(config.origin, first.signal, ports.fetch))) return 'ready'
    answered = true
    return (await hasModel(config, ports, limited())) ? 'ready' : 'no-model'
  } catch {
    signal.throwIfAborted()
  } finally {
    first.done()
  }
  const access = await ports.access()
  if (access === 'denied') return 'blocked'
  if (access === 'prompt') return 'closed'
  // It answered once, then stopped; or one more call here could open the question a second time.
  if (answered || access === 'unknown') return 'unreachable'
  try {
    // A blind call: its answer cannot be read, but it only succeeds when something is there. It carries nothing of the
    // person's, and the browser allows no refusal of redirects in this mode.
    await ports.fetch(`${config.origin}/api/version`, { mode: 'no-cors', signal: limited() })
    // On another port it may be another program, and the line to copy is Ollama's.
    return config.origin === DEFAULT_ORIGIN ? 'refused' : 'unreachable'
  } catch {
    signal.throwIfAborted()
    return 'absent'
  }
}

/** The state on arrival. `chosen`: the person already connected the model in this browser. */
export async function look(config: LocalModelConfig, chosen: boolean, ports: ConnectionPorts, signal: AbortSignal): Promise<Connection> {
  if (ports.closedBrowser()) return 'browser'
  const access = await ports.access()
  if (access === 'denied') return 'blocked'
  // `unknown` and already connected: an analysis would call the model too, so better know now.
  if (!chosen || access === 'prompt') return 'to-connect'
  return connect(config, ports, signal)
}

async function hasModel(config: LocalModelConfig, ports: ConnectionPorts, signal: AbortSignal): Promise<boolean> {
  const response = await ports.fetch(`${config.origin}/api/tags`, { signal, redirect: 'error' })
  const body = (await response.json()) as { models?: Array<{ name?: string }> }
  // Ollama completes a name without a tag.
  const wanted = config.model.includes(':') ? config.model : `${config.model}:latest`
  return (body.models ?? []).some((m) => m.name === wanted)
}

export type Computer = 'mac' | 'windows' | 'other'

export interface Device {
  /** A phone or a tablet: no model runs there. */
  handheld: boolean
  /** Safari blocks every call from a public page to the computer (WebKit bug 171934). */
  safari: boolean
  computer: Computer
  /** Memory in GB when it is certain that the model does not fit, null otherwise. */
  tooSmall: number | null
}

/** Below this, the model we measured (8.4 GB in use) leaves no room for the rest of the computer. */
const MIN_MEMORY_GB = 16
/** Before this version, Chrome answered 8 for every larger computer. */
const CHROME_TRUE_MEMORY = 147

export function readDevice(nav: { userAgent: string; maxTouchPoints?: number; deviceMemory?: number }): Device {
  const ua = nav.userAgent
  const mac = /Macintosh/.test(ua)
  const chrome = Number(/Chrome\/(\d+)/.exec(ua)?.[1] ?? 0)
  const memory = nav.deviceMemory
  return {
    // An iPad says it is a Mac, with a touch screen.
    handheld: /Android|iPhone|iPad|Mobile/.test(ua) || (mac && (nav.maxTouchPoints ?? 0) > 1),
    safari: /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg/.test(ua),
    computer: mac ? 'mac' : /Windows/.test(ua) ? 'windows' : 'other',
    tooSmall: memory !== undefined && memory < (chrome >= CHROME_TRUE_MEMORY ? MIN_MEMORY_GB : 8) ? memory : null,
  }
}

/** The line that lets this site, and no other, talk to Ollama. Null where Ollama is a system service (its own guide). */
export function allowCommand(computer: Computer, site: string): string | null {
  if (computer === 'mac') return `launchctl setenv OLLAMA_ORIGINS "${site}"`
  if (computer === 'windows') return `setx OLLAMA_ORIGINS "${site}"`
  return null
}

export const downloadCommand = (model: string): string => `ollama pull ${model}`

/** How people know the models we measured. Any other one goes by its own name. */
const KNOWN_MODELS: Record<string, string> = { 'gemma4:12b': 'Gemma 4 12B' }
export const modelLabel = (model: string): string => KNOWN_MODELS[model] ?? model

/** What the page /installer documents. Its commands are built from it, so they cannot drift from the panel's. */
export const INSTALL_GUIDE = { computer: 'mac', site: 'https://fluxboard.co', model: 'gemma4:12b' } as const

/** Whether that page gives the right commands here: another copy of the site, model or computer needs others. */
export const guideApplies = (computer: Device['computer'], site: string, model: string): boolean =>
  computer === INSTALL_GUIDE.computer && site === INSTALL_GUIDE.site && model === INSTALL_GUIDE.model
