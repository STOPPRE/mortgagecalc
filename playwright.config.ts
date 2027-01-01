import { defineConfig, devices } from '@playwright/test'

/**
 * Browser tests. They use the server on port 3127, and start one if there is none.
 * To test another copy, such as a production build: BASE_URL=http://localhost:3000 npm run test:e2e
 * To run them in Safari's engine: npx playwright install webkit, once, and then npm run test:safari
 */
const local = 'http://localhost:3127'
const viewport = { width: 1280, height: 900 }
/** WEBKIT_PATH uses a copy of the engine that is already on this computer. */
const launchOptions = { executablePath: process.env.WEBKIT_PATH }
const safari = process.env.ENGINE === 'webkit'

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  // No more than two browsers at once, so that the computer stays usable.
  workers: 2,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: [['list']],
  // In Safari's engine, macOS keeps every picture taken for a trace, even after the browser is gone. A full run
  // left over 40 GB behind, enough to fill the disk of a small Mac. Traces there have everything but pictures.
  use: { baseURL: process.env.BASE_URL ?? local, trace: { mode: 'retain-on-failure', screenshots: !safari } },
  projects: safari ? [
    { name: 'safari', use: { ...devices['Desktop Safari'], viewport, launchOptions }, testIgnore: /phone\.spec/ },
    { name: 'iphone', use: { ...devices['iPhone 15'], launchOptions }, testMatch: /phone\.spec/ },
  ] : [
    { name: 'computer', use: { ...devices['Desktop Chrome'], viewport }, testIgnore: /phone\.spec/ },
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: /phone\.spec/ },
  ],
  webServer: process.env.BASE_URL ? undefined : { command: 'npm run dev -- -p 3127', url: local, reuseExistingServer: true, timeout: 120_000 },
})
