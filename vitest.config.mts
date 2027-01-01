import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  resolve: {
    alias: [
      // `npm run data:rates` changes these two files whenever the market moves. The tests have a week of their own, or that would break them.
      { find: /^(?:@|\.\.)\/data\/(rates|insurance-index)\.json$/, replacement: `${at('tests/unit/fixtures')}/$1.json` },
      { find: '@', replacement: at('.') },
    ],
  },
  // The page's components run in tests too, so their JSX is compiled the way Next.js does it.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    // Two workers are plenty for pure math, and leave room for other work.
    maxWorkers: 2,
    // Longer than any test needs, so that a slow or busy computer doesn't fail one that is right.
    testTimeout: 60_000 * Math.max(1, Number(process.env.FC_SCALE) || 1),
  },
})
