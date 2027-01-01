import { useEffect, useState, type PointerEvent as Pointed, type RefObject } from 'react'
import { usePress } from './use-press'

/**
 * What the reader is pointing at in a chart. A mouse takes the reading along when it leaves. A finger
 * has to lift before anyone can read what was under it, so that reading stays until a tap somewhere else.
 */
export function usePointed(box: RefObject<HTMLElement | null>) {
  const [over, setOver] = useState<number | null>(null)
  const open = over !== null
  useEffect(() => {
    if (!open) return
    // When it lifts, not when it lands: a finger that scrolls the page never gets that far.
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOver(null) }
    document.addEventListener('pointerup', away)
    return () => document.removeEventListener('pointerup', away)
  }, [open, box])
  const onPointerLeave = (e: Pointed) => { if (e.pointerType === 'mouse') setOver(null) }
  return { over, setOver, onPointerLeave }
}

/** The same for a chart that reads from left to right: a finger can also slide along it. */
export function useReading(box: RefObject<HTMLElement | null>, at: (e: { clientX: number }) => number | null) {
  const { over, setOver, onPointerLeave } = usePointed(box)
  const read = (e: { clientX: number }) => setOver(at(e))
  const press = usePress(box, { start: () => ({ follow: read, undo: () => setOver(over) }), tap: read, hover: read })
  return { over, handlers: { ...press, onPointerLeave } }
}
