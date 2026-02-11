#!/usr/bin/env node

import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';

const BASE_URL = 'https://gamma-api.polymarket.com';
const OUTPUT_DIR = './output';
// Configurable via CLI args: node index.js [minProb] [maxDays] [minVol]
const MIN_VOLUME = parseFloat(process.argv[4]) || 1000;
const MIN_PROBABILITY = parseFloat(process.argv[2]) || 0.90;
const MAX_DAYS_TO_EXPIRATION = parseInt(process.argv[3]) || 14;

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

  while (true) {
    const markets = await fetchMarkets(limit, offset);
    if (!markets || markets.length === 0) break;
    
    allMarkets.push(...markets);
    console.log(`Fetched ${allMarkets.length} markets...`);
    
    if (markets.length < limit) break;
    offset += limit;
  }

  return allMarkets;
}

function calculateYield(price) {
  // Buying at price, resolving at $1.00
  return ((1.0 - price) / price) * 100;
}

function calculateAnnualizedYield(yield_pct, daysToExpiration) {
  if (daysToExpiration <= 0) return 0;
  return (yield_pct * 365) / daysToExpiration;
}

function getDaysUntilExpiration(endDate) {
  const end = new Date(endDate);
  const now = new Date();
  const diffMs = end - now;
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

function analyzeMarket(market) {
  const opportunities = [];
  
  // Check if market has required fields
  if (!market.endDate || !market.outcomePrices || !market.outcomes) {
    return opportunities;
  }

  const daysToExpiration = getDaysUntilExpiration(market.endDate);
  
  // Filter by expiration window
  if (daysToExpiration < 0 || daysToExpiration > MAX_DAYS_TO_EXPIRATION) {
    return opportunities;
  }

  // Filter by volume
  const volume = parseFloat(market.volume || 0);
  if (volume < MIN_VOLUME) {
    return opportunities;
  }

  // Parse outcomes and prices (they're JSON strings)
  let outcomes, outcomePrices;
  try {
    outcomes = typeof market.outcomes === 'string' ? JSON.parse(market.outcomes) : market.outcomes;
    outcomePrices = typeof market.outcomePrices === 'string' ? JSON.parse(market.outcomePrices) : market.outcomePrices;
  } catch (e) {
    return opportunities;
  }

  if (!Array.isArray(outcomes) || !Array.isArray(outcomePrices)) {
    return opportunities;
  }

  // Analyze each outcome
  outcomes.forEach((outcome, idx) => {
    const price = parseFloat(outcomePrices[idx]);
    
    // High probability = high price (>= 0.90)
    if (price >= MIN_PROBABILITY) {
      const yieldPct = calculateYield(price);
      const annualizedYield = calculateAnnualizedYield(yieldPct, daysToExpiration);
      
      opportunities.push({
        marketId: market.conditionId || market.id,
        question: market.question,
        outcome: outcome,
        side: 'YES',
        buyPrice: price,
        probability: price,
        yieldPct: yieldPct,
        annualizedYield: annualizedYield,
        daysToExpiration: daysToExpiration,
        expirationDate: market.endDate,
        volume: volume,
        liquidity: parseFloat(market.liquidity || 0),
        category: categorizeMarket(market.question),
      });
    }
  });

  return opportunities;
}

async function scanMarkets() {
  console.log('Fetching active markets from Polymarket...');
  const markets = await getAllActiveMarkets();
  console.log(`Total active markets: ${markets.length}`);

  console.log('Analyzing for high-probability opportunities...');
  const allOpportunities = [];
  
  for (const market of markets) {
    const opportunities = analyzeMarket(market);
    allOpportunities.push(...opportunities);
  }

  // Sort by yield (descending)
  allOpportunities.sort((a, b) => b.yieldPct - a.yieldPct);

  console.log(`Found ${allOpportunities.length} opportunities\n`);

  return allOpportunities;
}

function generateMarkdown(opportunities) {
  let md = '# Polymarket High-Probability Opportunities\n\n';
  md += `Generated: ${new Date().toISOString()}\n\n`;
  md += `Total opportunities found: ${opportunities.length}\n\n`;

  if (opportunities.length === 0) {
    md += 'No opportunities matching criteria.\n';
    return md;
  }

  md += '## Top Opportunities\n\n';
  
  opportunities.slice(0, 20).forEach((opp, idx) => {
    md += `### ${idx + 1}. ${opp.question}\n\n`;
    md += `- **Outcome:** ${opp.outcome}\n`;
    md += `- **Buy Price:** $${opp.buyPrice.toFixed(3)}\n`;
    md += `- **Probability:** ${(opp.probability * 100).toFixed(1)}%\n`;
    md += `- **Yield:** ${opp.yieldPct.toFixed(2)}%\n`;
    md += `- **Annualized Yield:** ${opp.annualizedYield.toFixed(2)}%\n`;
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
    const avgYield = opps.reduce((sum, o) => sum + o.yieldPct, 0) / opps.length;
    md += `- **${category}**: ${opps.length} opportunities, avg yield ${avgYield.toFixed(2)}%\n`;
  }

  return md;
}

async function main() {
  try {
    // Create output directory
    await mkdir(OUTPUT_DIR, { recursive: true });

    // Scan markets
    const opportunities = await scanMarkets();

    // Save JSON
    const jsonPath = join(OUTPUT_DIR, 'opportunities.json');
    await writeFile(jsonPath, JSON.stringify(opportunities, null, 2));
    console.log(`✓ Saved JSON to ${jsonPath}`);

    // Save markdown
    const markdown = generateMarkdown(opportunities);
    const mdPath = join(OUTPUT_DIR, 'opportunities.md');
    await writeFile(mdPath, markdown);
    console.log(`✓ Saved markdown to ${mdPath}`);

    // Print summary
    console.log('\n=== Summary ===');
    console.log(`Total opportunities: ${opportunities.length}`);
    if (opportunities.length > 0) {
      console.log(`Best yield: ${opportunities[0].yieldPct.toFixed(2)}% (${opportunities[0].question})`);
    }

  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

main();
