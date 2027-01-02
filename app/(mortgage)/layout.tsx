import type { Metadata, Viewport } from 'next'
import { Cormorant_Garamond, Inter } from 'next/font/google'
import { SITE } from '@/mcp/view/contract'
import '../globals.css'
import '../styles/atelier-tokens.css'
import '../styles/frame.css'

const body = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })
const editorial = Cormorant_Garamond({ subsets: ['latin'], style: ['normal', 'italic'], variable: '--font-cormorant', display: 'swap' })

export const metadata: Metadata = {
  // Chat apps need the full address of the preview picture.
  metadataBase: new URL(SITE),
  title: 'How much house can you afford? | FinCast',
  description:
    'The highest home price your income, cash and lending rules allow, what holds it down, and what would raise it. With current mortgage rates and local property tax, insurance and loan limits.',
  openGraph: { type: 'website', url: '/mortgage' },
  twitter: { card: 'summary_large_image' },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0d1c27' },
  ],
}

/**
 * Runs before the first paint: picks the theme, opens the parts someone left open (`useOpen`), and hides the example numbers while a saved link loads. The theme is
 * the one chosen here once, or else the device's, also when that changes later. After four seconds without the page's
 * own script an example beats a blank page. Safari paints nothing until enough text is in place, though, and text that was
 * hidden when it came never counts, so the page is taken out and put back in. Only after that, and not while it is still
 * hidden, may anything ask where someone had scrolled to: the question puts the text in place. On a slow connection the
 * boxes can be typed in well before the page's own script is here. Until then this selects a box's text on focus, just as
 * `selectSoon` will, and keeps every text a box has had for `useEarly`, one to a line and with \r where it was left. A part that someone dragged over
 * stays selected. Enter leaves the box, and that does what it would later on. The charts' sliders take nothing over, so they are left alone.
 * The last link with numbers in it is noted as well, and so is an address with nothing after the #, which is the example. When `useNumbers` comes to read
 * it, it can be gone from the address: a link to a section of the page takes its place, or Next puts the address from before over it.
 * It listens at the window: as long as only this page's own part is missing, React lets no key through to its boxes.
 */
const beforePaint = `(function(d){
var m=matchMedia('(prefers-color-scheme: dark)');
function pick(){var t;try{t=localStorage.getItem('theme')}catch(e){}d.dataset.theme=t||(m.matches?'dark':'light')}
pick();m.addEventListener('change',pick);
try{d.dataset.open=JSON.parse(sessionStorage.getItem('fincast.mortgage.open')||'[]').join(' ')}catch(e){}
if(location.hash.indexOf('=')>0){d.dataset.restoring='';setTimeout(function(){if('awake' in d.dataset)return;var p=document.querySelector('main'),y=scrollY;
if(p){p.setAttribute('style','display:none');p.offsetHeight;p.removeAttribute('style')}delete d.dataset.restoring;scrollY===y||scrollTo(0,y)},4000)}
function on(what,run){addEventListener(what,function(e){'awake' in d.dataset||run(e.target,e.key)},true)}
var down;
addEventListener('mousedown',function(e){down=!e.button&&!e.ctrlKey},true);
addEventListener('mouseup',function(){down=false},true);
on('focus',function(b){if(!b.select)return;var v=b.value,done;
function s(){removeEventListener('keydown',s,true);removeEventListener('mouseup',soon,true);
done||b!==document.activeElement||b.value===v&&b.selectionEnd-b.selectionStart>1||b.select();done=1}
function soon(){requestAnimationFrame(function(){down||s()})}
b.addEventListener('input',function(){done=1},{once:true});
addEventListener('keydown',s,true);addEventListener('mouseup',soon,true);soon()});
on('keydown',function(b,key){key==='Enter'&&b.select&&b.blur()});
on('input',function(b){if(b.type==='range')return;var s=b.dataset;s.early=('early' in s?s.early:b.defaultValue||'')+'\\n'+b.value});
on('change',function(b){var s=b.dataset;'early' in s&&(s.early+='\\r')});
function note(){var h=location.hash;if(!h||h.indexOf('=')>0)d.dataset.link=h}
note();on('popstate',note);
})(document.documentElement)`

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${editorial.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: beforePaint }} />
      </head>
      <body>{children}</body>
    </html>
  )
}
