// Lets plain Node scripts use the TypeScript engine without a build step.
import { realpathSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

/** The project's folder, as a path that ends in a slash. A URL would write a space in it as %20. */
export const root = fileURLToPath(new URL('../../', import.meta.url))

/** True for the script that was started, and not for one that another file imports. Its path may go through a link, as the Mac's temporary folder does. */
export const isStarted = (url) => url === pathToFileURL(realpathSync(process.argv[1])).href

export async function loadEngine(entry = 'engine/index.ts') {
  const { outputFiles } = await build({
    entryPoints: [root + entry], bundle: true, format: 'esm', write: false, platform: 'node', loader: { '.json': 'json' },
  })
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
}
