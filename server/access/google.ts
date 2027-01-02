import type { App } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import type { CheckSignIn } from './access'

const FRESH = 10 * 60

/** Accepts only a Google sign-in from the last ten minutes, with an address Google has confirmed. */
export const checkGoogle = (app: App): CheckSignIn => async (idToken) => {
  try {
    const t = await getAuth(app).verifyIdToken(idToken, true)
    const fresh = Date.now() / 1000 - t.auth_time < FRESH
    return fresh && t.email && t.email_verified && t.firebase.sign_in_provider === 'google.com' ? { uid: t.uid, email: t.email } : null
  } catch (e) {
    const code = (e as { code?: string }).code ?? ''
    // A bad token is the visitor's problem. Anything else is ours, and belongs in the log.
    if (!/^auth\/(id-token|argument-error|user-)/.test(code)) console.error('The sign-in could not be checked:', e)
    return null
  }
}
