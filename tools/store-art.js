// Makes the Google Play store art in store/: feature graphic (1024x500) and phone screenshots (1080x1920).
// Start a server first:  python3 -m http.server 8123
// Then run:              node tools/store-art.js
// The screenshots use a made-up mid-campaign save (three level-3 bots, nine arenas won).
const { chromium } = require('playwright');
const path = require('path');
const URL = process.env.URL || 'http://localhost:8123/';
const OUT = path.join(__dirname, '..', 'store');

let id = 1; const inv = [];
const it = (cat, key, lvl) => { inv.push({ id, cat, key, lvl, spent: 100 }); return id++; };
const bot = (name, tactic, f, d, ws, pl, mo) => ({ name, tactic, slots: {
  frame: it('frame', f, 3), drive: it('drive', d, 3), weapons: ws.map((w) => it('weapon', w, 3)),
  plate: pl ? it('plate', pl, 3) : null, module: mo ? it('module', mo, 1) : null } });
const bots = [
  bot('Anvil', 'rush', 'warden', 'treads', ['grinder', 'scatter'], 'steel', 'patch'),
  bot('Spark', 'range', 'brick', 'hover', ['arc'], 'tin', 'overclock'),
  bot('Viper', 'flank', 'skiff', 'strider', ['rail'], null, 'booster'),
];
const stars = {}, beaten = [];
for (let i = 0; i < 9; i++) { beaten.push(i); stars[i] = i % 3 === 1 ? 3 : 7; }
const SAVE = { v: 2, credits: 2840, nextId: id, bays: 3, sel: 0, beaten, intro: true, stars, inv, bots };

(async () => {
  const br = await chromium.launch();
  // feature graphic: no alpha channel allowed, so take a plain screenshot of an opaque page
  const fp = await br.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
  await fp.goto(URL + 'tools/feature-graphic.html');
  await fp.waitForSelector('body[data-ready]'); await fp.evaluate(() => document.fonts.ready);
  await fp.screenshot({ path: `${OUT}/feature-graphic.png` });

  // phone screenshots: 360x640 at 3x = 1080x1920 (9:16)
  const ctx = await br.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await ctx.addInitScript((s) => { if (!localStorage.getItem('boltyard.v1')) localStorage.setItem('boltyard.v1', s); localStorage.setItem('boltyard.snd', '0'); }, JSON.stringify(SAVE));
  const p = await ctx.newPage();
  await p.goto(URL); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(600);
  await p.screenshot({ path: `${OUT}/phone-1-garage.png` });
  await p.tap('[data-tab="arenas"]'); await p.waitForTimeout(300);
  await p.evaluate(() => document.querySelectorAll('[data-act="brief"]')[7].scrollIntoView({ block: 'center' }));
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${OUT}/phone-2-arenas.png` });
  await p.evaluate(() => document.querySelectorAll('[data-act="brief"]')[7].click()); await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/phone-3-briefing.png` });
  await p.tap('.sheet [data-act="fight"]');
  await p.waitForTimeout(13000);
  await p.screenshot({ path: `${OUT}/phone-4-battle.png` });
  await p.tap('#speedBtn'); await p.tap('#speedBtn');
  await p.waitForFunction(() => !document.querySelector('#result').classList.contains('hidden'), null, { timeout: 120000 });
  await p.waitForTimeout(1800);
  await p.screenshot({ path: `${OUT}/phone-5-result.png` });
  await br.close();
  console.log('store art written to', OUT);
})();
