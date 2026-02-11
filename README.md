# Polymarket High-Probability Scanner

Scans all active Polymarket markets and identifies high-probability trades near expiration for consistent yield.

## Features

- Fetches all active markets from Polymarket Gamma API (public, no auth)
- Filters for high-probability outcomes (≥90%)
- Focuses on near-term expiration (≤7 days)
- Calculates effective and annualized yields
- Categorizes markets (politics, sports, crypto, other)
- Outputs ranked JSON and human-readable markdown

## Requirements

- Node.js 18+ (uses native fetch)
- pnpm

## Setup

```bash
# Install dependencies (currently none, uses only Node built-ins)
pnpm install

# Run scanner
node index.js
```

## Usage

```bash
node index.js
```

Results are saved to `output/`:
- `opportunities.json` - Full data, sorted by yield
- `opportunities.md` - Human-readable summary

## Output Format

Each opportunity includes:
- Market question and outcome
- Buy side (YES/NO) and price
- Probability
- Effective yield (short-term return)
- Annualized yield
- Days until expiration
- Volume and liquidity
- Risk category

## Filters

- **Min probability:** 90%
- **Max expiration:** 7 days
- **Min volume:** $1,000

Edit constants in `index.js` to adjust.

## Example Output

```
Fetching active markets from Polymarket...
Fetched 100 markets...
Fetched 200 markets...
Total active markets: 247
Analyzing for high-probability opportunities...
Found 12 opportunities

✓ Saved JSON to output/opportunities.json
✓ Saved markdown to output/opportunities.md

=== Summary ===
Total opportunities: 12
Best yield: 8.42% (Will X happen by Feb 15?)
```

## API Reference

- Base URL: https://gamma-api.polymarket.com
- Docs: https://docs.polymarket.com/developers/gamma-markets-api/overview
- Endpoint: GET /markets
- No authentication required

## License

MIT
