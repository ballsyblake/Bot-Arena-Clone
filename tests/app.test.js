// Checks the pieces the Android (Play Store) app needs: manifest, icons, offline play,
// local font, privacy page and the Android back button.
// Start a server first:  python3 -m http.server 8123
// Then run:              node tests/app.test.js
const { chromium, devices } = require('playwright');
const URL = process.env.URL || 'http://localhost:8123/';
let failures = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failures++; };
const hidden = (p, sel) => p.evaluate((s) => document.querySelector(s).classList.contains('hidden'), sel);
const toastText = (p) => p.evaluate(() => document.querySelector('#toast').textContent);

(async () => {
  const br = await chromium.launch();

  // ---- manifest, icons, privacy page, no third-party requests ----
  {
    const ctx = await br.newContext();
    const p = await ctx.newPage();
    const outside = [];
    p.on('request', (r) => { if (!r.url().startsWith(URL)) outside.push(r.url()); });
    await p.goto(URL);
    await p.evaluate(() => document.fonts.ready);
    const m = await (await p.request.get(URL + 'manifest.webmanifest')).json();
    check(m.name === 'Boltyard' && m.start_url && m.display === 'standalone', 'manifest has name, start_url, display');
    for (const ic of m.icons) {
      const r = await p.request.get(new globalThis.URL(ic.src, URL + 'manifest.webmanifest').href);
      check(r.ok() && r.headers()['content-type'].includes('png'), `icon ${ic.src} (${ic.purpose}) loads`);
    }
    check(await p.evaluate(() => document.fonts.check('700 16px "Chakra Petch"')), 'Chakra Petch font loads from the game folder');
    check(outside.length === 0, 'no requests leave the site ' + outside.join(' '));
    const pr = await p.request.get(URL + 'privacy.html');
    const txt = await pr.text();
    check(pr.ok() && txt.includes('contact@bnbaldwin.com'), 'privacy page loads and has the contact address');
    await ctx.close();
  }

  // ---- offline: first visit stores the files, then the game opens with no network ----
  {
    const ctx = await br.newContext();
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(URL);
    await p.evaluate(() => navigator.serviceWorker.ready);
    await p.reload(); // now controlled by the service worker
    check(await p.evaluate(() => !!navigator.serviceWorker.controller), 'service worker controls the page');
    await ctx.setOffline(true);
    await p.reload();
    await p.waitForSelector('.tabs button');
    check(await p.evaluate(() => !!window.__boltyard), 'game starts offline');
    await p.goto(URL + 'privacy.html');
    check((await p.textContent('h1')) === 'Privacy policy', 'privacy page opens offline');
    await p.goto(URL + '#duel=test');
    check(await p.evaluate(() => !!window.__boltyard), 'a duel link opens offline');
    check(errs.length === 0, 'no page errors offline ' + errs.join(' | '));
    await ctx.close();
  }

  // ---- Android back button (emulated phone, app mode forced on) ----
  {
    const ctx = await br.newContext({ ...devices['Pixel 7'] });
    await ctx.addInitScript(() => { window.BOLTYARD_BACK = true; });
    const p = await ctx.newPage();
    await p.goto(URL);
    // intro sheet is open on a first visit; the first tap arms the back guard
    await p.tap('[data-act="introdone"]');
    await p.tap('[data-act="slot"]');
    check(!(await hidden(p, '#sheet')), 'parts sheet open');
    await p.goBack();
    await p.waitForTimeout(150);
    check(await hidden(p, '#sheet'), 'back closes the parts sheet');
    check(p.url().startsWith(URL), 'back did not leave the game');

    await p.tap('[data-tab="arenas"]');
    await p.goBack(); await p.waitForTimeout(150);
    check(await p.evaluate(() => document.querySelector('.tabs .on').dataset.tab) === 'garage', 'back from Arenas returns to the garage');

    await p.tap('[data-tab="arenas"]');
    await p.evaluate(() => document.querySelector('[data-act="brief"]').click());
    await p.tap('.sheet [data-act="fight"]');
    check(!(await hidden(p, '#battle')), 'battle started');
    await p.goBack(); await p.waitForTimeout(150);
    check(!(await hidden(p, '#battle')) && (await p.textContent('#pauseBtn')) === '>', 'first back in a fight pauses it');
    check((await toastText(p)).includes('Back again'), 'pause toast explains the second press');
    await p.goBack(); await p.waitForTimeout(150);
    check(await hidden(p, '#battle'), 'second back leaves the fight');

    await p.tap('[data-tab="garage"]');
    await p.goBack(); await p.waitForTimeout(150);
    check((await toastText(p)) === 'Press back again to exit' && p.url().startsWith(URL), 'back at the garage warns before exiting');
    await p.waitForTimeout(2300); // warning expires, guard returns
    await p.tap('[data-act="slot"]');
    await p.goBack(); await p.waitForTimeout(150);
    check(await hidden(p, '#sheet'), 'back works again after the exit warning expires');
    await ctx.close();
  }

  // ---- normal browser tab: back keeps its usual meaning ----
  {
    const ctx = await br.newContext();
    const p = await ctx.newPage();
    await p.goto('about:blank');
    await p.goto(URL);
    await p.click('[data-act="introdone"]');
    await p.goBack();
    check(p.url() === 'about:blank', 'in a browser tab, back leaves the page as normal');
    await ctx.close();
  }

  await br.close();
  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})();
