import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { ease } from './motion'

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'

function subscribeReduced(callback: () => void) {
  const media = window.matchMedia(REDUCED_QUERY)
  media.addEventListener('change', callback)
  return () => media.removeEventListener('change', callback)
}

/** The device's reduced-motion setting. It always wins over any animation here. */
export function usePrefersReducedMotion() {
  return useSyncExternalStore(
    subscribeReduced,
    () => window.matchMedia(REDUCED_QUERY).matches,
    () => false,
  )
}

let printing = false

function subscribePrinting(callback: () => void) {
  const before = () => {
    printing = true
    callback()
  }
  const after = () => {
    printing = false
    callback()
  }
  window.addEventListener('beforeprint', before)
  window.addEventListener('afterprint', after)
  return () => {
    window.removeEventListener('beforeprint', before)
    window.removeEventListener('afterprint', after)
  }
}

/**
 * True while the page is being printed. Reveals that wait for an element to scroll
 * into view must not leave a printed page with empty charts, so they finish at once.
 */
export function usePrinting() {
  return useSyncExternalStore(
    subscribePrinting,
    () => printing,
    () => false,
  )
}

/**
 * Tween towards `target` with the Atelier ease. Interruptible: a new target starts
 * from whatever is on screen. Finite: it stops at the target. With reduced motion,
 * or while the tab is hidden, it jumps straight to the target.
 *
 * `target` must keep its identity between renders unless the data changed (memoise
 * objects), and `interpolate` must be a stable function.
 */
export function useTween<T>(target: T, interpolate: (from: T, to: T, t: number) => T, duration: number, initial?: T): T {
  const reduced = usePrefersReducedMotion()
  const [value, setValue] = useState(initial === undefined ? target : initial)
  const shown = useRef(initial === undefined ? target : initial)

  useEffect(() => {
    const from = shown.current
    if (from === target) return undefined
    if (reduced || duration <= 0 || document.visibilityState === 'hidden') {
      shown.current = target
      setValue(target)
      return undefined
    }
    let frame = 0
    const startedAt = performance.now()
    const step = (now: number) => {
      // A frame's timestamp can be slightly earlier than the moment the tween started.
      const t = Math.min(1, Math.max(0, (now - startedAt) / duration))
      const next = t === 1 ? target : interpolate(from, target, ease(t))
      shown.current = next
      setValue(next)
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [target, interpolate, duration, reduced])

  return value
}

/** True once the element has been at least partly on screen. Stays true. */
export function useSeen<E extends Element>(threshold = 0.25): [RefObject<E | null>, boolean] {
  const ref = useRef<E>(null)
  const [seen, setSeen] = useState(false)

  useEffect(() => {
    const node = ref.current
    if (!node || seen) return undefined
    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true)
      return undefined
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true)
      },
      { threshold },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [seen, threshold])

  return [ref, seen]
}

/** Content-box width of an element, tracked with a ResizeObserver. */
export function useWidth<E extends Element>(fallback = 640): [RefObject<E | null>, number] {
  const ref = useRef<E>(null)
  const [width, setWidth] = useState(fallback)

  // Before the first paint: a chart drawn too wide for even one frame leaves Safari scrolling sideways.
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return undefined
    const measure = () => setWidth(Math.max(0, Math.round(node.clientWidth)))
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return [ref, width]
}
