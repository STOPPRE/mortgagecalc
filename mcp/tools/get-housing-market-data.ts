import * as z from 'zod'
import savedRates from '@/data/rates.json'
import countyData from '@/data/places/counties.json'
import { annualInsurance, annualTax, areaNotes, aSum, inWords, INSURANCE_INDEX, placeName, placeOf, rateYearsBefore, RULES, typicalValue, type Area } from '@/engine'
import { getMarket } from '@/server/market'
import { findArea, round } from '../context'
import { place } from '../inputs'
import { money, percent, usd } from '../outputs'
import { calculator } from '../tool'

const source = { source: z.string(), source_url: z.string() }
const { about } = countyData
const TAX_SOURCES = about.sources.tax as Record<string, string>
const OFFICIAL_RATES = about.sources.official as Record<string, string>
const SURVEY = 'https://www.census.gov/programs-surveys/acs'

/** Where a place's tax rate comes from: mostly the survey. Where it can't tell what a new buyer pays, official rates, or our own rough estimate if none of them fits. */
function taxSource({ state, taxBasis }: Area) {
  const records = TAX_SOURCES[state ?? '']
  if (records && taxBasis === 'reset') return { source: 'State tax records for new buyers; US Census Bureau survey for current owners', source_url: records }
  if (records && taxBasis === 'official') return { source: OFFICIAL_RATES[state ?? ''], source_url: records }
  if (taxBasis === 'rough') return { source: 'Our own rough estimate from the US Census Bureau American Community Survey', source_url: SURVEY }
  return { source: `Our own calculation from the US Census Bureau American Community Survey${state === 'ND' ? ', less the state credit for a primary residence' : ''}`, source_url: SURVEY }
}

export const getHousingMarketData = calculator({
  name: 'get_housing_market_data',
  title: 'Look up mortgage rates and local housing costs',
  description: 'Returns this week\'s average US mortgage rates and, for a city, county, ZIP code or state, the typical home value, property tax, homeowners insurance, HOA dues and loan limits. '
    + 'Every figure comes with its source and date. '
    + 'Use it for questions about the figures themselves, such as "what are mortgage rates now" or "how high is property tax in Travis County". The calculators already use these numbers, so there is no need to call this first.',
  input: z.strictObject({ location: place.location.describe('"Austin, TX", "Travis County, TX", "78704" or "Texas". Default: the whole US') }),
  output: z.object({
    mortgage_rates: z.object({
      week_of: z.string(), term_30_years_percent: percent, term_20_years_percent: percent, term_15_years_percent: percent, term_10_years_percent: percent,
      one_year_ago_30_years_percent: z.number().describe('Average for that month').nullable(), five_years_ago_30_years_percent: z.number().describe('Average for that month').nullable(), is_current: z.boolean().describe('False if no newer figures could be loaded'), ...source,
    }).describe('Averages for well-qualified borrowers with a conventional loan. Published weekly, not live quotes'),
    location: z.object({ name: z.string(), county: z.string().describe('County name').nullable(), state: z.string().describe('Two-letter code').nullable(), county_fips: z.string().describe('Five-digit Census code').nullable(),
      typical_home_value_usd: z.number().describe('Value of the middle owner-occupied home').nullable(),
      typical_home_value_is_for: z.string().describe('The county the value belongs to').nullable().describe('null = this place itself. Otherwise it has no reliable figure of its own'),
      typical_home_value_is_a_minimum: z.boolean().describe('True where the middle home costs more than this: the survey stops counting at $2,000,000'),
    }),
    property_tax: z.object({
      new_buyer_percent: z.number().describe('Yearly, as a percent of the price of a typical home'),
      new_buyer_annual_usd: z.number().describe('Yearly bill on a typical home'),
      rate_is_for: z.string().describe('The county or town the rate belongs to').nullable().describe('null = this place itself. Otherwise it has no reliable rate of its own'),
      rate_is_a_minimum: z.boolean().describe('True where the rate is only the lowest that fits the Census survey, which counts bills up to $10,000 a year. Where rate_is_for is null, new_buyer_annual_usd and current_owner_percent are minimums too. Where it names a county, the rate here can be lower'),
      rate_range_percent: z.object({ lowest: percent, highest: percent }).nullable().describe('Set for a town in Maryland or Michigan where homes pay different rates'),
      current_owner_percent: z.number().describe('What the typical owner pays now'),
      current_owner_percent_is_for: z.string().describe('The county it belongs to').nullable().describe('null = this place itself'), survey_years: z.string(), ...source,
    }),
    home_insurance: z.object({
      house_annual_usd: usd, townhouse_annual_usd: usd, condo_annual_usd: usd, for_home_worth_usd: usd, price_level: z.string().describe('Month the estimate is adjusted to'), ...source,
    }).describe('Estimates. Quotes for one address commonly run from about 0.6 to 1.2 times these'),
    hoa_monthly_median_usd: z.number().describe('Median among owners who pay dues').nullable().describe('null where too few homes were surveyed'),
    loan_limits: z.object({ year: z.number(), conforming_usd: usd, fha_usd: usd, ...source }).describe('For a one-unit home'),
    notes: z.array(z.string()),
  }),
  live: true,
  async run({ location }) {
    const area = findArea(location)
    const market = await getMarket()
    const local = placeOf(area, market.insuranceIndex)
    const typical = typicalValue(area)
    const worth = Math.round(typical ?? area.premiumValue * area.valueIndex)
    const yearsAgo = (n: number) => rateYearsBefore(savedRates.history, market.weekOf, n)
    const rate = (t: 10 | 15 | 20 | 30) => round(market.byTerm[t] * 100, 3)
    const tax = annualTax(local, worth)
    const insurance = (type: 'house' | 'townhouse' | 'condo') => Math.round(annualInsurance(local, worth, type))
    const data = {
      mortgage_rates: {
        week_of: market.weekOf, term_30_years_percent: rate(30), term_20_years_percent: rate(20), term_15_years_percent: rate(15), term_10_years_percent: rate(10),
        one_year_ago_30_years_percent: yearsAgo(1), five_years_ago_30_years_percent: yearsAgo(5),
        is_current: !market.stale, source: market.source, source_url: market.sourceUrl,
      },
      location: { name: area.label, county: area.county ?? (area.fips ? area.label.replace(/, ..$/, '') : null), state: area.state, county_fips: area.fips,
        typical_home_value_usd: typical === null ? null : worth, typical_home_value_is_for: area.valueFrom ?? null, typical_home_value_is_a_minimum: area.valueOver === true,
      },
      property_tax: {
        new_buyer_percent: round((tax / worth) * 100, 3), new_buyer_annual_usd: Math.round(tax), rate_is_for: area.taxFrom ?? null,
        rate_is_a_minimum: area.taxOver === true, rate_range_percent: area.taxRange ? { lowest: round(area.taxRange[0], 3), highest: round(area.taxRange[1], 3) } : null,
        current_owner_percent: round(area.ownerTaxPercent, 3), current_owner_percent_is_for: area.ownerTaxFrom ?? null, survey_years: about.vintage.survey, ...taxSource(area),
      },
      home_insurance: {
        house_annual_usd: insurance('house'), townhouse_annual_usd: insurance('townhouse'), condo_annual_usd: insurance('condo'), for_home_worth_usd: worth,
        price_level: market.insuranceIndexFrom.month, source_url: SURVEY,
        source: `Our own estimate from US Census Bureau survey premiums, moved to that month with the Bureau of Labor Statistics price index for homeowners insurance, retrieved ${market.insuranceIndexFrom.retrieved}. ${INSURANCE_INDEX.notice}`,
      },
      hoa_monthly_median_usd: area.dues,
      loan_limits: { year: RULES.loanLimits.year, conforming_usd: area.conforming, fha_usd: area.fha, source: `${RULES.loanLimits.source}. ${RULES.loanLimits.notice}`, source_url: RULES.loanLimits.sourceUrl },
      notes: areaNotes(area).filter((n) => n.topic !== 'place' || location !== undefined).map((n) => n.text),
    }
    const r = data.mortgage_rates
    const past = [[r.one_year_ago_30_years_percent, 'a year ago'], [r.five_years_ago_30_years_percent, 'five years ago']].filter(([n]) => n !== null).map(([n, when]) => `${n}% ${when}`)
    const text = [
      `Average mortgage rates, week of ${r.week_of} (${r.source}): 30-year ${r.term_30_years_percent}%, 20-year ${r.term_20_years_percent}%, 15-year ${r.term_15_years_percent}%, 10-year ${r.term_10_years_percent}%.${past.length ? ` The 30-year average was ${past.join(' and ')}.` : ''}`,
      typical === null ? `No home value is published for ${placeName(area)}. Costs below are for ${aSum(money(worth))} home.`
        : `Typical home value in ${inWords(area.valueFrom ?? area.label)}: ${area.valueOver ? 'more than ' : ''}${money(worth)}.${area.valueFrom ? ` There is no reliable figure for ${placeName(area)} alone.` : ''}`,
      `Property tax for a new buyer${area.taxFrom ? ` in ${inWords(area.taxFrom)}` : ''}: ${area.taxOver ? 'at least ' : ''}${data.property_tax.new_buyer_percent}% a year (${money(tax)} at that value). The typical current owner${area.ownerTaxFrom ? ` in ${inWords(area.ownerTaxFrom)}` : ''} pays ${area.taxOver ? 'at least ' : ''}${data.property_tax.current_owner_percent}%.`,
      `Home insurance per year: house ${money(data.home_insurance.house_annual_usd)}, townhouse ${money(data.home_insurance.townhouse_annual_usd)}, condo ${money(data.home_insurance.condo_annual_usd)}.`,
      data.hoa_monthly_median_usd === null ? '' : `HOA or condo dues, where owners pay them: median ${money(data.hoa_monthly_median_usd)} a month.`,
      `${data.loan_limits.year} loan limits: conforming ${money(area.conforming)}, FHA ${money(area.fha)}.`,
      ...data.notes.map((n) => `Note: ${n}`),
      `Sources: CFPB, US Census Bureau, Bureau of Labor Statistics (retrieved ${market.insuranceIndexFrom.retrieved}), FHFA, HUD, and state and local tax agencies. Local costs are estimates, not quotes. ${INSURANCE_INDEX.notice} ${RULES.loanLimits.notice}`,
    ]
    return { text, data }
  },
})
