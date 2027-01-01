import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fillUnknowns, INSURANCE_INDEX, placeName, placeOf, RULES, type Place, type ProgramId, type RatesByTerm } from '@/engine'
import { Bill } from '@/components/calculator/Bill'
import { Details } from '@/components/calculator/Details'
import { Buyer, Headline } from '@/components/calculator/Headline'
import { HomeCheck } from '@/components/calculator/HomeCheck'
import { Loans } from '@/components/calculator/Loans'
import { Moves } from '@/components/calculator/Moves'
import { changed, useAnswer, type Change, type Numbers } from '@/components/calculator/use-answer'
import { dayName, examplePrice } from '@/components/calculator/words'
import { RoofChart } from '@/components/charts/RoofChart'
import { fromHash, toHash } from '@/lib/link'
import type { Given, Kept } from './contract'
import { report } from './report'

interface Props {
  given: Given
  /** The user's own changes from an earlier look at this same answer. */
  saved: Kept | null
  /** The whole calculator, or the short card that sits in the conversation. */
  full: boolean
  onFull: (full: boolean) => void
  /** Called once the numbers have come to rest after a change. */
  onSettled: (keep: Kept, report: string) => void
  /** Opens the web page with these numbers. Null where the chat app can't open links. */
  onOpen: ((hash: string) => void) | null
}

const hashOf = ({ area, ...rest }: Numbers) => toHash({ ...rest, areaId: area.id })
const keep = (n: Numbers): Kept => ({ numbers: hashOf(n), ...(n.unknown ? { unknown: n.unknown } : {}) })

/** Amounts nobody gave become the least that buys the home in question, again after every other change. */
function fillIn(n: Numbers, place: Place, rates: RatesByTerm): Numbers {
  const filled = n.unknown && fillUnknowns(n.scenario, n.unknown, place, rates, n.homePrice ?? examplePrice(n.area))
  return filled ? { ...n, scenario: filled } : n
}

export function View({ given, saved, full, onFull, onSettled, onOpen }: Props) {
  const { market } = given
  const first = useMemo<Numbers>(() => ({ scenario: given.scenario, area: given.area, homePrice: given.price, extra: 0, rise: 0, unknown: given.unknown }), [given])
  /** What was said, by the assistant or on screen. An amount nobody gave is 0 here. */
  const [said, setSaid] = useState<Numbers>(() => (saved === null ? first : { ...fromHash(saved.numbers), area: given.area, unknown: saved.unknown }))
  const now = useMemo(() => fillIn(said, placeOf(said.area, market.insuranceIndex), market.byTerm), [said, market])
  const { scenario, area, homePrice, extra, rise, unknown } = now
  const all = useAnswer(now, market)
  const { rates, answer, words, chart, later, laterPlace, laterAnswer, levers, billed } = all

  /** What someone types is known from then on. */
  const change = useCallback((to: Change) => setSaid((n) => {
    const next = changed(n.scenario, to)
    const income = n.unknown?.income === true && next.annualIncome === undefined
    const cash = n.unknown?.cash === true && next.cash === undefined
    return { ...n, scenario: { ...n.scenario, ...next }, unknown: income || cash ? { income, cash } : undefined }
  }), [])
  /** The chart and the list of moves start from the amounts on screen, so both of those are known once one is used. */
  const shown = useRef(scenario)
  shown.current = scenario
  const move = useCallback((to: Change) => setSaid((n) => {
    const from = n.unknown ? shown.current : n.scenario
    const scenario = { ...from, ...changed(from, to) }
    return { ...n, scenario, moved: { scenario, area: n.area }, unknown: undefined }
  }), [])
  const setHomePrice = useCallback((next: number | null) => setSaid((n) => ({ ...n, homePrice: next })), [])
  const setBill = useCallback((next: { extra?: number; rise?: number }) => setSaid((n) => ({ ...n, ...next })), [])
  const choose = useCallback((program: ProgramId | 'best') => change({ program }), [change])

  const key = JSON.stringify(keep(said))
  const told = useRef(key)
  useEffect(() => {
    if (key === told.current) return
    const wait = setTimeout(() => { told.current = key; onSettled(keep(said), report(now, all, said.scenario)) }, 700)
    return () => clearTimeout(wait)
    // The key stands for every number in `said`, and the rest follows from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, onSettled])

  const roof = <RoofChart {...chart} compact={!full} onMove={move} />
  const headline = <Headline scenario={scenario} unknown={unknown} answer={answer} words={words} where={placeName(area)} onChange={change} />
  const homeCheck = (
    <HomeCheck
      title={given.price === null ? undefined : later.unknown ? 'What this home takes' : 'Does this home fit?'}
      scenario={later.scenario} area={later.area} place={laterPlace} rates={rates} price={homePrice} unknown={later.unknown} onPrice={setHomePrice} onApply={change}
    />
  )
  // The conversation around the card already says what this is, so only screen readers need a title.
  const title = <h1 className="sr-only">How much house can you afford?</h1>
  const buttons = (
    <div className="no-print flex flex-wrap items-center gap-x-5">
      <button type="button" className="button" onClick={() => onFull(!full)} data-testid="full">{full ? 'Show less' : 'Loans, bills and more'}</button>
      {key !== JSON.stringify(keep(first)) && <button type="button" className="link min-h-11" onClick={() => setSaid(first)} data-testid="first-numbers">Back to the first numbers</button>}
      {full && onOpen && <button type="button" className="link min-h-11" onClick={() => onOpen(hashOf(now))} data-testid="open-site">Open in a browser</button>}
    </div>
  )

  // What FHFA wants to see with its loan limits, and the Bureau of Labor Statistics with its index, which moves the insurance on the bill.
  const notices = (
    <p className="mt-4 text-sm text-soft" data-testid="notices">
      {RULES.loanLimits.notice}{full && ` Insurance follows an index of the Bureau of Labor Statistics${market.retrieved ? `, retrieved ${dayName(market.retrieved)}` : ''}. ${INSURANCE_INDEX.notice}`}
    </p>
  )

  if (!full) {
    return (
      <main className="card">
        {title}
        <div className="grid grid-cols-1 gap-x-8 gap-y-6 min-[620px]:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] min-[620px]:grid-rows-[1fr_auto]">
          {given.price === null ? headline : (
            <div>
              {homeCheck}
              <p className="mt-6 text-lg leading-[1.7]"><Buyer scenario={scenario} unknown={unknown} onChange={change} />{unknown && ' Type your own numbers to see if it fits.'}</p>
            </div>
          )}
          <div className="min-[620px]:col-start-2 min-[620px]:row-span-2 min-[620px]:row-start-1">{roof}</div>
          {buttons}
        </div>
        {notices}
      </main>
    )
  }
  return (
    <main className="mx-auto max-w-[80rem] space-y-12 bg-sheet p-5 sm:p-8">
      {title}
      <div className="grid grid-cols-1 gap-x-14 gap-y-7 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
        {headline}
        <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">{roof}</div>
        <Moves levers={levers} scenario={later.scenario} said={words.cautions} onApply={move} />
      </div>
      {buttons}
      <Details scenario={{ ...scenario, down: said.scenario.down }} area={area} market={market} best={answer.best} onChange={change} />
      <div className="grid grid-cols-1 gap-x-14 gap-y-12 lg:grid-cols-2">
        {homeCheck}
        <Loans answer={laterAnswer} scenario={later.scenario} onChoose={choose} />
      </div>
      {billed?.position && <Bill position={billed.position} loanName={billed.name} termYears={later.scenario.termYears} extra={extra} rise={rise} onChange={setBill} />}
      {notices}
    </main>
  )
}
