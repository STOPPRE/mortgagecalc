import type { CSSProperties } from 'react'

const order = (i: number) => ({ '--i': i }) as CSSProperties

/**
 * Editorial opener. The plate on the right is a decorative study of the idea:
 * two paths leaving one point. It draws once (vg-motion-light-study) and rests.
 * It is not data, so it is hidden from assistive technology.
 */
export function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-copy">
        <p className="eyebrow rise" style={order(0)}>
          Financial forecast &middot; Compound growth
        </p>
        <h1 id="hero-title" className="hero-title">
          <span className="rise" style={order(1)}>
            Two futures,
          </span>{' '}
          <em className="rise" style={order(2)}>
            side by side.
          </em>
        </h1>
        <p className="hero-lede rise" style={order(3)}>
          Set a starting amount, a monthly contribution and two rates of return. FinCast shows where each path ends,
          how much of it is growth, and what the difference is worth.
        </p>
      </div>

      <div className="hero-plate" aria-hidden="true">
        <span className="crop crop-tl" />
        <span className="crop crop-tr" />
        <span className="crop crop-bl" />
        <span className="crop crop-br" />
        <p className="hero-plate-caption">
          <span>Fig. 00</span>
          <span>One start / two ends</span>
        </p>
        <div className="hero-study">
          <svg viewBox="0 0 400 250" preserveAspectRatio="none" focusable="false">
            <defs>
              <linearGradient id="hero-gold" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="var(--vg-chart-1-shadow)" />
                <stop offset="0.55" stopColor="var(--vg-chart-1-light)" />
                <stop offset="1" stopColor="var(--vg-chart-1-body)" />
              </linearGradient>
              <linearGradient id="hero-wash" x1="0" y1="1" x2="0" y2="0">
                <stop offset="0" stopColor="var(--vg-chart-1-body)" stopOpacity="0" />
                <stop offset="1" stopColor="var(--vg-chart-1-light)" stopOpacity="0.38" />
              </linearGradient>
            </defs>
            <line className="hero-rule" x1="16" y1="226" x2="384" y2="226" />
            <path className="hero-wash" d="M16,226 C150,212 268,150 384,26 L384,226 Z" fill="url(#hero-wash)" />
            <path className="hero-path hero-path-slate" d="M16,226 C150,216 268,186 384,138" />
            <path className="hero-path hero-path-gold" d="M16,226 C150,212 268,150 384,26" stroke="url(#hero-gold)" />
          </svg>
          <span className="hero-dot hero-dot-start" />
          <span className="hero-dot hero-dot-slate" />
          <span className="hero-dot hero-dot-gold" />
        </div>
      </div>
    </section>
  )
}
