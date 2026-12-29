// Node checks for the battle simulation. Run: node tests/sim.test.mjs
import { ARENAS, TEAM_COLORS } from '../js/data.js';
import { botStats, enemyBuild, buildIssue } from '../js/bot.js';
import { runHeadless, createBattle, step, setOrder } from '../js/sim.js';
import { encodeTeam, decodeTeam } from '../js/duel.js';

let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) fails++; };
const unit = (b, tactic = 'rush') => ({ st: botStats(b), tactic, color: TEAM_COLORS[0], name: 'B1' });
const foes = (a) => a.team.map((s) => ({ st: botStats(enemyBuild(s), s.hm), tactic: 'rush', color: '#f00', name: 'R' }));
const starter = { frame: { key: 'skiff', lvl: 1 }, drive: { key: 'rollers', lvl: 1 }, weapons: [{ key: 'rivet', lvl: 1 }], plate: null, module: null };

check(buildIssue(starter) === null, 'starter bot is valid');
check(buildIssue({ ...starter, plate: { key: 'bastion', lvl: 1 } }) === 'Overweight', 'Bastion is too heavy for a Skiff');

const a = runHeadless({ teams: [[unit(starter)], foes(ARENAS[0])], layout: 'pit', seed: 42 });
const b = runHeadless({ teams: [[unit(starter)], foes(ARENAS[0])], layout: 'pit', seed: 42 });
check(a.winner === b.winner && a.t === b.t, 'same seed gives the same fight');

for (const tactic of ['rush', 'range', 'flank']) {
  let wins = 0;
  for (let s = 1; s <= 20; s++) {
    const r = runHeadless({ teams: [[unit(starter, tactic)], foes(ARENAS[0])], layout: ARENAS[0].layout, seed: s, portrait: s % 2 === 0 });
    if (r.winner === 0) wins++;
  }
  check(wins >= 16, `arena 1 is winnable with the free starter bot (${tactic}): ${wins}/20`);
}

let ends = 0;
for (let i = 0; i < ARENAS.length; i++) {
  const r = runHeadless({ teams: [[unit(starter)], foes(ARENAS[i])], layout: ARENAS[i].layout, seed: 3 });
  if (r.over) ends++;
}
check(ends === ARENAS.length, 'every arena fight ends');
// duel links
const dt = [{ build: { frame: { key: 'warden', lvl: 2 }, drive: { key: 'treads', lvl: 1 }, weapons: [{ key: 'arc', lvl: 1 }, { key: 'rivet', lvl: 3 }], plate: { key: 'steel', lvl: 1 }, module: null }, tactic: 'range' },
  { build: { frame: { key: 'skiff', lvl: 1 }, drive: { key: 'hover', lvl: 1 }, weapons: [{ key: 'grinder', lvl: 1 }], plate: null, module: { key: 'booster', lvl: 1 } }, tactic: 'rush' }];
const code = encodeTeam('Blake <b>', dt);
const back = decodeTeam(code);
check(!back.error && JSON.stringify(back.team) === JSON.stringify(dt), 'duel link round-trips a team');
check(back.name === 'Blake b', 'duel link strips unsafe characters from names');
check(decodeTeam('1~x~51.43.73:73:73.43.43.0').error === 'Team is over the duel budget', 'duel link over budget is rejected');
check(!!decodeTeam('1~x~11.11.99.0.0.0').error, 'duel link with an unknown part is rejected');
check(!!decodeTeam('1~x~11.11.51.44.0.0').error, 'duel link with a level above 3 is rejected');
check(!!decodeTeam('1~x~11.11.51:51.0.0.0').error, 'duel link with too many weapons for the frame is rejected');
check(!!decodeTeam('1~x~11.11.11.41.0.0').error, 'duel link with an overweight bot is rejected');
check(!!decodeTeam('%E0%A4%A').error && !!decodeTeam('').error, 'garbage duel links are rejected');

// ---------- orders and the CPU commander ----------
const run = (b, secs) => { for (let i = 0; i < secs * 60 && !b.over; i++) { step(b, 1 / 60); b.events.length = 0; } };
const mid = { frame: { key: 'warden', lvl: 1 }, drive: { key: 'treads', lvl: 1 }, weapons: [{ key: 'rivet', lvl: 2 }], plate: { key: 'steel', lvl: 1 }, module: null };
const tank = (n) => Array.from({ length: n }, () => unit(mid));
const arena = ARENAS[9];
const fight = (o = {}) => createBattle({ teams: [tank(3), foes(arena)], layout: 'pit', seed: 5, smart: [false, true], commander: true, ...o });

let hb = fight();
const p0 = hb.bots[0];
setOrder(hb, p0, 'hold', 200, 150);
run(hb, 4);
check(Math.hypot(p0.x - 200, p0.y - 150) < 40, `Hold sends a bot to the tapped spot and keeps it there (${Math.round(Math.hypot(p0.x - 200, p0.y - 150))}px off)`);
setOrder(hb, p0, 'hold', 450, 280); // inside nothing on the pit: allowed
check(p0.hx === 450, 'Hold point on open floor is kept');
const ob = createBattle({ teams: [tank(1), foes(arena)], layout: 'ring', seed: 1 });
setOrder(ob, ob.bots[0], 'hold', 450, 280); // centre pillar
check(ob.bots[0].hx !== 450, 'Hold point inside a pillar is refused');

// one weak foe parked far away, so the bot can get out of fire (the commander would hunt it: tested below)
let bb = createBattle({ teams: [[unit(starter)], foes(ARENAS[0])], layout: 'pit', seed: 5 });
const r0 = bb.bots[0];
r0.x = 600; r0.hp = r0.maxHp * 0.3;
setOrder(bb, r0, 'back');
bb.bots[1].x = 880; bb.bots[1].st = { ...bb.bots[1].st, spd: 0 };
run(bb, 8);
check(r0.x < 300, `Back retreats to the start line (x ${Math.round(r0.x)})`);
check(r0.hp > r0.maxHp * 0.3 && r0.hp <= r0.maxHp * 0.56, `Back repairs out of fire, capped at 25% (${Math.round((100 * r0.hp) / r0.maxHp)}%)`);

let fb = fight();
fb.bots.filter((x) => x.team === 0).forEach((x) => setOrder(fb, x, 'hold'));
run(fb, 3);
check(fb.cpu.mode === 'flank' && fb.bots.some((x) => x.team === 1 && x.flank), `enemy circles a held line (${fb.cpu.mode})`);
check(fb.cpu.msg && /circles/.test(fb.cpu.msg.text), 'enemy reaction is announced');

let pb = fight();
pb.bots.filter((x) => x.team === 0).forEach((x) => setOrder(pb, x, 'push'));
run(pb, 1.5);
check(pb.cpu.mode === 'bait', `enemy falls back from a push at first (${pb.cpu.mode})`);
run(pb, 5);
check(pb.cpu.mode === 'counter' || pb.over, `then counter-attacks (${pb.cpu.mode})`);

let ub = fight();
const hurt = ub.bots[1];
hurt.hp = hurt.maxHp * 0.35;
setOrder(ub, hurt, 'back');
run(ub, 1.5);
check(ub.cpu.mode === 'hunt' && ub.bots.some((x) => x.team === 1 && x.hunt === hurt), `enemy hunts a hurt bot that falls back (${ub.cpu.mode})`);

let db = fight({ commander: false });
db.bots.filter((x) => x.team === 0).forEach((x) => setOrder(db, x, 'hold'));
run(db, 3);
check(db.cpu.mode === 'normal' && db.bots.every((x) => x.team === 0 || x.order === 'auto'), 'no commander in duels');

const c1 = runHeadless({ teams: [tank(2), foes(arena)], layout: arena.layout, seed: 8, smart: [false, true], commander: true });
const c2 = runHeadless({ teams: [tank(2), foes(arena)], layout: arena.layout, seed: 8, smart: [false, true], commander: true });
check(c1.winner === c2.winner && c1.t === c2.t, 'commander fights are still repeatable from a seed');

console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
