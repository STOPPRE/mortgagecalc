import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { evaluate, evaluateHome, explain, parseMoney, type Place, type Scenario } from '@/engine'
import { yearlyInsurance, yearlyTax } from './helpers/lender'
import { between } from './helpers/numbers'
import { buyer, PLACE, placeArb, RATES, scenarioArb } from './helpers/people'
import { REAL } from './helpers/real'
import { runs } from './helpers/specs'

/** What a buyer no loan works for is told. */
function told(s: Scenario, place: Place = PLACE) {
  const answer = evaluate(s, place, RATES)
  expect(answer.best).toBeNull()
  const { title, detail } = explain(s, place, RATES, answer)
  const takes = /A \$100,000 home here would take (.*?)\.( With any|$)/.exec(detail)?.[1] ?? ''
  const number = (pattern: RegExp) => { const found = pattern.exec(takes); return found && parseMoney(found[1]) }
  return {
    title, detail, income: number(/(\$[\d,]+) a year/), cash: number(/(\$[\d,]+) saved(?! to pay)/), allOfIt: number(/(\$[\d,]+) saved to pay for it in cash/),
    debts: number(/debts of (\$[\d,]+) a month or less/),
  }
}

const RURAL = { usdaArea: true, down: { kind: 'percent', value: 0 } } as const

describe('when no loan works, the reason given is the real one', () => {
  it.each<[string, Partial<Scenario>, RegExp]>([
    ['a score no lender takes', { creditScore: 480 }, /No loan is open at this credit score.*FHA loans start at a score of 500, conventional loans at 600/],
    ['a USDA loan in town', { program: 'usda' }, /USDA loans aren’t an option.*areas USDA counts as rural/],
    ['a VA loan for a civilian', { program: 'va' }, /VA loans aren’t an option.*veterans/],
    ['a conventional loan at 590', { program: 'conventional', creditScore: 590 }, /Conventional loans aren’t an option.*at least 600/],
    ['a jumbo loan on a middling income', { program: 'jumbo' }, /jumbo loan is out of reach.*start at \$855,400/],
    ['more down than there is', { down: { kind: 'dollars', value: 90_000 } }, /Not enough cash yet.*The down payment you set, closing costs and reserves come to more than the \$60,000 you have\. With the best down payment, the answer is \$365,374, with a conventional loan\.$/],
    // This said that taxes and insurance on "even a small home" were too much, with a $100,000 home that fits right beside it.
    ['more down than any home this income carries', { annualIncome: 24_000, monthlyDebts: 0, cash: 750_000, down: { kind: 'dollars', value: 700_000 } }, /^That down payment is too large\. A home that takes \$700,000 down costs more than that, and its taxes and insurance take more than the \$720 a month that 36% of income allows\. With the best down payment, the answer is \$[\d,]+, paid in cash\.$/],
    // The same with next to nothing saved. It blamed "even a small home" again, and a $60,000 one would do.
    ['that much down with little saved', { annualIncome: 60_000, monthlyDebts: 1_500, cash: 5_000, down: { kind: 'dollars', value: 200_000 } }, /^Not enough income or cash yet\. A home that takes \$200,000 down costs more than that, and its taxes and insurance take more than the \$300 a month left after debts\. The down payment you set, closing costs and reserves come to more than the \$5,000 you have\.$/],
    ['2% down', { down: { kind: 'percent', value: 2 } }, /down payment is too small.*FHA loans take at least 3\.5% down, conventional loans 5%, jumbo loans 20%\. With the best down payment, the answer is \$365,374, with a conventional loan\.$/],
    ['2% down on a first home', { down: { kind: 'percent', value: 2 }, firstTimeBuyer: true }, /conventional loans take at least 3% down, FHA loans 3\.5%/i],
    // "Too small", it said, because nobody can type the $1.7 billion that this takes.
    ['99.95% down on a jumbo loan', { program: 'jumbo', down: { kind: 'percent', value: 99.95 } }, /^A jumbo loan is out of reach\. Jumbo loans here start at \$855,400/],
    ['10% down on a jumbo loan', { program: 'jumbo', down: { kind: 'percent', value: 10 } }, /^That down payment is too small\. Jumbo loans take at least 20% down\./],
    ['nothing saved', { cash: 0 }, /Not enough cash yet.*The smallest down payment, closing costs and reserves come to more than the \$0/],
    ['nothing saved, no reserves wanted', { cash: 0, reserveMonths: 0 }, /The smallest down payment and closing costs come to more than/],
    ['no income', { annualIncome: 0 }, /No income to support a loan.*only an all-cash purchase/],
    // Also what someone gets to see after the first digit. "Debts already use up the limit", it said, "36% of income is $0 a month, and debts take $0."
    ['a few dollars of income', { annualIncome: 9, monthlyDebts: 0 }, /^No income to support a loan\. Lenders size a loan by income, so only an all-cash purchase is possible\. A \$100,000 home here would take \$[\d,]+ a year/],
    ['a few dollars of income, and debts', { annualIncome: 16 }, /^No income to support a loan\./],
    ['a few more', { annualIncome: 17 }, /^Debts already use up the limit\. 36% of income is \$1 a month, and debts take \$500\./],
    // It went on to ask for $6,000 a year for a home that the savings pay for three times over.
    ['no income, with savings for a whole home', { annualIncome: 0, monthlyDebts: 0, cash: 300_000 }, /only an all-cash purchase is possible\. Paying cash works up to \$29\d,\d\d\d\.$/],
    ['too much debt', { monthlyDebts: 5_000 }, /Debts already use up the limit.*36% of income is \$3,300 a month, and debts take \$5,000/],
    ['no income and nothing saved', { annualIncome: 0, cash: 0 }, /No income to support a loan.*closing takes savings too/],
    ['debts of exactly the limit', { monthlyDebts: 3_300 }, /Debts already use up the limit.*debts take \$3,300/],
    ['debts past the USDA limit but within the others', { usdaArea: true, debtLimitPercent: 50, monthlyDebts: 4_500 }, /Not enough income yet.*more than the \$83 a month left/],
    ['dues that take it all', { hoaPerMonth: 4_000 }, /Debts and dues already use up the limit.*debts and HOA dues take \$4,500/],
    ['dues alone', { hoaPerMonth: 4_000, monthlyDebts: 0 }, /HOA dues already use up the limit.*HOA dues take \$4,000/],
    ['debts past what USDA allows', { program: 'usda', usdaArea: true, debtLimitPercent: 50, monthlyDebts: 4_000 }, /41% of income is \$3,758 a month/],
    ['a few dollars left over', { annualIncome: 17_000, monthlyDebts: 490 }, /Not enough income yet.*more than the \$20 a month left after debts\./],
    ['a few dollars left over after dues', { annualIncome: 7_000, monthlyDebts: 0, hoaPerMonth: 150 }, /Not enough income yet.*more than the \$60 a month left after HOA dues\./],
    ['a few dollars left over after both', { annualIncome: 30_000, hoaPerMonth: 350 }, /Not enough income yet.*more than the \$50 a month left after debts and HOA dues\./],
    // USDA has two limits. It named what the one with debts leaves, $150, which is enough for a small home here.
    ['a USDA loan, by its limit for housing alone', { program: 'usda', usdaArea: true, annualIncome: 5_000, monthlyDebts: 0 }, /Not enough income yet\. Taxes and insurance on even a small home take more than the \$121 a month USDA loans allow for housing\./],
    ['the same with dues', { program: 'usda', usdaArea: true, annualIncome: 8_400, monthlyDebts: 0, hoaPerMonth: 100 }, /more than the \$103 a month USDA loans allow for housing after HOA dues\./],
    ['dues past that limit', { program: 'usda', usdaArea: true, annualIncome: 12_000, monthlyDebts: 0, hoaPerMonth: 300 }, /HOA dues already use up the limit\. USDA loans allow 29% of income for housing, which is \$290 a month, and HOA dues alone take \$300\./],
    ['the same with a few debts, which don’t count there', { program: 'usda', usdaArea: true, annualIncome: 12_000, monthlyDebts: 50, hoaPerMonth: 300 }, /HOA dues already use up the limit\. USDA loans allow 29% of income for housing, which is \$290 a month, and HOA dues alone take \$300\./],
    ['neither', { annualIncome: 17_000, monthlyDebts: 490, cash: 100 }, /Not enough income or cash yet/],
    // Only USDA takes this little down here, and it closes to a high income. So "with any income" found nothing, and the down payment was called too small.
    ['nothing down on a rural home, short of cash', { ...RURAL, cash: 4_000 }, /^Not enough cash yet\. Closing costs and reserves come to more than the \$4,000 you have\. A \$100,000 home here would take \$11,715 saved\.$/],
    // It called $0 down too large. Another loan leaves more after the dues, with some down.
    ['$0 down on a rural home, with high dues', { ...RURAL, down: { kind: 'dollars', value: 0 }, annualIncome: 30_000, monthlyDebts: 0, hoaPerMonth: 700 }, /^Not enough income yet\. Taxes and insurance on even a small home take more than the \$25 a month USDA loans allow for housing after HOA dues\. With the best down payment, the answer is \$[\d,]+, with a conventional loan\.$/],
    ['2% down on a rural home, short of cash', { ...RURAL, cash: 4_000, down: { kind: 'percent', value: 2 } }, /^Not enough cash yet\. The down payment you set, closing costs and reserves come to more than the \$4,000 you have\./],
    ['nothing down on a rural home, short of income', { ...RURAL, annualIncome: 4_000, monthlyDebts: 0 }, /^Not enough income yet\. Taxes and insurance on even a small home take more than the \$97 a month USDA loans allow for housing\./],
    // It went by the 50% that other loans allow, and none of those can be had with nothing down.
    ['nothing down on a rural home, with debts past what USDA allows', { ...RURAL, debtLimitPercent: 50, monthlyDebts: 4_000 }, /^Debts already use up the limit\. 41% of income is \$3,758 a month, and debts take \$4,000\. Nothing is left for housing\./],
    ['the same with a little left', { ...RURAL, debtLimitPercent: 50, monthlyDebts: 3_748 }, /^Not enough income yet\. .+ more than the \$10 a month left after debts\./],
    ['nothing down on a rural home, with an income past what USDA allows', { ...RURAL, annualIncome: 200_000 }, /^That down payment is too small\. FHA loans take at least 3\.5% down/],
    // One zero too many. "That down payment is too small", it said. "USDA loans take at least 0% down."
    ['far more down than a rural loan has room for', { ...RURAL, program: 'usda', down: { kind: 'dollars', value: 5_000_000 } }, /^That down payment is too large\. A home that takes \$5,000,000 down costs more than that, and its taxes and insurance take more than the \$2,658 a month USDA loans allow for housing\. With the best down payment, the answer is \$[\d,]+, with a USDA loan\.$/],
    ['the same with little saved', { ...RURAL, program: 'usda', cash: 5_000, down: { kind: 'dollars', value: 5_000_000 } }, /^That down payment is too large\. A home that takes \$5,000,000 down .+ USDA loans allow for housing\.$/],
    // Dues that no income USDA allows can carry.
    ['10% down on a rural loan, with very high dues', { ...RURAL, program: 'usda', annualIncome: 162_000, monthlyDebts: 0, hoaPerMonth: 3_912, down: { kind: 'percent', value: 10 } }, /^Not enough income yet\. Taxes and insurance on even a small home take more than the \$3 a month USDA loans allow for housing after HOA dues\./],
    // It said that $60,000 doesn't cover the closing costs either.
    ['the same with the down payment left to us', { ...RURAL, program: 'usda', annualIncome: 162_000, monthlyDebts: 0, hoaPerMonth: 3_912, down: { kind: 'best' } }, /^Not enough income yet\. Taxes and insurance on even a small home take more than the \$3 a month USDA loans allow for housing after HOA dues\. (?!.*you have)/],
    ['the same with less income', { ...RURAL, program: 'usda', monthlyDebts: 0, hoaPerMonth: 3_912, down: { kind: 'percent', value: 10 } }, /^HOA dues already use up the limit\. USDA loans allow 29% of income for housing/],
    ['cash only, with none', { program: 'cash', cash: 0 }, /Not enough cash yet/],
  ])('%s', (_, change, expected) => {
    const { title, detail } = told(buyer(change))
    expect(`${title}. ${detail}`).toMatch(expected)
  })

  it('never says that taxes take more than the $0 a month left', () => {
    // A computer makes 36% of some incomes a hair more than the debts that use it up. One buyer in four like this heard about taxes instead.
    for (let annualIncome = 20_000; annualIncome <= 300_000; annualIncome += 1_000) for (const debtLimitPercent of [28, 36, 43, 45, 50]) {
      const { title, detail } = told(buyer({ annualIncome, debtLimitPercent, monthlyDebts: Math.round((annualIncome / 12) * debtLimitPercent) / 100 }))
      expect(`${title}. ${detail}`, `${debtLimitPercent}% of $${annualIncome}`).toMatch(/^Debts already use up the limit\. .+ Nothing is left for housing\./)
    }
    expect(told(buyer({ annualIncome: 120_000, monthlyDebts: 3_599 })).detail).toMatch(/more than the \$1 a month left after debts\./)
  })

  it('never shows a limit above what uses it up', () => {
    // "50% of income is $1,667 a month, and debts take $1,666. Nothing is left for housing."
    let cents = 0
    for (let annualIncome = 20_000; annualIncome <= 120_000; annualIncome += 700) for (const spare of [0.02, 0.3, 0.49]) for (const dues of [0, 210]) {
      const limit = annualIncome / 24
      const { title, detail } = told(buyer({ annualIncome, debtLimitPercent: 50, monthlyDebts: Math.floor((limit - spare) * 100) / 100 - dues, hoaPerMonth: dues }))
      const [allowed, taken] = detail.match(/\$[\d,]+/g)!.map((amount) => parseMoney(amount)!)
      expect(title).toMatch(/already use up the limit$/)
      expect(allowed, detail).toBe(taken)
      if (Math.round(limit) > taken) cents++
    }
    expect(cents).toBeGreaterThan(100)
    // The same for a USDA loan's limit for housing alone: 29% of $10,250 is $247.71 a month.
    expect(told(buyer({ program: 'usda', usdaArea: true, annualIncome: 10_250, monthlyDebts: 0, hoaPerMonth: 247.3 })).detail).toMatch(/which is \$247 a month, and HOA dues alone take \$247\./)
  })

  it('says what any loan would give someone who asked for one kind', () => {
    const { price } = evaluate(buyer({ creditScore: 680 }), PLACE, RATES).best!
    for (const program of ['usda', 'va', 'jumbo'] as const) expect(told(buyer({ creditScore: 680, program })).detail).toContain(`With any loan type allowed, the answer is $${price.toLocaleString('en-US')}, with an FHA loan.`)
    expect(told(buyer({ cash: 0 })).detail).not.toMatch(/any loan type/)
  })

  it('adds what the loan behind another answer depends on', () => {
    // "With the best down payment, the answer is $238,032." That is an FHA loan, and in many buildings nobody gets one.
    const why = (change: Partial<Scenario>) => {
      const s = buyer({ annualIncome: 90_000, monthlyDebts: 0, cash: 30_000, homeType: 'condo', hoaPerMonth: 250, down: { kind: 'percent', value: 3 }, ...change })
      const { detail, cautions } = explain(s, REAL.travis, RATES, evaluate(s, REAL.travis, RATES))
      return [[...detail.matchAll(/With (the best down payment|any loan type allowed), the answer is \$[\d,]+, (?:with an? (.+?) loan|paid in cash)\./g)].map(([, how, loan]) => [how, loan ?? 'cash']), cautions]
    }
    const FHA = 'FHA only lends on condos in a building HUD has approved, or with approval for the single unit.'
    expect(why({})).toEqual([[['the best down payment', 'FHA']], [FHA]])
    expect(why({ homeType: 'house' })).toEqual([[['the best down payment', 'FHA']], []])
    // The same where the kind of loan they asked for is in the way.
    expect(why({ program: 'usda', down: { kind: 'best' } })).toEqual([[['any loan type allowed', 'FHA']], [FHA]])
    // A purchase without a loan, and nothing that would do.
    expect(why({ annualIncome: 15_000, cash: 400_000, program: 'fha' })).toEqual([[['the best down payment', 'cash']], []])
    expect(why({ cash: 0 })).toEqual([[], []])
    // USDA's income limit goes by the household.
    const rural = why({ annualIncome: 150_000, cash: 20_000, homeType: 'house', usdaArea: true, program: 'usda', down: { kind: 'dollars', value: 60_000 } })
    expect(rural).toEqual([[['the best down payment', 'USDA']], [expect.stringMatching(/USDA's income limit is .+ A smaller household can't get the USDA loan here\.$/)]])
  })

  it('blames what is really short, and says what a first home would take, for any buyer anywhere', () => {
    const seen = {
      'Not enough cash yet': 0, 'Not enough income yet': 0, 'Not enough income or cash yet': 0, 'That down payment is too large': 0, 'That down payment is too small': 0,
      income: 0, cash: 0, allOfIt: 0, debts: 0, open: 0, outright: 0, small: 0, large: 0, housing: 0, country: 0, limit: 0, never: 0,
    }
    fc.assert(fc.property(scenarioArb, placeArb, fc.constantFrom('income', 'cash', 'debts', 'both', 'down', 'usda', 'country'), between(0, 1), (base, place, short, share) => {
      const s: Scenario = {
        ...base,
        ...(short === 'income' || short === 'both' ? { annualIncome: base.annualIncome * share * 0.1 } : {}),
        ...(short === 'cash' || short === 'both' ? { cash: 9_000 * share } : {}),
        ...(short === 'debts' ? { monthlyDebts: (base.annualIncome / 12) * (0.25 + share * 0.6) } : {}),
        // A pile of savings, most of it set as the down payment, and an income too small for a home that takes so much.
        ...(short === 'down' ? { annualIncome: 10_000 + share * 30_000, monthlyDebts: 0, cash: base.cash + 300_000, down: { kind: 'dollars', value: Math.round((base.cash + 300_000) * 0.85) } } : {}),
        // Next to nothing down, which only a USDA loan takes, and too little of one thing for that.
        ...(short === 'country' ? {
          program: 'best', usdaArea: true, va: 'none', termYears: 30, cash: 60_000, down: { kind: 'percent', value: base.creditScore % 3 },
          ...[
            { annualIncome: 2_000 + share * 16_000, monthlyDebts: 0 }, { annualIncome: 40_000 + share * 120_000, cash: 9_000 * share },
            { annualIncome: 40_000 + share * 120_000, monthlyDebts: (40_000 + share * 120_000) * (0.35 + share * 0.2) / 12, debtLimitPercent: 50 },
          ][Math.floor(base.annualIncome) % 3],
        } : {}),
        ...(short === 'usda' ? {
          program: 'usda', usdaArea: true, termYears: 30, annualIncome: 2_000 + share * 16_000, monthlyDebts: 0, hoaPerMonth: base.hoaPerMonth / 5,
          // Now and then more down than any home it can carry.
          ...(base.creditScore % 5 ? {} : { down: { kind: 'dollars', value: 20_000_000 } }),
        } : {}),
      }
      fc.pre(evaluate(s, place, RATES).best === null)
      const { title, detail, income, cash, allOfIt, debts } = told(s, place)
      expect(`${title} ${detail}`).not.toMatch(/NaN|Infinity|undefined|null/)

      const works = (change: Partial<Scenario>) => evaluate({ ...s, ...change }, place, RATES).best !== null
      // A USDA loan is closed to anyone who earns more than its ceiling, so for that one the ceiling is all the income there is.
      const rural = s.usdaArea && s.termYears === 30 && s.annualIncome <= 162_100
      const rich = (change: Partial<Scenario>) => works({ ...change, annualIncome: 90_000_000 }) || (rural && works({ ...change, annualIncome: 162_100 }))
      const [moreIncome, moreCash] = [rich({}), works({ cash: 900_000_000 })]
      // Too small for every loan, whatever someone earns, has or owes. And if it isn't, that is not the reason.
      // A jumbo loan with 99.99% down is for a home of some billions.
      const carried = rich({ cash: 900_000_000, monthlyDebts: 0 }) || works({ cash: 9e12, annualIncome: 9e12, monthlyDebts: 0 })
      // A USDA loan takes any down payment, but the income it allows doesn't carry any home.
      const takesIt = carried || (rural && (s.program === 'best' || s.program === 'usda'))
      if (!/aren’t an option|this credit score/.test(title)) expect(title === 'That down payment is too small', title).toBe(!takesIt)
      if (!carried && takesIt) seen.never++
      // Either one alone can only help someone with next to nothing of both, who is cents away from a $1 home.
      if (moreIncome && moreCash) {
        expect(s.annualIncome + s.cash).toBeLessThan(100)
        return
      }
      if (title === 'Not enough cash yet') expect([moreIncome, moreCash]).toEqual([false, true])
      if (title === 'Not enough income yet') expect([moreIncome, moreCash]).toEqual([carried, false])
      if (title === 'Not enough income or cash yet') expect([moreIncome, moreCash]).toEqual([false, false])
      // Less than half a dollar a month is nothing left. A home below a tax exemption can cost less than that, with its insurance set to $0.
      if (/use up the limit|No income/.test(title) && moreCash) expect(evaluate({ ...s, cash: 900_000_000 }, place, RATES).best!.position!.monthly.total).toBeLessThan(0.5)
      // Another down payment is only named where one works, and always where one does.
      // Someone who puts 100% down doesn't ask for a loan.
      const outrightly = s.down.kind === 'percent' && s.down.value === 100
      const freely = outrightly ? null : evaluate({ ...s, down: { kind: 'best' } }, place, RATES).best
      const named = /With the best down payment, the answer is (\$[\d,]+), (?:with an? (.+?) loan|paid in cash)\./.exec(detail)
      expect(named && parseMoney(named[1])).toBe(s.down.kind === 'best' ? null : freely?.price ?? null)
      if (named) expect(named[2]?.toLowerCase()).toBe(freely!.position!.loan ? freely!.program : undefined)
      if (named) seen.open++
      if (title === 'That down payment is too large') expect([moreIncome, moreCash, named !== null || !carried, s.down.kind === 'dollars' && s.down.value > 0]).toEqual([carried, false, true, true])
      // Someone who set a down payment in dollars only hears about "even a small home" if no down payment would do, whatever they had saved.
      if (/even a small home/.test(detail) && s.down.kind === 'dollars' && s.down.value) expect(works({ cash: 900_000_000, down: { kind: 'best' } })).toBe(false)
      // What it says is left is what there is, and the taxes and insurance of the home it means really take more.
      const left = /(small home|and its taxes and insurance) take more than the (\$[\d,]+) a month (USDA)?/.exec(detail)
      if (left) {
        const from = left[1] === 'small home' ? 1 : s.down.kind === 'dollars' ? s.down.value : NaN
        const monthly = s.annualIncome / 12
        const upTo = (part: number) => monthly * Math.min(part, s.debtLimitPercent / 100) - s.monthlyDebts
        const lets = {
          conventional: s.creditScore >= 600 ? upTo(0.5) : NaN, fha: s.creditScore >= 500 ? upTo(0.5) : NaN, va: s.va === 'none' ? NaN : upTo(0.5),
          usda: s.usdaArea && s.termYears === 30 ? Math.min(monthly * 0.29, upTo(0.41)) : NaN, jumbo: s.creditScore >= 700 ? upTo(0.43) : NaN,
        }
        // Only loans that take the down payment they set.
        const takes = (id: string) => s.down.kind === 'best' || (id === 'usda' && !carried) || works({ program: id as Scenario['program'], annualIncome: id === 'usda' ? 162_100 : 90_000_000, cash: 900_000_000, monthlyDebts: 0 })
        const open = Object.entries(lets).filter(([id, most]) => (s.program === 'best' || s.program === id) && !Number.isNaN(most) && takes(id)).map(([, most]) => most)
        const room = Math.max(...open) - s.hoaPerMonth
        expect(Math.abs(parseMoney(left[2])! - room)).toBeLessThan(0.51)
        expect((yearlyTax(place, s, from) + yearlyInsurance(place, s, from)) / 12).toBeGreaterThan(room - 0.01)
        seen[left[3] ? 'housing' : left[1] === 'small home' ? 'small' : 'large']++
      }
      // "41% of income is $3,758 a month, and debts take $4,000": no loan that takes this down payment allows more.
      const limit = /^([\d.]+)% of income is (\$[\d,]+) a month, and .+? take (\$[\d,]+)\. Nothing is left/.exec(detail)
      if (limit && short === 'country') {
        seen.limit++
        const most = Math.min(41, s.debtLimitPercent)
        expect(Number(limit[1])).toBe(most)
        expect(s.monthlyDebts + s.hoaPerMonth).toBeGreaterThan((s.annualIncome / 12) * (most / 100) - 0.5)
      }
      if (short === 'country') seen.country++
      const outright = /Paying cash works up to (\$[\d,]+)\./.exec(detail)
      if (outright) { seen.outright++; expect(parseMoney(outright[1])).toBe(evaluate({ ...s, program: 'cash', down: { kind: 'best' } }, place, RATES).best!.price) }
      if (title in seen) seen[title as keyof typeof seen]++

      // Each amount buys the $100,000 home, give or take the half cent every rule is judged to, and a dollar less doesn't with
      // whole dollars down. Some buyers could do with that dollar less, and cents in their down payment.
      const reaches = (change: Partial<Scenario>, ease = 0) => {
        const next = { ...s, ...change }
        return (evaluate({ ...next, cash: next.cash + ease, hoaPerMonth: next.hoaPerMonth - ease }, place, RATES).best?.price ?? 0) >= 100_000
      }
      const tight = (change: Partial<Scenario>) =>
        !reaches(change) || !Number.isInteger(evaluateHome({ ...s, ...change }, place, RATES, 100_000).best!.position!.down)
      if (income !== null) { seen.income++; expect([reaches({ annualIncome: income }, 0.02), tight({ annualIncome: income - 1 }), reaches({ annualIncome: income - 2 })]).toEqual([true, true, false]) }
      if (cash !== null) { seen.cash++; expect([reaches({ cash }, 0.02), tight({ cash: cash - 1 }), reaches({ cash: cash - 2 })]).toEqual([true, true, false]) }
      if (allOfIt !== null) {
        seen.allOfIt++
        const buys = (cash: number) => (evaluate({ ...s, program: 'cash', down: { kind: 'best' }, cash }, place, RATES).best?.price ?? 0) >= 100_000
        expect([buys(allOfIt + 0.02), buys(allOfIt - 1)]).toEqual([true, false])
        // Only where no savings get a loan for that home.
        expect(reaches({ cash: 900_000_000 })).toBe(false)
      }
      if (debts !== null) { seen.debts++; expect(reaches({ monthlyDebts: debts }, 0.02)).toBe(true); expect(reaches({ monthlyDebts: debts + 1 })).toBe(false) }
    }), runs(900))
    for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(5)
  })
})
