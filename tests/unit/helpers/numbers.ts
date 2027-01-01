import fc from 'fast-check'

/**
 * Numbers spread evenly from `min` to `max`, with the odd extreme one mixed in.
 *
 * Don't use `fc.double` for this. It picks evenly among all the numbers a computer can store, and nearly
 * all of those between 0 and 3,000,000 are far smaller than one cent.
 */
export const between = (min: number, max: number): fc.Arbitrary<number> => fc.oneof(
  { weight: 12, arbitrary: fc.integer({ min: 0, max: 1_000_000 }).map((i) => min + ((max - min) * i) / 1_000_000) },
  { weight: 1, arbitrary: fc.double({ min, max, noNaN: true }) },
)

/** Dollar amounts up to `max`: as many small and middling ones as large ones. */
export const upTo = (max: number): fc.Arbitrary<number> => fc.oneof(between(0, max / 50), between(0, max / 8), between(0, max))
