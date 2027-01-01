/** The little house the charts share. Drawn from the middle of its base, with up as negative y. */

const WALLS = 0.68
const PITCH = 0.48

export const houseHeight = (w: number) => w * (WALLS + PITCH)

type Point = [number, number]

const outline = (w: number): Point[] => [
  [-w / 2, 0], [-w / 2, -w * WALLS], [0, -w * (WALLS + PITCH)], [w / 2, -w * WALLS], [w / 2, 0],
]

/** The bottom of the house, cut level so that it holds `share` of the whole area. */
function filled(w: number, share: number): Point[] {
  const walls = w * w * WALLS
  const roof = (w * w * PITCH) / 2
  const want = Math.min(1, Math.max(0, share)) * (walls + roof)
  if (want <= walls) {
    const h = want / w
    return [[-w / 2, 0], [-w / 2, -h], [w / 2, -h], [w / 2, 0]]
  }
  // Up in the roof the width shrinks, so the same area takes more height.
  const left = Math.sqrt(Math.max(0, 1 - (want - walls) / roof))
  const y = -w * (WALLS + PITCH * (1 - left))
  return [[-w / 2, 0], [-w / 2, -w * WALLS], [(-w / 2) * left, y], [(w / 2) * left, y], [w / 2, -w * WALLS], [w / 2, 0]]
}

const path = (points: Point[]) => `M${points.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}Z`

export const housePath = (w: number) => path(outline(w))
export const filledHousePath = (w: number, share: number) => path(filled(w, share))

/** Area of a shape, for checking that a fill says what it claims. */
export const areaOf = (points: Point[]) =>
  Math.abs(points.reduce((sum, [x, y], i) => { const [nx, ny] = points[(i + 1) % points.length]; return sum + x * ny - nx * y }, 0)) / 2

export { filled as filledHouse, outline as houseOutline }
