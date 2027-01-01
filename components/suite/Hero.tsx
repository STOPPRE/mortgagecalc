import type { CSSProperties, ReactNode } from 'react'

const order = (i: number) => ({ '--i': i }) as CSSProperties

/**
 * Editorial opener. The plate on the right is a decorative study of the idea, drawn on 400 by 250 with the
 * accent in `url(#hero-gold)` and `url(#hero-wash)`. It draws once (vg-motion-light-study) and rests.
 * It is not data, so it is hidden from assistive technology.
 */
export function Hero({ eyebrow, title, accented, caption, study, dots, children }: {
  eyebrow: string
  title: string
  /** The second line, in the accent. */
  accented: string
  /** Names the study. */
  caption: string
  study: ReactNode
  dots: ReactNode
  children: ReactNode
}) {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-copy">
        <p className="eyebrow rise" style={order(0)}>
          {eyebrow}
        </p>
        <h1 id="hero-title" className="hero-title">
          <span className="rise" style={order(1)}>
            {title}
          </span>{' '}
          <em className="rise" style={order(2)}>
            {accented}
          </em>
        </h1>
        <p className="hero-lede rise" style={order(3)}>
          {children}
        </p>
      </div>

      <div className="hero-plate" aria-hidden="true">
        <span className="crop crop-tl" />
        <span className="crop crop-tr" />
        <span className="crop crop-bl" />
        <span className="crop crop-br" />
        <p className="hero-plate-caption">
          <span>Fig. 00</span>
          <span>{caption}</span>
        </p>
        <div className="hero-study">
          <svg viewBox="0 0 400 250" preserveAspectRatio="none" focusable="false">
            <defs>
              <linearGradient id="hero-gold" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="var(--accent-shadow)" />
                <stop offset="0.55" stopColor="var(--accent-light)" />
                <stop offset="1" stopColor="var(--accent-body)" />
              </linearGradient>
              <linearGradient id="hero-wash" x1="0" y1="1" x2="0" y2="0">
                <stop offset="0" stopColor="var(--accent-body)" stopOpacity="0" />
                <stop offset="1" stopColor="var(--accent-light)" stopOpacity="0.38" />
              </linearGradient>
            </defs>
            <line className="hero-rule" x1="16" y1="226" x2="384" y2="226" />
            {study}
          </svg>
          {dots}
        </div>
      </div>
    </section>
  )
}
