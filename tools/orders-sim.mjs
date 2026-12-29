// How much do mid-fight orders matter? Plays strong affordable teams against chosen arenas with
// a few scripted order styles and prints win rates. No style should win everything, and a
// thinking player ("retreat") should beat leaving everything on Auto by a fair margin.
// Run: node tools/orders-sim.mjs [arena numbers, e.g. 6 10 15]
import { ARENAS, START_CREDITS } from '../js/data.js';
import { createBattle, step, setOrder } from '../js/sim.js';
import { rng, budgetTeam, winRate, playerUnits, enemyUnitsSim } from './lib.mjs';

const STYLES = {
  auto: () => {},
  hold: (b) => { if (b.t < 0.02) b.bots.filter((x) => x.team === 0).forEach((x) => setOrder(b, x, 'hold')); },
  push: (b) => { if (b.t < 0.02) b.bots.filter((x) => x.team === 0).forEach((x) => setOrder(b, x, 'push')); },
  // pull a hurt bot back to repair, send it in again once it has, and gang up on the weakest foe
  retreat: (b) => {
    for (const x of b.bots) {
      if (x.team !== 0 || !x.alive) continue;
      if (x.order !== 'back' && x.hp < x.maxHp * 0.35 && x.repLeft > 0) setOrder(b, x, 'back');
      else if (x.order === 'back' && (x.hp > x.maxHp * 0.6 || x.repLeft <= 0)) setOrder(b, x, 'auto');
    }
    const foes = b.bots.filter((x) => x.team === 1 && x.alive);
    b.focus[0] = foes.reduce((m, x) => (!m || x.hp < m.hp ? x : m), null);
  },
};

function rate(team, arena, style, n = 30) {
  let w = 0;
  for (let s = 0; s < n; s++) {
    const b = createBattle({ teams: [playerUnits(team), enemyUnitsSim(arena)], layout: arena.layout, seed: 7000 + s, portrait: s % 2 === 1, smart: [false, !!arena.smart], commander: true });
    let k = 0;
    while (!b.over) { if (k++ % 15 === 0) STYLES[style](b); step(b, 1 / 60); b.events.length = 0; }
    if (b.winner === 0) w++;
  }
  return Math.round((100 * w) / n);
}

const pickArenas = process.argv.slice(2).map((x) => +x - 1).filter((x) => x >= 0 && x < ARENAS.length);
const list = pickArenas.length ? pickArenas : [3, 6, 9, 12, 15, 18];
let budget = START_CREDITS + 240;
const budgets = ARENAS.map((a) => { const b = budget; budget += a.reward; return b; });
for (const a of list) {
  const arena = ARENAS[a];
  const rnd = rng(9000 + a);
  const pool = [];
  for (let i = 0; i < 250; i++) { const c = budgetTeam(budgets[a], rnd); if (c) pool.push(c); }
  // middling teams: the ones a player who is still learning would bring (around the 80th percentile)
  const ranked = pool.map((c) => ({ ...c, q: winRate(c.team, arena, 6) })).sort((x, y) => y.q - x.q);
  const picks = [ranked[0], ranked[Math.floor(ranked.length * 0.2)]];
  for (const [label, c] of [['best', picks[0]], ['p80', picks[1]]]) {
    const row = Object.keys(STYLES).map((s) => `${s} ${String(rate(c.team, arena, s)).padStart(3)}%`).join('  ');
    console.log(`${String(a + 1).padStart(2)} ${arena.name.padEnd(14)} ${label}  ${row}`);
  }
}
