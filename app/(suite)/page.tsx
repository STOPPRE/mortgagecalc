import { Home } from '@/components/home/Home'
import { mortgageExample } from '@/components/home/mortgage-example'

/** Made once, when the site is built. The mortgage card is worked out here, so that visitors don't download the lending rules. */
export const dynamic = 'force-static'

export default function HomePage() {
  return <Home mortgage={mortgageExample()} />
}
