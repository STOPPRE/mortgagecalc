import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  // The page's components run in tests too, so their JSX is compiled the way Next.js does it.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    // This Mac is shared; two workers are plenty for pure math.
    maxWorkers: 2,
    // Longer than any test needs, so that a slow or busy computer doesn't fail one that is right.
    testTimeout: 60_000 * Math.max(1, Number(process.env.FC_SCALE) || 1),
  },
})
