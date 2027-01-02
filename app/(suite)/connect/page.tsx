import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Connect, Notice } from '@/components/connect/Connect'
import { Masthead } from '@/components/suite/Masthead'
import { door } from '@/server/access'

export const metadata: Metadata = { title: 'Connect an assistant | FinCast', robots: { index: false }, openGraph: undefined }
export const dynamic = 'force-dynamic'

/** Where an app such as Claude sends someone to let it use the calculators. */
export default async function ConnectPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const guard = await door()
  const start = typeof guard === 'string' ? null : await guard.access.start(await searchParams)
  if (start?.kind === 'back') redirect(start.to)
  return (
    <div className="page">
      <Masthead tagline="For approved accounts" />
      <main className="connect">
        <p className="eyebrow">Connect an assistant</p>
        {start?.kind === 'ask' && typeof guard !== 'string'
          ? <Connect request={start.request} app={start.app} returnsTo={start.returnsTo} web={guard.web} />
          : <Notice>{start?.kind === 'wrong' ? start.message : 'Signing in isn’t set up on this server.'}</Notice>}
      </main>
    </div>
  )
}
