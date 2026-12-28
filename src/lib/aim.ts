// Is the mouse on its way to a list that opened beside the one it's on?
// Going there it cuts across the rows in between, and those must not take
// over. It is on its way when it moves towards the list's near edge and,
// carried on in the same straight line, would land on it.
export interface Spot { x: number; y: number }
export interface Edge { left: number; right: number; top: number; bottom: number }

/** How far above or below the list a line may land and still count: a hand isn't a ruler. */
const SLACK = 40

export function heading(from: Spot, to: Spot, list: Edge): boolean {
  const edge = from.x >= list.right ? list.right : from.x <= list.left ? list.left : undefined
  if (edge === undefined) return true // already over it, sideways
  const dx = to.x - from.x, away = edge - from.x
  if (!dx || Math.sign(dx) !== Math.sign(away || -1)) return false
  const y = from.y + (to.y - from.y) * (away / dx)
  return y >= list.top - SLACK && y <= list.bottom + SLACK
}
