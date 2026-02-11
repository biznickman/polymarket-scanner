#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BASE_URL = 'https://gamma-api.polymarket.com';
const MIN_PROBABILITY = 0.90;
const MAX_DAYS_TO_EXPIRY = 7;
const MIN_VOLUME = 1000;
const OUTPUT_DIR = path.join(__dirname, 'output');

/**
 * Fetch all active markets from Polymarket Gamma API
 * @param {number} limit - Results per page
 * @returns {Promise<Array>} All active markets
 */
async function fetchAllMarkets(limit = 100) {
  const markets = [];
  let offset = 0;
  let hasMore = true;

  console.log('Fetching markets from Polymarket...');

  while (hasMore) {
    const url = `${BASE_URL}/markets?limit=${limit}&offset=${offset}&active=true&closed=false`;
    
    try {
      const response = await fetch(url);
      
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      
      const batch = await response.json();
      
      if (!Array.isArray(batch) || batch.length === 0) {
        hasMore = false;
      } else {
        markets.push(...batch);
        offset += limit;
        console.log(`  Fetched ${markets.length} markets so far...`);
        
        // If we got fewer results than the limit, we've reached the end
        if (batch.length < limit) {
          hasMore = false;
        }
      }
    } catch (error) {
      console.error(`Error fetching markets at offset ${offset}:`, error.message);
      hasMore = false;
    }
  }

  console.log(`Total markets fetched: ${markets.length}\n`);
  return markets;
}

/**
 * Categorize market based on question text
 * @param {string} question - Market question
 * @returns {string} Category
 */
function categorizeMarket(question) {
  const q = question.toLowerCase();
  
  if (q.includes('trump') || q.includes('biden') || q.includes('election') || 
      q.includes('senate') || q.includes('congress') || q.includes('president')) {
    return 'politics';
  }
  if (q.includes('nfl') || q.includes('nba') || q.includes('mlb') || 
      q.includes('soccer') || q.includes('super bowl') || q.includes('championship')) {
    return 'sports';
  }
  if (q.includes('bitcoin') || q.includes('btc') || q.includes('ethereum') || 
      q.includes('eth') || q.includes('crypto')) {
    return 'crypto';
  }
  
  return 'other';
}

/**
 * Calculate days until expiration
 * @param {string} endDate - ISO date string
 * @returns {number} Days until expiration
 */
function getDaysToExpiry(endDate) {
  const now = new Date();
  const end = new Date(endDate);
  const diffMs = end - now;
  return diffMs / (1000 * 60 * 60 * 24);
}

/**
 * Calculate effective yield
 * @param {number} price - Current price (0-1)
 * @returns {number} Yield as decimal
 */
function calculateYield(price) {
  if (price >= 1 || price <= 0) return 0;
  return (1 - price) / price;
}

/**
 * Calculate annualized yield
 * @param {number} effectiveYield - Yield as decimal
 * @param {number} daysToExpiry - Days until expiration
 * @returns {number} Annualized yield as decimal
 */
function calculateAnnualizedYield(effectiveYield, daysToExpiry) {
  if (daysToExpiry <= 0) return 0;
  return effectiveYield * (365 / daysToExpiry);
}

/**
 * Process markets and find high-probability opportunities
 * @param {Array} markets - All markets
 * @returns {Array} Filtered and ranked opportunities
 */
function findOpportunities(markets) {
  const opportunities = [];

  for (const market of markets) {
    // Skip markets without required data
    if (!market.endDate || !market.outcomePrices || !market.outcomes) {
      continue;
    }

    // Check volume filter
    const volume = parseFloat(market.volume || 0);
    if (volume < MIN_VOLUME) {
      continue;
    }

    // Check expiration filter
    const daysToExpiry = getDaysToExpiry(market.endDate);
    if (daysToExpiry < 0 || daysToExpiry > MAX_DAYS_TO_EXPIRY) {
      continue;
    }

    // Check each outcome
    const prices = market.outcomePrices.split(',').map(p => parseFloat(p));
    const outcomes = market.outcomes.split(',');

    for (let i = 0; i < prices.length; i++) {
      const price = prices[i];
      const outcome = outcomes[i];

      // Check if probability meets threshold
      if (price >= MIN_PROBABILITY) {
        const effectiveYield = calculateYield(price);
        const annualizedYield = calculateAnnualizedYield(effectiveYield, daysToExpiry);

        opportunities.push({
          question: market.question,
          outcome: outcome,
          price: price,
          effectiveYield: effectiveYield,
          effectiveYieldPercent: (effectiveYield * 100).toFixed(2),
          annualizedYield: annualizedYield,
          annualizedYieldPercent: (annualizedYield * 100).toFixed(2),
          daysToExpiry: daysToExpiry.toFixed(2),
          volume: volume.toFixed(2),
          liquidity: market.liquidity ? parseFloat(market.liquidity).toFixed(2) : 'N/A',
          category: categorizeMarket(market.question),
          endDate: market.endDate,
          marketId: market.id || market.condition_id
        });
      }
    }
  }

  // Sort by effective yield (highest first)
  opportunities.sort((a, b) => b.effectiveYield - a.effectiveYield);

  return opportunities;
}

/**
 * Generate markdown summary
 * @param {Array} opportunities - Ranked opportunities
 * @returns {string} Markdown content
 */
function generateMarkdownSummary(opportunities) {
  const timestamp = new Date().toISOString();
  
  let md = `# Polymarket High-Probability Scanner Results\n\n`;
  md += `**Generated:** ${timestamp}\n\n`;
  md += `**Total Opportunities Found:** ${opportunities.length}\n\n`;
  md += `---\n\n`;

  if (opportunities.length === 0) {
    md += `No opportunities found matching criteria:\n`;
    md += `- Minimum probability: ${MIN_PROBABILITY * 100}%\n`;
    md += `- Maximum days to expiry: ${MAX_DAYS_TO_EXPIRY}\n`;
    md += `- Minimum volume: $${MIN_VOLUME}\n`;
    return md;
  }

  md += `## Top Opportunities\n\n`;

  opportunities.slice(0, 20).forEach((opp, index) => {
    md += `### ${index + 1}. ${opp.question}\n\n`;
    md += `- **Outcome:** ${opp.outcome}\n`;
    md += `- **Price:** $${opp.price.toFixed(4)}\n`;
    md += `- **Effective Yield:** ${opp.effectiveYieldPercent}%\n`;
    md += `- **Annualized Yield:** ${opp.annualizedYieldPercent}%\n`;
    md += `- **Days to Expiry:** ${opp.daysToExpiry}\n`;
    md += `- **Volume:** $${opp.volume}\n`;
    md += `- **Category:** ${opp.category}\n`;
    md += `- **Expires:** ${new Date(opp.endDate).toLocaleString()}\n\n`;
  });

  md += `---\n\n`;
  md += `## Summary by Category\n\n`;

  const byCategory = {};
  opportunities.forEach(opp => {
    if (!byCategory[opp.category]) {
      byCategory[opp.category] = [];
    }
    byCategory[opp.category].push(opp);
  });

  Object.keys(byCategory).forEach(category => {
    const opps = byCategory[category];
    const avgYield = opps.reduce((sum, o) => sum + o.effectiveYield, 0) / opps.length;
    md += `- **${category}:** ${opps.length} opportunities, avg yield ${(avgYield * 100).toFixed(2)}%\n`;
  });

  return md;
}

/**
 * Main execution
 */
async function main() {
  console.log('Polymarket High-Probability Scanner\n');
  console.log('Configuration:');
  console.log(`  Min Probability: ${MIN_PROBABILITY * 100}%`);
  console.log(`  Max Days to Expiry: ${MAX_DAYS_TO_EXPIRY}`);
  console.log(`  Min Volume: $${MIN_VOLUME}\n`);

  try {
    // Fetch markets
    const markets = await fetchAllMarkets();

    // Find opportunities
    console.log('Analyzing markets...');
    const opportunities = findOpportunities(markets);
    console.log(`Found ${opportunities.length} opportunities\n`);

    // Ensure output directory exists
    if (!fs.existsSync(OUTPUT_DIR)) {
      fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    }

    // Save JSON
    const jsonPath = path.join(OUTPUT_DIR, 'opportunities.json');
    fs.writeFileSync(jsonPath, JSON.stringify(opportunities, null, 2));
    console.log(`✓ Saved JSON to ${jsonPath}`);

    // Save markdown
    const markdown = generateMarkdownSummary(opportunities);
    const mdPath = path.join(OUTPUT_DIR, 'summary.md');
    fs.writeFileSync(mdPath, markdown);
    console.log(`✓ Saved summary to ${mdPath}`);

    // Print top 5 to console
    if (opportunities.length > 0) {
      console.log('\n=== Top 5 Opportunities ===\n');
      opportunities.slice(0, 5).forEach((opp, i) => {
        console.log(`${i + 1}. ${opp.question}`);
        console.log(`   ${opp.outcome} @ $${opp.price.toFixed(4)} → ${opp.effectiveYieldPercent}% yield`);
        console.log(`   ${opp.daysToExpiry} days | ${opp.category}\n`);
      });
    }

    console.log('Done!');
  } catch (error) {
    console.error('Fatal error:', error);
    process.exit(1);
  }
}

main();
