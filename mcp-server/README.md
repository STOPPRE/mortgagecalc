# Mortgage Affordability Calculator — MCP Server

A standalone MCP (Model Context Protocol) server that exposes the mortgage affordability calculator as a tool for Claude.

## Setup

```bash
cd mcp-server
npm install
npm run build
```

## Usage

### With Claude Code

```bash
claude mcp add afford-calc -- node /absolute/path/to/mcp-server/dist/index.js
```

### With Claude Desktop

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "afford-calc": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-server/dist/index.js"]
    }
  }
}
```

## Tool: `calculate_affordability`

Calculates the maximum home purchase price based on financial inputs.

### Required Parameters

| Parameter | Type | Description |
|-----------|------|-------------|
| `annual_income` | number | Annual gross income in dollars |
| `total_assets` | number | Total liquid assets/savings in dollars |
| `monthly_debts` | number | Existing monthly debt payments in dollars |

### Optional Parameters

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `interest_rate` | number | 6.5 | Mortgage interest rate (%) |
| `max_ltv` | number | 95 | Max loan-to-value ratio (%) |
| `property_tax_rate` | number | 1.8 | Annual property tax rate (%) |
| `insurance_rate` | number | 0.5 | Annual insurance rate (%) |
| `max_dti` | number | 36 | Max debt-to-income ratio (%) |
| `required_reserves` | number | 6 | Months of reserves required |

### Example Conversation

> **User:** How much house can I afford if I make $120,000/year, have $80,000 in savings, and pay $500/month in debts?
>
> **Claude:** _(calls calculate_affordability)_
>
> Based on your financial details, you can afford a home up to **$310,000**. Here's the breakdown:
> - Down payment: $15,500
> - Loan amount: $294,500
> - Monthly payment: $2,860 (P&I: $1,862, Tax: $465, Insurance: $129)
> - DTI ratio: 33.6%
