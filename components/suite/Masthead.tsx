import Link from 'next/link'
import type { ReactNode } from 'react'
import { CALCULATORS, type CalculatorId } from './calculators'
import { ThemeButton } from './ThemeButton'

/** The top of every page: the name, which leads home, the calculators, and what this page lets you do. */
export function Masthead({ here, tagline, children }: { here?: CalculatorId; tagline: string; children?: ReactNode }) {
  return (
    <header className="site-header">
      <div className="masthead">
        <Link className="wordmark" href="/" aria-label="FinCast, home">FinCast</Link>
        <div className="masthead-tools">
          {children}
          <ThemeButton />
        </div>
      </div>
      <div className="edition">
        <nav className="suite-nav" aria-label="Calculators">
          {CALCULATORS.map(({ id, name, href, ownLayout }) => {
            const props = { href, 'aria-current': id === here ? ('page' as const) : undefined }
            return ownLayout ? <a key={id} {...props}>{name}</a> : <Link key={id} {...props}>{name}</Link>
          })}
        </nav>
        <p className="tagline">{tagline}</p>
      </div>
    </header>
  )
}
