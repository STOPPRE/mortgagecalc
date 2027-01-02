/**
 * The mark that identifies a scenario everywhere it appears.
 * Series 0 is the quiet slate comparison (dashed); series 1 is the gold measured mark.
 * Color follows the scenario, never its rank.
 */
export function SeriesKey({ series }: { series: number }) {
  return (
    <svg className={`series-key series-${series}`} width="22" height="10" viewBox="0 0 22 10" aria-hidden="true">
      <line x1="1" y1="5" x2="21" y2="5" />
    </svg>
  )
}
