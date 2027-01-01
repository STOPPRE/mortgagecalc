import type { ReactNode } from 'react'

/** The foot of every page: how it is worked out, and what it is not. */
export function Colophon({ children, credit }: { children: ReactNode; credit?: string }) {
  return (
    <footer className="colophon">
      <div>
        <p className="eyebrow">How it is worked out</p>
        {children}
      </div>
      <div>
        <p className="eyebrow">Read this first</p>
        <p>FinCast does arithmetic. It is not financial advice or a loan offer. Real returns, rates and costs vary and are not guaranteed.</p>
        {credit && <p className="colophon-credit">{credit}</p>}
      </div>
    </footer>
  )
}
