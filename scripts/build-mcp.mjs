// Bundles the MCP server into one file that runs with plain Node: mcp-server/dist/index.js
import { build } from 'esbuild'
import { isStarted, root } from './lib/engine.mjs'

/** Without a file name, nothing is written. */
export const bundle = (outfile) => build({
  entryPoints: [`${root}mcp/stdio.ts`], outfile, write: outfile !== undefined, bundle: true, platform: 'node', target: 'node20', format: 'esm',
  alias: { '@': root.replace(/\/$/, '') }, minifySyntax: true, legalComments: 'eof', metafile: true, logLevel: 'warning',
  banner: { js: '#!/usr/bin/env node' },
})

if (isStarted(import.meta.url)) {
  await bundle(`${root}mcp-server/dist/index.js`)
  console.log('Built mcp-server/dist/index.js')
}
