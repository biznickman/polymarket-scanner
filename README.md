# Polymarket High-Probability Scanner

Scans active Polymarket markets to find high-probability trades near expiration for consistent yield.

## Features

- Fetches all active markets from Polymarket Gamma API
- Filters for high-probability outcomes (≥90%)
- Focuses on near-term expiration (within 7 days)
- Excludes low-volume markets (< $1000)
- Calculates effective and annualized yields
- Categorizes by market type (politics, sports, crypto, other)
- Outputs ranked JSON and human-readable markdown

## Requirements

- Node.js ≥18.0.0 (for native fetch support)
- pnpm (or npm)

## Installation

```bash
# Install dependencies (none required for core functionality)
pnpm install
```

## Usage

```bash
# Run the scanner
node index.js

# Or use npm script
pnpm start
```

## Output

Results are saved to the `output/` directory:

- **`opportunities.json`** - Full ranked list of opportunities with all calculated fields
- **`summary.md`** - Human-readable markdown summary with top opportunities

## How It Works

1. **Fetch Markets** - Paginate through all active, non-closed markets via Gamma API
2. **Filter** - Apply probability (≥90%), expiration (≤7 days), and volume (≥$1000) filters
3. **Calculate Yields**:
   - Effective yield: `(1 - price) / price`
   - Annualized yield: `effective_yield * (365 / days_to_expiry)`
4. **Categorize** - Classify by keywords (politics, sports, crypto, other)
5. **Rank** - Sort by effective yield (highest first)
6. **Output** - Save JSON + markdown

## Configuration

Edit constants in `index.js`:

```javascript
const MIN_PROBABILITY = 0.90;      // Minimum outcome probability
const MAX_DAYS_TO_EXPIRY = 7;      // Maximum days until expiration
const MIN_VOLUME = 1000;            // Minimum market volume ($)
```

## Example Output

```
Polymarket High-Probability Scanner

Found 12 opportunities

=== Top 5 Opportunities ===

1. Will Bitcoin be above $50k on Feb 15?
   YES @ $0.9300 → 7.53% yield
   4.2 days | crypto

2. Will it snow in NYC this week?
   NO @ $0.9500 → 5.26% yield
   3.1 days | other
```

## API Reference

- **Base URL**: https://gamma-api.polymarket.com
- **Endpoint**: `/markets?limit=100&offset=0&active=true&closed=false`
- **Docs**: https://docs.polymarket.com/developers/gamma-markets-api/overview

## License

MIT
