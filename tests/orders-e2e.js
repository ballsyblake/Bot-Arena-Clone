// Browser test for mid-fight orders (pause, per-bot orders, tap-to-move, enemy reactions).
// Start a server first:  python3 -m http.server 8123
// Then run:              node tests/orders-e2e.js [screenshot-dir]
const { chromium, devices } = require('playwright');
const URL = process.env.URL || 'http://localhost:8123/';
const OUT = process.argv[2] || null;
let failures = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failures++; };
const shot = async (p, name) => { if (OUT) await p.screenshot({ path: `${OUT}/${name}.png` }); };
const waitCount = (p) => p.waitForFunction(() => document.querySelector('#count').classList.contains('hidden'), null, { timeout: 5000 });
const bt = (p, f, a) => p.evaluate(f, a);
// screen point for a world point, and for a bot
const toScreen = (p, wx, wy) => p.evaluate(([wx, wy]) => {
  const v = window.__boltyard.view, r = document.querySelector('#arena').getBoundingClientRect();
  return { x: r.left + v.ox + wx * v.scale, y: r.top + v.oy + wy * v.scale };
}, [wx, wy]);
const botPoint = async (p, id) => { const b = await bt(p, (id) => { const x = window.__boltyard.battle.bots[id]; return [x.x, x.y]; }, id); return toScreen(p, b[0], b[1]); };

// A 3-bot save past arena 6, so the enemy is a smart team and there is a team to order.
const SAVE = (() => {
  const inv = [], bots = [];
  let id = 1;
  for (let i = 0; i < 3; i++) {
    const f = id++, d = id++, w = id++, pl = id++;
    inv.push({ id: f, cat: 'frame', key: 'warden', lvl: 2, spent: 400 }, { id: d, cat: 'drive', key: 'treads', lvl: 1, spent: 100 },
      { id: w, cat: 'weapon', key: 'arc', lvl: 2, spent: 400 }, { id: pl, cat: 'plate', key: 'steel', lvl: 1, spent: 200 });
    bots.push({ name: 'B' + (i + 1), tactic: 'range', slots: { frame: f, drive: d, weapons: [w], plate: pl, module: null } });
  }
  return { v: 2, credits: 5000, nextId: id, bays: 3, sel: 0, beaten: [0, 1, 2, 3, 4, 5], intro: true, stars: {}, inv, bots };
})();

async function desktop(br) {
  const ctx = await br.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript((s) => { if (!localStorage.getItem('boltyard.v1')) localStorage.setItem('boltyard.v1', s); }, JSON.stringify(SAVE));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(URL);
  await p.click('[data-tab=arenas]');
  await p.click('[data-act=brief][data-i="6"]');
  await p.click('#sheet [data-act=fight]');
  await waitCount(p);
  check(await p.isVisible('#orders'), 'desktop: orders bar shows in campaign fights');
  check((await p.locator('#who button').count()) === 1 && (await p.textContent('#who button')) === 'All', 'desktop: bar has only the All button (bots are picked by tapping them)');
  await p.click('#pauseBtn');
  const t0 = await bt(p, () => window.__boltyard.battle.t);
  await p.waitForTimeout(400);
  check((await bt(p, () => window.__boltyard.battle.t)) === t0 && await p.evaluate(() => document.querySelector('#battle').classList.contains('paused')), 'desktop: pause freezes the fight');
  // pick B2 and send it to a spot while paused
  const pick = async (id) => { const q = await botPoint(p, id); await p.mouse.click(q.x, q.y); };
  await pick(1);
  check((await bt(p, () => window.__boltyard.sel && window.__boltyard.sel.id)) === 1, 'desktop: clicking my bot selects it');
  check(!(await p.evaluate(() => document.querySelector('#who button').classList.contains('on'))), 'desktop: All is unlit while one bot is picked');
  const W = await bt(p, () => [window.__boltyard.battle.W, window.__boltyard.battle.H]);
  const spot = await toScreen(p, W[0] * 0.3, W[1] * 0.2);
  await p.mouse.click(spot.x, spot.y);
  const o1 = await bt(p, () => { const b = window.__boltyard.battle.bots[1]; return { o: b.order, hx: b.hx, hy: b.hy }; });
  check(o1.o === 'hold' && Math.abs(o1.hx - W[0] * 0.3) < 3 && Math.abs(o1.hy - W[1] * 0.2) < 3, 'desktop: clicking the floor sends the selected bot there (Hold)');
  // B1 pushes, B3 falls back
  await pick(0);
  check((await bt(p, () => window.__boltyard.sel && window.__boltyard.sel.id)) === 0, 'desktop: clicking another bot switches to it');
  await p.click('#ords [data-o=push]');
  await pick(2);
  await p.click('#ords [data-o=back]');
  check((await bt(p, () => window.__boltyard.battle.bots.slice(0, 3).map((b) => b.order).join())) === 'push,hold,back', 'desktop: each bot keeps its own order');
  check((await p.textContent('#ords button.on')) === 'Back', 'desktop: order buttons show the selected bot\'s order');
  await shot(p, 'o1-paused-orders');
  await pick(2);
  check((await bt(p, () => window.__boltyard.sel)) === null, 'desktop: clicking the picked bot again goes back to All');
  await p.keyboard.press('Space');
  check((await p.textContent('#pauseBtn')) === 'II', 'desktop: Space resumes');
  // slow treads: give it up to 8 s of fight time to get there
  await p.waitForFunction(() => { const b = window.__boltyard.battle.bots[1]; return !b.alive || Math.hypot(b.x - b.hx, b.y - b.hy) < 40; }, null, { timeout: 8000 }).catch(() => {});
  const d = await bt(p, () => { const b = window.__boltyard.battle.bots[1]; return b.alive ? Math.hypot(b.x - b.hx, b.y - b.hy) : 0; });
  check(d < 60, `desktop: B2 reached its spot (${Math.round(d)}px off)`);
  await shot(p, 'o2-moving');
  // whole team holds -> the enemy should answer
  await p.keyboard.press('0');
  await p.keyboard.press('h');
  check((await bt(p, () => window.__boltyard.battle.bots.filter((b) => b.team === 0 && b.alive).every((b) => b.order === 'hold'))), 'desktop: 0 then H orders the whole team to Hold');
  await p.waitForFunction(() => window.__boltyard.battle.cpu.mode !== 'normal' || window.__boltyard.battle.over, null, { timeout: 5000 }).catch(() => {});
  const mode = await bt(p, () => window.__boltyard.battle.cpu.mode);
  check(['flank', 'hunt', 'allin'].includes(mode), `desktop: enemy reacts to a held line (${mode})`);
  await p.waitForTimeout(150);
  check(await p.evaluate(() => document.querySelector('#intent').classList.contains('on')), 'desktop: enemy reaction banner shows');
  await shot(p, 'o3-enemy-reacts');
  check(!errs.length, 'desktop: no console errors ' + errs.join(' | '));
  await ctx.close();
}

async function phone(br) {
  const ctx = await br.newContext({ ...devices['iPhone 13'] });
  await ctx.addInitScript((s) => { if (!localStorage.getItem('boltyard.v1')) localStorage.setItem('boltyard.v1', s); }, JSON.stringify(SAVE));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(URL);
  await p.tap('[data-tab=arenas]');
  await p.tap('[data-act=brief][data-i="6"]');
  await p.tap('#sheet [data-act=fight]');
  await waitCount(p);
  await p.tap('#pauseBtn');
  // tap my own bot on the arena to select it, then tap the floor
  const b0 = await botPoint(p, 0);
  await p.touchscreen.tap(b0.x, b0.y);
  check((await bt(p, () => window.__boltyard.sel && window.__boltyard.sel.id)) === 0, 'phone: tapping my bot selects it');
  const W = await bt(p, () => [window.__boltyard.battle.W, window.__boltyard.battle.H]);
  const spot = await toScreen(p, W[0] * 0.5, W[1] * 0.7);
  await p.touchscreen.tap(spot.x, spot.y);
  check((await bt(p, () => window.__boltyard.battle.bots[0].order)) === 'hold', 'phone: tapping the floor sends it there');
  await p.tap('#who [data-id="-1"]');
  await p.tap('#ords [data-o=push]');
  check((await bt(p, () => window.__boltyard.battle.bots.filter((b) => b.team === 0).every((b) => b.order === 'push'))), 'phone: All + Push orders the whole team');
  await shot(p, 'o4-phone-paused');
  const box = await p.locator('#orders').boundingBox();
  const vw = p.viewportSize().width;
  check(box && box.x >= 0 && box.x + box.width <= vw + 1, 'phone: orders bar fits the screen');
  const btn = await p.locator('#ords button').first().boundingBox();
  check(btn.height >= 38 && btn.width >= 40, `phone: order buttons are thumb-sized (${Math.round(btn.width)}x${Math.round(btn.height)})`);
  await p.tap('#pauseBtn');
  await p.waitForTimeout(2500);
  await shot(p, 'o5-phone-push');
  check(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), 'phone: no sideways scroll');
  check(!errs.length, 'phone: no console errors ' + errs.join(' | '));
  await ctx.close();
}

(async () => {
  const br = await chromium.launch();
  try { await desktop(br); await phone(br); } catch (e) { console.log('FAIL crashed: ' + e.message); failures++; }
  await br.close();
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})();
