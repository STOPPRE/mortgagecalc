import { useLayoutEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { groupThousands } from './typed'

interface Shell {
  id: string
  label: string
  help?: string
  error?: string
}

/**
 * Label, control, then help or an error. Errors are text plus aria-invalid,
 * never color alone (Atelier Fields contract).
 */
function FieldShell({ id, label, help, error, children }: Shell & { children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? (
        <p className="field-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      ) : help ? (
        <p className="field-help" id={`${id}-help`}>
          {help}
        </p>
      ) : null}
    </div>
  )
}

function describedBy(id: string, help?: string, error?: string) {
  if (error) return `${id}-error`
  if (help) return `${id}-help`
  return undefined
}

/**
 * A text field for numbers, with an optional prefix or suffix and an optional slider.
 * The value is the text the person typed; `sanitize` decides what may be typed.
 */
export function NumberField({
  id,
  label,
  value,
  onChange,
  sanitize,
  prefix,
  suffix,
  help,
  error,
  inputMode = 'decimal',
  grouped = false,
  slider,
}: Shell & {
  value: string
  onChange: (text: string) => void
  /** Decides what may be typed. */
  sanitize: (typed: string) => string
  prefix?: string
  suffix?: string
  inputMode?: 'decimal' | 'numeric'
  /** Show thousands separators while nobody is typing. */
  grouped?: boolean
  slider?: { min: number; max: number; step: number }
}) {
  // Thousands separators show until the first edit, not on focus: changing the text on
  // focus would drop the selection a Tab makes and move a caret placed by a click.
  const [editing, setEditing] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const caret = useRef<number | null>(null)
  const shown = grouped && !editing ? groupThousands(value) : value
  const sliderValue = slider ? clampToSlider(value, slider) : 0

  // When sanitising changed what was typed, put the caret back where the person left it.
  useLayoutEffect(() => {
    const input = inputRef.current
    if (caret.current !== null && input && document.activeElement === input) {
      input.setSelectionRange(caret.current, caret.current)
    }
    caret.current = null
  })

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const typed = event.target.value
    const next = sanitize(typed)
    if (next !== typed) {
      const beforeCaret = typed.slice(0, event.target.selectionStart ?? typed.length)
      caret.current = Math.min(next.length, sanitize(beforeCaret).length)
    }
    setEditing(true)
    onChange(next)
  }

  return (
    <FieldShell id={id} label={label} help={help} error={error}>
      <div className={`input-group${error ? ' is-invalid' : ''}`}>
        {prefix ? <span aria-hidden="true">{prefix}</span> : null}
        <input
          id={id}
          type="text"
          inputMode={inputMode}
          autoComplete="off"
          spellCheck={false}
          value={shown}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy(id, help, error)}
          ref={inputRef}
          onBlur={() => setEditing(false)}
          onChange={handleChange}
        />
        {suffix ? <span aria-hidden="true">{suffix}</span> : null}
      </div>
      {slider ? (
        <input
          className="slider"
          type="range"
          aria-label={`${label}, slider`}
          min={slider.min}
          max={slider.max}
          step={slider.step}
          value={sliderValue}
          onChange={(event) => onChange(String(Number(event.target.value)))}
        />
      ) : null}
    </FieldShell>
  )
}

function clampToSlider(text: string, { min, max }: { min: number; max: number }) {
  const number = Number(text)
  if (text === '' || !Number.isFinite(number)) return min
  return Math.min(max, Math.max(min, number))
}

export function TextField({ id, label, value, onChange, maxLength, hideLabel = false }: {
  id: string
  label: string
  value: string
  onChange: (text: string) => void
  maxLength?: number
  hideLabel?: boolean
}) {
  return (
    <div className="field">
      <label htmlFor={id} className={hideLabel ? 'visually-hidden' : undefined}>
        {label}
      </label>
      <input
        id={id}
        className="input"
        type="text"
        autoComplete="off"
        maxLength={maxLength}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

export function Switch({ id, label, help, checked, onChange }: {
  id: string
  label: string
  help?: string
  checked: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <div className="switch-row">
      <label htmlFor={id}>
        <span>{label}</span>
        {help ? <small id={`${id}-help`}>{help}</small> : null}
      </label>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        aria-describedby={help ? `${id}-help` : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
    </div>
  )
}
