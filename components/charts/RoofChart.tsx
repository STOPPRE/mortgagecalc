'use client'

import { Fragment, memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react'
import {
  buildRoof, DECIDER_WORDS, incomeCeilings, RANGES, RULES, spotFinder, usd, usdShort, walk,
  type Decider, type Place, type RatesByTerm, type Roof, type Run, type Scenario, type Segment, type Spot, type SpotAt,
} from '@/engine'
import { folds } from './folds'
import {
  coverage, insights, mayEnd, planeAt, planePaths, reachLine, regionLabels, stretches, strokes, withoutDashes, type LabelSpot, type Stretch,
} from './roof-geometry'
import { Readout } from './Readout'
import { edgeLabels, frontPrices } from './roof-labels'
import { axisMax, clamp, linear, polyline, roundUp, ticks, type Scale } from './scale'
import { Swatch } from './Swatch'
import { TableView } from './TableView'
import { usePress, type Drag } from './use-press'
import { useWidth } from './use-width'

/**
 * The highest price for every income and every amount saved, seen from above like a roof plan. Each
 * flat plane is ruled by one limit. Below and beside it are the same roof seen from the front and the
 * side: the price as only income, or only cash, changes. All three can be dragged.
 */

type Amounts = Pick<Scenario, 'annualIncome' | 'cash'>

interface Props {
  scenario: Scenario
  place: Place
  rates: RatesByTerm
  /** The headline price, at the pin. */
  price: number
  /** A home someone is asking about, drawn as a dashed line. */
  homePrice?: number | null
  /** The card in a chat has little room, so its title is small. */
  compact?: boolean
  /** Gets only what was changed here, and for a step how far. Everything may have changed elsewhere since this was drawn. */
  onMove: (change: Partial<Amounts> | ((now: Amounts) => Partial<Amounts>)) => void
}

type Handle = 'plan' | 'front' | 'side'

/** What the keys do to a slider. The browser would count from the amount that is drawn. */
const KEYS: Record<string, number> = { ArrowRight: 1_000, ArrowUp: 1_000, ArrowLeft: -1_000, ArrowDown: -1_000, PageUp: 10_000, PageDown: -10_000 }

const stepFor = (max: number) => (max <= 100_000 ? 250 : max <= 300_000 ? 500 : roundUp(max / 600))
const snap = (n: number, step: number) => Math.round(n / step) * step

export const RoofChart = memo(function RoofChart({ scenario, place, rates, price, homePrice = null, compact = false, onMove }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const width = useWidth(box, 680, 560)
  const [dragging, setDragging] = useState<Handle | null>(null)
  const [focused, setFocused] = useState<'income' | 'cash' | null>(null)
  const [hover, setHover] = useState<{ income: number; cash: number } | null>(null)

  const { annualIncome: income, cash } = scenario
  const says = sayings(scenario)

  // The axes hold still during a drag and while the pin stays in the middle. They start from the ones on screen: a new
  // drawing that is still in the works must not change what a press on the old one means.
  const axes = useRef<{ income?: number; cash?: number }>({})
  const maxIncome = dragging ? axes.current.income! : axisMax(income, 1.75, 60_000, axes.current.income)
  const maxCash = dragging ? axes.current.cash! : axisMax(cash, 2, 40_000, axes.current.cash)
  useLayoutEffect(() => { axes.current = { income: maxIncome, cash: maxCash } }, [maxIncome, maxCash])

  const rest = JSON.stringify({ ...scenario, annualIncome: 0, cash: 0 })
  const finder = useMemo(() => spotFinder(JSON.parse(rest) as Scenario, place, rates), [rest, place, rates])
  const stops = useMemo(() => incomeCeilings(JSON.parse(rest) as Scenario, place).map((c) => c.line), [rest, place])
  /** The same with the best down payment, for someone who chose their own. It tells whether that is what rules out a home. */
  const freely = useMemo(() => {
    const s = JSON.parse(rest) as Scenario
    return s.down.kind === 'best' ? null : spotFinder({ ...s, down: { kind: 'best' } }, place, rates)
  }, [rest, place, rates])
  // Steep edges are followed in slices of half a pixel, or one pixel on a phone, where it also has to be quick.
  const narrow = width < 560
  const finest = narrow ? 1 / 500 : 1 / 1000
  const roof = useMemo(() => buildRoof(finder, { income: [0, maxIncome], cash: [0, maxCash] }, { columns: 8, rows: 40, finest, stops }), [finder, maxIncome, maxCash, finest, stops])
  // The top of the map is its right corner, or the last income before a loan or a lower tax ends.
  const [topPrice, freeTop] = useMemo(() => {
    const top = (at: typeof finder) => Math.max(...[maxIncome, ...stops.filter((v) => v < maxIncome)].map((v) => at(v)(maxCash).price))
    return [Math.max(1, top(finder)), freely ? top(freely) : 0]
  }, [finder, freely, maxIncome, maxCash, stops])

  const m = narrow
    ? { left: 0, top: 26, side: 0, gap: 0, front: 84 }
    : { left: 50, top: 26, side: clamp(width * 0.2, 104, 160), gap: 16, front: 120 }
  const planW = Math.max(120, width - m.left - m.gap - m.side)
  const planH = Math.round(planW * (narrow ? 0.86 : 0.92))
  const frontTop = m.top + planH + (narrow ? 32 : 36)
  const height = frontTop + m.front + 46

  const x = linear(0, maxIncome, m.left, m.left + planW)
  const y = linear(0, maxCash, m.top + planH, m.top)
  const rise = linear(0, topPrice, frontTop + m.front, frontTop + 6)
  const run = linear(0, topPrice, m.left + planW + m.gap, m.left + planW + m.gap + m.side - 6)

  const { drawn, creases } = useMemo(() => {
    const lines = folds(roof, x, y)
    const levels = ticks(topPrice, narrow ? 6 : 8).map((v) => ({ v, d: strokes(reachLine(roof, v), x, y) }))
    const painted = withoutDashes(roof, x, y)
    return { drawn: { planes: planePaths(painted, x, y), folds: lines, levels, cover: coverage(painted, x, y) }, creases: strokes(lines, x, y, 6, mayEnd(roof, x, y)) }
    // The scales are rebuilt every render but only depend on these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roof, planW, planH, m.left, m.top, narrow, topPrice])

  const front = useMemo(() => walk((v) => finder(v)(cash), 0, maxIncome, 24, maxIncome / 4000, stops), [finder, cash, maxIncome, stops])
  const side = useMemo(() => walk(finder(income), 0, maxCash, 24, maxCash / 4000), [finder, income, maxCash])

  const pin = { x: clamp(x(income), m.left, m.left + planW), y: clamp(y(cash), m.top, m.top + planH) }
  const steps = { income: stepFor(maxIncome), cash: stepFor(maxCash) }

  const toValues = (e: { clientX: number; clientY: number }, offset = { dx: 0, dy: 0 }) => {
    const r = svg.current!.getBoundingClientRect()
    const scale = width / r.width
    const px = (e.clientX - r.left) * scale - offset.dx
    const py = (e.clientY - r.top) * scale - offset.dy
    return {
      px, py,
      income: clamp(snap(linear(m.left, m.left + planW, 0, maxIncome)(px), steps.income), 0, maxIncome),
      cash: clamp(snap(linear(m.top + planH, m.top, 0, maxCash)(py), steps.cash), 0, maxCash),
    }
  }
  const areaAt = (px: number, py: number): Handle | null => {
    if (py > m.top + planH + 4) return px >= m.left - 12 && px <= m.left + planW + 12 && py < frontTop + m.front + 12 ? 'front' : null
    if (m.side && px > m.left + planW + 4) return 'side'
    return px >= m.left - 8 && py >= m.top - 8 ? 'plan' : null
  }
  const moved = (handle: Handle, to: { income: number; cash: number }): Partial<Amounts> =>
    ({ ...(handle !== 'side' && { annualIncome: to.income }), ...(handle !== 'front' && { cash: to.cash }) })

  const start = (e: PointerEvent): Drag | null => {
    const at = toValues(e)
    // The house can hang over the edge of the map, so what is under the pointer comes first.
    const held = (e.target as Element).closest<SVGElement>('[data-handle]')?.dataset.handle as Handle | undefined
    const handle = held ?? areaAt(at.px, at.py)
    const mouse = e.pointerType === 'mouse'
    // Only the view of price against income can be dragged sideways from anywhere. A finger on the rest is tapping or scrolling.
    if (!handle || !(held || mouse || handle === 'front')) return null
    /** What was there right before the first change. This drawing may not show it yet. */
    let before: Amounts | undefined
    const move = (to: typeof at) => onMove((now) => {
      before ??= { annualIncome: now.annualIncome, cash: now.cash }
      return moved(handle, to)
    })
    if (mouse && !held) move(at)
    const grip = held && { dx: at.px - pin.x, dy: at.py - pin.y }
    return {
      follow: (to) => move(toValues(to, grip)),
      undo: () => onMove(() => before ?? {}),
      show: (dragging) => { setDragging(dragging ? handle : null); setHover(null) },
    }
  }
  const tap = (e: MouseEvent) => {
    if ((e.target as Element).closest('[data-handle]')) return
    const at = toValues(e)
    const handle = areaAt(at.px, at.py)
    if (handle) onMove(moved(handle, at))
  }
  const point = (e: PointerEvent) => {
    const at = toValues(e)
    setHover(areaAt(at.px, at.py) === 'plan' && at.px <= m.left + planW && at.py >= m.top ? { income: at.income, cash: at.cash } : null)
  }
  const press = usePress(svg, { start, tap, hover: point })

  const spokenPrice = price > 0 ? `Price ${usd(price)}. ${DECIDER_WORDS[planeAt(roof, income, cash)?.spot.decidedBy ?? 'nothing']}.` : `${says.nothing[0]} here.`
  const slider = (which: 'income' | 'cash') => {
    const [field, value, max] = which === 'income' ? ['annualIncome', income, maxIncome] as const : ['cash', cash, maxCash] as const
    return (
      <input
        type="range" className="sr-only" data-testid={`roof-${which}`}
        aria-label={which === 'income' ? 'Household income a year' : 'Cash saved'}
        aria-valuetext={`${usd(value)}. ${spokenPrice}`}
        min={0} max={max} step={1000} value={clamp(value, 0, max)}
        onChange={(e) => onMove({ [field]: Number(e.target.value) })}
        onKeyDown={(e) => {
          const by = KEYS[e.key]
          if (!by || e.altKey || e.ctrlKey || e.metaKey) return
          e.preventDefault()
          onMove((now) => ({ [field]: clamp(snap(now[field], 1_000) + by, 0, RANGES[field].max) }))
        }}
        onFocus={() => setFocused(which)} onBlur={() => setFocused(null)}
      />
    )
  }

  const label = narrow ? 12.5 : 13.5
  /** Steps aside for the dotted line that drops from the house, and stays inside the drawing on the smallest phone. */
  const frontTitle = pin.x < m.left + Math.min(label * 11, planW / 2) ? Math.min(pin.x + 10, m.left + planW - label * 10.9) : m.left
  const prices = topPrice > 1 ? ticks(topPrice, 3) : []
  /** The side view is slim: where its prices would touch, every second one is enough. */
  const apart = prices.length > 1 && run(prices[1]) - run(prices[0]) < 48 ? 2 : 1
  const solid = useMemo(() => (price > 0 ? reachLine(roof, price) : []), [roof, price])
  const dashed = useMemo(() => (homePrice === null ? [] : reachLine(roof, homePrice)), [roof, homePrice])
  const thick = [...solid, ...dashed]
  const edges = edgeLabels(roof, { left: m.left, top: m.top, width: planW, height: planH }, { levels: drawn.levels.map((l) => l.v), price, homePrice, solid, dashed }, pin, narrow)
  const names = useNames(roof, drawn, { width: planW, height: planH }, { income, cash }, thick, homePrice !== null, !dragging, narrow, (by, at) =>
    (by !== 'nothing' ? says[by][1]
      : scenario.program === 'usda' && at.income > RULES.usda.incomeLimit5to8 ? 'Too much income for this loan'
        : freely && freely(at.income)(at.cash).price > 0 ? 'Not with this down payment' : says.nothing[1]), says)
  const notes = insights(front, side, cash, incomeCeilings(scenario, place))
  const key = [...(edges.unnamedHome ? ['home' as const] : []), ...DECIDERS.filter((by) => (drawn.cover.get(by) ?? 0) > 60 && !names.some((n) => n.decidedBy === by))]
  // It shares a line with "Cash saved" where there is room for that.
  const keyBelow = narrow || key.reduce((sum, k) => sum + 36 + keyText(k, says).length * 7, -16) > planW - 90
  return (
    <>
      <div ref={box} className="relative select-none print:max-w-[34rem] print:break-inside-avoid" data-testid="roof">
        <Title price={price} topPrice={topPrice} compact={compact} nothing={unable(scenario.program, freeTop > 0)} />
        {slider('income')}
        {slider('cash')}
        {/* The drawing, and over its lower right corner the notes. Long ones push down what follows. */}
        <div className="grid print:block">
          <div className="relative self-start [grid-area:1/1]">
            <svg
              ref={svg} viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full overflow-visible" role="img"
              aria-label={`Highest price by household income and cash saved. At ${usd(income)} a year with ${usd(cash)} saved: ${usd(price)}.`}
              style={{ touchAction: 'pan-y pinch-zoom', cursor: dragging ? 'grabbing' : 'crosshair', fontSize: label }}
              {...press} onPointerLeave={() => setHover(null)}
            >
              {/* A phone has no room for numbers beside the plan, so the name says how far it reaches. */}
              <text x={m.left} y={15} className="fill-ink">Cash saved{narrow && `, up to ${usdShort(maxCash)}`}</text>
              {m.side > 0 && <text x={m.left + planW + m.gap} y={15} className="fill-soft">Price as cash grows</text>}

              <text x={frontTitle} y={frontTop - (narrow ? 12 : 8)} className="fill-soft">Price as income grows</text>

              <Plan drawn={drawn} folds={creases} width={planW} height={planH} left={m.left} top={m.top} />

              {/* One price scale for both side views, so their slopes can be compared. */}
              {prices.map((v, i) => (
                <g key={v}>
                  <line x1={m.left} x2={m.left + planW} y1={rise(v)} y2={rise(v)} stroke="var(--rule)" />
                  {!narrow && <text x={m.left - 8} y={rise(v) + 4.5} textAnchor="end" className="fill-soft tabular-nums">{usdShort(v)}</text>}
                  {m.side > 0 && <line x1={run(v)} x2={run(v)} y1={m.top} y2={m.top + planH} stroke="var(--rule)" />}
                  {m.side > 0 && run(v) < width - 10 && (prices.length - 1 - i) % apart === 0 && <text x={run(v)} y={m.top + planH + 17} textAnchor="middle" className="fill-soft tabular-nums">{usdShort(v)}</text>}
                </g>
              ))}

              <Elevation runs={front} along={x} up={rise} base={rise(0)} upright />
              {m.side > 0 && <Elevation runs={side} along={y} up={run} base={run(0)} />}
              {narrow && frontPrices(front, prices, x, rise, { x: pin.x, price }, label).map((l) => (
                <text key={l.text} x={l.x} y={l.y} className={`${l.inside ? 'fill-ink' : 'fill-soft'} tabular-nums`}>{l.text}</text>
              ))}

              {/* Axis numbers: income under the front view, cash beside the plan. */}
              {ticks(maxIncome, narrow ? 4 : 5).map((v) => (
                <g key={v}>
                  <line x1={x(v)} x2={x(v)} y1={rise(0)} y2={rise(0) + 5} stroke="var(--line)" />
                  <text x={x(v)} y={rise(0) + 19} textAnchor={v === maxIncome ? 'end' : 'middle'} className="fill-soft tabular-nums">{usdShort(v)}</text>
                </g>
              ))}
              {!narrow && ticks(maxCash, 5).map((v) => (
                <text key={v} x={m.left - 8} y={y(v) + 4.5} textAnchor="end" className="fill-soft tabular-nums">{usdShort(v)}</text>
              ))}
              <text x={m.left} y={rise(0) + 40} className="fill-ink">Household income a year</text>

              {solid.length > 0 && <PriceLine d={strokes(solid, x, y)} />}
              {dashed.length > 0 && <HomeLine d={strokes(dashed, x, y)} />}

              {/* Dimension lines tie the three views together. */}
              <g stroke="var(--ink)" strokeDasharray="2 4" strokeWidth={1.2} pointerEvents="none">
                <line x1={pin.x} x2={pin.x} y1={pin.y} y2={rise(price)} />
                {m.side > 0 && <line x1={pin.x} x2={run(price)} y1={pin.y} y2={pin.y} />}
              </g>
              <PlanLabels edges={edges} names={names} says={says} left={m.left} top={m.top} narrow={narrow} />
              <Knob x={pin.x} y={clamp(rise(price), frontTop, rise(0))} active={dragging === 'front'} handle="front" testId="knob-income" />
              {m.side > 0 && <Knob x={run(price)} y={pin.y} active={dragging === 'side'} handle="side" testId="knob-cash" />}

              {hover && !dragging && (
                <g pointerEvents="none" stroke="var(--fold)" strokeWidth={1} opacity={0.55}>
                  <line x1={x(hover.income)} x2={x(hover.income)} y1={m.top} y2={m.top + planH} />
                  <line x1={m.left} x2={m.left + planW} y1={y(hover.cash)} y2={y(hover.cash)} />
                </g>
              )}
              <Pin x={pin.x} y={pin.y} active={dragging === 'plan'} focused={focused !== null} />
            </svg>

            {/* Until the script has measured a phone, this is drawn for a large screen. The key and the notes go below the map there too, or one would
                wrap over it and the other be a strip a few letters wide. */}
            {!keyBelow && <Key entries={key} says={says} className="absolute top-0 justify-end max-[559px]:static max-[559px]:mt-2 max-[559px]:justify-start max-[559px]:gap-y-1" style={{ left: `${((m.left + 90) / width) * 100}%`, right: `${(1 - (m.left + planW) / width) * 100}%` }} />}

            {hover && !dragging && Math.hypot(x(hover.income) - pin.x, y(hover.cash) - pin.y) > 24 && (
              <Readout left={(x(hover.income) / width) * 100} top={(y(hover.cash) / height) * 100} flip={hover.income > maxIncome * 0.62} below={hover.cash > maxCash * 0.7}>
                <Reading spot={finder(hover.income)(hover.cash)} income={hover.income} cash={hover.cash} says={says} />
              </Readout>
            )}
          </div>
          {/* The corner a drawing keeps for notes. A margin in percent counts from the width, like the drawing itself. */}
          {!narrow && (
            <div className="pointer-events-none justify-self-end text-sm [grid-area:1/1] max-[559px]:!mt-2 max-[559px]:!w-full max-[559px]:text-[0.9375rem] max-[559px]:[grid-area:2/1] print:!mt-2 print:!w-auto" style={{ marginTop: `${(frontTop / width) * 100}%`, width: `${((m.side - 4) / width) * 100}%` }}>
              <Notes list={notes} />
            </div>
          )}
        </div>
        {keyBelow && <Key entries={key} says={says} className="mt-2 gap-y-1" />}
        {narrow && <div className="mt-2 text-[0.9375rem]"><Notes list={notes} /></div>}
      </div>
      <PriceTable finder={finder} maxIncome={maxIncome} maxCash={maxCash} />
    </>
  )
})

/** What the drawing shows and how to read it. Its last words keep their room, so the drawing holds still during a drag. */
const Title = ({ price, topPrice, compact, nothing }: { price: number; topPrice: number; compact: boolean; nothing: string }) => (
  <div className={`select-text ${compact ? 'mb-1 text-sm leading-tight' : 'mb-4'}`}>
    <h2 className={compact ? 'font-medium' : 'title'}>What each mix of income and savings buys</h2>
    <p className={compact ? 'text-soft' : 'mt-1.5 max-w-[70ch] leading-relaxed text-soft'} data-testid="roof-how">
      {topPrice > 1 ? 'The small numbers are home prices.' : `None of these mixes buys a home ${nothing}.`}{' '}
      <span className={price > 0 ? undefined : 'invisible'}>
        Every mix on the heavy line buys <span className="inline-block tabular-nums" style={{ minWidth: `${usd(topPrice).length}ch` }}>{usd(price)}.</span>
      </span>
    </p>
  </div>
)

/** The same map as numbers. */
const PriceTable = memo(function PriceTable({ finder, maxIncome, maxCash }: { finder: (income: number) => SpotAt; maxIncome: number; maxCash: number }) {
  const { head, rows } = useMemo(() => {
    const incomes = ticks(maxIncome, 5)
    const at = incomes.map((v) => finder(v))
    return {
      head: ['Cash saved', ...incomes.map((v) => `${usdShort(v)} a year`)],
      rows: ticks(maxCash, 8).map((c) => [usd(c), ...at.map((f) => { const { price } = f(c); return price > 0 ? usd(Math.floor(price)) : 'None' })]),
    }
  }, [finder, maxIncome, maxCash])
  return <TableView name="Prices as a table" caption="Highest price by household income and cash saved" head={head} rows={rows} testId="roof-table" />
})

const Notes = ({ list }: { list: string[] }) => (
  <div className="space-y-2 leading-snug text-soft" data-testid="roof-notes">{list.map((n) => <p key={n}>{n}</p>)}</div>
)

function Reading({ spot, income, cash, says }: { spot: Spot; income: number; cash: number; says: Sayings }) {
  return (
    <>
      <strong className="block text-base font-semibold tabular-nums">{spot.price > 0 ? usd(Math.floor(spot.price)) : says.nothing[0]}</strong>
      <span className="block text-soft">{usd(income)} a year, {usd(cash)} saved</span>
      {spot.price > 0 && (
        <span className="block text-soft">
          {spot.step ? `Holding just under ${spot.step === 'price' ? 'a jump in the tax on the price' : 'a higher tax on the loan'}`
            : spot.parked ? `Holding at ${Math.round((1 - spot.ltv) * 100)}% down for a cheaper loan` : DECIDER_WORDS[spot.decidedBy]}
        </span>
      )}
    </>
  )
}

interface Drawn {
  planes: [string, string][]
  folds: Segment[]
  levels: { v: number; d: string }[]
  cover: Map<Decider, number>
}

/** Everything on the map that doesn't move with the pin. Redrawn only when the roof itself changes. */
const Plan = memo(function Plan({ drawn, folds: creases, left, top, width, height }: { drawn: Drawn; folds: string; left: number; top: number; width: number; height: number }) {
  return (
    <g pointerEvents="none">
      <rect x={left} y={top} width={width} height={height} className="tone-nothing" />
      {drawn.planes.map(([tone, d]) => <path key={tone} d={d} className={`tone-${tone}`} strokeWidth={0.9} />)}
      {drawn.levels.map(({ v, d }) => <path key={v} d={d} fill="none" stroke="var(--fold)" strokeWidth={1.1} strokeLinecap="round" strokeLinejoin="round" opacity={0.55} />)}
      <g fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d={creases} stroke="var(--crease)" transform="translate(-1.2,-1.6)" />
        <path d={creases} stroke="var(--fold)" />
      </g>
      <rect x={left} y={top} width={width} height={height} fill="none" stroke="var(--ink)" strokeWidth={1.2} />
    </g>
  )
})

type Name = LabelSpot & { line: string | null }
const typeSize = (narrow: boolean) => (narrow ? { title: 16, line: 11.5 } : { title: 21, line: 14 })

/** Where each region's name goes, and what the line below it says there. During a drag the names stay where they are. */
function useNames(
  roof: Roof, drawn: Drawn, size: { width: number; height: number }, pin: { income: number; cash: number }, thick: Segment[], withHome: boolean, still: boolean, narrow: boolean,
  lineAt: (by: Decider, at: { income: number; cash: number }) => string, says: Sayings,
): Name[] {
  const names = useRef<Name[]>([])
  const kept = useRef<Roof | null>(null)
  if (still || kept.current !== roof) {
    const type = typeSize(narrow)
    const around = [...thick, ...drawn.folds]
    // The dotted lines from the house to the side views. A phone has only the one going down.
    const { income: [, maxIncome], cash: [minCash, maxCash] } = roof.domain
    const drop: Segment[] = [[pin.income, pin.cash, pin.income, minCash], ...(narrow ? [] : [[pin.income, pin.cash, maxIncome, pin.cash] as Segment])]
    // Prices are printed along these edges, but none where every mix buys the same.
    const marginOf = (by: Decider) => ({ top: narrow ? 20 : 26, right: withHome ? 78 : by === 'down' || by === 'nothing' ? 0 : 48 })
    // The longest one is the one in the far corner.
    const longest = (by: Decider) => lineAt(by, { income: maxIncome, cash: maxCash }).length
    const place = (lines: boolean) => regionLabels(roof, size, (by) => ({
      width: Math.max(says[by][0].length * type.title * 0.48, lines ? longest(by) * type.line * 0.52 : 0),
      height: type.title + (lines ? type.line * 1.4 : 0),
    }), pin, around, marginOf, drop)
    // Where the name and its line don't both fit, try the name alone. A map with nothing on it has the reason at the top of the page.
    const both = roof.strips.some((strip) => strip.some((p) => p.spot.price > 0)) ? place(true) : []
    const alone = both.length < 4 ? place(false).filter((n) => !both.some((b) => b.decidedBy === n.decidedBy)) : []
    const under = (s: LabelSpot) => lineAt(s.decidedBy, { income: (s.x / size.width) * maxIncome, cash: (1 - s.y / size.height) * maxCash })
    names.current = [...both.map((s) => ({ ...s, line: under(s) })), ...alone.map((s) => ({ ...s, line: null }))]
    kept.current = roof
  }
  return names.current
}

/** Explains whatever has no name on the map itself. */
const Key = ({ entries, says, className, style }: { entries: ('home' | Decider)[]; says: Sayings; className: string; style?: CSSProperties }) => entries.length > 0 && (
  <ul className={`pointer-events-none flex flex-wrap gap-x-4 text-[0.8125rem] text-soft ${className}`} style={style}>
    {entries.map((k) => (
      <li key={k} className="flex h-5 items-center gap-1.5 whitespace-nowrap" data-testid="roof-key">
        {k === 'home' ? <span aria-hidden className="w-5 border-t-2 border-dashed border-ink" /> : <Swatch decidedBy={k} size="h-3 w-3" />}
        {keyText(k, says)}
      </li>
    ))}
  </ul>
)

/** Names and prices. They go on last, so their halo clears whatever line runs underneath. */
const PlanLabels = ({ edges, names, says, left, top, narrow }: { edges: ReturnType<typeof edgeLabels>; names: Name[]; says: Sayings; left: number; top: number; narrow: boolean }) => (
  <g pointerEvents="none">
    {[...edges.prices, ...(edges.home ? [edges.home] : [])].map(({ x, y, half, tone, text }) => (
      <Fragment key={`${text} ${y}`}>
        <Backing tone={tone} x={x} y={y - 6} width={2 * half} height={12} />
        <text x={x} y={y + 4.5} textAnchor="middle" className={`tabular-nums label-on-${tone}`} strokeWidth={5} fontWeight={text === edges.home?.text ? 600 : undefined}>{text}</text>
      </Fragment>
    ))}
    {names.map((n) => <RegionName key={n.decidedBy} spot={n} title={says[n.decidedBy][0]} left={left} top={top} type={typeSize(narrow)} />)}
  </g>
)

/** What someone chose that no mix of income and savings makes up for. `down`: some mixes would do with another down payment. */
const unable = (program: Scenario['program'], down: boolean) =>
  (program === 'cash' ? 'without a loan' : down ? (program === 'best' ? 'with this down payment' : 'with this loan and down payment')
    : program === 'best' ? 'with a loan' : 'with this loan')

/** What each region is called, and what that means. */
type Sayings = Record<Decider, readonly [name: string, line: string]>
const sayings = ({ program }: Pick<Scenario, 'program'>): Sayings => ({
  income: ['Income decides', 'Earn more and it climbs'],
  cash: ['Cash decides', 'Earning more adds nothing'],
  loanLimit: ['Loan limit decides', 'Extra price takes extra cash'],
  down: ['Down payment decides', 'A bigger one reaches further'],
  nothing: program === 'cash' ? ['No price works', 'Too little left for a home']
    : ['No loan works', program === 'best' ? 'Too little left for a home' : 'Too little for this loan'],
})
const DECIDERS = ['income', 'cash', 'loanLimit', 'down', 'nothing'] as const
const keyText = (k: 'home' | Decider, says: Sayings) => (k === 'home' ? 'This home' : says[k][0])

function RegionName({ spot, title, left, top, type }: { spot: Name; title: string; left: number; top: number; type: { title: number; line: number } }) {
  const { line } = spot
  const rows = [{ text: title, size: type.title, y: line ? -type.title * 0.1 : type.title * 0.35 }, ...(line ? [{ text: line, size: type.line, y: type.line * 1.25 }] : [])]
  return (
    <g transform={`translate(${left + spot.x},${top + spot.y})`} textAnchor="middle" strokeWidth={6}>
      {rows.map(({ text, size, y }) => (
        <Fragment key={text}>
          <Backing tone={spot.tone} x={0} y={y - size * 0.75} width={text.length * size * 0.5} height={size} />
          <text y={y} fontSize={size} className={`${text === title ? 'region-name ' : ''}label-on-${spot.tone}`}>{text}</text>
        </Fragment>
      ))}
    </g>
  )
}

/** Behind words on a flat line, which would show between the letters otherwise. Gold has several shades, but there the lines are steep. */
const Backing = ({ tone, x, width, ...box }: { tone: string; x: number; y: number; width: number; height: number }) =>
  (tone.startsWith('income') ? null : <rect x={x - width / 2} width={width} {...box} className={`tone-${tone}`} strokeWidth={0} />)

/** Every mix of income and cash that reaches the same price as the pin. */
const PriceLine = ({ d }: { d: string }) => (
  <g fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" data-testid="price-line">
    <path d={d} stroke="var(--crease)" strokeWidth={7} />
    <path d={d} stroke="var(--fold)" strokeWidth={3} />
  </g>
)

/** The same for the price of a home someone asked about. */
const HomeLine = ({ d }: { d: string }) => (
  <g fill="none" strokeLinejoin="round" pointerEvents="none" data-testid="home-line">
    <path d={d} stroke="var(--crease)" strokeWidth={6} />
    <path d={d} stroke="var(--fold)" strokeWidth={2.4} strokeDasharray="7 5" />
  </g>
)

/** The roof seen from one side: price against income (upright) or against cash (lying down). */
const Elevation = memo(function Elevation({ runs, along, up, base, upright = false }: { runs: Run[]; along: Scale; up: Scale; base: number; upright?: boolean }) {
  const at = ([v, price]: [number, number]): [number, number] => (upright ? [along(v), up(price)] : [up(price), along(v)])
  const foot = (v: number): [number, number] => (upright ? [along(v), base] : [base, along(v)])
  const parts: Stretch[] = stretches(runs)
  const ends = [runs[0].from, runs[runs.length - 1].to]
  return (
    <g pointerEvents="none">
      {parts.map((s, i) => (
        <path key={i} className={`tone-${s.tone} wash`} d={`${polyline([foot(s.points[0][0]), ...s.points.map(at), foot(s.points[1][0])])}Z`} />
      ))}
      {parts.map((s, i) => <path key={i} className={`line-${s.tone}`} fill="none" strokeWidth={3} strokeLinecap="round" d={polyline(s.points.map(at))} />)}
      <path d={polyline(ends.map(foot) as [number, number][])} stroke="var(--ink)" strokeWidth={1.2} />
    </g>
  )
})

/** The income knob only goes sideways, so a finger that goes up or down from it may still scroll the page. */
function Knob({ x, y, active, handle, testId }: { x: number; y: number; active: boolean; handle: Handle; testId: string }) {
  return (
    <g transform={`translate(${x.toFixed(1)},${y.toFixed(1)})`} style={{ cursor: active ? 'grabbing' : 'grab' }} data-handle={handle} data-grab={handle === 'side' || undefined} data-testid={testId}>
      <circle r={22} fill="transparent" />
      <circle r={active ? 9.5 : 8} fill="var(--pin)" stroke="var(--fold)" strokeWidth={2.6} />
    </g>
  )
}

function Pin({ x, y, active, focused }: { x: number; y: number; active: boolean; focused: boolean }) {
  return (
    <g transform={`translate(${x.toFixed(1)},${y.toFixed(1)})`} style={{ cursor: active ? 'grabbing' : 'grab' }} data-handle="plan" data-grab data-testid="pin">
      <circle r={24} fill="transparent" />
      {focused && <circle r={26} fill="none" stroke="var(--focus)" strokeWidth={3} />}
      <circle r={active ? 20 : 18} fill="var(--pin)" stroke="var(--fold)" strokeWidth={3} />
      <path d="M-8 7.5V-1L0-9L8-1V7.5H2.6V1.6H-2.6V7.5Z" fill="var(--fold)" />
    </g>
  )
}
