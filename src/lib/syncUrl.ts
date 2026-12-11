// Where the sync service is, and which domain passkeys belong to.
//
// The sandbox (sandbox.myquietbible.com, scripts/sandbox-page/) shows a pull
// request's build under the real address, so it signs in to the real
// account with the real passkeys: the build carries the real service's
// address as VITE_REAL_SYNC_URL and uses it there. Everywhere else (the app,
// the test sites at pr-N.<project>.pages.dev) it is VITE_SYNC_URL as before.

/** Is this the sandbox: a pull request tried with the real account? */
export const SANDBOX = typeof location !== 'undefined' && location.hostname === 'sandbox.myquietbible.com'

const real = (import.meta.env.VITE_REAL_SYNC_URL ?? '') as string
export const SYNC_URL: string = ((SANDBOX && real) || (import.meta.env.VITE_SYNC_URL ?? '')).replace(/\/$/, '')

/** The domain passkeys are made for and asked under. Any address under
 *  myquietbible.com uses myquietbible.com's own passkeys, so the sandbox
 *  finds the ones already on the phone. */
export function passkeyDomain(host = typeof location !== 'undefined' ? location.hostname : ''): string {
  return host.endsWith('.myquietbible.com') ? 'myquietbible.com' : host
}
