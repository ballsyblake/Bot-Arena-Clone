// Boltyard "How to play": a guided tour of the garage and arenas, then a practice fight.
// Each step dims the screen, cuts a hole round one thing and shows a short note beside it.
// A step either waits for the player to do the thing (tap the slot, give an order) or shows Next.
// While a step waits, taps outside its target are swallowed so the tour can't get lost.
//
// main.js owns the game, so it passes in a small context object (ctx) and calls tut.signal()
// whenever something happens: 'slot', 'close', 'tab', 'fightStart', 'focus', 'order', 'pause', 'result'.

const STEPS = [
  { title: 'How to play', text: 'Build bots, win arena fights, spend the pay on better parts.', btn: 'Start', enter: (c) => c.goGarage() },
  { target: '.botcard', text: 'Your bot and its stats. Weight (WT) must stay under capacity (CAP).' },
  { target: ['[data-slot="weapon:0"]', '[data-slot="frame"]'], text: 'Tap a part slot.', wait: 'slot' },
  { target: ['#sheet .sheet-in'], allow: '#sheet', text: 'Upgrade it or buy from the Shop. × closes.', dock: 'top', wait: 'close' },
  { target: '.seg', text: 'Tactic: how this bot moves in a fight.' },
  { target: '.bays', text: 'Unlock up to 3 bots with credits.' },
  { target: '[data-tab="arenas"]', text: 'Tap Arenas.', wait: 'tab', is: (d) => d.tab === 'arenas' },
  { target: '.arena', text: 'Enemy power (PWR) and pay. Red PWR: they are stronger. Win to open the next.' },
  { title: 'Practice fight', text: 'No pay, no risk.', btn: 'Fight', next: (c) => c.startPractice() },
  { hidden: true, wait: 'fightStart' },
  { target: '.hud', text: 'Paused. Team health, clock, speed, pause.', enter: (c) => c.pause(true) },
  { target: 'enemy', allow: '#arena', text: 'Tap a red bot: your team focuses fire on it.', wait: 'focus' },
  { target: 'mine', allow: '#arena', text: 'Tap one of your bots to pick it. All picks the whole team.', wait: 'pick', skip: (c) => c.myBots() < 2 },
  { target: '#ords', allow: '#orders', text: 'Push attacks. Hold stays put. Back retreats and repairs. Tap one.', wait: 'order' },
  { target: '#pauseBtn', text: 'Resume. Pause any time to change orders.', wait: 'pause', is: (d) => d === false },
  { hidden: true, wait: 'result' },
];

export function createTutorial(ctx) {
  let i = -1, raf = 0;
  const shade = document.createElement('div');
  shade.className = 'tut-hole hidden';
  const tip = document.createElement('div');
  tip.className = 'tut-tip hidden';
  tip.setAttribute('role', 'dialog');
  document.body.append(shade, tip);

  const step = () => STEPS[i];
  const active = () => i >= 0;

  function targetRect(s) {
    if (s.target === 'enemy' || s.target === 'mine') {
      const r = ctx.botRect(s.target === 'enemy' ? 1 : 0);
      return r && { ...r, round: true };
    }
    for (const sel of [].concat(s.target)) {
      const el = document.querySelector(sel);
      if (el && el.offsetParent !== null) return el.getBoundingClientRect();
    }
    return null;
  }

  function show() {
    const s = step();
    const sel = [].concat(s.target || [])[0];
    if (sel && sel !== 'enemy' && sel !== 'mine') {
      const el = [].concat(s.target).map((q) => document.querySelector(q)).find(Boolean);
      if (el) el.scrollIntoView({ block: 'nearest' });
    }
    const n = STEPS.filter((x) => !x.hidden).indexOf(s) + 1, total = STEPS.filter((x) => !x.hidden).length;
    tip.innerHTML = `${s.title ? `<b>${s.title}</b>` : ''}<p>${s.text}</p>
      <div class="tut-row"><button class="tut-skip" data-tut="skip">Skip</button><span>${n}/${total}</span>
      ${s.wait ? '' : `<button class="btn acc" data-tut="next">${s.btn || 'Next'}</button>`}</div>`;
    tip.classList.toggle('center', !s.target);
    tip.classList.remove('hidden');
    shade.classList.remove('hidden');
    place();
  }

  function place() {
    if (!active()) return;
    raf = requestAnimationFrame(place);
    const s = step();
    if (s.hidden) { shade.classList.add('hidden'); tip.classList.add('hidden'); return; }
    shade.classList.remove('hidden'); tip.classList.remove('hidden');
    const r = s.target ? targetRect(s) : null;
    const pad = 6;
    if (r) {
      Object.assign(shade.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
      shade.classList.toggle('round', !!r.round);
      shade.classList.remove('full');
    } else {
      shade.classList.add('full');
      Object.assign(shade.style, { left: '50%', top: '50%', width: '0px', height: '0px' });
    }
    // note goes below the hole if there is room, otherwise above, otherwise in the middle
    const vw = window.innerWidth, vh = window.innerHeight;
    const tw = Math.min(320, vw - 24), th = tip.offsetHeight;
    tip.style.width = tw + 'px';
    let top, left;
    if (!r) { top = (vh - th) / 2; left = (vw - tw) / 2; }
    else if (s.dock === 'top') {
      // tall sheets: the note sits at the top and the sheet shrinks to fit under it
      top = 8; left = (vw - tw) / 2;
      document.documentElement.style.setProperty('--tut-h', th + 24 + 'px');
    }
    else {
      left = Math.max(12, Math.min(vw - tw - 12, r.left + r.width / 2 - tw / 2));
      if (r.bottom + pad + 10 + th < vh - 8) top = r.bottom + pad + 10;
      else if (r.top - pad - 10 - th > 8) top = r.top - pad - 10 - th;
      else top = Math.max(8, (vh - th) / 2);
    }
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }

  function go(k) {
    i = k;
    while (i < STEPS.length && step().skip && step().skip(ctx)) i++;
    if (i >= STEPS.length) { stop(true); return; }
    const s = step();
    document.body.classList.toggle('tut-dock', s.dock === 'top');
    if (s.enter) s.enter(ctx);
    show();
  }

  function next() {
    const s = step();
    if (s.next) s.next(ctx);
    // the step's action can itself have advanced or ended the tour (startPractice signals nothing yet)
    if (step() === s) go(i + 1);
  }

  function start() {
    cancelAnimationFrame(raf);
    go(0);
  }

  function stop(done) {
    cancelAnimationFrame(raf);
    i = -1;
    document.body.classList.remove('tut-dock');
    shade.classList.add('hidden');
    tip.classList.add('hidden');
    ctx.finished(!!done);
  }

  // main.js tells us what the player just did; a waiting step moves on when it sees its event
  function signal(name, data) {
    if (!active()) return;
    const s = step();
    if (s.wait === name && (!s.is || s.is(data))) {
      if (name === 'result') { stop(true); return; }
      go(i + 1);
    }
  }

  // Swallow taps outside the highlighted thing so the player can't wander off mid-step.
  function guard(e) {
    if (!active()) return;
    const s = step();
    const t = e.target;
    if (tip.contains(t)) {
      if (e.type === 'click') {
        const b = t.closest('[data-tut]');
        if (b) { e.stopPropagation(); if (b.dataset.tut === 'skip') stop(false); else next(); }
      }
      return;
    }
    if (s.hidden) return; // countdown and the free part of the fight: anything goes
    if (s.wait) {
      const ok = [].concat(s.allow || [], s.target === 'enemy' || s.target === 'mine' ? [] : s.target || []).some((q) => t.closest && t.closest(q));
      if (ok) return;
    }
    e.stopPropagation();
    e.preventDefault();
  }
  for (const ev of ['click', 'pointerdown']) window.addEventListener(ev, guard, true);
  window.addEventListener('keydown', (e) => {
    if (!active() || step().hidden) return;
    if (e.key === 'Escape') { stop(false); return; }
    // battle shortcuts (Space, P/H/B/A) would skip past what the step is asking for
    if (!e.target.closest('input')) e.stopPropagation();
  }, true);

  return { start, stop, signal, get active() { return active(); }, get step() { return i; } };
}
