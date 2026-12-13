// Play a match without graphics. Run from the folder that CONTAINS arena/:
//   node arena/match.js arena/bots/my-bot.js arena/bots/dummy.js [--seed 7] [--all]
//   node arena/match.js arena/bots/my-bot.js arena/bots/frost-boss.js --seeds 20      (20 matches, seeds 1..20, summary)
// Each bot file runs in its own sandbox: registerBot, Math, JSON, console, Number, String, Array, Object,
// Infinity, NaN, isFinite. No Date, performance, require, window or document. Loading the file must take < 2 s.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const A = require('./engine.js');

function loadBot(file) {
  const code = fs.readFileSync(file, 'utf8');
  let def = null;
  const sandbox = { registerBot: d => { def = d; }, Math, console, JSON, Number, String, Array, Object, Infinity, NaN, isFinite };
  vm.runInNewContext(code, sandbox, { filename: path.basename(file), timeout: 2000 });
  if (!def || typeof def.think !== 'function') throw new Error(file + ': registerBot({ name, plan, think }) was not called');
  const name = String(def.name || path.basename(file, '.js')), plan = String(def.plan || '');
  if (name.length > 30) console.log(`WARNING ${file}: name is ${name.length} chars, cut to 30`);
  if (plan.length > 90) console.log(`WARNING ${file}: plan is ${plan.length} chars, cut to 90`);
  const think = def.think;
  return { name: name.slice(0, 30), plan: plan.slice(0, 90), think: (state, mem) => think.call(def, state, mem) };
}

const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf('--' + n); return i >= 0 ? +args[i + 1] : undefined; };
const files = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && args[i - 1] !== '--all'));
if (files.length !== 2) { console.log('usage: node arena/match.js botA.js botB.js [--rounds 5] [--seed 1] [--all] [--seeds N]'); process.exit(1); }

const a = loadBot(files[0]), b = loadBot(files[1]);
const nm = [a.name, b.name];
const rounds = opt('rounds') || 5;

if (opt('seeds')) {
  const n = opt('seeds'), m = [0, 0, 0], r = [0, 0];
  let errs = 0;
  for (let s = 1; s <= n; s++) {
    const res = A.playMatch(loadBot(files[0]), loadBot(files[1]), { rounds, seed: s });
    m[res.winner === -1 ? 2 : res.winner]++; r[0] += res.wins[0]; r[1] += res.wins[1];
    errs += res.rounds.reduce((x, k) => x + k.errors[0] + k.errors[1], 0);
  }
  console.log(`${nm[0]}  vs  ${nm[1]}: ${n} matches (seeds 1..${n})`);
  console.log(`matches won ${m[0]}:${m[1]}, drawn ${m[2]}; rounds won ${r[0]}:${r[1]}` + (errs ? `; ERRORS ${errs}` : ''));
  process.exit(0);
}

const res = A.playMatch(a, b, { rounds, seed: opt('seed') || 1, allRounds: args.includes('--all') });
console.log(`${nm[0]}  vs  ${nm[1]}`);
console.log('(hits A:B = enemy snowmen hit BY A and BY B; friendly A:B = own snowmen hit by A and by B)');
for (const r of res.rounds) {
  const w = r.winner === -1 ? 'draw' : nm[r.winner];
  let line = `round ${r.round}: ${w} (${r.reason}, ${r.time}s)  hits ${r.hits[0]}:${r.hits[1]}  friendly ${r.friendlyHits[0]}:${r.friendlyHits[1]}`;
  if (r.errors[0] || r.errors[1]) line += `  ERRORS ${r.errors[0]}:${r.errors[1]} ${r.lastError.filter(Boolean).join(' | ')}`;
  if (r.slowTicks[0] || r.slowTicks[1]) line += `  slow ticks ${r.slowTicks[0]}:${r.slowTicks[1]}`;
  console.log(line);
}
console.log(`RESULT ${res.wins[0]}:${res.wins[1]}  winner: ${res.winner === -1 ? 'draw' : nm[res.winner]}`);
