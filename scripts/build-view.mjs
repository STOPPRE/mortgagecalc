// Builds the interactive view that chat apps show next to an answer: one HTML page with nothing to download.
// The result, mcp/view/page.json, is kept in git so the web server and the bundled server need no build step.
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { build, transform } from 'esbuild'
import postcss from 'postcss'
import tailwind from 'tailwindcss'
import { isStarted, root } from './lib/engine.mjs'

const config = createRequire(import.meta.url)('../tailwind.config.js')

export const bundleView = () => build({
  entryPoints: [`${root}mcp/view/main.tsx`], write: false, bundle: true, minify: true, format: 'esm', platform: 'browser', target: 'es2022',
  jsx: 'automatic', alias: { '@': root.replace(/\/$/, '') }, define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'eof', metafile: true, logLevel: 'warning',
})

export async function buildView() {
  const [{ outputFiles }, ...styles] = await Promise.all([
    bundleView(),
    readFile(`${root}app/globals.css`, 'utf8'), readFile(`${root}mcp/view/host.css`, 'utf8'),
  ])
  const content = ['calculator', 'charts'].map((d) => `${root}components/${d}/**/*.tsx`).concat(`${root}mcp/view/*.tsx`)
  const compiled = await postcss([tailwind({ ...config, content })]).process(styles.join('\n'), { from: undefined })
  const css = (await transform(compiled.css, { loader: 'css', minify: true })).code
  // Nothing inside a script or style may look like the tag that ends it.
  const js = outputFiles[0].text.replace(/<\/(script|style)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>How much house can you afford?</title>
<style>${css}</style>
</head>
<body><div id="root"></div><script type="module">${js}</script></body>
</html>`
}

if (isStarted(import.meta.url)) {
  const html = await buildView()
  const gzip = gzipSync(html, { level: 9 }).toString('base64')
  await writeFile(`${root}mcp/view/page.json`, `${JSON.stringify({ gzip })}\n`)
  console.log(`Built mcp/view/page.json, ${Math.round(html.length / 1024)} KB packed into ${Math.round(gzip.length / 1024)}`)
}
