# FinCast MCP server

Lets an AI agent do real US home-buying math: how much house someone can afford, whether a specific
home works, which loan is better, and where their budget goes furthest. It also projects savings, plans loan
payoffs and compares starting to invest early or late. It uses the same engine as the web pages, so both
always give the same answer.

It runs two ways, with the same tools:

| | Address | Good for |
|---|---|---|
| Web | `https://<your site>/api/mcp` | claude.ai, ChatGPT, anything remote. Nothing to install. You sign in with Google, and your account has to be on the list |
| Local | `mcp-server/dist/index.js` | Claude Code or Claude Desktop on your own machine. No sign-in |

## Connect it

**Claude Code, over the web**

```bash
claude mcp add --transport http mortgage https://<your site>/api/mcp
```

Then type `/mcp` in Claude Code and sign in.

**Claude Code, locally.** Build once from the project root, then add the file it makes:

```bash
npm install && npm run mcp:build
claude mcp add --transport stdio mortgage -- node /absolute/path/to/mcp-server/dist/index.js
```

**Claude Desktop.** After the same build, add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "mortgage": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-server/dist/index.js"]
    }
  }
}
```

**claude.ai.** Customize > Connectors > Add custom connector, then paste the web address and sign in with Google.

"The list for the MCP server" in the main README says who can sign in, and how to change that.

The built file is self-contained: it needs Node 20 or newer and nothing else. It looks up this week's
mortgage rates when it starts answering, and falls back to the ones it was built with if it can't.

## Tools

| Tool | Answers |
|---|---|
| `estimate_affordability` | "How much house can I afford?" The price, what is holding it down, and what would raise it most |
| `evaluate_home` | "Can I buy this one?" Yes or no at a given price, and what it would take |
| `compare_scenarios` | "This loan or that one?" 2 to 12 options side by side, with cost over the years you plan to stay |
| `find_affordable_places` | "Where could I buy?" Counties where at least half of the homes are within reach, highest home values first |
| `project_loan` | "What happens over time?" Payoff date, interest, when mortgage insurance ends, what extra payments save |
| `get_housing_market_data` | Current rates, and one place's home value, property tax, insurance and loan limits, each with its source |
| `project_growth` | "What will $500 a month become?" One plan, or two side by side, in future or today's dollars |
| `plan_loan_payoff` | "What if I pay $100 more a month?" When a car, student or other loan ends, and what extra payments save |
| `compare_start_ages` | "Is it too late to start?" Investing early and stopping against starting later and keeping on |

The home tools need two inputs at most: income and cash to find a price, or just the price to check a home.
Everything else has a sensible default, and every answer lists the defaults it used, so the agent can say
so or ask. Mistakes come back as a sentence the agent can act on ("Interest rate is in percent. For 6.5%,
enter 6.5, not 0.065.").

There are also two resources, `mortgage://methodology` and `mortgage://programs/{program}`, and a prompt,
`home_buying_checkup`.

## The chart in the chat

Chat apps that can show interactive views, such as claude.ai, Claude Desktop and ChatGPT, put a live chart next
to the answers of `estimate_affordability` and `evaluate_home`. People can drag the house, change any number, and
open up the loans and the full bill. The chart works out every change by itself, takes on the chat's own colors,
and tells the assistant what changed, so the conversation carries on from the new numbers. Claude Code and other
apps without views get the written answer, which has everything.

The page the chart runs in is built into `mcp/view/page.json`. After a change to `components/`, `engine/`,
`data/`, `app/globals.css` or `mcp/view/`, run `npm run mcp:view`. A test fails if you forget.

## Example

> We make $110,000, have $60,000 saved and owe $500 a month. What can we buy in Austin?

`estimate_affordability` with `{"annual_income_usd": 110000, "cash_available_usd": 60000, "monthly_debts_usd": 500, "location": "Austin, TX"}`
answers, with rates for the week of December 21, 2026:

```
Highest price in Austin, TX: $343,049.
Income decides this price. The monthly payment is at your limit. The next $1,000 of yearly income adds about $3,380; the next $1,000 saved adds about $837.
Loan: a conventional loan of $309,875 at 7.21% for 30 years, with $33,174 (9.67%) down.
Monthly: $2,800 = principal and interest $2,105 + mortgage insurance $83 + property tax $413 + home insurance $199.
Cash needed: $60,000 = down payment $33,174 + closing costs $10,026 + 6 months of reserves $16,800.
```

followed by the price at other debt levels, what would raise it, each loan type, and every assumption.

## Coming from version 1

`calculate_affordability` is gone. Use `estimate_affordability`: `annual_income` is now
`annual_income_usd`, `total_assets` is `cash_available_usd`, and `monthly_debts` is `monthly_debts_usd`.
The path to `dist/index.js` has not changed, so an existing setup only needs a rebuild.

## Limits

These are estimates from published lending rules, local averages and our own work on public records, not a loan offer.
It covers one-unit homes that the buyer will live in. It stores nothing about what people ask. Online, it keeps who is
allowed in and which apps they connected.

This product uses FHFA data but is neither endorsed nor certified by FHFA. Home insurance follows a price index of the Bureau of Labor
Statistics, and `get_housing_market_data` says when it was retrieved. BLS.gov cannot vouch for the data or analyses derived from these
data after the data have been retrieved from BLS.gov.
