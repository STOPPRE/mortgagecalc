import { open, test } from './support/test'

/** Temporary: why the jump to the sources sometimes doesn't arrive in Safari's engine. */
test('probe', async ({ page }, info) => {
  await page.addInitScript(() => {
    const log: string[] = []
    const say = (what: string) => log.push(`${Math.round(performance.now())} ${what}`)
    Object.assign(window, { log })
    for (const type of ['mousedown', 'mouseup', 'click', 'popstate', 'hashchange', 'scrollend']) addEventListener(type, (e) => {
      const t = e.target as HTMLElement
      say(`${type} on ${t?.dataset?.testid ?? t?.nodeName ?? 'window'}`)
      if (type === 'click') setTimeout(() => say(`click prevented ${e.defaultPrevented}`))
    }, true)
    const into = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (how) { say(`scrollIntoView ${this.id} ${JSON.stringify(how)}`); into.call(this, how) }
    const focus = HTMLElement.prototype.focus
    HTMLElement.prototype.focus = function (how) { say(`focus ${this.id || this.dataset.testid}`); focus.call(this, how) }
    for (const name of ['replaceState', 'pushState'] as const) {
      const real = history[name].bind(history)
      history[name] = (...w) => { say(`${name} ${JSON.stringify(w[0])?.slice(0, 40)} ${w[2]}`); real(...w) }
    }
    let [y, tall] = [-1, -1]
    const look = () => {
      const now = [Math.round(scrollY), document.documentElement?.scrollHeight ?? 0]
      if (now[0] !== y || now[1] !== tall) { [y, tall] = now; say(`y ${y} of ${tall}`) }
      requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })
  await open(page, 'income=150000')
  await page.getByTestId('rate-label').click()
  await page.waitForTimeout(3_500)
  const { log, top } = await page.evaluate(() => ({ log: (window as unknown as { log: string[] }).log, top: document.getElementById('sources')!.getBoundingClientRect().top }))
  const arrived = top > -50 && top < 844
  const short = log.filter((l, i) => !/ y /.test(l) || !/ y /.test(log[i - 1] ?? '') || !/ y /.test(log[i + 1] ?? '') || i % 12 === 0)
  console.log(`PROBE ${info.repeatEachIndex} ${arrived ? 'arrived' : 'MISSED'} top ${Math.round(top)}${!arrived || info.repeatEachIndex < 2 ? `\n${short.join('\n')}` : ''}`)
})
