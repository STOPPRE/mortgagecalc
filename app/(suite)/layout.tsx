import type { Metadata, Viewport } from 'next'
import { Cormorant_Garamond, Inter } from 'next/font/google'
import { SITE } from '@/mcp/view/contract'
import '../styles/atelier-tokens.css'
import '../styles/frame.css'
import '../styles/suite.css'

const body = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })
const editorial = Cormorant_Garamond({ subsets: ['latin'], style: ['normal', 'italic'], variable: '--font-cormorant', display: 'swap' })

export const metadata: Metadata = {
  // Chat apps need the full address of the preview picture.
  metadataBase: new URL(SITE),
  title: 'FinCast: calculators for big money decisions',
  description: 'Calculators for the money decisions that take years to play out: the home you can afford, what your savings could grow to, when a loan is paid off, and what starting early is worth.',
  openGraph: { type: 'website', siteName: 'FinCast' },
  twitter: { card: 'summary_large_image' },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f6f2e9' },
    { media: '(prefers-color-scheme: dark)', color: '#0d1c27' },
  ],
}

/**
 * Runs before the first paint. The mortgage calculator once lived at the root, so a link with a buyer's numbers after the #
 * goes on to its page. Then it picks the theme: the one chosen here once, or else the device's, also when that changes later.
 * On a calculator's page it hides the example while saved numbers are on their way in, for four seconds at most. A page that is
 * loaded but not on screen, such as a background tab, shows its finished state and plays nothing.
 */
const beforePaint = `(function(d){
var l=location,saved;
if(l.pathname==='/'&&l.hash.indexOf('=')>0){l.replace('/mortgage'+l.search+l.hash);return}
var m=matchMedia('(prefers-color-scheme: dark)');
function pick(){var t;try{t=localStorage.getItem('theme')}catch(e){}d.dataset.theme=t||(m.matches?'dark':'light')}
pick();m.addEventListener('change',pick);
try{saved=localStorage.getItem('fincast'+l.pathname.replace('/','.'))}catch(e){}
if(l.pathname!=='/'&&(saved||l.hash.indexOf('=')>0)){d.dataset.restoring='';setTimeout(function(){delete d.dataset.restoring},4000)}
function away(){d.toggleAttribute('data-offscreen',document.visibilityState==='hidden')}
away();document.addEventListener('visibilitychange',away);
})(document.documentElement)`

export default function SuiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${editorial.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: beforePaint }} />
      </head>
      <body>{children}</body>
    </html>
  )
}
