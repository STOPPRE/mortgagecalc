import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { groupDigits, otherMarks, parseMoney, parsePercent, tidyLate, tidyMoney } from '@/engine/parse'
import './helpers/specs'

describe('reading money', () => {
  it.each([
    ['120000', 120_000], ['120,000', 120_000], ['$120,000.50', 120_000.5], ['120k', 120_000], ['$1.2M', 1_200_000],
    [' 95000 ', 95_000], ['.5', 0.5], ['0', 0], ['7.', 7], ['$ 40 k', 40_000],
    ['60 000', 60_000], ['$1 250 000.50', 1_250_000.5], ['$1,250 000', 1_250_000], ['60\u202f000', 60_000], ['60.00', 60], ['1.234M', 1_234_000],
  ])('reads %j', (text, value) => expect(parseMoney(text)).toBeCloseTo(value, 6))
  it.each(['', ' ', '-500', '12.5.3', '1.234.567', '12,5', '1,20,000', '1e6', 'abc', '$', '.', '120kk', 'NaN', 'Infinity', '12 34', '1 2500'])(
    'rejects %j instead of guessing', (text) => expect(parseMoney(text)).toBeNull())
  // Sixty thousand to much of the world, and sixty dollars to the rest.
  it.each(['60.000', '$60.000', '1.250', '425.000', '1.234.56', '60 00'])('takes %j for neither of the two things it could be', (text) => expect(parseMoney(text)).toBeNull())
  it('takes two cells of a table for two numbers', () => {
    for (const text of ['123\t567', '$110,000\t500', '1 250\t000']) expect(parseMoney(text), JSON.stringify(text)).toBeNull()
  })
  it('gives whole cents, so that nobody’s address says 4030.0000000000005', () => {
    expect(parseMoney('4.03k')).toBe(4_030)
    expect(parseMoney('2.01M')).toBe(2_010_000)
    expect(parseMoney('1234.567')).toBe(1_234.57)
  })
  it('round-trips anything it formats', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 2_000_000_000 }), fc.integer({ min: 0, max: 99 }), (n, c) => {
      const text = `${n}.${String(c).padStart(2, '0')}`
      expect(parseMoney(groupDigits(text))).toBeCloseTo(n + c / 100, 6)
    }), { numRuns: 2_000 })
  })
  it('never puts commas in the decimals', () => {
    expect(groupDigits('1234.5678')).toBe('1,234.5678')
    expect(groupDigits('1234567')).toBe('1,234,567')
    expect(groupDigits('0012')).toBe('12')
    expect(groupDigits('$1,2x3 4')).toBe('1,234')
  })
})

/** Types one character after another at the end of a dollar box, the way a person does. */
const typed = (text: string, start = '') => [...text].reduce((was, key) => tidyMoney(was + key, was), start)

describe('a dollar box while someone types', () => {
  it.each([
    ['1250', '$1,250'], ['95,000', '$95,000'], ['1,250,000', '$1,250,000'], ['$1,250.50', '$1,250.50'], ['120k', '$120k'], ['60 000', '$60,000'], ['0095', '$95'],
    // The box puts a comma in "1 250", and then refused the "$1,250 000" that came of it.
    ['1 250 000', '$1,250,000'], ['$1 250 000.5', '$1,250,000.5'],
  ])('turns %j into %j', (text, shown) => expect(typed(text)).toBe(shown))
  it.each([
    ['12,5', '$12,5'], ['1250,50', '$1,250,50'], ['1,20,000', '$1,20,000'], ['1.200.000', '$1.200.000'], ['1,2M', '$1,2M'], ['12O000', '$12O000'], ['1e6', '$1e6'],
    ['-500', '-500'], ['12 34', '$12 34'], ['100-120k', '$100-120k'],
  ])('leaves %j as it is, because it isn’t clearly one amount', (text, shown) => {
    expect(typed(text)).toBe(shown)
    expect(parseMoney(typed(text))).toBeNull()
  })
  it('moves its own commas as digits come and go', () => {
    expect(tidyMoney('$1,2509', '$1,250')).toBe('$12,509')
    expect(tidyMoney('$19,250', '$1,250')).toBe('$19,250')
    expect(tidyMoney('$1,50', '$1,250')).toBe('$150')
    expect(tidyMoney('$,250', '$1,250')).toBe('$250')
    expect(tidyMoney('$1250', '$1,250')).toBe('$1,250')
  })
  it('takes a pasted text as a whole', () => {
    expect(tidyMoney('$110,5', '')).toBe('$110,5')
    expect(tidyMoney('110,500', '')).toBe('$110,500')
  })
  it('lets no letters in on their own, and empties', () => {
    expect(typed('abc')).toBe('')
    expect(tidyMoney('$', '$1')).toBe('')
    expect(tidyMoney('', '$1')).toBe('')
  })
  it('never shows one amount and means another', () => {
    const key = fc.constantFrom(...'0123456789.,k m$-x')
    fc.assert(fc.property(fc.array(key, { minLength: 1, maxLength: 12 }), (keys) => {
      const shown = typed(keys.join(''))
      const amount = parseMoney(shown)
      if (amount === null) return
      // All that may go missing on the way can't change the number: letters before it, spaces, commas and leading zeros.
      const [, before, rest] = /^(\D*)(.*)$/.exec(keys.join(''))!
      const clean = (t: string) => t.replace(/[$,\s]/g, '').replace(/^0+(?=\d)/, '')
      expect(clean(shown)).toBe(clean(before.replace(/[a-z]/g, '') + rest))
    }), { numRuns: 5_000 })
  })
})

describe('a dollar box that was typed in before the page could move its commas', () => {
  /** "<" is Backspace. */
  const press = (was: string, key: string) => (key === '<' ? was.slice(0, -1) : was + key)
  /** All that was in the box, from the number it came with. The first key replaces that. */
  const texts = (keys: string) => [...keys].reduce((all, key, i) => [...all, press(i ? all[all.length - 1] : '', key)], ['$60,000'])

  it.each([
    // "$15,0000" can't be read, so $15,000 with one more zero went back to $60,000.
    ['15,0000', '$150,000'], ['150,000<', '$15,000'], ['1,2507', '$12,507'], ['1,250,0000', '$12,500,000'], ['15000', '$15,000'], ['1.2m', '$1.2m'],
    // The same with spaces: "75 00" can't be read, so it went back too.
    ['75 000<', '$7,500'], ['15 0000', '$150,000'], ['1 100<', '$110'], ['1 250 000', '$1,250,000'], ['1,250 000', '$1,250,000'],
    // The comma or the space is typed, and more is to come.
    ['15,00', '15,00'], ['12,5', '12,5'], ['1,20,000', '1,20,000'], ['12<,5', '1,5'], ['60 0', '60 0'], ['1 250 0', '1 250 0'], ['12< 5', '1 5'],
  ])('shows %j as %j', (keys, shown) => expect(tidyLate(texts(keys))).toBe(shown))
  it('moves the commas it came with', () => {
    expect(tidyLate(['$60,000', '$60,0000'])).toBe('$600,000')
    expect(tidyLate(['$60,000', '$60,00', '$60,0'])).toBe('$600')
    expect(tidyLate(['$60,000', '$160,000'])).toBe('$160,000')
    expect(tidyLate(['$60,000', ''])).toBe('')
  })
  it('comes to what the same keys give later on', () => {
    const more = { ',': 0, ' ': 0 }
    fc.assert(fc.property(fc.integer({ min: 1, max: 9_999_999 }), fc.constantFrom('', ',', ' '), fc.array(fc.constantFrom(...'0123456789<<<'), { maxLength: 3 }), (n, mark, extra) => {
      const keys = [...n.toLocaleString('en-US').replace(/,/g, mark), ...extra].join('')
      const early = texts(keys)
      // Backspace can take away a comma where the page would have moved it by then. What counts is what the box said.
      if (early.some((text, i) => i > 0 && text.length < early[i - 1].length && /[, ]$/.test(early[i - 1]))) return
      if (mark && n > 999 && extra.length) more[mark as keyof typeof more]++
      const later = [...keys].reduce((was, key) => tidyMoney(press(was, key), was), '')
      expect(parseMoney(tidyLate(early)), keys).toBe(parseMoney(later))
    }), { numRuns: 5_000 })
    expect(Math.min(...Object.values(more))).toBeGreaterThan(700)
  })
})

describe('reading percentages', () => {
  it.each([['6.5', 6.5], ['6.5%', 6.5], ['.5 %', 0.5], ['0', 0], ['7.', 7]])('reads %j', (t, v) => expect(parsePercent(t)).toBe(v))
  it.each([['6 7/8', 6.875], ['6 7/8%', 6.875], ['6-7/8 %', 6.875], ['3 1/2', 3.5], ['0 1/2', 0.5], ['6.875', 6.875]])('reads %j the way lenders write it', (t, v) => expect(parsePercent(t)).toBe(v))
  it.each(['', '%', '-1', '6,5', '6.5.1', 'six'])('rejects %j', (t) => expect(parsePercent(t)).toBeNull())
  it.each(['7/8', '6 7', '6 7/', '6 8/7', '6 7/0', '6.5 1/2', '3-5', '10-15%'])('rejects %j, which could be a slip', (t) => expect(parsePercent(t)).toBeNull())
})

describe('commas and points the other way around', () => {
  it.each([['60.000', '60,000'], ['$1.234,56', '$1,234.56'], ['6,875%', '6.875%'], ['1,2M', '1.2M']])('%j is %j', (text, other) => expect(otherMarks(text)).toBe(other))
})
