'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { placeName, type Area } from '@/engine'
import { Fit, letGo, onlyAway, selectOnFocus, useEarly, useOnScreen, useSwapped } from './fields'
import { findPlaces, loadArea, type Find, type Match } from './places'

interface Props {
  area: Area
  /**
   * Goes to the place that `find` gives, unless `stop` ends that first. True once there is nothing left to wait for.
   * `leaving`: the box was left with a place in it, which may not have been meant as a pick.
   */
  onPick: (name: string, find: Find, stop: AbortController, leaving: boolean) => Promise<boolean>
}

const noMatch = (text: string) =>
  `No match for “${text}”. ${/^[\d-]+$/.test(text) ? 'Some ZIP codes have no homes, so try the city or the county.' : 'Small towns are not all listed, so try the ZIP code or the county.'}`

/**
 * Type a city, county, ZIP code or state. The marked line of the list is where Enter goes, and so does leaving the box:
 * a ZIP code typed on the way to the next box counts. Only what is typed here, and the place picked, goes to the server.
 */
export function PlacePicker({ area, onPick }: Props) {
  /** What is typed. It stays in the box until its place is here. */
  const [draft, setDraft] = useState<string | null>(null)
  const [inside, setInside] = useState(false)
  /** The latest list, and the text it is for. It stays up until the one for newer text is here. No matches: the lookup failed. */
  const [found, setFound] = useState<{ query: string; matches: Match[] | null } | null>(null)
  /** The line someone moved to. Typing forgets it. */
  const [moved, setMoved] = useState<Match | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLSpanElement>(null)
  /** Ends the wait for the place picked here. Null when none is on its way. */
  const waiting = useRef<AbortController | null>(null)
  /** Escape leaves without a pick. */
  const escaped = useRef(false)
  const id = useId()
  const query = draft?.trim() ?? ''
  const shown = placeName(area)
  const open = inside && draft !== null && draft !== shown
  const matches = found?.matches ?? []
  const at = matches.findIndex((m) => m.id === moved?.id)
  const active = Math.max(0, at)
  /** The list is for the text in the box, and not for an earlier one. */
  const here = found?.query === query && found.matches !== null
  /** The marked line, unless it belongs to an earlier text and nobody moved to it. */
  const marked = at !== -1 || here ? matches[active] : undefined
  useOnScreen(list)
  const early = useEarly(input, (typed, gone) => {
    const text = typed.trim()
    if (gone && !text) return
    setDraft(typed)
    // Typed and left before the page was ready: it goes there now, as it would have then.
    if (gone) void go(undefined, true, text)
    else setInside(true)
  })
  const text = early ?? draft ?? shown
  // Someone who is back in the box when the place comes is about to type another one.
  useSwapped(input, text, (early ?? draft) !== null)

  useEffect(() => {
    if (!open || !query) return setFound(null)
    const stop = new AbortController()
    const wait = setTimeout(async () => {
      const matches = await findPlaces(query, stop.signal).catch(() => null)
      if (!stop.signal.aborted) setFound({ query, matches })
    }, 120)
    return () => { clearTimeout(wait); stop.abort() }
  }, [open, query])

  const close = () => { setDraft(null); setFound(null) }
  /** Goes to a line of the list, or to the first one for the text in the box when its list isn't here yet. */
  const go = async (m: Match | undefined, leaving = false, text = query) => {
    const stop = (waiting.current = new AbortController())
    const inBox = () => document.activeElement === input.current
    const find: Find = async (signal) => {
      try {
        const first = m ?? (await findPlaces(text, signal))[0]
        if (first) return await loadArea(first.id, signal)
        // The list says so by itself, unless the box has been left meanwhile.
        return inBox() ? null : noMatch(text)
      } finally {
        // They may have left the box by pressing a button.
        await letGo()
      }
    }
    const over = await onPick(m?.label ?? `“${text}”`, find, stop, leaving)
    // Someone typed on or picked again meanwhile.
    if (waiting.current !== stop) return
    if (over || !inBox()) {
      close()
      if (!leaving) input.current?.blur()
    }
    waiting.current = null
  }
  const callOff = () => { waiting.current?.abort(); waiting.current = null }
  const leave = () => {
    setInside(false)
    if (escaped.current) escaped.current = false
    else if (waiting.current) return
    else if (open && query) return void go(marked, true)
    close()
  }

  const status = !query ? 'City, county, ZIP code or state'
    : !found ? 'Looking…'
    : !found.matches ? 'Places can’t be looked up right now. Try again in a moment.'
    : matches.length === 0 ? noMatch(found.query) : null

  return (
    <Fit text={draft === '' ? 'City, county or ZIP' : text}>
      <input
        ref={input} role="combobox" type="text" autoComplete="off" spellCheck={false} data-testid="place"
        aria-label="Where: city, county, ZIP code or state" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list"
        aria-activedescendant={open && matches.length ? `${id}-${active}` : undefined}
        className="editable absolute inset-0 w-full px-1 tabular-nums placeholder:text-soft" placeholder="City, county or ZIP" value={text}
        // From another window they are back in the middle of what they typed.
        onFocus={(e) => { if (!inside) selectOnFocus(e); setInside(true) }}
        onBlur={(e) => { if (!onlyAway(e)) leave() }}
        onChange={(e) => { callOff(); setInside(true); setMoved(null); setDraft(e.target.value) }}
        onKeyDown={(e) => {
          const n = matches.length
          if (e.key === 'ArrowDown' && n) { e.preventDefault(); setMoved(matches[(active + 1) % n]) }
          if (e.key === 'ArrowUp' && n) { e.preventDefault(); setMoved(matches[(active - 1 + n) % n]) }
          if (e.key === 'Enter' && open && query) {
            e.preventDefault()
            // With a list that is empty, there is nowhere to go, and it says so.
            if (marked || !here) void go(marked)
          }
          if (e.key === 'Escape') { callOff(); escaped.current = true; e.currentTarget.blur() }
        }}
      />
      {open && (
        <span ref={list} className="absolute right-0 top-full z-30 mt-2 block w-[min(21rem,82vw)] rounded-[5px] border border-line bg-sheet text-base shadow-[0_15px_35px_rgba(36,29,17,.16)] leading-snug text-ink" data-testid="place-list">
          {status && <span className="block px-3 py-3 text-soft [overflow-wrap:anywhere]">{status}</span>}
          <span role="listbox" id={`${id}-list`} aria-label="Matching places" className="block">
            {matches.map((m, i) => (
              <span
                key={m.id} id={`${id}-${i}`} role="option" aria-selected={i === active} data-testid="place-option"
                className={`flex min-h-11 cursor-pointer items-baseline justify-between gap-3 px-3 py-2.5 ${i === active ? 'bg-ink text-sheet forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]' : ''}`}
                // Pressed here, a mouse would leave the box, and the list would close before the click lands. Only `mousedown` may be stopped
                // for that: without `pointerdown`, Safari sends no click for a finger. Should a phone leave the box anyway, this is the line it goes to.
                onMouseDown={(e) => e.preventDefault()} onPointerDown={() => setMoved(m)} onPointerMove={() => setMoved(m)} onClick={() => void go(m)}
              >
                <span>{m.label}</span>
                <span className={`shrink-0 text-sm ${i === active ? '' : 'text-soft'}`}>{m.detail}</span>
              </span>
            ))}
          </span>
          <span role="status" className="sr-only">{matches.length ? `${matches.length} places. Use the arrow keys.` : status}</span>
        </span>
      )}
    </Fit>
  )
}
