// Browser test for the How to play tour: garage and arena walkthrough, then the practice fight.
// Start a server first:  python3 -m http.server 8123
// Then run:              node tests/tutorial-e2e.js [screenshot-dir]
const { chromium, devices } = require('playwright');
const URL = process.env.URL || 'http://localhost:8123/';
const OUT = process.argv[2] || null;
let failures = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failures++; };
const shot = async (p, name) => { if (OUT) await p.screenshot({ path: `${OUT}/${name}.png` }); };
const step = (p) => p.evaluate(() => window.__boltyard.tut.step);
const tipText = (p) => p.textContent('.tut-tip p');
// the note must sit fully on screen and not cover the thing it points at
const tipOk = (p) => p.evaluate(() => {
  const t = document.querySelector('.tut-tip').getBoundingClientRect();
  const h = document.querySelector('.tut-hole').getBoundingClientRect();
  const on = t.left >= 0 && t.top >= 0 && t.right <= innerWidth && t.bottom <= innerHeight;
  const over = h.width > 0 && t.left < h.right && t.right > h.left && t.top < h.bottom && t.bottom > h.top;
  return on && (!over || document.querySelector('.tut-hole').classList.contains('full'));
});
const noSideScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

async function run(br, name, ctxOpts, tap) {
  const ctx = await br.newContext(ctxOpts);
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await p.goto(URL);
  const press = (sel) => (tap ? p.tap(sel) : p.click(sel));
  const next = async () => { await press('[data-tut=next]'); await p.waitForTimeout(250); };

  check(await p.isVisible('.tut-tip'), `${name}: tour opens on a first visit`);
  await shot(p, `${name}-t01-welcome`);
  await next();
  check((await step(p)) === 1 && await tipOk(p), `${name}: bot card step, note on screen`);
  await shot(p, `${name}-t02-botcard`);
  await next();
  // a tap outside the highlighted slot is swallowed
  await p.mouse.click(5, 5);
  await press('[data-tab=arenas]').catch(() => {});
  check((await step(p)) === 2 && await p.evaluate(() => document.querySelector('.tabs .on').dataset.tab) === 'garage', `${name}: taps outside the target are ignored`);
  await shot(p, `${name}-t03-slot`);
  await press('[data-slot="weapon:0"]');
  await p.waitForTimeout(250);
  check((await step(p)) === 3 && !(await p.evaluate(() => document.querySelector('#sheet').classList.contains('hidden'))), `${name}: tapping the slot opens the parts sheet and moves on`);
  check(await tipOk(p), `${name}: parts-sheet note on screen`);
  await shot(p, `${name}-t04-sheet`);
  await press('#sheet .x');
  await p.waitForTimeout(250);
  check((await step(p)) === 4, `${name}: closing the sheet moves on`);
  await shot(p, `${name}-t05-tactic`);
  await next();
  check(await tipOk(p), `${name}: bays note on screen`);
  await shot(p, `${name}-t06-bays`);
  await next();
  await press('[data-tab=arenas]');
  await p.waitForTimeout(250);
  check((await step(p)) === 7, `${name}: tapping Arenas moves on`);
  check(await tipOk(p), `${name}: arena note on screen`);
  await shot(p, `${name}-t07-arena`);
  await next();
  await shot(p, `${name}-t08-practice`);
  check(await noSideScroll(p), `${name}: no sideways scroll in the tour`);
  await next();
  check(await p.isVisible('#battle'), `${name}: practice fight starts`);
  await p.waitForFunction(() => window.__boltyard.tut.step === 10, null, { timeout: 6000 });
  check(await p.evaluate(() => document.querySelector('#battle').classList.contains('paused')), `${name}: tour pauses the fight after the countdown`);
  check(await tipOk(p), `${name}: HUD note on screen`);
  await shot(p, `${name}-t09-hud`);
  const t0 = await p.evaluate(() => window.__boltyard.battle.t);
  await next();
  await shot(p, `${name}-t10-enemy`);
  const foe = await p.evaluate(() => {
    const v = window.__boltyard.view, b = window.__boltyard.battle.bots.find((x) => x.team === 1 && x.alive);
    const r = document.querySelector('#arena').getBoundingClientRect();
    return { x: r.left + v.ox + b.x * v.scale, y: r.top + v.oy + b.y * v.scale };
  });
  if (tap) await p.touchscreen.tap(foe.x, foe.y); else await p.mouse.click(foe.x, foe.y);
  await p.waitForTimeout(250);
  check(await p.evaluate(() => !!window.__boltyard.battle.focus[0]), `${name}: tapping the red bot sets focus fire`);
  check((await step(p)) === 13, `${name}: one bot, so the bot-picker step is skipped`);
  await shot(p, `${name}-t11-orders`);
  await press('#ords [data-o=hold]');
  await p.waitForTimeout(250);
  check(await p.evaluate(() => window.__boltyard.battle.bots[0].order) === 'hold', `${name}: Hold order given`);
  check((await p.evaluate(() => window.__boltyard.battle.t)) === t0, `${name}: fight stayed paused through the tour`);
  await shot(p, `${name}-t12-resume`);
  await press('#pauseBtn');
  await p.waitForFunction(() => !document.querySelector('#result').classList.contains('hidden'), null, { timeout: 40000 });
  await p.waitForTimeout(300);
  check((await p.textContent('#result h2')).length > 0 && await p.isVisible('#result [data-act=nextBrief]'), `${name}: practice result offers Arena 1`);
  const c = await p.evaluate(() => window.__boltyard.campaign);
  check(c.tut === true && c.credits === 250 && c.beaten.length === 0, `${name}: tour marked done, no pay, no progress`);
  check(!(await p.isVisible('.tut-tip')), `${name}: tour closed`);
  await shot(p, `${name}-t13-result`);
  await press('#result [data-act=nextBrief]');
  await p.waitForTimeout(250);
  check(await p.isVisible('#sheet .brief'), `${name}: Arena 1 opens its briefing`);
  await press('#sheet .x');

  // replay from the ? button, then skip
  await press('[data-act=help]');
  check(await p.isVisible('.tut-tip') && (await step(p)) === 0, `${name}: ? button replays the tour`);
  await press('[data-tut=skip]');
  check(!(await p.isVisible('.tut-tip')), `${name}: Skip closes it`);
  await p.reload();
  await p.waitForTimeout(300);
  check(!(await p.isVisible('.tut-tip')), `${name}: tour does not reopen after reload`);
  check(errs.length === 0, `${name}: no page errors ${errs.join(' | ')}`);
  await ctx.close();
}

(async () => {
  const br = await chromium.launch();
  await run(br, 'desktop', { viewport: { width: 1280, height: 800 } }, false);
  await run(br, 'phone', { ...devices['iPhone 13'] }, true);
  await run(br, 'small', { ...devices['iPhone SE'] }, true);
  await run(br, 'landscape', { ...devices['Pixel 7 landscape'] }, true);
  // an old save that has seen the old intro gets a pointer to the new tour, not the tour itself
  {
    const ctx = await br.newContext();
    await ctx.addInitScript(() => { if (!localStorage.getItem('boltyard.v1')) localStorage.setItem('boltyard.v1', JSON.stringify({ v: 2, credits: 900, nextId: 4, bays: 1, sel: 0, beaten: [0], intro: true, stars: { 0: 1 }, inv: [{ id: 1, cat: 'frame', key: 'skiff', lvl: 1, spent: 60 }, { id: 2, cat: 'drive', key: 'rollers', lvl: 1, spent: 30 }, { id: 3, cat: 'weapon', key: 'rivet', lvl: 1, spent: 30 }], bots: [{ name: 'B1', tactic: 'rush', slots: { frame: 1, drive: 2, weapons: [3], plate: null, module: null } }] })); });
    const p = await ctx.newPage();
    await p.goto(URL);
    await p.waitForTimeout(900);
    check(!(await p.isVisible('.tut-tip')) && (await p.textContent('#toast')).includes('How to play'), 'old save: toast points to the ? button');
    await ctx.close();
  }
  await br.close();
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})();
