import { useId, type ReactNode } from 'react'
import { clamp } from '@/components/suite/scale'
import { DURATION, lerpNumber } from '@/components/suite/motion'
import { useTween } from '@/components/suite/use-motion'

/**
 * The drawings on the home page: one thing per calculator, in its accent, that changes with the slider below it.
 * They are 560 by 250 and stand on a ground line at 222. The words beside them say the same, so screen readers skip them.
 */

const GROUND = 222
const count = (n: number) => Array.from({ length: n }, (_, i) => i)
/** Node and Safari can differ in the last digit of a sine, and React would draw the page again over it. */
const r = (n: number) => Math.round(n * 100) / 100
const share = (n: number) => r(clamp(n, 0, 1))
const useMoving = (target: number) => useTween(target, lerpNumber, DURATION.icon)

interface Shade { hatch: string; slate: string }
/** `children` gets the fills for shaded parts: one in the accent, one for what it is compared with. */
function Plate({ name, children }: { name: string; children: (shade: Shade, id: string) => ReactNode }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  return (
    <div className="drawing" data-testid={`drawing-${name}`} aria-hidden="true">
      <svg viewBox="0 0 560 250" focusable="false">
        <defs>
          {['hatch', 'slate'].map((kind) => (
            <pattern key={kind} id={`${id}-${kind}`} className={kind === 'slate' ? 'drawn-slate' : undefined} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line className="drawn-hatch" x1="0" y1="0" x2="0" y2="5" />
            </pattern>
          ))}
        </defs>
        {children({ hatch: `url(#${id}-hatch)`, slate: `url(#${id}-slate)` }, id)}
      </svg>
    </div>
  )
}

/** An outline over its own tint. */
const Shape = ({ d, fill = 'drawn-tint' }: { d: string; fill?: string }) => <><path className={fill} d={d} /><path className="drawn-line" d={d} /></>

function Tree({ x, h, hatch }: { x: number; h: number; hatch: string }) {
  const [rx, ry, top] = [r(h * 0.27), r(h * 0.36), r(GROUND - h * 1.02)]
  return (
    <g transform={`translate(${r(x)} 0)`}>
      <path className="drawn-line" d={`M0 ${GROUND}V${r(GROUND - h * 0.3)}`} />
      <path className="drawn-tint" d={`M0 ${top}a${rx} ${ry} 0 0 1 0 ${2 * ry}a${rx} ${ry} 0 0 1 0 ${-2 * ry}`} />
      <path fill={hatch} d={`M0 ${top}a${rx} ${ry} 0 0 1 0 ${2 * ry}a${r(rx * 1.5)} ${r(ry * 1.25)} 0 0 0 0 ${-2 * ry}`} />
      <path className="drawn-line" d={`M0 ${top}a${rx} ${ry} 0 0 1 0 ${2 * ry}a${rx} ${ry} 0 0 1 0 ${-2 * ry}`} />
    </g>
  )
}

const BAY = 48
/** A house with more windows the more it may cost. `bays` is how many stand side by side, from 2 to 7. */
export function House({ bays }: { bays: number }) {
  const n = useMoving(bays)
  const w = n * BAY
  const [left, right] = [r(280 - w / 2), r(280 + w / 2)]
  const chimney = r(left + w * 0.72)
  const pane = (x: number, y: number, h: number) => <><Shape d={`M${x - 9} ${y}h18v${h}h-18z`} /><path className="drawn-line" d={`M${x} ${y}v${h}M${x - 9} ${y + h / 2}h18M${x - 12} ${y + h + 3}h24`} /></>
  return (
    <Plate name="mortgage">
      {({ hatch }) => (
        <>
          <Tree x={left - 58} h={118} hatch={hatch} /><Tree x={right + 48} h={84} hatch={hatch} /><Tree x={right + 84} h={56} hatch={hatch} />
          <Shape d={`M${chimney} 64V40h18v24`} /><path className="drawn-line" d={`M${chimney - 3} 40h24`} />
          <path className="drawn-paper" d={`M${left} 118H${right}V${GROUND}H${left}Z`} /><path fill={hatch} d={`M${right - 10} 118h10v104h-10z`} /><path className="drawn-line" d={`M${left} 118H${right}V${GROUND}H${left}Z`} />
          <path className="drawn-solid" d={`M${left - 12} 118L${left + 20} 62H${right - 20}L${right + 12} 118Z`} />
          {count(5).map((i) => <path key={i} className="drawn-knock" d={`M${r(left - 5 + i * 5.7)} ${107 - i * 10}H${r(right + 5 - i * 5.7)}`} />)}
          {count(Math.ceil(n)).map((i) => {
            const x = r(left + (i + 0.5) * BAY)
            // The door stands in the middle, in place of a window or between two.
            return <g key={i} opacity={share(n - i)}>{pane(x, 128, 26)}<g opacity={share((Math.abs(x - 280) - 11) / 9)}>{pane(x, 174, 28)}</g></g>
          })}
          <path className="drawn-solid" d={`M269 ${GROUND}v-38a11 11 0 0 1 22 0v38z`} /><circle className="drawn-paper" cx="286" cy="204" r="1.6" />
          <path className="drawn-line" d={`M20 ${GROUND}H540`} /><path className="drawn-faint" d="M60 229H230M262 229H500M120 236H210M330 236H440" />
        </>
      )}
    </Plate>
  )
}

const LEAF = 'M0 0C10 -16 34 -18 50 0C34 18 10 16 0 0Z'
const Leaf = ({ at, size, turn, shade }: { at: [x: number, y: number]; size: number; turn: number; shade: string }) => (
  <g transform={`translate(${r(at[0])} ${r(at[1])}) rotate(${turn}) scale(${r(size)})`}>
    <path className="drawn-tint" d={LEAF} /><path fill={shade} d="M0 0C10 16 34 18 50 0Z" /><path className="drawn-line" d={`${LEAF}M0 0H42`} />
  </g>
)

function Potted({ x, size, label, lead, shade }: { x: number; size: number; label: string; lead?: boolean; shade: string }) {
  const h = 28 + 126 * useMoving(size)
  const pot = lead ? 'drawn-solid' : 'drawn-paper'
  return (
    <g className={lead ? undefined : 'drawn-slate'} transform={`translate(${x} 0)`}>
      <path className="drawn-line" d={`M0 178V${r(188 - h)}`} />
      {count(6).map((i) => {
        // A pair of leaves opens once the stem has grown past it.
        const open = clamp((h - 18 - i * 22) / 22, 0, 1) * (1.15 - i * 0.1)
        return open > 0 && <g key={i}><Leaf at={[0, 170 - i * 22]} size={open} turn={-28} shade={shade} /><g transform="scale(-1 1)"><Leaf at={[0, 161 - i * 22]} size={open} turn={-32} shade={shade} /></g></g>
      })}
      <Leaf at={[0, 190 - h]} size={0.55} turn={-90} shade={shade} />
      <Shape fill={pot} d="M-34 176h68l-9 46h-50z" /><Shape fill={pot} d="M-39 168h78v13h-78z" />
      <text className={lead ? 'drawn-text knock' : 'drawn-text'} y="207">{label}</text>
    </g>
  )
}
/** Two plants that grow with what the savings become. Sizes go from 0 to 1. */
export const Plants = ({ lead, other }: { lead: { size: number; label: string }; other: { size: number; label: string } }) => (
  <Plate name="growth">
    {({ hatch, slate }) => <><Potted x={184} {...other} shade={slate} /><Potted x={376} {...lead} lead shade={hatch} /><path className="drawn-line" d={`M20 ${GROUND}H540`} /><path className="drawn-faint" d="M90 229H270M310 229H470" /></>}
  </Plate>
)

/** A link for each year of the loan. The years no longer needed have come off and lie on the ground. */
export function Chain({ years, held }: { years: number; held: number }) {
  const now = useMoving(held)
  return (
    <Plate name="payoff">
      {() => (
        <>
          <path className="drawn-faint" d={`M20 ${GROUND}H540`} />
          {count(years).map((i) => {
            const off = share(i + 1 - now)
            const along = (Math.PI * i) / Math.max(1, years - 1)
            const [x, y] = [lerpNumber(4 + i * 45, 508 - (years - 1 - i) * 74, off), lerpNumber(92 + 26 * Math.sin(along), 200, off)]
            const turn = lerpNumber(Math.cos(along) * 9, [0, 3, -3, 2][i % 4], off)
            /** Every other link is seen from its side, until it lies flat. */
            const front = i % 2 ? off : 1
            return (
              <g key={i} data-off={off === 1 || undefined} transform={`translate(${r(x)} ${r(y)}) rotate(${r(turn)})`} opacity={r(1 - off * 0.5)}>
                {front > 0 && <g opacity={front}><rect className="drawn-link" x="-31" y="-16" width="62" height="32" rx="16" /><rect className="drawn-link inner" x="-31" y="-16" width="62" height="32" rx="16" /></g>}
                {front < 1 && <g opacity={r(1 - front)}><rect className="drawn-solid" x="-29" y="-5" width="58" height="10" rx="5" /><path className="drawn-knock" d="M-20 -1.5H14" /></g>}
              </g>
            )
          })}
        </>
      )}
    </Plate>
  )
}

function Glass({ x, left, lead, shade, id }: { x: number; left: number; lead?: boolean; shade: string; id: string }) {
  const now = clamp(useMoving(left), 0, 1)
  const [above, below] = [r(74 * Math.sqrt(now)), r(212 - 62 * Math.sqrt(1 - now * 0.86))]
  const side = (s: 1 | -1) => `M${46 * s} 38C${46 * s} 92 ${5 * s} 104 ${5 * s} 126C${5 * s} 148 ${46 * s} 160 ${46 * s} 212`
  return (
    <g className={lead ? undefined : 'drawn-slate'} transform={`translate(${x} 0)`}>
      <clipPath id={id}><path d="M-46 38C-46 92 -5 104 -5 126C-5 148 -46 160 -46 212H46C46 160 5 148 5 126C5 104 46 92 46 38Z" /></clipPath>
      <g clipPath={`url(#${id})`}>
        <rect className="drawn-paper" x="-50" y="30" width="100" height="190" />
        <rect className="drawn-sand" x="-50" y={r(124 - above)} width="100" height={above} /><rect fill={shade} x="12" y={r(124 - above)} width="40" height={above} />
        <path className="drawn-sand" d={`M0 ${below}L62 214H-62Z`} /><path className="drawn-sand-run" d={`M0 120V${below}`} />
      </g>
      <path className="drawn-line" d={`${side(-1)}${side(1)}M-58 40V210M58 40V210`} />
      <rect className="drawn-solid" x="-66" y="27" width="132" height="11" rx="2" /><rect className="drawn-solid" x="-66" y="211" width="132" height="11" rx="2" />
    </g>
  )
}
/** Two hourglasses. The sand still to run is the time each saver has, from 0 to 1. */
export const Hourglasses = ({ lead, other }: { lead: number; other: number }) => (
  <Plate name="early">
    {({ hatch, slate }, id) => <><path className="drawn-faint" d={`M60 ${GROUND + 7}H500`} /><Glass x={186} left={lead} lead shade={hatch} id={`${id}-a`} /><Glass x={374} left={other} shade={slate} id={`${id}-b`} /></>}
  </Plate>
)
