import { moneyWhole } from './format'
import { DURATION, lerpNumber } from './motion'
import { useTween } from './use-motion'

/** A dollar figure that counts to its new value whenever the inputs change. The server's page has the real one at once. */
export function CountedMoney({ value }: { value: number }) {
  const shown = useTween(value, lerpNumber, DURATION.icon)
  return <span className="counted">{moneyWhole(shown)}</span>
}
