'use client'

import { useEffect, useRef, useState } from 'react'
import { accentOf } from '@/components/suite/calculators'
import { usd, type Area } from '@/engine'
import type { Market } from '@/server/market'
import { NightMapChart } from '../charts/NightMapChart'
import { RoofChart } from '../charts/RoofChart'
import { Street } from '../charts/Street'
import { About } from './About'
import { Bill } from './Bill'
import { Details } from './Details'
import { Awake } from './fields'
import { Fold } from './Fold'
import { Header } from './Header'
import { Headline } from './Headline'
import { History } from './History'
import { HomeCheck } from './HomeCheck'
import { Loans } from './Loans'
import { Moves } from './Moves'
import { PlacePicker } from './PlacePicker'
import { useAnswer, type Numbers } from './use-answer'
import { useMarket } from './use-market'
import { hashOf, useNumbers } from './use-numbers'

interface Props {
  /** From the day the page was made. */
  stored: Market
  startArea: Area
  states: { code: string; name: string }[]
  surveyYears: string
}

export function Calculator({ stored, startArea, states, surveyYears }: Props) {
  const market = useMarket(stored)
  const { now, ready, awake, notes, link, change, move, choose, setHomePrice, setBill, apply, pick, moveTo, startOver } = useNumbers(startArea)
  const { scenario, area, homePrice, extra, rise } = now
  const { rates, answer, words, price, chart, later, laterPlace, laterAnswer, laterPrice, levers, billed } = useAnswer(now, market)

  // The page stays hidden until every section has the numbers from the link.
  useEffect(() => { if (ready && later === now) delete document.documentElement.dataset.restoring })

  return (
    <Awake value={awake}>
      <div className="page" data-accent={accentOf('mortgage')}>
        <Header market={market} hash={hashOf(now)} missing={now.wanted !== undefined} link={link} onStartOver={startOver} />
        <main className="pb-24">
          <section aria-label="Your price" className="pt-7 lg:pt-10">
            <div className="flex flex-wrap items-baseline justify-between gap-x-10 gap-y-3">
              <h1 className="headline">How much house <em>can you afford?</em></h1>
              <p className="no-print text-[0.9375rem] text-soft">Change any underlined number, or drag the house.</p>
            </div>
            <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-x-16 gap-y-8 lg:mt-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
              <Headline quiet scenario={scenario} answer={answer} words={words} where={<PlacePicker area={area} onPick={pick} />} onChange={change} />
              <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
                <RoofChart {...chart} onMove={move} />
              </div>
              <div><Moves levers={levers} scenario={later.scenario} said={words.cautions} onApply={apply} /></div>
            </div>
            <div className="mt-10"><Details folded scenario={scenario} area={area} market={market} best={answer.best} onChange={change} /></div>
            <div className="-mt-px">
              <Fold id="loans" name="Loan types" hint={laterAnswer.best && later.scenario.program === 'best' ? `${laterAnswer.best.name} reaches furthest. Compare them all` : 'How far each one goes'}>
                <Loans answer={laterAnswer} scenario={later.scenario} onChoose={choose} />
              </Fold>
            </div>
          </section>

          <div className="mt-14 lg:mt-20">
            <HomeCheck wide scenario={later.scenario} area={later.area} place={laterPlace} rates={rates} price={homePrice} onPrice={setHomePrice} onApply={apply} />
          </div>

          <section aria-label="Homes within reach" className="night full mt-14 bg-sheet py-12 lg:mt-20 lg:py-16">
            <div className="page">
              <Street area={later.area} price={laterPrice} />
              <div className="mt-12">
                <Fold id="map" name="The rest of the country" hint="Where else this price would go, county by county">
                  <NightMapChart scenario={later.scenario} rates={rates} insuranceIndex={market.insuranceIndex} fips={later.area.fips} states={states} onPick={moveTo} />
                </Fold>
              </div>
            </div>
          </section>

          {billed?.position && (
            <section aria-label="Over time" className="mt-14 lg:mt-20">
              <Bill position={billed.position} loanName={billed.name} termYears={later.scenario.termYears} extra={extra} rise={rise} onChange={setBill} />
              {laterPrice > 0 && (
                <div className="mt-12">
                  <Fold id="history" name="Past rates" hint="What this buyer could have paid in every month since 1986">
                    <History scenario={later.scenario} place={laterPlace} rates={rates} answer={laterAnswer} />
                  </Fold>
                </div>
              )}
            </section>
          )}
          <About market={market} surveyYears={surveyYears} />
        </main>
      </div>
      <Spoken text={price > 0 ? `Highest price ${usd(price)}. ${words.title}.` : `${words.title}.`} numbers={now} />
      <div role="status" className="no-print pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 p-3">
        {notes.map(({ key, text, action, run, close }) => (
          <div key={key} className="pointer-events-auto flex max-w-full items-center gap-1 rounded-[5px] border border-sheet bg-ink pl-4 text-sheet" data-testid="note">
            <span className="min-w-0 py-2 leading-snug [overflow-wrap:anywhere]">{text}</span>
            {action && <button type="button" className="min-h-11 shrink-0 px-3 font-semibold underline underline-offset-4" onClick={() => { close(); run?.() }} data-testid="note-action">{action}</button>}
            <button type="button" className="grid h-11 w-11 shrink-0 place-items-center" aria-label="Close" onClick={close}>
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M1 1L13 13M13 1L1 13" stroke="currentColor" strokeWidth="1.8" /></svg>
            </button>
          </div>
        ))}
      </div>
    </Awake>
  )
}

/** Reads the new answer out once the numbers have settled, not on every keystroke. Half of a number can give the same answer as a quarter of it, so this waits for the numbers and not for the words. */
function Spoken({ text, numbers }: { text: string; numbers: Numbers }) {
  const [settled, setSettled] = useState('')
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    const wait = setTimeout(() => setSettled(text), 900)
    return () => clearTimeout(wait)
  }, [text, numbers])
  return <p role="status" className="sr-only">{settled}</p>
}
