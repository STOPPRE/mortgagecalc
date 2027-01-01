import { Calculator } from '@/components/calculator/Calculator'
import { getMarket } from '@/server/market'

/** Made once, when the site is built: a server that was asleep hands it out at once, but takes seconds to work it out. `useMarket` brings this week's rates. */
export const dynamic = 'force-static'

/** Asks for them while the page's own scripts are still on their way. A preload link would do, but Safari then asks twice. */
const askEarly = `window.marketNow=fetch('/api/rates').then(function(r){return r.ok?r.json():null}).catch(function(){return null})`

export default async function Mortgage() {
  // Next loads this file even to hand out the finished page. The places take a second, so they are only loaded to make it.
  const { getArea, STATES, SURVEY_YEARS } = await import('@/server/places')
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: askEarly }} />
      <Calculator stored={await getMarket()} startArea={getArea('us')!} states={STATES} surveyYears={SURVEY_YEARS} />
    </>
  )
}
