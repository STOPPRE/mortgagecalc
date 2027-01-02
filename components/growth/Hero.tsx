import { Hero } from '@/components/suite/Hero'

/** Two paths leaving one point. */
export const GrowthHero = () => (
  <Hero
    eyebrow="Financial forecast · Compound growth" title="Two futures," accented="side by side." caption="One start / two ends"
    study={<>
      <path className="hero-wash" d="M16,226 C150,212 268,150 384,26 L384,226 Z" fill="url(#hero-wash)" />
      <path className="hero-path hero-path-slate" d="M16,226 C150,216 268,186 384,138" />
      <path className="hero-path hero-path-gold" d="M16,226 C150,212 268,150 384,26" stroke="url(#hero-gold)" />
    </>}
    dots={<>
      <span className="hero-dot hero-dot-start" />
      <span className="hero-dot hero-dot-slate" />
      <span className="hero-dot hero-dot-gold" />
    </>}
  >
    Set a starting amount, a monthly contribution and two rates of return. FinCast shows where each path ends,
    how much of it is growth, and what the difference is worth.
  </Hero>
)
