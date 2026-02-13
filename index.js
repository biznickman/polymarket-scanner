#!/usr/bin/env node

import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';

const BASE_URL = 'https://gamma-api.polymarket.com';
const CLOB_URL = 'https://clob.polymarket.com';
const OUTPUT_DIR = './output';

// CLI args
const args = process.argv.slice(2);
const noSpread = args.includes('--no-spread');
const WITH_SPREAD = !noSpread;

// Remove flags from positional args
const positional = args.filter(a => !a.startsWith('--'));
const MIN_PROBABILITY = parseFloat(positional[0]) || 0.90;
const MAX_DAYS_TO_EXPIRATION = parseInt(positional[1]) || 14;
const MIN_VOLUME = parseFloat(positional[2]) || 1000;

// Rate limiting for CLOB API
const CLOB_DELAY_MS = 50; // ms between CLOB requests
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// Category detection
const CATEGORIES = {
  politics: /election|president|congress|senate|governor|vote|political|democrat|republican|biden|trump/i,
  sports: /nfl|nba|nhl|mlb|soccer|football|basketball|sports|game|match|championship|super bowl/i,
  crypto: /bitcoin|ethereum|crypto|btc|eth|blockchain|defi|nft/i,
};

function categorizeMarket(question) {
  for (const [category, regex] of Object.entries(CATEGORIES)) {
    if (regex.test(question)) return category;
  }
  return 'other';
}

async function fetchMarkets(limit = 100, offset = 0) {
  const url = `${BASE_URL}/markets?limit=${limit}&offset=${offset}&active=true&closed=false`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`API error: ${response.status}`);
  return response.json();
}

async function getAllActiveMarkets() {
  const allMarkets = [];
  let offset = 0;
  const limit = 100;

  const now = new Date();
  const maxDate = new Date(now.getTime() + MAX_DAYS_TO_EXPIRATION * 24 * 60 * 60 * 1000);

  while (true) {
    const markets = await fetchMarkets(limit, offset);
    if (!markets || markets.length === 0) break;
    // Pre-filter to avoid OOM on 17K+ markets
    const filtered = markets.filter(m => {
      if (!m.endDate) return false;
      const end = new Date(m.endDate);
      return end >= now && end <= maxDate && parseFloat(m.volume || 0) >= MIN_VOLUME;
    });
    allMarkets.push(...filtered);
    if (offset % 500 === 0) console.log(`Scanned ${offset + markets.length} markets, kept ${allMarkets.length}...`);
    if (markets.length < limit) break;
    offset += limit;
  }
  console.log(`Total markets after pre-filter: ${allMarkets.length}`);

  return allMarkets;
}

async function fetchOrderBook(tokenId) {
  const url = `${CLOB_URL}/book?token_id=${tokenId}`;
  const response = await fetch(url);
  if (!response.ok) return null;
  return response.json();
}

function extractSpreadData(book) {
  if (!book) return null;

  // Bids sorted descending (highest first), asks sorted ascending (lowest first)
  const bids = (book.bids || []).sort((a, b) => parseFloat(b.price) - parseFloat(a.price));
  const asks = (book.asks || []).sort((a, b) => parseFloat(a.price) - parseFloat(b.price));

  const bestBid = bids.length > 0 ? parseFloat(bids[0].price) : null;
  const bestAsk = asks.length > 0 ? parseFloat(asks[0].price) : null;
  const askDepth = asks.length > 0 ? parseFloat(asks[0].size) * parseFloat(asks[0].price) : 0;

  if (bestBid === null || bestAsk === null) return null;

  const spread = bestAsk - bestBid;
  const midPrice = (bestBid + bestAsk) / 2;
  const spreadPct = midPrice > 0 ? (spread / midPrice) * 100 : 0;

  return { bestBid, bestAsk, spread, spreadPct, askDepth };
}

function calculateYield(price) {
  return ((1.0 - price) / price) * 100;
}

function calculateAnnualizedYield(yield_pct, daysToExpiration) {
  if (daysToExpiration <= 0) return 0;
  return (yield_pct * 365) / daysToExpiration;
}

function getDaysUntilExpiration(endDate) {
  const end = new Date(endDate);
  const now = new Date();
  return Math.ceil((end - now) / (1000 * 60 * 60 * 24));
}

function analyzeMarket(market) {
  const opportunities = [];

  if (!market.endDate || !market.outcomePrices || !market.outcomes) return opportunities;

  const daysToExpiration = getDaysUntilExpiration(market.endDate);
  if (daysToExpiration < 0 || daysToExpiration > MAX_DAYS_TO_EXPIRATION) return opportunities;

  const volume = parseFloat(market.volume || 0);
  if (volume < MIN_VOLUME) return opportunities;

  let outcomes, outcomePrices, clobTokenIds;
  try {
    outcomes = typeof market.outcomes === 'string' ? JSON.parse(market.outcomes) : market.outcomes;
    outcomePrices = typeof market.outcomePrices === 'string' ? JSON.parse(market.outcomePrices) : market.outcomePrices;
    clobTokenIds = typeof market.clobTokenIds === 'string' ? JSON.parse(market.clobTokenIds) : (market.clobTokenIds || []);
  } catch (e) {
    return opportunities;
  }

  if (!Array.isArray(outcomes) || !Array.isArray(outcomePrices)) return opportunities;

  outcomes.forEach((outcome, idx) => {
    const price = parseFloat(outcomePrices[idx]);

    if (price >= MIN_PROBABILITY) {
      const yieldPct = calculateYield(price);
      const annualizedYield = calculateAnnualizedYield(yieldPct, daysToExpiration);

      opportunities.push({
        marketId: market.conditionId || market.id,
        question: market.question,
        outcome,
        side: 'YES',
        buyPrice: price,
        probability: price,
        yieldPct,
        annualizedYield,
        daysToExpiration,
        expirationDate: market.endDate,
        volume,
        liquidity: parseFloat(market.liquidity || 0),
        category: categorizeMarket(market.question),
        tokenId: clobTokenIds[idx] || null,
        // Spread fields populated later
        bestBid: null,
        bestAsk: null,
        spread: null,
        spreadPct: null,
        netYield: null,
        annualizedNetYield: null,
        earlyExitYield: null,
        askDepth: null,
      });
    }
  });

  return opportunities;
}

async function enrichWithSpread(opportunities) {
  console.log(`\nEnriching ${opportunities.length} opportunities with CLOB order book data...`);
  // Process one at a time to minimize memory — order book data is fetched, extracted, then discarded
  let done = 0;
  let enriched = 0;

  for (const opp of opportunities) {
    if (opp.tokenId) {
      try {
        const book = await fetchOrderBook(opp.tokenId);
        const data = extractSpreadData(book);
        if (data) {
          opp.bestBid = data.bestBid;
          opp.bestAsk = data.bestAsk;
          opp.spread = data.spread;
          opp.spreadPct = data.spreadPct;
          opp.askDepth = data.askDepth;
          opp.netYield = data.bestAsk < 1.0 ? ((1.0 - data.bestAsk) / data.bestAsk) * 100 : 0;
          opp.annualizedNetYield = calculateAnnualizedYield(opp.netYield, opp.daysToExpiration);
          opp.earlyExitYield = data.bestAsk > 0 ? ((data.bestBid - data.bestAsk) / data.bestAsk) * 100 : 0;
          enriched++;
        }
      } catch (e) { /* skip failed lookups */ }
      await sleep(CLOB_DELAY_MS);
    }
    done++;
    if (done % 100 === 0) console.log(`  Enriched ${done}/${opportunities.length} (${enriched} with data)...`);
  }

  console.log(`Enriched ${enriched}/${opportunities.length} opportunities with spread data`);

  // Filter out unprofitable: net yield <= 0 after buying at ask
  const before = opportunities.length;
  const result = opportunities.filter(opp => {
    if (opp.bestAsk === null) return true;
    return opp.netYield > 0;
  });
  const filtered = before - result.length;
  if (filtered > 0) console.log(`Filtered out ${filtered} unprofitable opportunities (spread > yield)`);

  return result;
}

async function scanMarkets() {
  console.log('Fetching active markets from Polymarket...');
  const markets = await getAllActiveMarkets();
  console.log(`Total active markets: ${markets.length}`);

  console.log('Analyzing for high-probability opportunities...');
  let allOpportunities = [];

  for (const market of markets) {
    allOpportunities.push(...analyzeMarket(market));
  }

  console.log(`Found ${allOpportunities.length} pre-spread opportunities`);

  if (WITH_SPREAD && allOpportunities.length > 0) {
    allOpportunities = await enrichWithSpread(allOpportunities);
    // Sort by net yield descending
    allOpportunities.sort((a, b) => (b.netYield ?? b.yieldPct) - (a.netYield ?? a.yieldPct));
  } else {
    allOpportunities.sort((a, b) => b.yieldPct - a.yieldPct);
  }

  console.log(`\nFinal opportunities: ${allOpportunities.length}\n`);
  return allOpportunities;
}

function generateMarkdown(opportunities) {
  let md = '# Polymarket High-Probability Opportunities\n\n';
  md += `Generated: ${new Date().toISOString()}\n\n`;
  md += `Total opportunities found: ${opportunities.length}\n`;
  md += `Spread data: ${WITH_SPREAD ? 'Yes' : 'No'}\n\n`;

  if (opportunities.length === 0) {
    md += 'No opportunities matching criteria.\n';
    return md;
  }

  md += '## Top Opportunities\n\n';

  opportunities.slice(0, 20).forEach((opp, idx) => {
    md += `### ${idx + 1}. ${opp.question}\n\n`;
    md += `- **Outcome:** ${opp.outcome}\n`;
    md += `- **Buy Price (gamma):** $${opp.buyPrice.toFixed(3)}\n`;
    md += `- **Probability:** ${(opp.probability * 100).toFixed(1)}%\n`;
    md += `- **Yield (raw):** ${opp.yieldPct.toFixed(2)}%\n`;
    md += `- **Annualized Yield (raw):** ${opp.annualizedYield.toFixed(2)}%\n`;

    if (opp.bestAsk !== null) {
      md += `- **Best Bid:** $${opp.bestBid.toFixed(4)}\n`;
      md += `- **Best Ask:** $${opp.bestAsk.toFixed(4)}\n`;
      md += `- **Spread:** $${opp.spread.toFixed(4)} (${opp.spreadPct.toFixed(2)}%)\n`;
      md += `- **Net Yield (buy@ask→$1):** ${opp.netYield.toFixed(2)}%\n`;
      md += `- **Annualized Net Yield:** ${opp.annualizedNetYield.toFixed(2)}%\n`;
      md += `- **Early Exit Yield (buy@ask→sell@bid):** ${opp.earlyExitYield.toFixed(2)}%\n`;
      md += `- **Ask Depth:** $${opp.askDepth.toFixed(2)}\n`;
    }

    md += `- **Days to Expiration:** ${opp.daysToExpiration}\n`;
    md += `- **Volume:** $${opp.volume.toLocaleString()}\n`;
    md += `- **Category:** ${opp.category}\n`;
    md += `\n`;
  });

  // Summary by category
  md += '## Summary by Category\n\n';
  const byCategory = {};
  opportunities.forEach(opp => {
    if (!byCategory[opp.category]) byCategory[opp.category] = [];
    byCategory[opp.category].push(opp);
  });

  for (const [category, opps] of Object.entries(byCategory)) {
    const avgYield = opps.reduce((sum, o) => sum + (o.netYield ?? o.yieldPct), 0) / opps.length;
    md += `- **${category}**: ${opps.length} opportunities, avg ${WITH_SPREAD ? 'net ' : ''}yield ${avgYield.toFixed(2)}%\n`;
  }

  return md;
}

async function main() {
  try {
    await mkdir(OUTPUT_DIR, { recursive: true });

    const opportunities = await scanMarkets();

    const jsonPath = join(OUTPUT_DIR, 'opportunities.json');
    await writeFile(jsonPath, JSON.stringify(opportunities, null, 2));
    console.log(`✓ Saved JSON to ${jsonPath}`);

    const markdown = generateMarkdown(opportunities);
    const mdPath = join(OUTPUT_DIR, 'opportunities.md');
    await writeFile(mdPath, markdown);
    console.log(`✓ Saved markdown to ${mdPath}`);

    console.log('\n=== Summary ===');
    console.log(`Total opportunities: ${opportunities.length}`);
    if (opportunities.length > 0) {
      const best = opportunities[0];
      const yieldLabel = best.netYield !== null ? `net yield ${best.netYield.toFixed(2)}%` : `yield ${best.yieldPct.toFixed(2)}%`;
      console.log(`Best: ${yieldLabel} — ${best.question}`);
    }
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

main();
