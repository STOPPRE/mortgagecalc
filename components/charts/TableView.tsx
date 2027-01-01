/** The numbers behind a chart, for anyone who would rather read them. */
export function TableView({ name, caption, head, rows, testId }: { name: string; caption: string; head: string[]; rows: (string | number)[][]; testId?: string }) {
  return (
    <details className="mt-2" data-testid={testId}>
      <summary className="link inline-flex min-h-11 cursor-pointer items-center text-soft print:no-underline [&::-webkit-details-marker]:hidden">{name}</summary>
      <div className="mt-2 max-h-[26rem] w-fit max-w-full overflow-auto border border-rule print:max-h-none print:overflow-visible" tabIndex={0} role="region" aria-label={caption}>
        <table className="border-collapse text-[0.9375rem] tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 bg-sheet print:static">
            <tr>{head.map((h, i) => <th key={h} scope="col" className={`whitespace-nowrap border-b border-rule px-3 py-2 font-medium ${i ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row[0]} className="border-b border-rule last:border-0">
                {row.map((cell, i) => i
                  ? <td key={i} className="whitespace-nowrap px-3 py-1.5 text-right">{cell}</td>
                  : <th key={i} scope="row" className="whitespace-nowrap px-3 py-1.5 text-left font-normal">{cell}</th>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
