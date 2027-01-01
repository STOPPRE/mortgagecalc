/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The pages are made once per deploy. A browser asks each time whether its copy is still good, and nothing on the way keeps one:
  // a page from before a deploy would look for scripts that are gone.
  headers: async () => ['/', '/mortgage', '/growth', '/payoff', '/early-or-late'].map((source) => ({ source, headers: [{ key: 'Cache-Control', value: 'private, no-cache' }] })),
}

module.exports = nextConfig
