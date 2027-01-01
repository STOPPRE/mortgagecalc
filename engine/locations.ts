import { closingNotes, closingOf, type TaxedPlace } from './closing-taxes'
import { inWords, listed, usd } from './format'
import { annualTax, type Layer, type Place } from './place'
import insuranceIndex from '../data/insurance-index.json'
import { RULES } from './rules'

/** How a location's property tax figure was made. */
export type TaxBasis =
  /** Median tax over median value, from the Census survey. */
  | 'survey'
  /** Total tax over total value: used where so many owners pay nothing that the median misleads. */
  | 'overall'
  /** Nearly nobody here gets a property tax bill. */
  | 'untaxed'
  /** The state re-taxes a home at its sale price, so official rates replace the survey for buyers. */
  | 'reset'
  /** Bills run past the survey's top bracket, so this comes from official rates: worked out from the state's by town, or the city's own. */
  | 'official'
  /** The same, but no official rate fits: our own rough estimate from the survey. */
  | 'rough'
  /** No local figure at all: the state's. */
  | 'state'

/** What /api/places sends the browser: one row of data/places, plus what a city or ZIP code adds. */
export interface Area extends TaxedPlace {
  /** Readable and stable, for links: "austin-tx", "78704", "travis-county-tx", "tx", "us". */
  id: string
  label: string
  /** County name, when the label is a city or ZIP code. */
  county: string | null
  medianValue: number | null
  /** The county `medianValue` is borrowed from, when a city or ZIP code has no reliable figure of its own. */
  valueFrom?: string
  /** The survey stops counting at $2,000,000: the middle home here costs more than `medianValue`. */
  valueOver?: true
  /** Moves the survey's home values to today's level. */
  valueIndex: number
  /** Percent of home value that the typical current owner pays. */
  ownerTaxPercent: number
  /** The county `ownerTaxPercent` is borrowed from, when a city or ZIP code has no rate of its own. */
  ownerTaxFrom?: string
  taxBasis: TaxBasis
  /** Whose rate `tax` is, when not the place's own: its county's, or for some ZIP codes in Maryland and Michigan the city's. */
  taxFrom?: string
  /** The survey stops counting at $10,000 a year: `tax` is the lowest rate that fits the bills here, or in `taxFrom`. */
  taxOver?: true
  /** The lowest and highest percent in a town where homes pay different rates. Maryland and Michigan only. */
  taxRange?: [lowest: number, highest: number]
  /** What a new buyer pays: [percent, exempt dollars], added together. */
  tax: [percent: number, exempt: number][]
  /** The same for a buyer who already lived in Florida at the end of 2026. Florida only. */
  residentTax?: [percent: number, exempt: number][]
  /** County insurance level: dollars a year on a home worth `premiumValue`, in 2025. */
  premium: number
  premiumValue: number
  conforming: number
  fha: number
  /** Median monthly HOA or condo fee, among owners who pay one. null where too few homes were surveyed. */
  dues: number | null
  /** Owner-occupied homes in each Census value bracket (see homes.ts). */
  values: number[]
  /** Other counties a home in this city or ZIP code may be in. */
  others: { id: string; label: string }[]
}

/** The producer price index for home insurance, now and when the county premiums were surveyed. */
export const INSURANCE_INDEX = insuranceIndex

export function placeOf(area: Area, index: number = INSURANCE_INDEX.latest.value): Place {
  const { loanLimits } = RULES
  const layers = (rows: [number, number][]): Layer[] => rows.map(([percent, exempt]) => ({ rate: percent / 100, exempt }))
  const highBaseline = area.state === 'AK' || area.state === 'HI'
  return {
    id: area.id, name: area.label, state: area.state,
    tax: layers(area.tax), ...(area.residentTax ? { residentTax: layers(area.residentTax) } : {}),
    ownerTaxRate: area.ownerTaxPercent / 100,
    insurance: { premium: (area.premium * index) / INSURANCE_INDEX.base.value, value: area.premiumValue },
    limits: { baseline: highBaseline ? loanLimits.baselineAlaskaHawaii : loanLimits.baseline, conforming: area.conforming, fha: area.fha },
    closing: closingOf(area),
  }
}

export interface AreaNote {
  topic: 'tax' | 'insurance' | 'closing' | 'place'
  text: string
}

/** What the state's own rules add to a new buyer's bill, in plain words. */
const RESET: Record<string, string> = {
  CA: 'California taxes a home at its sale price when it changes hands. Special charges such as Mello-Roos are extra.',
  FL: 'Florida resets a home to its market value the year after it sells.',
  MI: 'Michigan removes its cap on taxable value when a home sells. An administration fee of up to 1% and some special assessments are extra.',
  OK: 'Oklahoma resets a home to its market value when it sells. This includes the $1,000 homestead exemption.',
  NM: 'New Mexico resets a home to its market value when it sells.',
  AR: 'Arkansas resets a home to its market value when it sells. This includes the homestead credit.',
  MD: 'Maryland phases a higher assessment in over three years; this is the full bill.',
}
/** Where long-time owners' bills are held down enough that the survey can read low for a new buyer. */
const READS_LOW = ['AL', 'DC', 'MS', 'KY', 'LA', 'AK', 'GA', 'AZ', 'SC']
/** The parts of Maryland without a single town: Baltimore County, Howard County and the city of Baltimore. */
const NO_TOWNS = ['24005', '24027', '24510']

const COSTLY_COAST = ['12131', '12021', '12087', '12037', '12099', '12086', '12011', '12085']
const TEXAS_WIND = ['48007', '48039', '48057', '48061', '48071', '48167', '48201', '48245', '48261', '48273', '48321', '48355', '48391', '48409', '48489']

const percent = (n: number) => `${n.toFixed(2)}%`

export const placeName = (area: Area) => inWords(area.label)

/** Today's middle home value there. */
export const typicalValue = (area: Area) => (area.medianValue === null ? null : area.valueOver ? area.medianValue : area.medianValue * area.valueIndex)
const typicalPrice = (area: Area) => typicalValue(area) ?? area.premiumValue * area.valueIndex

/** What current owners pay, and that a buyer pays more, where that is so. */
function owners(area: Area, resident: boolean): string {
  const buyers = (100 * annualTax(placeOf(area), typicalPrice(area), resident)) / typicalPrice(area)
  const more = percent(buyers) !== percent(area.ownerTaxPercent) && buyers > area.ownerTaxPercent
  return `The typical current owner ${area.ownerTaxFrom ? `in ${inWords(area.ownerTaxFrom)}` : 'here'} pays ${percent(area.ownerTaxPercent)} of value${more ? ', but a new buyer pays more' : ''}.`
}

/** Why a rate with `taxOver` is only the lowest that fits. The bill is the survey's: where home values have come down since, this rate makes less than $10,000 today. */
export const leastTax = ({ label, tax, taxFrom }: Area) =>
  `In the Census survey, the typical property tax bill in ${taxFrom ?? `${label},`} was over $10,000 a year. That is as far as the survey counts, so the typical rate is at least ${percent(tax[0][0])}.`

/** Whose tax rate this is, when it is not the place's own, and what may be missing from it. */
function whoseTax({ label, county, fips, state, taxFrom, taxOver, taxRange }: Area): string {
  const here = label.split(',')[0]
  const range = taxRange ? ` Homes in ${taxFrom ?? here} pay from ${percent(taxRange[0])} to ${percent(taxRange[1])}, depending on the ${state === 'MD' ? 'county' : 'school district'}.` : ''
  if (taxFrom && taxFrom !== county) return `This is the tax rate in ${taxFrom}, where nearly all of ${here} is.${range}`
  if ((state === 'MD' || state === 'MI') && (taxFrom || !county) && !NO_TOWNS.includes(fips ?? '')) {
    const missing = 'up to about twice this, so enter the home’s own tax.'
    return state === 'MD' ? `This is ${taxFrom ? `${taxFrom}’s` : fips ? 'the county’s' : 'the average county'} rate for homes outside any town or city. Inside one, its own tax comes on top and the bill can be ${missing}`
      : `This is the average for ${taxFrom ?? (fips ? here : 'the state')}. Each city and township sets its own rate, and in some the bill is ${missing}`
  }
  return taxFrom ? `${taxOver ? '' : `This is the average tax rate in ${taxFrom}. `}The rate in ${here} may differ.` : range.trim()
}

/** Florida's exemption depends on where the buyer lived when 2026 ended: CS/HJR 1F, approved by voters in November 2026. */
function homestead(area: Area, resident: boolean): string {
  const place = placeOf(area)
  const typical = typicalPrice(area)
  const gap = usd(annualTax(place, typical) - annualTax(place, typical, true))
  return resident
    ? `This assumes the $250,000 homestead exemption that people who lived in Florida by December 31, 2026 get from 2028. For anyone else it is $50,000, which adds about ${gap} a year on a typical home here.`
    : `This assumes the $50,000 homestead exemption for someone who moves to Florida after 2026. People who lived there by December 31, 2026 get $250,000 from 2028, which saves about ${gap} a year on a typical home here.`
}

/** What to know before trusting the estimates for this location. `resident`: the buyer lived in Florida by the end of 2026. */
export function areaNotes(area: Area, resident = false): AreaNote[] {
  const notes: AreaNote[] = []
  const say = (topic: AreaNote['topic'], text: string) => notes.push({ topic, text })
  const st = area.state ?? ''

  if (area.fips === null) say('place', `These are averages for ${area.state ? 'the whole state' : 'the whole country'}. Pick a county, city or ZIP code for local costs.`)
  if (area.others.length) {
    const here = /^\d/.test(area.label) ? 'This ZIP code' : area.label.split(',')[0]
    say('place', `${here} also reaches into ${listed(area.others.map((o) => o.label))}. Check which county the home is in, because taxes, insurance and loan limits can differ.`)
  }

  if (area.residentTax) say('tax', homestead(area, resident))
  if (area.taxBasis === 'reset') say('tax', `${RESET[st]} ${owners(area, resident)}`)
  else if (area.taxBasis === 'untaxed') say('tax', 'Most owners here pay little or no property tax. Check the actual bill for the home.')
  else if (area.taxBasis === 'overall') say('tax', 'Many owners here pay no property tax, so this is an average over all homes. A new buyer may pay more.')
  else if (area.taxBasis === 'official') say('tax', 'Taken from official tax rates, because bills here run past what the Census survey can record.')
  else if (area.taxBasis === 'rough') say('tax', 'A rough figure. Rates here differ a lot from one home to the next, so check the actual bill for the home.')
  else if (area.taxBasis === 'state') say('tax', `There is no local figure for ${area.taxFrom ?? 'this county'}, so this is the state average.`)
  else if (READS_LOW.includes(st)) say('tax', 'Long-time owners here often pay less than a new buyer would, so this may read low.')
  else if (st === 'ND') say('tax', 'Includes the $1,600 primary residence credit, which you apply for every year by April 1.')
  else if (st === 'TX') say('tax', 'Texas raised its school-tax homestead exemption to $140,000 after most of this survey, so this may read a little high.')

  const whose = whoseTax(area)
  if (area.taxOver) say('tax', `${leastTax(area)} ${whose}`.trim())
  else if (whose && area.taxBasis !== 'state') say('tax', whose)

  if (COSTLY_COAST.includes(area.fips ?? '')) say('insurance', 'Real premiums on this coast often run 15% to 40% above this estimate. Get a quote early.')
  if (TEXAS_WIND.includes(area.fips ?? '')) say('insurance', 'Homes near the Texas coast often need a separate windstorm policy, which this does not include.')
  for (const text of closingNotes(area, typicalPrice(area))) say('closing', text)
  return notes
}
