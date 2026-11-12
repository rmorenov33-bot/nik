/*
 * Case-card generator — on-brand "result cards" for the portfolio / proposals.
 *
 * HOW TO USE (Nikita's Claude):
 *   1. Edit the `cards` array below: each card has an eyebrow (industry · channel),
 *      a hero number + rest, up to 4 stat tiles [value, label], and a one-line desc.
 *   2. Run:  node render_cards.js
 *   3. PNGs (2400x1800) appear in ./out — attach them to proposals or portfolio.
 *
 * REQUIREMENTS: Node + Playwright + Chromium. In the Claude cloud session these are
 * pre-installed — require('playwright') and chromium.launch() work with no setup.
 * (If ever missing: `npm i playwright` then `npx playwright install chromium`.)
 *
 * WORDING RULES still apply (see ../01_cases_and_numbers_EN.md and ../README.md §2):
 * RU search-ads = "search advertising (PPC)" (never name the platform / never call it Google);
 * the ROAS currency-exchange case = Telegram / paid social (never Meta); USD/EUR; medicine phrasing.
 *
 * BRAND TOKENS: dark #16171A, tiles #26282C, accent lime #C6F432 (hero number),
 * logo dot #7FA51A, text #F3F3EE / muted #8E9188 / #BFC2B8. Fonts: Unbounded + Manrope.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, 'out');

// ---- EDIT THIS ARRAY to make new cards -------------------------------------
const cards = [
  { file: 'card_smartglass.png',
    eyebrow: 'MANUFACTURING · SEARCH ADVERTISING (PPC)',
    heroNum: '596', heroRest: 'leads in 4 months',
    stats: [['$16','cost per lead (~4x cheaper)'],['10,314','clicks'],['~2,000','keywords · 1 keyword = 1 ad'],['x2','landing conversion (0.55% -> 1.1%)']],
    desc: 'New landing pages, call tracking and a tight keyword structure rolled out across 7 regions.', note: true },
  { file: 'card_cleaning.png',
    eyebrow: 'HOME SERVICES · SEARCH ADS + LANDING',
    heroNum: '3 weeks', heroRest: 'to profitability — from zero',
    stats: [['$25 -> $10','cost per lead'],['105','leads'],['10% -> 25%','lead-to-sale conversion'],['16.9%','landing page conversion']],
    desc: 'Launched a brand-new business from scratch: landing with a price calculator, sales scripts, full funnel.', note: true },
  { file: 'card_medical.png',
    eyebrow: 'HEALTHCARE (INCL. ADDICTION TREATMENT) · PPC',
    heroNum: 'up to 18%', heroRest: 'landing page conversion',
    stats: [['$48','cost per lead (peak season)'],['~4,000','keywords & ads'],['x4.4','traffic from content feeds'],['2x cheaper','leads from networks vs search']],
    desc: 'Rebuilt campaigns after an auto-targeting failure. Compliant medical ads, call tracking, end-to-end analytics.', note: true },
  { file: 'card_dental.png',
    eyebrow: 'DENTAL · SEARCH ADVERTISING (PPC)',
    heroNum: '10x', heroRest: 'one deal covers the monthly budget',
    stats: [['$12,500','average deal value'],['$65','cost per lead'],['11','qualified inquiries (month 1)'],['Search-only','geo + radius targeting']],
    desc: 'High-ticket orthodontics: call tracking, maps placement, weekly sync with the clinic sales team.', note: true },
  { file: 'card_olivenet_meta.png',
    eyebrow: 'HOME SECURITY (SPAIN) · META ADS + GOOGLE ADS',
    heroNum: '60 -> 30 EUR', heroRest: 'cost per acquisition — cut in half',
    stats: [['CRM-fed','optimized to real deal-stages, not clicks'],['0 -> scale','launched from scratch to a steady flow'],['9 months','stable lead flow, then nationwide'],['ES / EN / RU','multilingual, best market kept']],
    desc: 'Home-security company. I passed CRM deal-stages back into Meta so campaigns optimized toward sales-ready prospects — halving cost per acquisition while we scaled.', note: false },
];
// ----------------------------------------------------------------------------

function cardHTML(c) {
  const tiles = c.stats.map(([n,l]) => `<div class="tile"><div class="tnum">${n}</div><div class="tlbl">${l}</div></div>`).join('');
  return `<div class="card"><div class="top"><div class="logo">MOROZOV MARKETING<span class="dot">.</span></div><div class="eyebrow">${c.eyebrow}</div></div>
  <div class="hero"><span class="hnum">${c.heroNum}</span><span class="hrest">${c.heroRest}</span></div>
  <div class="grid">${tiles}</div>
  <div class="bottom"><div class="desc">${c.desc}</div>${c.note ? '<div class="note">Results shown in USD; amounts converted from local currency at the period rate.</div>' : ''}</div></div>`;
}

const html = `<!doctype html><html><head><meta charset="utf-8">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Unbounded:wght@600;700;800&family=Manrope:wght@400;600;700&display=swap" rel="stylesheet">
<style>
*{margin:0;padding:0;box-sizing:border-box}body{background:#0e0f11}
.card{width:1200px;height:900px;background:#16171A;color:#F3F3EE;padding:72px 76px;display:flex;flex-direction:column;font-family:'Manrope',system-ui,sans-serif;position:relative;overflow:hidden}
.card::after{content:'';position:absolute;right:-160px;top:-160px;width:520px;height:520px;background:radial-gradient(circle,rgba(198,244,50,0.10),rgba(198,244,50,0) 70%)}
.top{display:flex;justify-content:space-between;align-items:center;z-index:1}
.logo{font-weight:700;font-size:20px;letter-spacing:0.06em;color:#F3F3EE}.logo .dot{color:#7FA51A}
.eyebrow{font-weight:700;font-size:14px;letter-spacing:0.12em;color:#C6F432;text-align:right}
.hero{margin-top:52px;z-index:1;line-height:1.02}
.hnum{font-family:'Unbounded',sans-serif;font-weight:800;font-size:96px;color:#C6F432;display:block}
.hrest{font-family:'Unbounded',sans-serif;font-weight:600;font-size:38px;color:#F3F3EE;display:block;margin-top:12px}
.grid{margin-top:auto;display:grid;grid-template-columns:1fr 1fr;gap:20px;z-index:1}
.tile{background:#26282C;border:1px solid #30333a;border-radius:24px;padding:26px 30px}
.tnum{font-family:'Unbounded',sans-serif;font-weight:700;font-size:38px;color:#F3F3EE}
.tlbl{font-weight:600;font-size:17px;color:#8E9188;margin-top:8px}
.bottom{margin-top:32px;z-index:1}
.desc{font-weight:600;font-size:21px;color:#BFC2B8;line-height:1.45;max-width:1010px}
.note{font-weight:400;font-size:13px;color:#6B6E66;margin-top:14px}
</style></head><body>${cards.map(cardHTML).join('\n')}</body></html>`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  try { await page.evaluate(() => document.fonts.ready); } catch (e) {}
  await page.waitForTimeout(1500);
  const els = await page.$$('.card');
  for (let i = 0; i < els.length; i++) {
    await els[i].screenshot({ path: path.join(OUT, cards[i].file) });
    console.log('wrote', cards[i].file);
  }
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
