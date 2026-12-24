// What the browser allows a public page to do with this computer. Chrome 142+ asks the person before a public page may
// call an address of their own computer, and the first call to that address opens the question.
//
// The question must only come from a click: during an analysis nobody expects it, it is easy to miss, and Chromium
// refuses for good after three closed without an answer. The rest of the app reads the state here, which shows nothing.

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

export const isLoopback = (hostname: string): boolean => LOOPBACK.has(hostname)

/** `unknown`: this browser does not say (older Chrome, some others). */
export type Access = 'granted' | 'prompt' | 'denied' | 'unknown'

/** Null when the browser does not know this permission. Never opens the question. */
export async function accessPermission(): Promise<PermissionStatus | null> {
  // The first Chrome versions that ask know it under the second name. Neither is in TypeScript's list yet.
  for (const name of ['loopback-network', 'local-network-access']) {
    try {
      return await navigator.permissions.query({ name: name as PermissionName })
    } catch {
      // Unknown name: try the next one.
    }
  }
  return null
}

/** A page served by this computer is never asked. */
export async function readAccess(): Promise<Access> {
  if (typeof window === 'undefined' || isLoopback(window.location.hostname)) return 'granted'
  return (await accessPermission())?.state ?? 'unknown'
}
