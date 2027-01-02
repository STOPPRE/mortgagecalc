'use client'

import type { Auth, User } from 'firebase/auth'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { WebConfig } from '@/server/access'

type Firebase = typeof import('firebase/auth')

export function Notice({ children }: { children: ReactNode }) {
  return (
    <>
      <h1><span>Nothing was</span> <em>connected.</em></h1>
      <div className="connect-card"><p data-testid="connect-notice">{children}</p></div>
    </>
  )
}

/** Firebase's own words are for developers. */
function problem(e: unknown): string {
  switch ((e as { code?: string }).code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/user-cancelled': return ''
    case 'auth/popup-blocked': return 'Your browser blocked the sign-in window. Allow pop-ups for this page, then try again.'
    case 'auth/unauthorized-domain': return 'Google sign-in isn’t set up for this address yet.'
    case 'auth/network-request-failed': return 'The sign-in service can’t be reached. Check your connection and try again.'
    default: return 'The sign-in didn’t finish. Try again.'
  }
}

/** Who is it, and may this app use the calculators? The sign-in is kept in memory only, so each new connection asks again. */
export function Connect({ request, app, returnsTo, web }: { request: string; app: string; returnsTo: string; web: WebConfig }) {
  const firebase = useRef<{ lib: Firebase; auth: Auth } | null>(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [status, setStatus] = useState({ text: '', error: false })
  const say = (text: string, error = false) => setStatus({ text, error })
  const allow = useRef<HTMLButtonElement>(null)

  // Loaded before the button works: a browser blocks a window that opens long after the tap.
  useEffect(() => {
    let gone = false
    Promise.all([import('firebase/app'), import('firebase/auth')]).then(([{ initializeApp }, lib]) => {
      if (gone || firebase.current) return
      const auth = lib.initializeAuth(initializeApp(web), { persistence: lib.inMemoryPersistence, popupRedirectResolver: lib.browserPopupRedirectResolver })
      if (web.emulator) lib.connectAuthEmulator(auth, web.emulator, { disableWarnings: true })
      firebase.current = { lib, auth }
      setReady(true)
    }).catch(() => say('The sign-in can’t be loaded. Check your connection and reload the page.', true))
    return () => { gone = true }
  }, [web])
  useEffect(() => { if (user) allow.current?.focus() }, [user])

  async function signIn() {
    const { lib, auth } = firebase.current!
    setBusy(true)
    say('Finish signing in in the window that opened.')
    try {
      const google = new lib.GoogleAuthProvider()
      google.setCustomParameters({ prompt: 'select_account' })
      setUser((await lib.signInWithPopup(auth, google)).user)
      say('')
    } catch (e) {
      say(problem(e), true)
    }
    setBusy(false)
  }

  async function signOut() {
    await firebase.current?.auth.signOut().catch(() => {})
    setUser(null)
    say('')
  }

  async function answer(yes: boolean) {
    setBusy(true)
    say(yes ? 'Connecting…' : 'Canceling…')
    try {
      const idToken = yes ? await user!.getIdToken() : undefined
      const r = await fetch('/api/oauth/decide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request, allow: yes, idToken }) })
      const { to, error } = (await r.json()) as { to?: string; error?: string }
      if (to) {
        say(yes ? 'Connected. Going back to the app…' : 'Canceled. Going back to the app…')
        // The buttons stay off: this request has been answered.
        return window.location.assign(to)
      }
      say(error ?? 'That didn’t work. Try again.', true)
    } catch {
      say('That didn’t work. Check your connection and try again.', true)
    }
    setBusy(false)
  }

  return (
    <>
      <h1><span>Let {app}</span> <em>use FinCast?</em></h1>
      <div className="connect-card">
        <p>It could run the FinCast calculators for you: homes, growth, loans and starting early or late. It gets nothing from your Google account.</p>
        <p className="connect-note">You will go back to <strong data-testid="connect-returns">{returnsTo}</strong>. The app chose its own name, so check that you know this address.</p>
        {user && (
          <p className="connect-who">Signed in as <strong data-testid="connect-who">{user.email}</strong></p>
        )}
        <div className="connect-actions">
          {user ? (
            <>
              <button ref={allow} type="button" className="button primary" disabled={busy} onClick={() => answer(true)} data-testid="connect-allow">Allow</button>
              <button type="button" className="button" disabled={busy} onClick={signOut}>Use another account</button>
            </>
          ) : (
            <button type="button" className="button primary" disabled={!ready || busy} onClick={signIn} data-testid="connect-google">Continue with Google</button>
          )}
          <button type="button" className="button text" disabled={busy} onClick={() => answer(false)} data-testid="connect-cancel">Cancel</button>
        </div>
        <p className="connect-status" role="status" data-error={status.error || undefined} data-testid="connect-status">{status.text}</p>
      </div>
    </>
  )
}
