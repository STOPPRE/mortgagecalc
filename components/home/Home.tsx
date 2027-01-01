import { Colophon } from '@/components/suite/Colophon'
import { Masthead } from '@/components/suite/Masthead'
import { GrowthCard, MortgageCard } from './cards'
import type { MortgageExample } from './mortgage-example'

const NEXT = [
  ['Loan payoff', 'When a loan ends, what it costs in interest, and what paying a little extra saves.'],
  ['Start early or late', 'Investing early and stopping, against starting later and keeping on.'],
]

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
        </section>
        <section className="coming" aria-labelledby="coming-title">
          <h2 id="coming-title" className="terms-title">Coming next</h2>
          <dl>{NEXT.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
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
