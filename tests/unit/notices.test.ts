import { readFileSync } from 'node:fs'
import type { BuildResult } from 'esbuild'
import { describe, expect, it } from 'vitest'

/** Open-source licenses ask for one thing: the notice goes wherever the code goes. */
describe('the open-source notices', () => {
  const notices = readFileSync('THIRD-PARTY-NOTICES.txt', 'utf8')
  it.each([
    ['the chat view', async () => (await import('../../scripts/build-view.mjs')).bundleView()],
    ['the local server', async () => (await import('../../scripts/build-mcp.mjs')).bundle()],
  ])('name every package inside %s', async (_, build) => {
    const { metafile } = (await build()) as BuildResult
    // Only what is left after unused code is dropped.
    const shipped = Object.values(metafile!.outputs).flatMap(({ inputs }) => Object.keys(inputs).filter((file) => inputs[file].bytesInOutput > 0))
    const packages = [...new Set(shipped.flatMap((file) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1] ?? []))]
    expect(packages).toContain('zod')
    expect(packages.filter((name) => !notices.includes(`${name} `) && !notices.includes(`${name},`))).toEqual([])
  })
})
