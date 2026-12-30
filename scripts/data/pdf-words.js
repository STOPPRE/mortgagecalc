// Prints every word of a PDF with its page and place, one per line: page, x, y and the word, with tabs between them.
//   osascript -l JavaScript scripts/data/pdf-words.js table.pdf
// It uses the PDF reader built into macOS, so there is nothing to install. y counts up from the foot of the page.
ObjC.import('PDFKit')
function run([path]) {
  const pdf = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(path))
  const out = []
  for (let p = 0; p < pdf.pageCount; p++) {
    const page = pdf.pageAtIndex(p)
    const text = ObjC.unwrap(page.string)
    for (const m of text.matchAll(/\S+/g)) {
      const { origin } = page.selectionForRange($.NSMakeRange(m.index, m[0].length)).boundsForPage(page)
      out.push([p + 1, origin.x.toFixed(1), origin.y.toFixed(1), m[0]].join('\t'))
    }
  }
  return out.join('\n')
}
