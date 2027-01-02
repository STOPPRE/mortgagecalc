import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DEFAULT_SCENARIO, listed, placeName, type Area, type ProgramId } from '@/engine'
import { fromHash, toHash, unread } from '@/lib/link'
import { loadArea, type Find } from './places'
import { changed, type Change, type Numbers } from './use-answer'

const START = { scenario: DEFAULT_SCENARIO, homePrice: null, extra: 0, rise: 0 }

/** From here on the page says that a place is loading. Said any sooner, it would only flicker. */
const SLOW = 800
const TOO_SLOW = 15_000

/** A line at the bottom of the screen: what just happened, and the way back or another try. */
export interface Note {
  text: string
  action?: string
  run?: () => void
  /** Is still true once a number is typed. */
  stays?: boolean
}

interface Trip {
  /** What to call the place until it is here. */
  name: string
  find: Find
  arrive: (area: Area) => void
  /** What the page shows for as long as the place is missing. */
  meanwhile?: string
}

/**
 * `__NA` is how Next marks its own entries in the browser's history. What is written without it, Next writes again a few milliseconds later, and by then that
 * can go into the entry of a link that was opened in between. The rest of what Next keeps in an entry, the page's tree, stays out. With it, Next writes the
 * address once more when the browser brings the page back from its memory, and that can undo a number the page has only just written. Next needs the tree for
 * Back and Forward over `next/link`, and none leads to this page or away from it.
 */
const write = (hash: string) => history.replaceState({ __NA: true }, '', hash ? `#${hash}` : location.pathname + location.search)
export const hashOf = ({ area, wanted, ...rest }: Numbers) => toHash({ ...rest, areaId: wanted ?? area.id })

/** A buyer's numbers and every way to change them: typing, places, links, Start over and Undo. */
export function useNumbers(startArea: Area) {
  const [now, setNow] = useState<Numbers>({ ...START, area: startArea })
  const [note, setNote] = useState<Note | null>(null)
  /** What keeps the place in the link. A line of its own, so that it doesn't push aside what someone just did. */
  const [linkNote, setLinkNote] = useState<Note | null>(null)
  /** The link that was opened, for as long as the page says which part of it can't be read. */
  const [opened, setOpened] = useState('')
  /** False until the numbers in a link are all here. */
  const [ready, setReady] = useState(false)
  /** The page has read its link. The boxes wait for that with what was typed on a slow connection. See `useEarly`. */
  const [awake, setAwake] = useState(false)
  const latest = useRef(now)
  latest.current = now

  /** The trip to a place that is under way. Whatever someone does about the place next ends it, so the last thing they did wins. */
  const trip = useRef<AbortController | null>(null)
  /** Is a place on its way that the address doesn't name yet? It does name the place from a link. */
  const [travels, setTravels] = useState(false)
  const endTrip = useCallback(() => {
    trip.current?.abort()
    trip.current = null
    setTravels(false)
    setReady(true)
  }, [])
  const settle = useCallback((area: Area) => setNow((n) => ({ ...n, area, wanted: undefined })), [])

  /** The trip to the place in a link. */
  const linked = useCallback((id: string): Trip => ({
    name: 'The place in this link', find: (stop) => loadArea(id, stop), arrive: settle, meanwhile: 'These are US averages.',
  }), [settle])

  /** Goes to a place once it is found. True if that is over, and false if something else came first or there is no such place. */
  const goTo = useCallback(async (to: Trip, stop = new AbortController()): Promise<boolean> => {
    trip.current?.abort()
    trip.current = stop
    setTravels(!to.meanwhile)
    const tell = to.meanwhile ? setLinkNote : setNote
    const say = (what: string) => `${to.name} ${what}.${to.meanwhile ? ` ${to.meanwhile}` : ''}`
    const loading: Note = { text: say('is loading'), stays: true }
    const slow = setTimeout(() => { tell(loading); setReady(true) }, SLOW)
    let late = false
    const end = setTimeout(() => { late = true; stop.abort() }, TOO_SLOW)
    const found = await to.find(stop.signal).catch(() => undefined)
    clearTimeout(slow)
    clearTimeout(end)
    tell((n) => (n === loading ? null : n))
    // Another trip took over, or something else made it pointless.
    if (trip.current !== stop) return false
    setTravels(false)
    const calledOff = stop.signal.aborted && !late
    if (found && typeof found !== 'string' && !calledOff) to.arrive(found)
    else {
      if (typeof found === 'string') setNote({ text: found })
      else if (found !== null && !calledOff) tell({ text: say('didn’t load'), action: 'Try again', run: () => void goTo(to) })
      // It came to nothing, and it had ended the trip to the place in the link. So that one goes on.
      const { wanted } = latest.current
      if (!to.meanwhile && wanted) void goTo(linked(wanted))
    }
    if (found === null || calledOff) return false
    setReady(true)
    return true
  }, [linked])
  const goToLinked = useCallback((id: string) => goTo(linked(id)), [goTo, linked])

  /** Changes several numbers at once, says what happened and offers the way back. */
  const jump = useCallback((change: (n: Numbers) => Partial<Numbers>, text: string) => {
    const back = latest.current
    // The second half of a double click changes nothing. The offer from the first one stays, since only that leads back.
    if (!back.wanted && hashOf({ ...back, ...change(back) }) === hashOf(back)) return
    const run = () => {
      endTrip()
      setNow({ ...back, moved: undefined })
      if (back.wanted) void goToLinked(back.wanted)
    }
    setNote({ text, action: 'Undo', run })
    setNow((n) => ({ ...n, ...change(n) }))
  }, [endTrip, goToLinked])

  /** A number changed by hand. Undo would take that back too, so it goes away. */
  const edit = useCallback((change: (n: Numbers) => Partial<Numbers>) => {
    setNote((n) => (n?.stays ? n : null))
    // So does what is said about the link, but not for a number from before the page was ready: nobody has seen it yet. See `useEarly`.
    if (!document.querySelector('[data-early]')) setOpened('')
    setNow((n) => ({ ...n, ...change(n) }))
  }, [])
  const change = useCallback((next: Change) => edit((n) => ({ scenario: { ...n.scenario, ...changed(n.scenario, next) } })), [edit])
  /** The same, from the main chart. */
  const move = useCallback((to: Change) => edit((n) => {
    const scenario = { ...n.scenario, ...changed(n.scenario, to) }
    return { scenario, moved: { scenario, area: n.area } }
  }), [edit])
  const choose = useCallback((program: ProgramId | 'best') => change({ program }), [change])
  const setHomePrice = useCallback((homePrice: number | null) => edit(() => ({ homePrice })), [edit])
  const setBill = useCallback((next: { extra?: number; rise?: number }) => edit(() => next), [edit])

  const apply = useCallback((next: Change, label: string) => jump((n) => ({ scenario: { ...n.scenario, ...changed(n.scenario, next) } }), label), [jump])
  /** A place named by hand. Leaving the box with one in it may not have been meant that way, so that can be taken back. */
  const pick = useCallback((name: string, find: Find, stop: AbortController, leaving: boolean) => goTo({
    name, find, arrive: (area) => {
      if (leaving) return jump(() => ({ area, wanted: undefined }), `Moved to ${placeName(area)}`)
      setNote(null)
      settle(area)
    },
  }, stop), [goTo, jump, settle])
  const moveTo = useCallback((fips: string, name: string) => {
    void goTo({ name, find: (stop) => loadArea(`fips-${fips}`, stop), arrive: (area) => jump(() => ({ area, wanted: undefined }), `Moved to ${name}`) })
  }, [goTo, jump])
  const startOver = () => {
    endTrip()
    setOpened('')
    jump(() => ({ ...START, area: startArea, wanted: undefined }), 'Started over')
  }

  /** Shows the numbers in a link right away, and its place once that is here. `inUse`: someone sees the page, and may be typing in it. */
  const openLink = useCallback((hash: string, inUse = false) => {
    const { areaId, ...saved } = fromHash(hash)
    const known = [startArea, latest.current.area].find((a) => a.id === (areaId ?? startArea.id))
    endTrip()
    setLinkNote(null)
    setNote(null)
    setOpened(hash)
    setNow({ ...saved, area: known ?? startArea, wanted: known ? undefined : areaId! })
    if (known) return
    // Out of sight for as long as nobody would call it slow, so that no price for the wrong place flashes by.
    if (!inUse) document.documentElement.dataset.restoring = ''
    setReady(false)
    void goToLinked(areaId!)
  }, [startArea, endTrip, goToLinked])

  useLayoutEffect(() => {
    // The boxes answer by themselves from here on. See the script in app/(mortgage)/layout.tsx.
    document.documentElement.dataset.awake = ''
    // On a slow connection the page is shown before this gets to read its link. That may be gone from the address by now, so the script has noted it down.
    // It goes back in right away, so that a reload finds it. From then on only the address counts, also when this runs again, as it does in `next dev`.
    const { link = location.hash } = document.documentElement.dataset
    if (link !== location.hash) write(link.slice(1))
    delete document.documentElement.dataset.link
    if (link.includes('=')) openLink(link, !('restoring' in document.documentElement.dataset))
    else setReady(true)
    setAwake(true)
    // `popstate` comes at the very moment the address changes. `hashchange` comes later, when the page may already have written its old numbers into the
    // link's own address. And between two addresses that look the same it doesn't come at all, so Back would do nothing.
    const follow = () => {
      const { hash } = location
      // Nothing after the # is the example. A link to a section of the page isn't a set of numbers.
      if (!hash || hash.includes('=')) openLink(hash)
    }
    addEventListener('popstate', follow)
    return () => removeEventListener('popstate', follow)
  }, [openLink])

  useEffect(() => {
    if (!ready) return
    // Safari allows 100 address changes in 30 seconds, so wait for a pause.
    const wait = setTimeout(() => write(hashOf(now)), 400)
    return () => clearTimeout(wait)
  }, [now, ready])

  /** The address bar gets it at the same moment: that is where the page sends those whose browser won't copy it. */
  const address = () => {
    const hash = hashOf(latest.current)
    write(hash)
    return `${location.origin}${location.pathname}#${hash}`
  }
  /** Those who wait for the link until a place is here. */
  const waiting = useRef<((link: string) => void)[]>([])
  useEffect(() => { if (!travels) waiting.current.splice(0).forEach((give) => give(address())) })
  /** The page's address with the numbers in it. With a place on its way, that is once it is here or won't come. */
  const link = () => (travels ? new Promise<string>((give) => { waiting.current.push(give) }) : address())
  /** Everything there is to say at the bottom of the screen, each with a way to close it. */
  const lost = unread(opened, hashOf(now))
  const notes = [
    { key: 'link', note: now.wanted === undefined ? null : linkNote, close: () => setLinkNote(null) },
    { key: 'lost', note: lost.length ? { text: `This link’s ${listed(lost)} can’t be read, so the page uses its own.` } : null, close: () => setOpened('') },
    { key: 'latest', note, close: () => setNote(null) },
  ].flatMap(({ note, ...rest }) => (note ? [{ ...rest, ...note }] : []))
  return { now, ready, awake, notes, link, change, move, choose, setHomePrice, setBill, apply, pick, moveTo, startOver }
}
