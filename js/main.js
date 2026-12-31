// Boltyard: game state, garage, arenas and the battle loop.
import {
  CATS, FRAMES, DRIVES, WEAPONS, PLATES, MODULES, ARENAS, LEAGUES, TACTICS, TEAM_COLORS, ENEMY_COLOR, BAY_COST,
  START_CREDITS, MAX_LVL, LOSS_PAYOUT, REPLAY_PAYOUT, BATTLE_TIME, upgradeCost, lvlMul,
  STAR_BONUS, STAR_HP, STAR_GOALS, RIVALS, LAYOUTS,
} from './data.js';
import { unlock as unlockSound, play, eventSound, soundOn, setSound } from './sfx.js';
import { botStats, buildIssue, partsWeight, power, enemyBuild, enemyTactic } from './bot.js';
import { createBattle, step, setOrder } from './sim.js';
import { DUEL_BUDGET, encodeTeam, decodeTeam, layoutFor, cleanName } from './duel.js';
import { installBack } from './back.js';
import { createTutorial } from './tutorial.js';
import { drawBot, partIcon, botThumb, createView, drawBattle, absorbEvents, tickView, screenToWorld } from './render.js';

const SAVE_KEY = 'boltyard.v1';
const DUEL_KEY = 'boltyard.duel';
const $ = (s) => document.querySelector(s);

// ---------- state ----------
function fresh() {
  return {
    v: 2, credits: START_CREDITS, nextId: 4, bays: 1, sel: 0, beaten: [], intro: false, stars: {},
    inv: [
      { id: 1, cat: 'frame', key: 'skiff', lvl: 1, spent: 60 },
      { id: 2, cat: 'drive', key: 'rollers', lvl: 1, spent: 30 },
      { id: 3, cat: 'weapon', key: 'rivet', lvl: 1, spent: 30 },
    ],
    bots: [newBot(0, { frame: 1, drive: 2, weapons: [3] })],
  };
}
function newBot(i, s = {}) {
  return { name: 'B' + (i + 1), tactic: 'rush', slots: { frame: null, drive: null, weapons: [], plate: null, module: null, ...s } };
}
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (s && s.v === 2) return s;
    if (s && s.v === 1) oldSave = true; // the 10-arena campaign: start over on the new one
  } catch (e) { /* no storage */ }
  return null;
}
let oldSave = false;
// Two separate saves: the campaign (C) and the duel team (DU). S is whichever one is being edited.
let C = load() || fresh();
// stars[i] is a bit mask: 1 = won, 2 = no bot lost, 4 = half the team HP left. Older saves get the win star.
if (!C.stars) { C.stars = {}; for (const i of C.beaten) C.stars[i] = 1; }
function freshDuel() {
  return { v: 2, duel: true, credits: DUEL_BUDGET, nextId: 1, bays: 3, sel: 0, beaten: [], intro: true, inv: [],
    bots: [newBot(0), newBot(1), newBot(2)], name: '', record: {} };
}
function loadDuel() {
  try { const s = JSON.parse(localStorage.getItem(DUEL_KEY)); if (s && s.duel) return s; } catch (e) { /* no storage */ }
  return freshDuel();
}
let DU = loadDuel();
let S = C;
function save() { try { localStorage.setItem(S === DU ? DUEL_KEY : SAVE_KEY, JSON.stringify(S)); } catch (e) { /* private mode */ } }
const refund = (it) => Math.floor(it.spent / (S.duel ? 1 : 2)); // duel drafts refund in full

const item = (id) => S.inv.find((x) => x.id === id) || null;
const def = (cat, key) => CATS[cat].defs[key];
function usedIds() {
  const u = new Set();
  for (const b of S.bots) {
    const s = b.slots;
    [s.frame, s.drive, s.plate, s.module, ...s.weapons].forEach((x) => x && u.add(x));
  }
  return u;
}
function buildOf(bot) {
  const p = (id) => { const it = item(id); return it ? { key: it.key, lvl: it.lvl } : null; };
  return {
    frame: p(bot.slots.frame), drive: p(bot.slots.drive),
    weapons: bot.slots.weapons.map(p).filter(Boolean), plate: p(bot.slots.plate), module: p(bot.slots.module),
  };
}
function lookOf(build, color) {
  return {
    frame: build.frame ? build.frame.key : 'skiff', drive: build.drive && build.drive.key,
    weapons: build.weapons.map((w) => w.key), plate: build.plate && build.plate.key,
    module: build.module && build.module.key, color,
  };
}
function teamUnits() {
  const out = [];
  S.bots.forEach((bot, i) => {
    const b = buildOf(bot);
    if (buildIssue(b)) return;
    out.push({ st: botStats(b), tactic: bot.tactic, color: TEAM_COLORS[i], name: bot.name, look: lookOf(b, TEAM_COLORS[i]) });
  });
  return out;
}
function enemyUnits(arena) {
  return arena.team.map((s, i) => {
    const b = enemyBuild(s);
    return { st: botStats(b, s.hm), tactic: enemyTactic(s, i), color: ENEMY_COLOR, name: 'R' + (i + 1), look: lookOf(b, ENEMY_COLOR) };
  });
}

// ---------- text helpers ----------
const coin = (n) => `<span class="coin">${n}</span>`;
const lv = (l) => `<span class="lv l${l}">L${l}</span>`;
function statLine(cat, key, lvl) {
  const d = def(cat, key), m = lvlMul(lvl);
  switch (cat) {
    case 'frame': return `HP <em>${Math.round(d.hp * m)}</em> CAP <em>${d.cap}</em> SLOT <em>${d.slots}</em>`;
    case 'drive': return `SPD <em>${Math.round(d.spd * m)}</em> PULL <em>${Math.round(d.pull * m)}</em>${d.arm ? ' ARM <em>1</em>' : ''} WT <em>${d.wt}</em>`;
    case 'weapon': {
      const dps = Math.round(d.dmg * m * (d.pellets || 1) * d.rof * 10) / 10;
      const tag = { shell: ' SPL', missile: ' HOME', rail: ' PRC', beam: ' PRC' }[d.kind] || '';
      return `DPS <em>${dps}</em> RNG <em>${d.range}</em>${tag} WT <em>${d.wt}</em>`;
    }
    case 'plate': return `HP <em>+${Math.round(d.hp * m)}</em> ARM <em>${d.arm + (lvl >= 3 ? 1 : 0)}</em> WT <em>${d.wt}</em>`;
    case 'module': {
      const e = d.regen ? `REGEN <em>${(d.regen * m).toFixed(1)}/s</em>` : d.shield ? `SHLD <em>${Math.round(d.shield * m)}</em>`
        : d.rofMul ? `ROF <em>+${Math.round(d.rofMul * m * 100)}%</em>` : `SPD <em>+${Math.round(d.spdMul * m * 100)}%</em>`;
      return `${e} WT <em>${d.wt}</em>`;
    }
  }
  return '';
}

let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 1800);
}

// ---------- actions ----------
function slotGet(bot, slot) {
  if (slot.startsWith('weapon:')) return bot.slots.weapons[+slot.split(':')[1]] ?? null;
  return bot.slots[slot];
}
function slotSet(bot, slot, id) {
  if (slot.startsWith('weapon:')) {
    const i = +slot.split(':')[1];
    const w = bot.slots.weapons.slice();
    if (id == null) w.splice(i, 1); else w[i] = id;
    bot.slots.weapons = w.filter((x) => x != null);
  } else bot.slots[slot] = id;
  if (slot === 'frame') {
    const f = item(id);
    const max = f ? FRAMES[f.key].slots : 0;
    if (bot.slots.weapons.length > max) bot.slots.weapons = bot.slots.weapons.slice(0, max);
  }
}
const slotCat = (slot) => (slot.startsWith('weapon') ? 'weapon' : slot);

// weight after putting part (cat,key) into slot; returns {wt, cap}
function weightWith(bot, slot, key) {
  const b = buildOf(bot);
  const cat = slotCat(slot);
  const p = { key, lvl: 1 };
  if (cat === 'weapon') { const i = +slot.split(':')[1]; b.weapons = b.weapons.slice(); b.weapons[i] = p; }
  else b[cat] = p;
  return { wt: partsWeight(b), cap: b.frame ? FRAMES[b.frame.key].cap : 0 };
}
function fits(bot, slot, key) {
  if (slotCat(slot) === 'frame') return true;
  const w = weightWith(bot, slot, key);
  return w.wt <= w.cap;
}

function equip(slot, id) {
  const bot = S.bots[S.sel];
  const it = item(id);
  if (!fits(bot, slot, it.key)) return toast('Too heavy for this frame');
  slotSet(bot, slot, id);
  save(); render(); openPicker(slot);
}
function buy(slot, key) {
  const cat = slotCat(slot), d = def(cat, key);
  if (S.credits < d.cost) return toast('Not enough credits');
  const bot = S.bots[S.sel];
  if (!fits(bot, slot, key)) return toast('Too heavy for this frame');
  S.credits -= d.cost;
  const id = S.nextId++;
  S.inv.push({ id, cat, key, lvl: 1, spent: d.cost });
  slotSet(bot, slot, id);
  save(); render(); openPicker(slot);
}
function upgrade(id, slot) {
  const it = item(id);
  if (it.lvl >= MAX_LVL) return;
  const c = upgradeCost(it.cat, it.key, it.lvl);
  if (S.credits < c) return toast('Not enough credits');
  S.credits -= c; it.spent += c; it.lvl++;
  save(); render(); openPicker(slot);
}
function unequip(slot) {
  slotSet(S.bots[S.sel], slot, null);
  save(); render(); openPicker(slot);
}
function sell(id, slot) {
  const it = item(id);
  for (const b of S.bots) {
    for (const k of ['frame', 'drive', 'plate', 'module']) if (b.slots[k] === id) b.slots[k] = null;
    b.slots.weapons = b.slots.weapons.filter((x) => x !== id);
  }
  S.credits += refund(it);
  S.inv = S.inv.filter((x) => x.id !== id);
  save(); render(); openPicker(slot);
}
function unlockBay(i) {
  if (i !== S.bays) return;
  if (S.credits < BAY_COST[i]) return toast('Not enough credits');
  S.credits -= BAY_COST[i];
  S.bays++;
  S.bots.push(newBot(i));
  S.sel = i;
  save(); render();
}

// ---------- garage ----------
let tab = 'garage';
let previewLook = null;

function renderGarage() {
  const bot = S.bots[S.sel];
  const b = buildOf(bot);
  const issue = buildIssue(b);
  const st = b.frame ? botStats(b) : null;
  let bays = '';
  for (let i = 0; i < 3; i++) {
    if (i < S.bays) {
      const bb = buildOf(S.bots[i]);
      const bad = buildIssue(bb);
      const img = bb.frame ? `<img alt="" src="${botThumb(lookOf(bb, TEAM_COLORS[i]), 44)}">` : '<span class="ph"></span>';
      bays += `<button class="bay ${i === S.sel ? 'on' : ''} ${bad ? 'bad' : ''}" data-act="bay" data-i="${i}">${img}<span><b>${S.bots[i].name}</b><small>${bad ? bad : 'PWR ' + power(botStats(bb))}</small></span></button>`;
    } else {
      const can = i === S.bays;
      bays += `<button class="bay locked" data-act="unlock" data-i="${i}" ${can ? '' : 'disabled'}><b>+</b><small>${can ? coin(BAY_COST[i]) : 'Locked'}</small></button>`;
    }
  }
  const cell = (k, v, bad) => `<div class="stat ${bad ? 'bad' : ''}"><i>${k}</i><b>${v}</b></div>`;
  const stats = st
    ? cell('HP', st.hp) + cell('ARM', st.arm) + cell('SPD', st.spd) + cell('DPS', st.dps) + cell('RNG', st.range) + cell('WT', `${st.wt}/${st.cap}`, st.wt > st.cap)
    : cell('HP', '-') + cell('ARM', '-') + cell('SPD', '-') + cell('DPS', '-') + cell('RNG', '-') + cell('WT', '-');

  const row = (slot, label) => {
    const id = slotGet(bot, slot);
    const it = id ? item(id) : null;
    const cat = slotCat(slot);
    if (!it) return `<button class="row" data-act="slot" data-slot="${slot}"><span class="ph">+</span><span class="nm"><small>${label}</small><b style="color:var(--muted)">Empty</b></span><span class="chev">&rsaquo;</span></button>`;
    return `<button class="row" data-act="slot" data-slot="${slot}"><img alt="" src="${partIcon(cat, it.key)}"><span class="nm"><small>${label}</small><b>${def(cat, it.key).name}${lv(it.lvl)}</b></span><span class="kv">${statLine(cat, it.key, it.lvl)}</span><span class="chev">&rsaquo;</span></button>`;
  };
  let rows = row('frame', 'Frame') + row('drive', 'Drive');
  const nW = b.frame ? FRAMES[b.frame.key].slots : 0;
  for (let i = 0; i < nW; i++) {
    if (i > bot.slots.weapons.length) break;
    rows += row('weapon:' + i, nW > 1 ? 'Weapon ' + (i + 1) : 'Weapon');
  }
  rows += row('plate', 'Plating') + row('module', 'Module');

  const tactics = Object.entries(TACTICS).map(([k, t]) => `<button data-act="tactic" data-t="${k}" class="${bot.tactic === k ? 'on' : ''}">${t.label}<small>${t.hint}</small></button>`).join('');

  const banner = S.duel ? `<div class="duelbar"><span>DUEL TEAM <b>${DUEL_BUDGET - S.credits}</b>/${DUEL_BUDGET}</span><button class="btn" data-act="tab" data-tab="duel">Done</button></div>` : '';
  $('#view').innerHTML = `${banner}
    <div class="bays">${bays}</div>
    <div class="botcard">
      <canvas id="preview" width="256" height="256"></canvas>
      <div class="stats">${stats}${issue ? `<div class="issue">${issue}: bot sits out</div>` : ''}</div>
    </div>
    <div class="seg">${tactics}</div>
    <div class="slots">${rows}</div>`;
  previewLook = b.frame ? lookOf(b, TEAM_COLORS[S.sel]) : null;
}

function openPicker(slot) {
  const bot = S.bots[S.sel];
  const cat = slotCat(slot);
  const curId = slotGet(bot, slot);
  const cur = curId ? item(curId) : null;
  const used = usedIds();
  const label = slot.startsWith('weapon:') ? 'Weapon ' + (+slot.split(':')[1] + 1) : CATS[cat].label;
  const needFrame = cat !== 'frame' && !bot.slots.frame;

  const wtTag = (key) => {
    if (cat === 'frame') return '';
    const w = weightWith(bot, slot, key);
    return ` <span class="${w.wt > w.cap ? 'over' : ''}">${w.wt}/${w.cap}</span>`;
  };

  let html = `<div class="sheet-in"><header><b>${label}</b><button class="x" data-act="close" aria-label="Close">&times;</button></header>`;
  if (needFrame) html += `<p class="issue">Fit a frame first</p>`;
  if (cur) {
    const up = cur.lvl < MAX_LVL ? upgradeCost(cat, cur.key, cur.lvl) : 0;
    html += `<div class="cur"><div class="row"><img alt="" src="${partIcon(cat, cur.key)}"><span class="nm"><small>Fitted</small><b>${def(cat, cur.key).name}${lv(cur.lvl)}</b></span><span class="kv">${statLine(cat, cur.key, cur.lvl)}</span></div>
      ${cur.lvl < MAX_LVL ? `<div class="kv cmp" style="text-align:left;margin-top:4px">Next ${lv(cur.lvl + 1)} <span class="up">${statLine(cat, cur.key, cur.lvl + 1)}</span></div>` : ''}
      <div class="acts">
        ${cur.lvl < MAX_LVL ? `<button class="btn acc" data-act="upgrade" data-id="${cur.id}" data-slot="${slot}" ${S.credits < up ? 'disabled' : ''}>Upgrade ${coin(up)}</button>` : '<button class="btn" disabled>Max level</button>'}
        <button class="btn" data-act="unequip" data-slot="${slot}">Remove</button>
        <button class="btn" data-act="sell" data-id="${cur.id}" data-slot="${slot}">Sell +${coin(refund(cur))}</button>
      </div></div>`;
  }
  const spare = S.inv.filter((x) => x.cat === cat && !used.has(x.id));
  if (spare.length) {
    html += '<h4>Stash</h4>';
    for (const x of spare) {
      const ok = !needFrame && fits(bot, slot, x.key);
      html += `<div class="row"><img alt="" src="${partIcon(cat, x.key)}"><span class="nm"><b>${def(cat, x.key).name}${lv(x.lvl)}</b><span class="kv" style="display:block;text-align:left">${statLine(cat, x.key, x.lvl)}${wtTag(x.key)}</span></span>
        <button class="btn" data-act="sell" data-id="${x.id}" data-slot="${slot}">+${coin(refund(x))}</button>
        <button class="btn acc" data-act="equip" data-id="${x.id}" data-slot="${slot}" ${ok ? '' : 'disabled'}>Fit</button></div>`;
    }
  }
  html += '<h4>Shop</h4>';
  for (const [key, d] of Object.entries(CATS[cat].defs)) {
    const ok = !needFrame && S.credits >= d.cost && fits(bot, slot, key);
    html += `<div class="row"><img alt="" src="${partIcon(cat, key)}"><span class="nm"><b>${d.name}</b><span class="kv" style="display:block;text-align:left">${statLine(cat, key, 1)}${wtTag(key)}</span></span>
      <button class="btn acc" data-act="buy" data-key="${key}" data-slot="${slot}" ${ok ? '' : 'disabled'}>${coin(d.cost)}</button></div>`;
  }
  html += '</div>';
  const sh = $('#sheet');
  const scroll = sh.firstElementChild ? sh.firstElementChild.scrollTop : 0;
  sh.innerHTML = html;
  sh.classList.remove('hidden');
  sh.firstElementChild.scrollTop = scroll;
  sh.dataset.slot = slot;
}
function closeSheet() { $('#sheet').classList.add('hidden'); $('#sheet').innerHTML = ''; }

// ---------- arenas ----------
function teamPower() { return teamUnits().reduce((s, u) => s + power(u.st), 0); }

const starMask = (i) => C.stars[i] || 0;
const starCount = (i) => [1, 2, 4].filter((b) => starMask(i) & b).length;
const starsHtml = (n, cls = '') => `<span class="stars ${cls}">${[0, 1, 2].map((k) => `<i class="${k < n ? 'on' : ''}"></i>`).join('')}</span>`;
const totalStars = () => ARENAS.reduce((s, a, i) => s + starCount(i), 0);

function renderArenas() {
  const mine = teamPower();
  const n = teamUnits().length;
  const done = S.beaten.length;
  let html = `<div class="camp"><div><b>${done}</b>/${ARENAS.length} arenas<i style="width:${(100 * done) / ARENAS.length}%"></i></div>
    <div class="cs">${starsHtml(1)}<b>${totalStars()}</b>/${ARENAS.length * 3}</div></div>
    <div class="teambar"><span>Team <b>${n}</b> bot${n === 1 ? '' : 's'}</span><span>PWR <b>${mine}</b></span></div>`;
  ARENAS.forEach((a, i) => {
    const won = S.beaten.includes(i);
    const open = i === 0 || S.beaten.includes(i - 1);
    if (i === 0 || ARENAS[i - 1].league !== a.league) {
      const inL = ARENAS.map((x, j) => j).filter((j) => ARENAS[j].league === a.league);
      const lDone = inL.filter((j) => S.beaten.includes(j)).length;
      html += `<div class="league"><b>${LEAGUES[a.league]}</b><span>${lDone}/${inL.length}</span></div>`;
    }
    const foes = enemyUnits(a);
    const ep = foes.reduce((s, u) => s + power(u.st), 0);
    const cls = ep > mine * 1.15 ? 'hi' : ep < mine * 0.85 ? 'lo' : '';
    const pay = won ? Math.round(a.reward * REPLAY_PAYOUT) : a.reward;
    html += `<div class="arena ${won ? 'won' : ''} ${open ? '' : 'locked'} ${a.boss ? 'boss' : ''}">
      <div class="num">${String(i + 1).padStart(2, '0')}</div>
      <div class="mid"><b>${a.name}${a.boss ? ' <span class="tag">BOSS</span>' : ''}</b><div class="foes">${foes.map((u) => `<img alt="" src="${botThumb(u.look, 30)}">`).join('')}</div></div>
      <div class="side"><span class="pw ${cls}">PWR ${ep}</span>${won ? starsHtml(starCount(i)) : `<span>${coin(pay)}</span>`}</div>
      <button class="btn acc" data-act="brief" data-i="${i}" ${open ? '' : 'disabled'}>${won ? 'Again' : 'Fight'}</button>
    </div>`;
  });
  html += `<div class="foot"><button class="btn" data-act="reset" id="resetBtn">Reset progress</button><a class="plink" href="privacy.html">Privacy</a></div>`;
  $('#view').innerHTML = html;
}

// ---------- arena briefing ----------
const TACTIC_LABEL = { rush: 'Rush', range: 'Range', flank: 'Flank' };
function mapThumb(layout, w = 180) {
  const h = Math.round((w * 560) / 900), k = w / 900;
  const c = document.createElement('canvas');
  c.width = w * 2; c.height = h * 2;
  const g = c.getContext('2d');
  g.scale(2, 2);
  g.fillStyle = '#23262c'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#3a3f48'; g.lineWidth = 2; g.strokeRect(1, 1, w - 2, h - 2);
  g.fillStyle = '#4a505b';
  for (const o of LAYOUTS[layout] || []) {
    if (o.t === 'c') { g.beginPath(); g.arc(o.x * k, o.y * k, o.r * k, 0, Math.PI * 2); g.fill(); }
    else g.fillRect(o.x * k, o.y * k, o.w * k, o.h * k);
  }
  g.fillStyle = TEAM_COLORS[0]; g.fillRect(8, h / 2 - 8, 4, 16);
  g.fillStyle = ENEMY_COLOR; g.fillRect(w - 12, h / 2 - 8, 4, 16);
  return c.toDataURL();
}
function openBrief(i) {
  S = C;
  const a = ARENAS[i];
  const foes = enemyUnits(a);
  const ep = pwr(foes), mine = teamPower();
  const won = S.beaten.includes(i), mask = starMask(i);
  const pay = won ? Math.round(a.reward * REPLAY_PAYOUT) : a.reward;
  const rows = a.team.map((spec, k) => {
    const u = foes[k], st = u.st;
    const ws = spec.w.map((w) => WEAPONS[w].name).join(' + ');
    return `<div class="row foe"><img alt="" src="${botThumb(u.look, 40)}"><span class="nm"><b>${ws}${lv(spec.lv)}</b>
      <span class="kv" style="display:block;text-align:left">HP <em>${st.hp}</em> ARM <em>${st.arm}</em> SPD <em>${st.spd}</em> RNG <em>${st.range}</em></span></span>
      <span class="tac">${TACTIC_LABEL[u.tactic]}</span></div>`;
  }).join('');
  const goals = STAR_GOALS.map((g, k) => {
    const has = mask & (1 << k);
    const bonus = k === 0 || has ? '' : `<span class="bon">+${coin(Math.round(a.reward * STAR_BONUS))}</span>`;
    return `<li class="${has ? 'got' : ''}">${starsHtml(has ? 1 : 0, 'one')}<span>${g}</span>${bonus}</li>`;
  }).join('');
  const cls = ep > mine * 1.15 ? 'hi' : ep < mine * 0.85 ? 'lo' : '';
  const sh = $('#sheet');
  sh.innerHTML = `<div class="sheet-in brief"><header><b>${String(i + 1).padStart(2, '0')} ${a.name}</b><button class="x" data-act="close" aria-label="Close">&times;</button></header>
    <div class="bhead"><img class="map" alt="" src="${mapThumb(a.layout)}">
      <div class="bside"><small>${LEAGUES[a.league]}${a.boss ? ' <span class="tag">BOSS</span>' : ''}</small>
      <div class="vs"><span>You <b>${mine}</b></span><span class="pw ${cls}">Them <b>${ep}</b></span></div>
      <div>${coin(pay)}${a.smart ? ' <span class="smart">FOCUS FIRE</span>' : ''}</div></div></div>
    ${RIVALS[a.name] ? `<p class="rival">"${RIVALS[a.name]}"</p>` : ''}
    <h4>Enemy</h4>${rows}
    <h4>Stars</h4><ul class="goals">${goals}</ul>
    <div class="acts"><button class="btn" data-act="tab" data-tab="garage">Garage</button><button class="btn acc" data-act="fight" data-i="${i}">Fight</button></div></div>`;
  sh.classList.remove('hidden');
  sh.dataset.slot = '';
}

// ---------- duel ----------
let incoming = null; // { code, name, team, cost } from a challenge link
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function duelTeam() {
  return DU.bots.map((bot) => ({ build: buildOf(bot), tactic: bot.tactic })).filter((t) => !buildIssue(t.build));
}
function duelUnits(team, color, prefix) {
  return team.map((t, i) => ({ st: botStats(t.build), tactic: t.tactic, color: color || TEAM_COLORS[i], name: prefix + (i + 1), look: lookOf(t.build, color || TEAM_COLORS[i]) }));
}
const thumbs = (units) => units.map((u) => `<img alt="" src="${botThumb(u.look, 36)}">`).join('');
const pwr = (units) => units.reduce((x, u) => x + power(u.st), 0);

function readHash() {
  const m = location.hash.match(/^#duel=(.+)$/);
  if (!m) return false;
  const r = decodeTeam(m[1]);
  if (r.error) { toast(r.error); return false; }
  incoming = { ...r, code: m[1] };
  tab = 'duel';
  return true;
}

function renderDuel() {
  const mine = duelTeam();
  const mu = duelUnits(mine, null, 'B');
  const rec = (n) => DU.record[n] || { w: 0, l: 0 };
  let html = `<p class="lead">Both sides get ${coin(DUEL_BUDGET)} to build with. Build a team, send the link, and your friend fights it on their own device.</p>
    <label class="namefield">Your name <input id="duelName" maxlength="12" autocomplete="off" placeholder="anon" value="${esc(DU.name)}"></label>`;
  if (incoming) {
    const iu = duelUnits(incoming.team, ENEMY_COLOR, 'R');
    const r = rec(incoming.name);
    html += `<div class="dcard in"><div class="dtop"><b>Challenge from ${esc(incoming.name)}</b><span>PWR ${pwr(iu)}</span></div>
      <div class="foes">${thumbs(iu)}</div>
      <div class="dsub">Spent ${incoming.cost}/${DUEL_BUDGET} · You ${r.w}-${r.l}</div>
      <div class="acts"><button class="btn acc" data-act="duelfight" ${mine.length ? '' : 'disabled'}>Fight</button></div>
      ${mine.length ? '' : '<div class="issue">Build your duel team first</div>'}</div>`;
  }
  html += `<div class="dcard"><div class="dtop"><b>Your duel team</b><span>PWR ${pwr(mu)}</span></div>
    <div class="foes">${mine.length ? thumbs(mu) : '<span class="dsub">No bots ready yet</span>'}</div>
    <div class="dsub">Spent ${DUEL_BUDGET - DU.credits}/${DUEL_BUDGET}</div>
    <div class="acts"><button class="btn" data-act="duelEdit">Edit team</button>
    <button class="btn acc" data-act="duelShare" ${mine.length ? '' : 'disabled'}>Send challenge</button></div></div>`;
  const names = Object.keys(DU.record);
  if (names.length) {
    html += '<h4 class="sub">Record</h4>' + names.map((n) => `<div class="recrow"><span>${esc(n)}</span><b>${DU.record[n].w}-${DU.record[n].l}</b></div>`).join('');
  }
  html += `<div class="foot"><button class="btn" data-act="duelReset" id="duelResetBtn">Clear duel team</button></div>`;
  $('#view').innerHTML = html;
  $('#duelName').addEventListener('input', (e) => { DU.name = cleanName(e.target.value); try { localStorage.setItem(DUEL_KEY, JSON.stringify(DU)); } catch (er) { /* */ } });
}

function challengeURL() {
  const code = encodeTeam(DU.name, duelTeam());
  return location.origin + location.pathname + '#duel=' + code;
}
async function shareChallenge(text) {
  const url = challengeURL();
  window.__lastShare = url; // read by tests
  if (navigator.share) {
    try { await navigator.share({ title: 'Boltyard duel', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Challenge link copied'); return; } catch (e) { /* no clipboard */ }
  const sh = $('#sheet');
  sh.innerHTML = `<div class="sheet-in"><header><b>Challenge link</b><button class="x" data-act="close" aria-label="Close">&times;</button></header>
    <p class="dsub">Copy this and send it to a friend.</p><input class="linkbox" readonly value="${esc(url)}"></div>`;
  sh.classList.remove('hidden');
  const box = sh.querySelector('.linkbox'); box.focus(); box.select();
}

// ---------- battle ----------
let B = null, view = null, arenaIdx = 0, speed = 1, paused = false, endT = 0, raf = 0, last = 0, rt = 0, resultShown = false;
let countT = 0, countShown = -1; // pre-fight countdown (seconds left)
let sel = null, msgSeen = null, ordT = 0; // selected bot for orders (null = whole team)

// ---------- orders ----------
const ORDER_LABEL = { auto: 'Auto', push: 'Push', hold: 'Hold', back: 'Back' };
function buildOrders() {
  if (!B) return;
  const mine = B.bots.filter((x) => x.team === 0);
  // Bots are picked by tapping them in the arena; the bar only keeps All for the whole team.
  $('#who').innerHTML = mine.length > 1 ? '<button data-act="sel" data-id="-1">All</button>' : '';
  refreshOrders();
}
function refreshOrders() {
  if (!B) return;
  if (sel && !sel.alive) sel = null;
  const mine = B.bots.filter((x) => x.team === 0 && x.alive);
  const solo = mine.length === 1 ? mine[0] : sel;
  document.querySelectorAll('#who button').forEach((btn) => {
    const id = +btn.dataset.id;
    const bot = B.bots[id];
    btn.classList.toggle('on', id < 0 ? !sel : bot === solo);
    btn.disabled = id >= 0 && !bot.alive;
  });
  const cur = solo ? solo.order : mine.every((x) => x.order === mine[0]?.order) ? mine[0]?.order : null;
  document.querySelectorAll('#ords button').forEach((btn) => btn.classList.toggle('on', btn.dataset.o === cur));
}
function giveOrder(o, x, y) {
  if (!B || B.over) return;
  const mine = B.bots.filter((b) => b.team === 0 && b.alive);
  const who = sel && sel.alive ? [sel] : mine;
  who.forEach((bot, i) => {
    // a team sent to one spot spreads out round it instead of piling up
    const off = who.length > 1 && x != null ? (i - (who.length - 1) / 2) * 56 : 0;
    const px = x == null ? undefined : B.portrait ? x + off : x;
    const py = y == null ? undefined : B.portrait ? y : y + off;
    setOrder(B, bot, o, px, py);
  });
  play('tick');
  $('#hint').style.opacity = 0;
  refreshOrders();
  tut.signal('order', o);
}
function selectBot(bot) {
  sel = bot && bot !== sel ? bot : null;
  if (sel) tut.signal('pick');
  refreshOrders();
}
function setPaused(p) {
  paused = p;
  $('#pauseBtn').textContent = p ? '>' : 'II';
  $('#battle').classList.toggle('paused', p);
  const hint = $('#hint');
  if (p && arenaIdx >= 0) { hint.textContent = 'Paused · tap a bot, then an order or a spot'; hint.style.opacity = 1; }
  else if (!p) hint.style.opacity = 0;
  tut.signal('pause', p);
}

// Practice fight for the How to play tour: two slow, soft training bots, no pay and nothing saved.
const PRACTICE_FOE = { f: 'skiff', d: 'rollers', w: ['rivet'], p: null, m: null, lv: 1, hm: 0.7 };
function practiceUnits() {
  return [0, 1].map((k) => {
    const b = enemyBuild(PRACTICE_FOE);
    const st = botStats(b, PRACTICE_FOE.hm);
    st.weapons = st.weapons.map((w) => ({ ...w, dmg: w.dmg * 0.2 })); // they barely scratch you
    return { st, tactic: 'rush', color: ENEMY_COLOR, name: 'T' + (k + 1), look: lookOf(b, ENEMY_COLOR) };
  });
}
function starterUnit() {
  const b = { frame: { key: 'skiff', lvl: 1 }, drive: { key: 'rollers', lvl: 1 }, weapons: [{ key: 'rivet', lvl: 1 }], plate: null, module: null };
  return { st: botStats(b), tactic: 'rush', color: TEAM_COLORS[0], name: 'B1', look: lookOf(b, TEAM_COLORS[0]) };
}
let practice = false;

function startBattle(i, opts = {}) {
  const duel = i < 0;
  practice = !!opts.practice;
  S = duel ? DU : C;
  closeSheet();
  let team = duel ? duelUnits(duelTeam(), null, 'B') : teamUnits();
  if (practice && !team.length) team = [starterUnit()]; // a broken garage still gets to practise
  if (!team.length) { toast('No bot is ready: check the garage'); tab = 'garage'; render(); return; }
  if (!duel && !practice && team.length < S.bays) toast(`${S.bays - team.length} bot sits out (not ready)`);
  arenaIdx = i;
  const el = $('#battle');
  el.classList.remove('hidden');
  const c = $('#arena');
  const portrait = c.clientHeight > c.clientWidth * 1.05;
  const foes = duel ? duelUnits(incoming.team, ENEMY_COLOR, 'R') : practice ? practiceUnits() : enemyUnits(ARENAS[i]);
  const layout = duel ? layoutFor(incoming.code) : practice ? 'pit' : ARENAS[i].layout;
  // Orders and the CPU commander are campaign only: in a duel the other team is run by the computer,
  // so live orders would give whoever plays the link a big edge.
  B = createBattle({ teams: [team, foes], layout, seed: (Date.now() % 100000) + 1, portrait, smart: [false, !practice && (duel || !!ARENAS[i].smart)], commander: !duel && !practice });
  view = createView(c);
  paused = false; endT = 0; resultShown = false; rt = 0; sel = null; msgSeen = null;
  $('#pauseBtn').textContent = 'II';
  el.classList.toggle('cmd', !duel);
  el.classList.remove('paused');
  buildOrders();
  $('#result').classList.add('hidden');
  const a = duel ? null : ARENAS[i];
  $('#countTitle').innerHTML = duel ? `vs ${esc(incoming.name)}` : practice ? 'Practice' : `${a.name}${a.boss ? ' <span class="tag">BOSS</span>' : ''}`;
  $('#count').classList.remove('hidden');
  countT = 2.4; countShown = -1;
  const hint = $('#hint');
  hint.textContent = duel ? 'Tap a foe to focus fire' : 'Tap a foe to focus fire · pause to give orders';
  hint.style.opacity = tut.active ? 0 : 1;
  setTimeout(() => { if (!paused) hint.style.opacity = 0; }, 5000);
  last = performance.now();
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(loop);
}

const DT = 1 / 60;
let acc = 0;
function loop(now) {
  raf = requestAnimationFrame(loop);
  const real = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!B) return;
  if (countT > 0) {
    countT -= real;
    const n = Math.ceil(countT / 0.8);
    if (n !== countShown) {
      countShown = n;
      $('#countNum').textContent = n > 0 ? n : 'GO';
      play(n > 0 ? 'tick' : 'go');
    }
    if (countT <= 0) { setTimeout(() => $('#count').classList.add('hidden'), 350); tut.signal('fightStart'); }
  } else if (!paused) {
    acc += real * speed;
    while (acc >= DT) {
      step(B, DT);
      absorbEvents(view, B);
      for (const e of B.events) eventSound(e);
      B.events.length = 0;
      acc -= DT;
    }
    tickView(view, real * speed);
    rt += real * speed;
  }
  drawBattle(view, B, rt, real, sel);
  const sum = (t, k) => B.bots.filter((x) => x.team === t).reduce((s, x) => s + Math.max(0, x[k]), 0);
  $('#hpA').style.width = (100 * sum(0, 'hp')) / sum(0, 'maxHp') + '%';
  $('#hpB').style.width = (100 * sum(1, 'hp')) / sum(1, 'maxHp') + '%';
  $('#clock').textContent = Math.max(0, Math.ceil(BATTLE_TIME - B.t));
  const m = B.cpu.msg;
  if (m && m !== msgSeen) { msgSeen = m; const it = $('#intent'); it.textContent = m.text; it.classList.add('on'); clearTimeout(it._t); it._t = setTimeout(() => it.classList.remove('on'), 2600); }
  if ((ordT -= real) <= 0) { ordT = 0.25; refreshOrders(); }
  if (B.over && !resultShown) {
    endT += real;
    if (endT > 1.1) showResult();
  }
}

function teamRows() {
  const mine = B.bots.filter((x) => x.team === 0);
  const mvp = mine.length > 1 ? mine.reduce((m, x) => (x.dmgDone > m.dmgDone ? x : m)) : null;
  return mine.map((x) =>
    `<tr><td style="color:${x.color}">${x.name}${x === mvp ? ' <span class="mvp">MVP</span>' : ''}</td><td>${Math.round(x.dmgDone)}</td><td>${x.kills}</td><td>${x.alive ? Math.round((100 * x.hp) / x.maxHp) + '%' : 'KO'}</td></tr>`).join('');
}

function showDuelResult() {
  const win = B.winner === 0;
  play(win ? 'win' : 'loss');
  const r = DU.record[incoming.name] || { w: 0, l: 0 };
  if (win) r.w++; else r.l++;
  DU.record[incoming.name] = r;
  try { localStorage.setItem(DUEL_KEY, JSON.stringify(DU)); } catch (e) { /* */ }
  const rows = teamRows();
  $('#result').innerHTML = `<div class="box">
    <h2 class="${win ? 'win' : 'loss'}">${win ? 'VICTORY' : 'DEFEAT'}</h2>
    <div style="color:var(--muted);font-size:12px">Duel vs ${esc(incoming.name)}${B.timeout ? ' · time' : ''}</div>
    <div class="pay">${r.w}-${r.l}</div>
    <table><tr><th>BOT</th><th>DMG</th><th>KO</th><th>HP</th></tr>${rows}</table>
    <div class="acts">
      <button class="btn" data-act="leave">Back</button>
      <button class="btn" data-act="duelfight">Again</button>
      <button class="btn acc" data-act="duelReply" data-win="${win ? 1 : 0}">Send yours</button>
    </div></div>`;
  $('#result').classList.remove('hidden');
}

function showResult() {
  resultShown = true;
  if (arenaIdx < 0) { showDuelResult(); return; }
  if (practice) { showPracticeResult(); return; }
  const a = ARENAS[arenaIdx];
  const win = B.winner === 0;
  const first = win && !S.beaten.includes(arenaIdx);
  let pay = Math.round(a.reward * (win ? (first ? 1 : REPLAY_PAYOUT) : LOSS_PAYOUT));
  // stars: 1 win, 2 no bot lost, 3 at least half the team's HP left. Each new star 2/3 pays a one-time bonus.
  const mine = B.bots.filter((x) => x.team === 0);
  const hpShare = mine.reduce((s, x) => s + Math.max(0, x.hp), 0) / mine.reduce((s, x) => s + x.maxHp, 0);
  const earned = [win, win && mine.every((x) => x.alive), win && hpShare >= STAR_HP];
  const had = starMask(arenaIdx);
  let bonus = 0;
  for (const k of [1, 2]) if (earned[k] && !(had & (1 << k))) bonus += Math.round(a.reward * STAR_BONUS);
  if (win) C.stars[arenaIdx] = had | earned.reduce((m, e, k) => m | (e ? 1 << k : 0), 0);
  pay += bonus;
  S.credits += pay;
  if (first) S.beaten.push(arenaIdx);
  save();
  const leagueDone = first && ARENAS.every((x, j) => x.league !== a.league || S.beaten.includes(j));
  const champion = leagueDone && a.league === LEAGUES.length - 1;
  const banner = champion ? `<div class="banner gold">BOLTYARD CHAMPION<small>Next: all ${ARENAS.length * 3} stars</small></div>`
    : leagueDone ? `<div class="banner">${LEAGUES[a.league]} cleared<small>${LEAGUES[a.league + 1]} open</small></div>` : '';
  const goalRow = STAR_GOALS.map((g, k) => `<span class="${earned[k] ? 'got' : ''}">${g}</span>`).join('');
  const rows = teamRows();
  const next = win && arenaIdx + 1 < ARENAS.length;
  $('#result').innerHTML = `<div class="box">
    <h2 class="${win ? 'win' : 'loss'}">${win ? 'VICTORY' : 'DEFEAT'}</h2>
    <div style="color:var(--muted);font-size:12px">${a.name}${B.timeout ? ' · time' : ''}</div>
    ${banner}
    <div class="rstars">${[0, 1, 2].map((k) => `<i class="${earned[k] ? 'on' : ''}" style="animation-delay:${0.25 + k * 0.3}s"></i>`).join('')}</div>
    <div class="goalrow">${goalRow}</div>
    <div class="pay"><span>+${coin(pay)}</span>${bonus ? `<small>incl. star bonus ${bonus}</small>` : ''}</div>
    <table><tr><th>BOT</th><th>DMG</th><th>KO</th><th>HP</th></tr>${rows}</table>
    <div class="acts">
      <button class="btn" data-act="leave">Garage</button>
      <button class="btn" data-act="fight" data-i="${arenaIdx}">Retry</button>
      ${next ? `<button class="btn acc" data-act="nextBrief" data-i="${arenaIdx + 1}">Next</button>` : ''}
    </div></div>`;
  $('#result').classList.remove('hidden');
  play(win ? 'win' : 'loss');
  earned.forEach((e, k) => e && setTimeout(() => play('star'), 600 + k * 300));
}

function showPracticeResult() {
  const win = B.winner === 0;
  $('#result').innerHTML = `<div class="box">
    <h2 class="win">${win ? 'NICE' : 'PRACTICE OVER'}</h2>
    <div style="color:var(--muted);font-size:12px">Practice · no pay</div>
    <p class="tut-done">Arena 1 pays ${coin(ARENAS[0].reward)}. Spend it in the garage.</p>
    <table><tr><th>BOT</th><th>DMG</th><th>KO</th><th>HP</th></tr>${teamRows()}</table>
    <div class="acts">
      <button class="btn" data-act="leave">Garage</button>
      <button class="btn acc" data-act="nextBrief" data-i="0">Arena 1</button>
    </div></div>`;
  $('#result').classList.remove('hidden');
  play(win ? 'win' : 'loss');
  tut.signal('result');
}

function leaveBattle() {
  cancelAnimationFrame(raf);
  B = null;
  practice = false;
  $('#battle').classList.add('hidden');
  render();
}

// Tap a foe to focus fire (again to clear). In the campaign, tap your own bot to select it,
// and with a bot selected tap the floor to send it there (it holds that spot).
$('#arena').addEventListener('pointerdown', (e) => {
  if (!B || B.over) return;
  const r = e.currentTarget.getBoundingClientRect();
  const p = screenToWorld(view, e.clientX - r.left, e.clientY - r.top);
  let best = null, bd = Infinity;
  const cmd = arenaIdx >= 0;
  for (const bot of B.bots) {
    if (!bot.alive || (bot.team === 0 && !cmd)) continue;
    // own bots get a bigger, preferred tap area: picking them is the common tap now
    const d = Math.hypot(bot.x - p.x, bot.y - p.y) - (bot.team === 0 ? 10 : 0);
    if (d < bot.st.r + 22 && d < bd) { bd = d; best = bot; }
  }
  if (countT > 0) { countT = 0.01; return; } // tap skips the countdown
  if (best && best.team === 0) { selectBot(best); return; }
  if (best) { B.focus[0] = best !== B.focus[0] ? best : null; if (B.focus[0]) tut.signal('focus'); }
  else if (cmd && sel) giveOrder('hold', p.x, p.y);
  else B.focus[0] = null;
  $('#hint').style.opacity = 0;
});

// keyboard: Space pauses, 1-3 pick a bot, 0 the whole team, P/H/B/A give Push/Hold/Back/Auto
document.addEventListener('keydown', (e) => {
  if (!B || B.over || !isOpen('#battle') || e.target.closest('input')) return;
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); setPaused(!paused); return; }
  if (arenaIdx < 0) return;
  const mine = B.bots.filter((x) => x.team === 0);
  if (k === '0') selectBot(null);
  else if (/^[1-3]$/.test(k) && mine[+k - 1]?.alive) { sel = null; selectBot(mine[+k - 1]); }
  else if ({ p: 1, h: 1, b: 1, a: 1 }[k]) giveOrder({ p: 'push', h: 'hold', b: 'back', a: 'auto' }[k]);
});

// ---------- preview animation ----------
function previewLoop(now) {
  requestAnimationFrame(previewLoop);
  const c = document.getElementById('preview');
  if (!c || !previewLook) return;
  const ctx = c.getContext('2d');
  const t = now / 1000;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, c.width, c.height);
  const s = 72 / FRAMES[previewLook.frame].r;
  ctx.setTransform(s, 0, 0, s, c.width / 2, c.height / 2);
  drawBot(ctx, previewLook, 0, 0, -Math.PI / 2, -Math.PI / 2 + Math.sin(t * 0.8) * 0.9, t, { moving: 0.4 });
}
requestAnimationFrame(previewLoop);

// ---------- how to play ----------
const tut = createTutorial({
  goGarage() { closeSheet(); if (B) leaveBattle(); S = C; tab = 'garage'; render(); window.scrollTo(0, 0); },
  startPractice() { closeSheet(); startBattle(0, { practice: true }); },
  pause(p) { setPaused(p); $('#hint').style.opacity = 0; $('#count').classList.add('hidden'); },
  myBots: () => (B ? B.bots.filter((x) => x.team === 0 && x.alive).length : 0),
  // screen box round the first live bot of a team, for the "tap a red bot" and "tap your bot" steps
  botRect(team) {
    if (!B || !view) return null;
    const foe = B.bots.find((x) => x.team === team && x.alive);
    if (!foe) return null;
    const r = $('#arena').getBoundingClientRect();
    const x = r.left + view.ox + foe.x * view.scale, y = r.top + view.oy + foe.y * view.scale;
    const rad = Math.max(26, (foe.st.r + 14) * view.scale);
    return { left: x - rad, top: y - rad, width: rad * 2, height: rad * 2, right: x + rad, bottom: y + rad };
  },
  finished(done) {
    C.intro = true;
    if (done) C.tut = true;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(C)); } catch (er) { /* */ }
    if (B && paused && !B.over) setPaused(false); // skipped mid-fight: let the practice play out
  },
});

// ---------- render + events ----------
function render() {
  if (tab === 'arenas') S = C;
  if (tab === 'duel') S = DU;
  $('#credits').textContent = S.credits;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  if (tab === 'garage') renderGarage();
  else { previewLook = null; if (tab === 'duel') renderDuel(); else renderArenas(); }
}

let resetArmed = false;
document.addEventListener('pointerdown', unlockSound);
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const d = el.dataset;
  switch (d.act) {
    case 'tab': if (d.tab === 'garage') S = C; tab = d.tab; closeSheet(); render(); window.scrollTo(0, 0); break;
    case 'duelEdit': S = DU; tab = 'garage'; render(); window.scrollTo(0, 0); break;
    case 'duelShare': shareChallenge(`${DU.name || 'Someone'} challenges you to a Boltyard duel`); break;
    case 'duelReply': shareChallenge(d.win === '1' ? `I beat your team. Can you beat mine?` : `You won. Try my team next.`); break;
    case 'duelfight': if (incoming) startBattle(-1); break;
    case 'duelReset':
      if (!resetArmed) { resetArmed = true; el.textContent = 'Tap again to clear'; setTimeout(() => { resetArmed = false; if (el.isConnected) el.textContent = 'Clear duel team'; }, 3000); break; }
      DU = freshDuel(); S = DU; save(); resetArmed = false; render(); toast('Duel team cleared');
      break;
    case 'bay': S.sel = +d.i; save(); render(); break;
    case 'unlock': unlockBay(+d.i); break;
    case 'tactic': S.bots[S.sel].tactic = d.t; save(); render(); break;
    case 'slot': openPicker(d.slot); break;
    case 'close': closeSheet(); break;
    case 'equip': equip(d.slot, +d.id); break;
    case 'buy': buy(d.slot, d.key); break;
    case 'upgrade': upgrade(+d.id, d.slot); break;
    case 'unequip': unequip(d.slot); break;
    case 'sell': sell(+d.id, d.slot); break;
    case 'fight': startBattle(+d.i); break;
    case 'brief': openBrief(+d.i); break;
    case 'nextBrief': leaveBattle(); tab = 'arenas'; render(); openBrief(+d.i); break;
    case 'sound': setSound(!soundOn()); el.classList.toggle('off', !soundOn()); break;
    case 'leave': leaveBattle(); break;
    case 'quit': if (tut.active) tut.stop(false); leaveBattle(); toast('Left the arena: no pay'); break;
    case 'speed': speed = speed === 1 ? 2 : speed === 2 ? 4 : 1; el.textContent = speed + 'x'; break;
    case 'pause': setPaused(!paused); break;
    case 'sel': selectBot(+d.id < 0 ? null : B && B.bots[+d.id]); break;
    case 'order': giveOrder(d.o); break;
    case 'help': tut.start(); break;
    case 'reset':
      if (!resetArmed) { resetArmed = true; el.textContent = 'Tap again to wipe save'; setTimeout(() => { resetArmed = false; if (el.isConnected) el.textContent = 'Reset progress'; }, 3000); break; }
      C = fresh(); C.intro = true; S = C; save(); tab = 'garage'; resetArmed = false; render(); toast('Progress reset');
      break;
  }
  tut.signal(d.act, d);
});
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') { closeSheet(); tut.signal('close'); } });

readHash();
window.addEventListener('hashchange', () => { if (readHash()) { closeSheet(); render(); } });
render();
$('#soundBtn').classList.toggle('off', !soundOn());

// Android back button (installed app only): step back through the game instead of quitting it.
const isOpen = (sel) => !$(sel).classList.contains('hidden');
installBack(() => {
  if (tut.active) { tut.stop(false); return true; }
  if (isOpen('#battle')) {
    if (isOpen('#result')) { leaveBattle(); return true; }
    if (!paused) { setPaused(true); toast('Paused. Back again leaves the fight (no pay)'); return true; }
    leaveBattle(); toast('Left the arena: no pay'); return true;
  }
  if (isOpen('#sheet')) { closeSheet(); return true;
  }
  if (tab === 'garage' && S === DU) { tab = 'duel'; render(); window.scrollTo(0, 0); return true; }
  if (tab !== 'garage') { S = C; tab = 'garage'; render(); window.scrollTo(0, 0); return true; }
  return false;
}, () => toast('Press back again to exit'));
// New players get the tour straight away (Skip is on every step); everyone else gets the ? button.
if (!C.intro && !incoming) tut.start();
else if (!C.tut && !C.tutHint) {
  C.tutHint = true;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(C)); } catch (er) { /* */ }
  setTimeout(() => toast('New: tap ? for How to play'), 600); }
if (oldSave) toast('New 20-arena campaign: progress reset');

// Small hook so automated tests can read the game state. Not used by the game itself.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // offline play: see sw.js
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* no offline mode */ }));
}

window.__boltyard = { get state() { return S; }, get campaign() { return C; }, get duel() { return DU; }, get battle() { return B; }, get view() { return view; }, get sel() { return sel; }, get tut() { return tut; } };
