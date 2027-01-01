import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

/** What someone typed in an example's box before this script was here, or else `have`. */
export function typedEarly(id: string, have: string): string {
  const box = document.getElementById(id)
  return box instanceof HTMLInputElement && box.value !== box.defaultValue ? box.value.replace(/,/g, '') : have
}

/** How a page keeps its numbers. Must stay the same object between renders. */
export interface Saving<T> {
  /** In the browser's storage: `fincast.` and the page's path, where the script in app/(suite)/layout.tsx looks. */
  key: string
  example: T
  encode: (state: T) => string
  /** Reads a link's part after the #, with or without it. Null when that holds no numbers of ours. */
  decode: (fragment: string) => T | null
  /** The example with what `typedEarly` finds. */
  typed: (example: T) => T
}

/**
 * A page's numbers: from a shared link, then from the last visit, then the example. They are kept in the browser as they change.
 * `edition` goes up when saved numbers arrive, so that the results start from those and don't count up from the example.
 */
export function useSavedForm<T>(saving: Saving<T>) {
  const [state, setState] = useState<T>(saving.example)
  const [edition, setEdition] = useState(0)
  const latest = useRef(state)
  const loaded = useRef(false)

  useLayoutEffect(() => {
    const open = (saved: T) => {
      setState(saved)
      setEdition((n) => n + 1)
      // A link has done its job once it is open. Left there, it would undo later changes when the page is loaded again.
      if (location.hash.length > 1) history.replaceState(history.state, '', location.pathname + location.search)
    }
    const kept = () => {
      // Private windows can refuse storage.
      try { return saving.decode(localStorage.getItem(saving.key) ?? '') } catch { return null }
    }
    // React runs this twice while developing, and by then the link is gone.
    if (!loaded.current) {
      loaded.current = true
      const saved = saving.decode(location.hash) ?? kept()
      if (saved) open(saved)
      else setState(saving.typed)
      delete document.documentElement.dataset.restoring
    }
    const onHash = () => {
      const linked = saving.decode(location.hash)
      if (linked) open(linked)
    }
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [saving])

  useEffect(() => {
    latest.current = state
    if (state === saving.example) return
    const timer = setTimeout(() => {
      try { localStorage.setItem(saving.key, saving.encode(state)) } catch {}
    }, 300)
    return () => clearTimeout(timer)
  }, [state, saving])

  const getUrl = useCallback(() => `${location.origin}${location.pathname}#${saving.encode(latest.current)}`, [saving])
  return { state, setState, edition, getUrl }
}

/** The last numbers that were right, while a box is being corrected. */
export function useHeld<T>(values: T | null): T | null {
  const [held, setHeld] = useState(values)
  if (values && values !== held) setHeld(values)
  return values ?? held
}

export function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}
