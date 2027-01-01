'use client'

import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode, type RefObject } from 'react'
import { checkNumber, otherMarks, parseMoney, parsePercent, RANGES, tidyLate, tidyMoney, type RangeField } from '@/engine'
import { clamp } from '../charts/scale'

/** Grows with its text, so a box can sit inside a sentence. */
function Fit({ text, children }: { text: string; children: ReactNode }) {
  return (
    <span className="relative inline-grid max-w-full align-baseline">
      <span aria-hidden className="invisible col-start-1 row-start-1 overflow-hidden whitespace-pre px-1 tabular-nums">{text || ' '}</span>
      {children}
    </span>
  )
}

/** The mouse button is down. */
let pressed = false
if (typeof window !== 'undefined') {
  addEventListener('mousedown', (e) => { pressed = e.button === 0 && !e.ctrlKey }, true)
  addEventListener('mouseup', () => { pressed = false }, true)
}

/** Waits for a press that is under way, and for its click. That click is lost when the page moves in between. */
export const letGo = () => new Promise<void>((done) => {
  if (!pressed) return done()
  addEventListener('mouseup', () => setTimeout(done), { capture: true, once: true })
  // Nobody holds a click for this long, and a window may never hear that the button is up.
  setTimeout(done, 1_000)
})

/**
 * Selects the text of the box someone is in, so that typing replaces it. Until the button is up again, the smallest
 * move of the mouse would undo that, so this waits for it and then for the next frame, or for the first key if that
 * comes sooner. Someone who dragged over a part keeps that part. By then they may also have gone to another box, and
 * selecting text would pull them back here.
 */
export function selectSoon(box: HTMLInputElement) {
  const text = box.value
  const select = () => {
    box.removeEventListener('keydown', select)
    removeEventListener('mouseup', soon, true)
    const part = box.selectionEnd! - box.selectionStart!
    if (document.activeElement === box && box.value === text && part < 2) box.select()
  }
  const soon = () => { requestAnimationFrame(() => { if (!pressed) select() }) }
  box.addEventListener('keydown', select)
  addEventListener('mouseup', soon, true)
  soon()
}

/**
 * Selects a box's text on focus. React repeats a focus from before it was ready, and that one isn't `isTrusted`: the
 * script in app/(mortgage)/layout.tsx has dealt with it, and a first digit may be here by now.
 */
export const selectOnFocus = ({ currentTarget, isTrusted }: FocusEvent<HTMLInputElement>) => { if (isTrusted) selectSoon(currentTarget) }

/**
 * Selects all of a box's text when another one came while someone is in it: a place that has arrived, the numbers of another
 * link, the next step of an arrow key. The browser leaves the cursor behind the new text, so what they typed was glued to it.
 */
export function useSwapped(ref: RefObject<HTMLInputElement | null>, text: string, typing: boolean) {
  const last = useRef(text)
  useLayoutEffect(() => {
    const other = last.current !== text
    last.current = text
    if (other && !typing && document.activeElement === ref.current) selectSoon(ref.current!)
  })
}

/** Another window came to the front. The box still has the focus for when this one is back. */
export const onlyAway = ({ currentTarget }: FocusEvent) => document.activeElement === currentTarget

/**
 * For what opens under a box, wherever that falls on the screen: it starts where the box does, and moves left where
 * it would run off. Until then it hangs from the box's right edge: laid out too far right for even a moment, it would
 * leave Safari's page scrolling sideways.
 */
export function useOnScreen(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const keep = () => {
      const el = ref.current
      if (!el) return
      el.style.left = ''
      const room = document.documentElement.clientWidth - 16 - el.parentElement!.getBoundingClientRect().left
      el.style.left = `${Math.min(0, room - el.offsetWidth)}px`
    }
    keep()
    addEventListener('resize', keep)
    return () => removeEventListener('resize', keep)
  })
}

/** False until the page has read its link. See `useNumbers`. */
export const Awake = createContext(true)

/**
 * Takes over what was typed or chosen in a box before the page's script was here, which the script in app/(mortgage)/layout.tsx noted
 * down. The page reads its link first, so this goes on top of that, just as it would have later. `gone`: the box has been
 * left since, and nothing else will say so. `texts`: all it has had, from the one it came with to this one. `each`: every
 * time someone was in the box counts, one after the other, because a number they left there stays when the next one can't
 * be read. Gives what the box has to show until then: the text that is in it.
 */
export function useEarly(
  ref: RefObject<HTMLInputElement | HTMLSelectElement | null>, take: (value: string, gone: boolean, texts: string[]) => void, each = false,
): string | null {
  const awake = useContext(Awake)
  const [waiting, setWaiting] = useState<string | null>(null)
  const [turn, setTurn] = useState(1)
  useLayoutEffect(() => {
    const box = ref.current!
    const { early } = box.dataset
    if (early === undefined) return
    // The script puts \r behind a text that the box was left with.
    const visits = each ? early.split('\r\n') : [early]
    const texts = (awake ? visits.slice(0, turn) : visits).join('\n').replace(/\r/g, '').split('\n')
    const latest = texts[texts.length - 1]
    if (!awake) return setWaiting(latest)
    // Someone who left the box and is back in it, with nothing typed yet, is there for another time.
    const back = each && early.endsWith('\r') && document.activeElement === box
    const more = turn < visits.length + Number(back)
    take(latest, more || document.activeElement !== box, texts)
    if (more) return setTurn(turn + 1)
    delete box.dataset.early
    setWaiting(null)
    // When the page wakes up, and then once for every other visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awake, turn])
  return waiting
}

/** What a text comes to: a value to use, or what is wrong with it. `sure` when typing on can't put it right. */
export type Reading<T> = { value: T } | { problem: string; sure?: boolean }

/**
 * Reads a text. When it makes sense only with its commas and points swapped, this says how to type it instead of
 * guessing. "12,5" says too little for that: it may as well be 12,500 with two zeros missing.
 */
export function readTyped<T>(text: string, read: (text: string) => Reading<T> | null, ask: string): Reading<T> {
  const plain = read(text)
  if (plain) return plain
  const other = otherMarks(text)
  const meant = /(,\d{3}(\.\d+)?|[km%])\s*$/i.test(other) ? read(other) : null
  if (!meant) return { problem: ask }
  return { problem: 'problem' in meant ? meant.problem : `Type ${other} instead of ${text}.` }
}

/**
 * The text in a box while someone types. The page follows every keystroke that makes sense. As soon as one doesn't,
 * the value from before they started is back in use, so the page never answers for the first half of a number.
 * What is wrong is said once they pause or leave the box: half of a good number is no mistake.
 */
export function useTyped<T>(value: T, onChange: (value: T) => void) {
  const [typed, setTyped] = useState<{ text: string; before: T; value: T; problem: string; said: boolean } | null>(null)
  /** What was wrong with a text that went away with its box. */
  const [left, setLeft] = useState('')
  // Something else changed the value meanwhile, such as an arrow key, Undo or another link.
  if (typed && typed.value !== value) setTyped(null)

  useEffect(() => {
    if (!typed?.problem || typed.said) return
    const wait = setTimeout(() => setTyped({ ...typed, said: true }), 1_000)
    return () => clearTimeout(wait)
  }, [typed])
  useEffect(() => {
    if (!left) return
    const done = () => setLeft('')
    const wait = setTimeout(done, 5_000)
    addEventListener('input', done)
    return () => { clearTimeout(wait); removeEventListener('input', done) }
  }, [left])

  /** The value from before the typing began. */
  const before = typed ? typed.before : value
  return {
    before, text: typed?.text, message: typed ? typed.said && typed.problem : left, invalid: Boolean(typed?.said && typed.problem) || undefined,
    /** `gone`: this text is from before the page could read it, and the box has been left since. */
    type(text: string, reading: Reading<T>, gone?: boolean) {
      const problem = 'problem' in reading ? reading.problem : ''
      const next = 'problem' in reading ? before : reading.value
      setTyped(gone ? null : { text, before, value: next, problem, said: 'problem' in reading && reading.sure === true })
      if (gone) setLeft(problem)
      if (next !== value) onChange(next)
    },
    /** Uses a value that wasn't typed. */
    set(next: T) {
      setLeft('')
      setTyped(null)
      onChange(next)
    },
    /** For the box itself. Someone who looks a number up in another window comes back to what they had typed so far. */
    box: {
      onFocus(e: FocusEvent<HTMLInputElement>) { if (!typed) selectOnFocus(e) },
      onBlur(e: FocusEvent<HTMLInputElement>) {
        if (onlyAway(e)) return
        setLeft(typed?.problem ?? '')
        setTyped(null)
      },
    },
  }
}

/** What is wrong with the text in a box, hanging under it. Clicks go through to whatever it covers. */
export function Message({ id, testId, children }: { id: string; testId: string; children: ReactNode }) {
  const box = useRef<HTMLSpanElement>(null)
  useOnScreen(box)
  return (
    <span
      ref={box} id={id} role="alert" data-testid={`${testId}-problem`}
      className="pointer-events-none absolute right-0 top-full z-30 mt-1 block w-max max-w-[min(17rem,calc(100vw-2rem))] border border-bad bg-sheet px-2 py-1 text-sm leading-snug text-bad [overflow-wrap:anywhere]"
    >
      {children}
    </span>
  )
}

type Kind = 'money' | 'percent' | 'plain'
const ASK: Record<Kind, string> = { money: 'Type dollars', percent: 'Type a percent', plain: 'Type a whole number' }

export const show = (value: number, kind: Kind) => {
  if (kind === 'money') return `$${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
  return kind === 'percent' ? `${Number(value.toFixed(3))}%` : String(value)
}
const read = (text: string, kind: Kind): number | null => {
  if (kind === 'money') return parseMoney(text)
  // Nobody means thousands of percent, so here a comma can only stand for the point.
  if (kind === 'percent') return parsePercent(text) ?? parsePercent(otherMarks(text))
  return /^\d+$/.test(text.trim()) ? Number(text) : null
}

const isDigit = (c: string) => /[\d.km]/i.test(c)
/** Where the caret is in a box, or what is selected there. */
const selected = ({ selectionStart, selectionEnd, value }: HTMLInputElement) => [selectionStart ?? value.length, selectionEnd ?? value.length] as const

interface NumberFieldProps {
  label: string
  kind: Kind
  /** Which limits to check against. */
  field: RangeField
  value: number | null
  onChange: (value: number | null) => void
  /** What the arrow keys add. */
  step: number
  /** Shown while empty: the estimate in use. Leaving this out means a number is required. */
  estimate?: string
  /** Sits in a sentence, and is as wide as its text. */
  inline?: boolean
  testId: string
}

/**
 * A number you type. The answer follows every keystroke that makes sense. Leaving the box always shows the number
 * in use, and what was wrong with any other text.
 */
export function NumberField({ label, kind, field, value, onChange, step, estimate, inline = false, testId }: NumberFieldProps) {
  const typed = useTyped(value, onChange)
  const input = useRef<HTMLInputElement>(null)
  const caret = useRef<readonly [from: number, to: number] | null>(null)
  const id = useId()
  const shown = value === null ? '' : show(value, kind)

  useLayoutEffect(() => {
    if (!caret.current) return
    input.current?.setSelectionRange(...caret.current)
    caret.current = null
  })

  /** `next`: how the box shows it, with its commas in place. */
  const change = (raw: string, next: string, [from, to]: readonly [number, number], gone?: boolean) => {
    if (next !== raw && !gone) {
      // Commas come and go as digits do, so the caret is kept after the same digit, and so are both ends of what is selected.
      const kept = (at: number) => {
        let before = [...raw.slice(0, at)].filter(isDigit).length
        let i = 0
        while (i < next.length && before > 0) if (isDigit(next[i++])) before--
        return Math.max(i, next ? 1 : 0)
      }
      caret.current = [from === 0 && to > 0 ? 0 : kept(from), kept(to)]
    }
    // An empty box asks for the estimate. Where there is none, the number from before stays.
    if (!next.trim()) return typed.type(next, estimate === undefined ? { problem: '' } : { value: null }, gone)
    const like = typed.before === null && estimate ? estimate : show(typed.before || step, kind)
    typed.type(next, readTyped<number | null>(next, (t) => {
      const n = read(t, kind)
      const problem = n === null ? null : checkNumber(field, n)
      return n === null ? null : problem ? { problem, sure: n > RANGES[field].max } : { value: n }
    }, `${ASK[kind]}, like ${like}.`), gone)
  }

  const early = useEarly(input, (text, gone, texts) => change(text, kind === 'money' ? tidyLate(texts) : text, selected(input.current!), gone), true)
  const text = early ?? typed.text ?? shown
  useSwapped(input, text, (early ?? typed.text) !== undefined)

  const nudge = (by: number) => {
    const from = value ?? (estimate ? read(estimate, kind) : null) ?? 0
    // Lands on whole steps, so $339,776 goes to $340,000 and not $340,776.
    const to = by > 0 ? Math.floor(from / step + 1e-9) * step + step : Math.ceil(from / step - 1e-9) * step - step
    const next = clamp(Number(to.toFixed(3)), 0, 1e9)
    if (!checkNumber(field, next)) typed.set(next)
  }

  const box = (
    <input
      ref={input} type="text" inputMode={kind === 'plain' ? 'numeric' : 'decimal'} autoComplete="off" spellCheck={false}
      className={`${inline ? 'editable absolute inset-0 px-1' : 'bg-transparent text-lg text-ink focus:outline-none'} w-full tabular-nums placeholder:text-soft`}
      aria-label={label} aria-invalid={typed.invalid} aria-describedby={typed.message ? id : undefined} data-testid={testId}
      placeholder={estimate} value={text}
      {...typed.box}
      onChange={(e) => {
        const { value } = e.target
        const pasted = !/^(insertText|insertComp|delete)/.test((e.nativeEvent as InputEvent).inputType)
        change(value, kind === 'money' ? tidyMoney(value, pasted ? '' : typed.text ?? shown) : value, selected(e.target))
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); nudge(e.key === 'ArrowUp' ? step : -step) }
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
  const message = typed.message && <Message id={id} testId={testId}>{typed.message}</Message>
  return inline ? <Fit text={text || (estimate ?? '')}>{box}{message}</Fit> : <span className="relative block">{box}{message}</span>
}

interface ChoiceProps<T extends string> {
  label: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (value: T) => void
  testId: string
}

/** A native menu, so phones show their own picker. The arrow says that it is one. */
export function Choice<T extends string>({ label, value, options, onChange, testId }: ChoiceProps<T>) {
  const menu = useRef<HTMLSelectElement>(null)
  useEarly(menu, (early) => onChange(early as T))
  return (
    <span className="relative block">
      <select
        ref={menu} aria-label={label} data-testid={testId} value={value} onChange={(e) => onChange(e.target.value as T)}
        className="-ml-1 w-full cursor-pointer appearance-none truncate bg-transparent pl-1 pr-5 text-lg text-ink focus:outline-none"
      >
        {options.map(([v, name]) => <option key={v} value={v} className="bg-sheet text-ink">{name}</option>)}
      </select>
      <svg width="12" height="8" viewBox="0 0 12 8" aria-hidden className="no-print pointer-events-none absolute right-0.5 top-1/2 -translate-y-1/2 text-soft">
        <path d="M1.5 1.5L6 6L10.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    </span>
  )
}

export { Fit }
