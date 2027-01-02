/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // app/global-not-found.tsx, for addresses without a page. With two root layouts, Next shows its own bare page otherwise.
  experimental: { globalNotFound: true },
  // The pages are made once per deploy. A browser asks each time whether its copy is still good, and nothing on the way keeps one:
  // a page from before a deploy would look for scripts that are gone.
  headers: async () => [
    ...['/', '/mortgage', '/growth', '/payoff', '/early-or-late'].map((source) => ({ source, headers: [{ key: 'Cache-Control', value: 'private, no-cache' }] })),
    // The sign-in for the MCP server. No other site may show it in a frame and lead someone to press Allow, and its address goes nowhere.
    {
      source: '/connect',
      headers: [
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'" },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
      ],
    },
  ],
}

module.exports = nextConfig
