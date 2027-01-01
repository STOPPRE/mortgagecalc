import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { aSum, buildSchedule, buyingPowerHistory, evaluate, evaluateHome, fillUnknowns, loanMonths, placeName, scheduleOf, shiftMarket, span, usd, type Area, type Scenario, type Unknown } from '@/engine'
import { aLoan, billWords, dayName, exampleWords, historyTitle, monthName, needWords, noLoanWords, room as roomLeft, roomWords, weekName } from '@/components/calculator/words'
import saved from '@/data/rates.json'
import { getArea } from '@/server/places'
import { buyer, PLACE, placeArb, RATES, scenarioArb } from './helpers/people'
import { between } from './helpers/numbers'
import { REAL } from './helpers/real'
import { runs } from './helpers/specs'

const billOf = (s: Scenario, extra = 0) => {
  const offer = evaluate(s, PLACE, RATES).best!
  const input = scheduleOf(offer.position!, s.termYears, undefined, extra)
  const [now, plain] = [buildSchedule(input), buildSchedule({ ...input, extraMonthly: 0 })]
  return { input, now, plain, words: billWords(input, now, plain), balance: offer.position!.balance }
}

describe('small wordings', () => {
  it('puts "a" or "an" before an amount, the way it is said', () => {
    const said = (n: number) => aSum(usd(n)).split(' ')[0]
    expect([8, 80, 800, 8_000, 80_000, 800_000, 8_500_000, 11, 18, 11_000, 18_500, 11_400_000].map(said)).toEqual(Array(12).fill('an'))
    expect([1, 100, 110, 180, 1_100, 1_800, 110_000, 180_000, 1_100_000, 1_800_000, 310_000, 700_000].map(said)).toEqual(Array(12).fill('a'))
  })
  it('counts years and months', () => {
    expect([0, 1, 11, 12, 13, 24, 76].map(span)).toEqual(['0 months', '1 month', '11 months', '1 year', '1 year 1 month', '2 years', '6 years 4 months'])
  })
  it('names loans, dates and places', () => {
    expect(['FHA', 'VA', 'USDA', 'Conventional', 'Jumbo'].map(aLoan)).toEqual(['an FHA loan', 'a VA loan', 'a USDA loan', 'a conventional loan', 'a jumbo loan'])
    expect(weekName({ weekOf: '2026-12-21' })).toBe('Dec 21')
    expect(monthName('2021-01')).toBe('January 2021')
    expect(dayName('2026-12-27')).toBe('December 27, 2026')
    expect(placeName(getArea('us')!)).toBe('the United States')
    expect(placeName(getArea('dc')!)).toBe('the District of Columbia')
    expect(placeName(getArea('travis-county-tx')!)).toBe('Travis County, TX')
  })
})

describe('the example price in words', () => {
  const area = (change: Partial<Area>) => ({ ...getArea('travis-county-tx')!, ...change })
  it('says whose middle price it is, and when the survey only says "more than"', () => {
    expect(exampleWords(area({}))).toBe('That is about the middle price there.')
    expect(exampleWords(area({ valueFrom: 'Los Angeles County, CA' }))).toBe('That is about the middle price in Los Angeles County, CA.')
    expect(exampleWords(area({ medianValue: 2_000_000, valueOver: true }))).toBe('The middle home there costs more than that.')
    expect(exampleWords(area({ medianValue: null }))).toBe('That is only an example.')
  })
})

describe('what a home takes, for someone who did not say what they earn or have', () => {
  const say = (who: Partial<Scenario>, unknown: Unknown, price: number) => {
    const s = fillUnknowns(buyer({ monthlyDebts: 0, ...who }), unknown, PLACE, RATES, price)!
    const answer = evaluateHome(s, PLACE, RATES, price)
    return `${needWords(s, unknown, answer)} ${roomWords(s, answer, unknown)}`.trim()
  }
  it('names the amounts nobody gave, and no others', () => {
    expect(say({}, { income: true, cash: true }, 300_000)).toMatch(/^You would need to earn \$[\d,]+ a year and have \$[\d,]+ saved\./)
    expect(say({ cash: 90_000 }, { income: true, cash: false }, 300_000)).toMatch(/^You would need to earn \$[\d,]+ a year\.$/)
    expect(say({ annualIncome: 150_000 }, { income: false, cash: true }, 300_000)).toMatch(/^You would need to have \$[\d,]+ saved\./)
  })
  it('asks for no income from someone whose savings cover the home, and says what keeping it takes', () => {
    const only = { income: true, cash: false }
    expect(say({ cash: 500_000 }, only, 300_000)).toMatch(/^You could pay cash, whatever you earn\. Owning it would take 36% of an income of \$\d\d,\d{3}\.$/)
    expect(say({ cash: 500_000, monthlyDebts: 400 }, only, 300_000)).toMatch(/Owning it and the debts would take 36% of an income of \$\d\d,\d{3}\.$/)
    expect(say({ cash: 500_000, program: 'cash' }, only, 300_000)).toBe('You could pay cash, whatever you earn.')
    // Without savings to go by, it is still a matter of having them.
    expect(say({ program: 'cash' }, { income: true, cash: true }, 300_000)).toMatch(/^You would need to have \$3\d\d,\d{3} saved\.$/)
  })
})

it('says what doesn’t work for someone who can pay cash, and leaves the loans they didn’t ask about out of it', () => {
  const say = (change: Partial<Scenario>, price: number) => { const s = buyer({ monthlyDebts: 0, cash: 600_000, ...change }); return noLoanWords(s, evaluateHome(s, PLACE, RATES, price)) }
  expect(say({ annualIncome: 0 }, 310_000)).toBe('No loan works with these numbers.')
  expect(say({ annualIncome: 60_000, down: { kind: 'percent', value: 10 } }, 450_000)).toBe('No loan works with this down payment.')
  expect(say({ annualIncome: 150_000, program: 'jumbo' }, 400_000)).toBe('A jumbo loan doesn’t work with these numbers.')
  expect(say({ annualIncome: 60_000, program: 'fha', down: { kind: 'percent', value: 10 } }, 450_000)).toBe('An FHA loan doesn’t work with this down payment.')
})

describe('the room a home that fits leaves', () => {
  const room = (s: Scenario, price: number, place = PLACE) => roomWords(s, evaluateHome(s, place, RATES, price))
  it('stops where the home stops fitting', () => {
    let counted = 0
    fc.assert(fc.property(scenarioArb, placeArb, between(0.3, 1), (s, place, share) => {
      const price = Math.floor((evaluate(s, place, RATES).best?.price ?? 0) * share)
      const answer = evaluateHome(s, place, RATES, price)
      if (price < 20_000 || !answer.best?.affordable) return
      const words = roomWords(s, answer)
      if (answer.best.position!.loan === 0) expect(words).not.toMatch(/rates/)
      const income = /income fell to \$([\d,]+)/.exec(words)?.[1].replace(/,/g, '')
      const points = /rates rose ([\d.]+) points/.exec(words)?.[1]
      const fits = (who: Scenario, shift = 0) => evaluateHome(who, place, shiftMarket(RATES, shift / 100), price).best?.affordable ?? false
      if (income) {
        expect(fits({ ...s, annualIncome: Number(income) }), words).toBe(true)
        // A buyer who earns too much for a USDA loan could get by on even less, with that loan.
        if (!s.usdaArea || s.annualIncome <= 162_100) expect(fits({ ...s, annualIncome: Number(income) - 2 }), `${words} and not $2 less`).toBe(false)
      }
      if (!points) return
      counted++
      const higher = (by: number) => fits({ ...s, ratePercent: s.ratePercent === null ? null : s.ratePercent + by }, by)
      expect(higher(Number(points)), words).toBe(true)
      // On a loan of a few hundred dollars, a tenth of a point is less than half a cent.
      if (answer.best.position!.loan > 2_000) expect(higher(Number(points) + 0.11), `${words} and not 0.11 more`).toBe(false)
    }), runs(900))
    expect(counted).toBeGreaterThan(100)
  })
  it('counts neither a few dollars nor a few hundredths of a point', () => {
    const seen = { income: 0, ratePoints: 0, neither: 0 }
    fc.assert(fc.property(scenarioArb, placeArb, between(0.96, 1), (s, place, share) => {
      const { income, ratePoints } = roomLeft(s, evaluateHome(s, place, RATES, Math.floor((evaluate(s, place, RATES).best?.price ?? 0) * share)))
      if (income !== undefined) expect(s.annualIncome - income, 'dollars less').toBeGreaterThanOrEqual(1_000)
      if (ratePoints !== undefined) expect(ratePoints, 'points more').toBeGreaterThanOrEqual(0.1)
      if (income !== undefined) seen.income++
      if (ratePoints !== undefined) seen.ratePoints++
      if (income === undefined && ratePoints === undefined) seen.neither++
    }), runs(600))
    expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(30)
  })
  it('says nothing when there is hardly any, or when even 25 points more would change nothing', () => {
    const s = buyer()
    expect(room(s, evaluate(s, PLACE, RATES).best!.price)).toBe('')
    expect(room(buyer({ annualIncome: 5e6, cash: 90_000 }), 150_000)).toMatch(/^It would still fit if income fell to \$[\d,]+\.$/)
    // Without a loan, neither the rate nor the income matters.
    expect(room(buyer({ program: 'cash', cash: 500_000 }), 200_000)).toBe('')
  })
})

describe('the rate history in words', () => {
  const title = (who: Partial<Scenario>, place = REAL.travis) => {
    const s = buyer(who)
    const answer = evaluate(s, place, RATES)
    const past = buyingPowerHistory(s, place, RATES, saved.history).map((p) => Math.floor(p.price + 1e-6))
    return historyTitle(answer, Math.min(...past), Math.max(...past))
  }
  it('names what really decides when rates don\'t', () => {
    // Every one of these used to read "cash sets it".
    expect(title({ annualIncome: 30_000, monthlyDebts: 0, cash: 700_000 })).toBe('Rates have never moved this price: there is no loan in it')
    expect(title({ annualIncome: 30_000, monthlyDebts: 0, cash: 526_000 })).toBe('Rates have hardly ever moved this price: there is almost no loan in it')
    expect(title({ annualIncome: 200_000, cash: 60_000, reserveMonths: 0, down: { kind: 'percent', value: 20 } })).toBe('Rates have never moved this price: cash sets it')
    expect(title({ annualIncome: 500_000, cash: 150_000, creditScore: 660, reserveMonths: 0 })).toBe('Rates have never moved this price: the loan limit sets it')
    expect(title({ annualIncome: 300_000, cash: 150_000, down: { kind: 'dollars', value: 15_000 } })).toBe('Rates have never moved this price: your down payment sets it')
    expect(title({})).toMatch(/^Rates alone have moved this price from \$[\d,]+ to \$[\d,]+$/)
  })
})

describe('the bill in words', () => {
  it('says what mortgage insurance costs and when it ends', () => {
    for (const s of [buyer({ program: 'conventional' }), buyer({ program: 'conventional', creditScore: 660, firstTimeBuyer: true, cash: 30_000 }), buyer({ program: 'fha', cash: 120_000, down: { kind: 'percent', value: 12 } })]) {
      const { input, words } = billOf(s)
      const [, monthly, year] = /^The \$([\d,]+) a month for mortgage insurance ends in year (\d+)$/.exec(words.title)!
      // Checked against the payments themselves: whatever the steps on the way, that much is gone by the year after.
      const months = [...loanMonths(input)]
      const loanPart = (m: (typeof months)[number]) => m.interest + m.principal + m.mortgageInsurance
      expect(months[Number(year) * 12 - 12].mortgageInsurance).toBeGreaterThan(0)
      expect(months[Number(year) * 12].mortgageInsurance).toBe(0)
      expect(usd(loanPart(months[0]) - loanPart(months[Number(year) * 12]))).toBe(`$${monthly}`)
    }
  })
  it('says when mortgage insurance never ends', () => {
    const { now, words, balance } = billOf(buyer({ program: 'fha' }))
    expect(words.title).toBe('Mortgage insurance lasts as long as this loan does')
    // FHA's upfront premium is borrowed too.
    expect(words.lines[0]).toBe(`You would borrow ${usd(balance)} and pay ${usd(now.totals.interest)} in interest.`)
    expect(words.lines.join(' ')).toContain(`The mortgage insurance adds up to ${usd(now.totals.mortgageInsurance)}`)
  })
  it('says what an extra payment buys, and nothing when there is none', () => {
    expect(billOf(buyer()).words.saved).toBeNull()
    const { now, plain, words } = billOf(buyer(), 300)
    expect(words.saved).toBe(`Paying $300 more a month ends the loan ${span(plain.payoffMonth - now.payoffMonth)} sooner and saves ${usd(plain.totals.interest - now.totals.interest)} in interest.`)
  })
  it('counts extra payments in the year when the loan starts to shrink faster than it costs', () => {
    const turn = (extra: number) => {
      const { input, words } = billOf(buyer(), extra)
      const said = Number(/^From year (\d+), more of each payment goes to the loan than to interest\.$/.exec(words.lines[1])![1])
      // Added up from the single payments of the years on both sides of that line.
      const months = [...loanMonths(input)]
      const [before, after] = [said - 1, said].map((year) => months.slice(year * 12 - 12, year * 12).reduce((sum, m) => sum + m.principal + m.extra - m.interest, 0))
      expect([before > 0, after > 0], `year ${said}`).toEqual([false, true])
      return said
    }
    expect(turn(400)).toBeLessThan(turn(0) - 3)
  })
  it('has something true to say about a home bought in cash', () => {
    const { now, words } = billOf(buyer({ program: 'cash', cash: 900_000 }))
    expect(words.title).toBe(`With no loan, this home costs ${usd(now.years[0].total / 12)} a month to keep`)
    expect(words.saved).toBeNull()
  })
  it('never prints a broken number, whoever is buying', () => {
    fc.assert(fc.property(scenarioArb, fc.constantFrom(0, 0, 50, 2_000), (s, extra) => {
      if (!evaluate(s, PLACE, RATES).best?.position) return
      const { title, lines, saved } = billOf(s, extra).words
      for (const text of [title, ...lines, saved ?? '']) expect(text).not.toMatch(/NaN|Infinity|undefined|null|-\$|year 0|\$0 in year/)
    }), runs(150))
  })
})
