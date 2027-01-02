/** @type {import('tailwindcss').Config} */
module.exports = {
  // Only the mortgage page uses Tailwind. The rest of the suite has app/styles/suite.css. Both have app/styles/frame.css.
  content: ['./app/(mortgage)/**/*.{ts,tsx}', './components/{calculator,charts}/**/*.{ts,tsx}', './mcp/view/**/*.{ts,tsx}'],
  darkMode: ['selector', '[data-theme="dark"]'],
  // Tailwind takes `!link` in code for a class, and the rule it then writes has no selector, which stops Next's build.
  blocklist: ['!editable', '!btn', '!cell', '!link', '!title', '!subtitle', '!headline', '!opener', '!full'],
  // A finger leaves whatever it tapped looking hovered over, so `hover:` is for a mouse only.
  future: { hoverOnlyWhenSupported: true },
  theme: {
    extend: {
      // Every colour is a variable in app/globals.css, so both themes and the night section share one set of names.
      colors: Object.fromEntries(
        ['board', 'sheet', 'ink', 'soft', 'line', 'rule', 'cash', 'income', 'limit', 'plain', 'cash-ink', 'income-ink', 'limit-ink', 'lit', 'unlit', 'focus', 'bad', 'fold', 'accent']
          .map((name) => [name, `var(--${name})`]),
      ),
      fontFamily: {
        sans: ['var(--font-text)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        price: ['var(--font-price)'],
      },
    },
  },
}
