import { useEffect, useRef, type MouseEvent as Clicked, type PointerEvent as Pointed, type RefObject } from 'react'

/** What a press can turn into, with everything it has to remember from the moment it began. */
export interface Drag {
  follow: (e: Pointed) => void
  /** Puts back what was there before the press. */
  undo: () => void
  /** Told when the drag begins and when it is over. */
  show?: (dragging: boolean) => void
}

interface Uses {
  /** Something is pressed. Nothing may change yet, except for a mouse. Null when there is nothing to drag here. */
  start: (e: Pointed) => Drag | null
  /** A finger or a pen that came down and went up in one place. */
  tap: (e: Clicked) => void
  /** Moving over the chart with nothing pressed. */
  hover: (e: Pointed) => void
}

interface Press {
  id: number
  x: number
  y: number
  drag: Drag | null
  /** Taken from the press. Safari says "mouse" for the click that follows, even after a tap. */
  mouse: boolean
  /** The chart has this pointer, so the page can't scroll with it any more. */
  ours: boolean
  moved: boolean
  over: boolean
}

/** How many pixels a finger can stray and still be tapping. */
const STRAY = 10

const grabbed = (e: { target: EventTarget | null }) => (e.target as Element).closest('[data-grab]') !== null

/**
 * Presses on a chart that readers also scroll past. A mouse drags from the start. A finger or a pen may only be on
 * its way down the page, so nothing happens until it has clearly gone sideways. If the browser takes it away after
 * that, everything goes back to how it was. Shapes with `data-grab` can be dragged up and down as well, so a finger
 * on one of those never scrolls.
 */
export function usePress(chart: RefObject<Element | null>, { start, tap, hover }: Uses) {
  const press = useRef<Press | null>(null)

  // Browsers ignore touch-action on shapes inside a drawing, and an iPhone can still turn a slanted drag into a scroll.
  useEffect(() => {
    const el = chart.current!
    const hold = (e: Event) => {
      const p = press.current
      if (e.cancelable && (grabbed(e) || (p?.ours && !p.over))) e.preventDefault()
    }
    el.addEventListener('touchstart', hold, { passive: false })
    el.addEventListener('touchmove', hold, { passive: false })
    return () => {
      el.removeEventListener('touchstart', hold)
      el.removeEventListener('touchmove', hold)
    }
  }, [chart])

  const take = (p: Press, e: Pointed) => {
    p.ours = true
    e.currentTarget.setPointerCapture(e.pointerId)
    p.drag?.show?.(true)
  }
  const end = (p: Press | null, { putBack = false } = {}) => {
    if (!p || p.over) return
    p.over = true
    if (!p.ours) return
    if (putBack && p.moved) p.drag?.undo()
    p.drag?.show?.(false)
  }

  return {
    onPointerDown: (e: Pointed) => {
      // A second finger means zooming, unless the first one is dragging already.
      if (!e.isPrimary) {
        if (!press.current?.ours) end(press.current)
        return
      }
      end(press.current)
      const drag = e.button === 0 ? start(e) : null
      const p = press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, drag, mouse: e.pointerType === 'mouse', ours: false, moved: false, over: e.button !== 0 }
      if (drag && (p.mouse || grabbed(e))) take(p, e)
    },
    onPointerMove: (e: Pointed) => {
      const p = press.current
      if (!p || p.over) return e.buttons ? undefined : hover(e)
      if (!p.drag || e.pointerId !== p.id) return
      // The button came up where the page couldn't see it.
      if (!e.buttons) return end(p)
      const [dx, dy] = [Math.abs(e.clientX - p.x), Math.abs(e.clientY - p.y)]
      if (!p.ours) {
        if (dx < STRAY || dx <= dy) return
        take(p, e)
      }
      p.moved ||= Math.max(dx, dy) > 2
      if (p.moved) p.drag.follow(e)
    },
    onPointerUp: (e: Pointed) => { if (e.pointerId === press.current?.id) end(press.current) },
    onPointerCancel: (e: Pointed) => { if (e.pointerId === press.current?.id) end(press.current, { putBack: true }) },
    onClick: (e: Clicked) => {
      const p = press.current
      // A drag can end in a click too.
      if (p && !p.mouse && !p.ours && Math.hypot(e.clientX - p.x, e.clientY - p.y) < STRAY) tap(e)
    },
  }
}
