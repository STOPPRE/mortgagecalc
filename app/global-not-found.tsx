import type { Metadata } from 'next'
import Link from 'next/link'
import SuiteLayout, { metadata as suite, viewport } from './(suite)/layout'
import { Masthead } from '@/components/suite/Masthead'

export const metadata: Metadata = { ...suite, title: 'Page not found | FinCast', openGraph: undefined }
export { viewport }

/** Any address without a page. The site has two root layouts, so this one brings its own. */
export default function NotFound() {
  return (
    <SuiteLayout>
      <div className="page">
        <Masthead tagline="No sign-in" />
        <main>
          <section className="home-hero" aria-labelledby="lost">
            <h1 id="lost" className="hero-title"><span>Nothing is</span> <em>at this address.</em></h1>
            <div>
              <p className="hero-lede">The link may be old or mistyped. All the calculators are on the home page.</p>
              <p className="lost-way"><Link className="button primary" href="/">Go to the home page</Link></p>
            </div>
          </section>
        </main>
      </div>
    </SuiteLayout>
  )
}
