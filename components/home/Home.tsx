import { Colophon } from '@/components/suite/Colophon'
import { Masthead } from '@/components/suite/Masthead'
import { GrowthCard, MortgageCard, PayoffCard, StartCard } from './cards'
import type { MortgageExample } from './mortgage-example'

export function Home({ mortgage }: { mortgage: MortgageExample }) {
  return (
    <div className="page" id="top">
      <a className="skip-link" href="#calculators">Skip to the calculators</a>
      <Masthead tagline="No sign-in" />
      <main>
        <section className="home-hero" aria-labelledby="home-title">
          <h1 id="home-title" className="hero-title"><span>Big money decisions,</span> <em>worked out.</em></h1>
          <p className="hero-lede">FinCast is a set of calculators for choices that take years to play out. Move a slider to try one, then open it to use your own numbers.</p>
        </section>
        <section className="calc-cards" id="calculators" aria-label="Calculators" tabIndex={-1}>
          <MortgageCard example={mortgage} />
          <GrowthCard />
          <PayoffCard />
          <StartCard />
        </section>
      </main>
      <Colophon>
        <ul>
          <li>Each card uses the same math as its calculator, with example numbers.</li>
          <li>Property tax and home insurance in the mortgage example are estimates.</li>
          {mortgage.notices.map((notice) => <li key={notice}>{notice}</li>)}
        </ul>
      </Colophon>
    </div>
  )
}
