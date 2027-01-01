'use client'

import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { count, usd, type RatesByTerm, type Scenario } from '@/engine'
import { byState, lightUp, nearestLight, readCounties, type NightMap } from './night-lights'
import { Readout } from './Readout'
import { TableView } from './TableView'
import { usePointed } from './use-pointed'
import { useWidth } from './use-width'

interface Props {
  scenario: Scenario
  rates: RatesByTerm
  insuranceIndex: number
  /** The county now in use, to mark on the map. */
  fips: string | null
  states: { code: string; name: string }[]
  onPick: (fips: string, name: string) => void
}

/** The whole country at night: a light for every 10,000 homes, on where this buyer could afford them. */
export const NightMapChart = memo(function NightMapChart(props: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<NightMap | null>(null)
  const [failed, setFailed] = useState(false)

  // 370 KB of lights, fetched only when the reader gets close.
  useEffect(() => {
    const el = box.current
    if (!el || map) return
    const watch = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) load() }, { rootMargin: '900px' })
    const stop = () => { watch.disconnect(); removeEventListener('beforeprint', load) }
    const load = () => {
      stop()
      import('@/data/places/night-map.json').then((m) => setMap(m.default as unknown as NightMap), () => setFailed(true))
    }
    watch.observe(el)
    // A page printed from the top would never get close. Paper can't wait, so it goes without until the map is here.
    addEventListener('beforeprint', load)
    return stop
  }, [map])

  return (
    <div ref={box} data-testid="night-map">
      {map ? <Lights map={map} {...props} />
        : (
          <div className="no-print">
            <h2 className="text-2xl font-medium">Where else your money goes</h2>
            <p className="mt-1.5 text-soft">{failed ? 'The map couldn’t load. Reload the page to try again.' : 'Turning on the lights…'}</p>
            <div className="mt-4 w-full" style={{ aspectRatio: '975 / 610' }} />
          </div>
        )}
    </div>
  )
})

function Lights({ map, scenario, rates, insuranceIndex, fips, states, onPick }: Props & { map: NightMap }) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const width = useWidth(box, 1100, 1100)
  const { over, setOver, onPointerLeave } = usePointed(box)
  /** Taken from the press or the move before a click. Safari says "mouse" for the click itself, even after a tap. */
  const [byMouse, setByMouse] = useState(true)

  const counties = useMemo(() => readCounties(map, insuranceIndex), [map, insuranceIndex])
  const lit = useMemo(() => lightUp(counties, map.value, scenario, rates), [counties, map, scenario, rates])
  const countyOf = useMemo(() => {
    const out = new Uint16Array(map.x.length)
    counties.forEach((c, i) => out.fill(i, c.from, c.to))
    return out
  }, [counties, map])

  const scale = width / map.width

  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return
    const dpr = Math.min(3, window.devicePixelRatio || 1)
    el.width = Math.round(width * dpr)
    el.height = Math.round(map.height * scale * dpr)
    ctx.scale(dpr * scale, dpr * scale)
    const colors = getComputedStyle(el)
    // On a phone the dots can't shrink with the map, or they would vanish.
    const size = Math.max(1, 0.62 / scale)
    const draw = (color: string, radius: number, from: (i: number) => [number, number]) => {
      ctx.fillStyle = color
      ctx.beginPath()
      counties.forEach((_, c) => {
        const [a, b] = from(c)
        for (let i = a; i < b; i++) {
          const [x, y] = [map.x[i] / 10, map.y[i] / 10]
          ctx.moveTo(x + radius, y)
          ctx.arc(x, y, radius, 0, Math.PI * 2)
        }
      })
      ctx.fill()
    }
    draw(colors.getPropertyValue('--unlit'), 0.95 * size, (c) => [counties[c].from + lit.on[c], counties[c].to])
    draw(colors.getPropertyValue('--lit'), 1.35 * size, (c) => [counties[c].from, counties[c].from + lit.on[c]])
  }, [map, counties, lit, width, scale])

  const middle = (c: number) => {
    const { from, to } = counties[c]
    const mean = (list: number[]) => list.slice(from, to).reduce((a, b) => a + b, 0) / (to - from) / 10
    return { x: mean(map.x), y: mean(map.y) }
  }
  const home = counties.findIndex((c) => c.fips === fips)
  const here = home === -1 ? null : middle(home)
  const lightAt = (e: { clientX: number; clientY: number }, reach: number) => {
    const r = box.current!.getBoundingClientRect()
    const unit = map.width / r.width
    return nearestLight(map, (e.clientX - r.left) * unit, (e.clientY - r.top) * unit, reach * unit)
  }
  const county = over === null ? null : counties[countyOf[over]]
  /** Where on the map, as a share of its width and height. */
  const at = over === null ? null : { x: map.x[over] / 10 / map.width, y: map.y[over] / 10 / map.height }
  const all = map.x.length
  const names = useMemo(() => new Map(states.map((s) => [s.code, s.name])), [states])
  const homes = (lights: number) => count(lights * map.homesPerLight)

  return (
    <figure>
      <figcaption>
        <h2 className="text-2xl font-medium" data-testid="map-title">
          {lit.total === 0 ? 'No lights are on yet' : `About ${homes(lit.total)} homes across the country are within reach`}
        </h2>
        <p className="mt-1.5 max-w-[70ch] leading-relaxed text-soft">
          Each light is 10,000 owner-occupied homes, placed near where they are. It is on when you could pay what they’re worth, using that county’s own taxes, insurance and loan limits. <span className="no-print">Pick any light to move there.</span>
        </p>
      </figcaption>
      {/* On paper the map keeps its night, or its lights could not look lit. */}
      <div className="dusk mt-4 bg-sheet print:max-w-[42rem] print:p-4">
        <div
          ref={box} className="relative cursor-pointer" style={{ aspectRatio: `${map.width} / ${map.height}` }}
          onPointerDown={(e) => setByMouse(e.pointerType === 'mouse')}
          onPointerMove={(e) => { if (e.pointerType === 'mouse') { setByMouse(true); setOver(lightAt(e, 14)) } }}
          onPointerLeave={onPointerLeave}
          onClick={(e) => {
            const light = lightAt(e, byMouse ? 14 : 24)
            // A finger can't hover, so the first tap shows the county and its button goes there.
            if (light === null || !byMouse) return setOver(light)
            // The second half of a double click. The page may have moved since the first, so there could be another county here.
            if (e.detail > 1) return
            const { fips, name, state } = counties[countyOf[light]]
            onPick(fips, `${name}, ${state}`)
          }}
        >
          <svg viewBox={`0 0 ${map.width} ${map.height}`} className="absolute inset-0 h-full w-full" aria-hidden>
            <path d={map.land} fill="var(--board)" stroke="var(--rule)" strokeWidth={0.8} strokeLinejoin="round" />
          </svg>
          <canvas ref={canvas} className="absolute inset-0 h-full w-full" role="img" aria-label={`Map of the United States. ${homes(lit.total)} of ${homes(all)} homes are within reach. The table below has the numbers by state.`} />
          {here && (
            <svg viewBox={`0 0 ${map.width} ${map.height}`} className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden>
              <circle cx={here.x} cy={here.y} r={(width < 620 ? 9 : 14) / scale} fill="none" stroke="var(--ink)" strokeWidth={2.2 / scale} />
            </svg>
          )}
          {county && at && (
            <Readout left={at.x * 100} top={at.y * 100} flip={at.x > 0.6} below={at.y < 0.35}>
              <strong className="block text-base font-semibold">{county.name}, {county.state}</strong>
              <span className="block tabular-nums text-soft">You could pay up to {usd(lit.prices[countyOf[over!]])}</span>
              <span className="block text-soft">{lit.on[countyOf[over!]]} of its {county.to - county.from} {county.to - county.from === 1 ? 'light' : 'lights'} on</span>
              {!byMouse && <button type="button" className="link pointer-events-auto mt-1 min-h-11" onClick={(e) => { e.stopPropagation(); setOver(null); onPick(county.fips, `${county.name}, ${county.state}`) }}>Use this county</button>}
            </Readout>
          )}
        </div>
        <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-soft">
          <span className="flex items-center gap-2"><span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-lit forced-color-adjust-none" />Within reach</span>
          <span className="flex items-center gap-2"><span aria-hidden className="inline-block h-2 w-2 rounded-full bg-unlit forced-color-adjust-none" />Out of reach</span>
          {here && <span className="flex items-center gap-2"><span aria-hidden className="inline-block h-3.5 w-3.5 rounded-full border-2 border-ink" />{counties[home].name}</span>}
        </p>
      </div>
      <TableView
        name="By state" caption="Homes within reach in each state, in counties with at least 5,000 homes"
        head={['State', 'Within reach', 'All homes', 'Share']}
        rows={byState(counties, lit).map((r) => [names.get(r.state) ?? r.state, homes(r.on), homes(r.all), `${Math.round((r.on / r.all) * 100)}%`])}
      />
    </figure>
  )
}
