'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'engine.js'), 'utf8');
// a fresh engine with repeatable dice; `calm` switches every weather effect off
function engine(seed, calm) {
  const sandbox = vm.createContext({ module: { exports: {} } });
  vm.runInContext(`{ let s = ${seed}; Math.random = () => (s = (s * 48271) % 2147483647) / 2147483647; }`, sandbox);
  vm.runInContext(calm ? source.replace(/const WX_FX = \{[\s\S]*?\n\};/, 'const WX_FX = {};') : source, sandbox);
  return sandbox.module.exports;
}
function start(G, year) {
  const L = G.newLeague({}, 'nor', { startYear: year });
  G.cutTo(L, L.user, G.rules(year).rosterMax);
  G.startRegular(L);
  assert.strictEqual(L.phase, 'regular');
  return L;
}
const plain = x => JSON.parse(JSON.stringify(x));
const games = L => L.schedule.flat().concat(L.playoffs ? L.playoffs.rounds.flatMap(r => r.games) : []);

test('the weather shown before a game is the one it is played in, and survives a save', () => {
  const G = engine(11);
  let L = start(G, 1970), seen = 0;
  while (L.phase === 'regular' || L.phase === 'playoffs') {
    const next = G.nextGame(L), shown = next && plain(G.forecast(L, next));
    // Play the Game works from its own copy of the save
    const copy = plain(L);
    if (next) assert.deepStrictEqual(plain(G.forecast(copy, G.nextGame(copy))), shown);
    if (L.phase === 'regular') G.simWeek(L); else G.simPlayoffRound(L);
    L = plain(L);
    if (next) {
      const g = games(L).filter(x => x.done && x.h === next.h && x.a === next.a).pop();
      assert.deepStrictEqual(g.wx, shown);
      seen++;
    }
  }
  assert.ok(seen >= 14);
});

test('domes have no weather, retractable roofs close, and all seven kinds happen', () => {
  const G = engine(12), L = start(G, 2024), kinds = new Set();
  for (let year = 2024; year < 2064; year++) {
    L.year = year;
    for (let week = 0; week < 18; week++) {
      L.week = week;
      for (const t of L.teams) {
        const v = G.venue(L, t.id), wx = G.forecast(L, { h: t.id, a: (t.id + 1) % L.teams.length });
        assert.strictEqual(wx.surf, v.surface);
        assert.strictEqual(wx.roof, v.roof);
        if (v.roof === 'dome') assert.strictEqual(wx.k, 'dome');
        if (v.roof === 'retr') assert.ok(wx.k === 'dome' || (wx.k === 'clear' && wx.t >= 50 && wx.t <= 90), wx.k);
        kinds.add(wx.k);
      }
    }
  }
  assert.deepStrictEqual([...kinds].sort(), ['clear', 'cold', 'dome', 'ice', 'rain', 'sleet', 'snow', 'wind']);
});

test('weather saved by older versions still shows and plays', () => {
  const G = engine(13), L = start(G, 1970);
  assert.strictEqual(G.wxText({ k: 'dome' }), 'Indoors');
  assert.strictEqual(G.wxText({ k: 'cold', t: 12 }), 'Cold, 12°F');
  delete L.wxSeed;
  const next = G.nextGame(L), g = L.schedule[0].find(x => x.h === next.h && x.a === next.a);
  g.wx = { k: 'snow', t: 20 };
  const shown = G.forecast(L, G.nextGame(L));
  assert.deepStrictEqual([shown.k, shown.t, !!shown.surf, !!shown.roof], ['snow', 20, true, true]);
  const played = { h: 0, a: 1, done: true, wx: { k: 'rain', t: 50 } };
  assert.deepStrictEqual(G.forecast(L, played), { k: 'rain', t: 50 });
  G.simWeek(L);
  assert.deepStrictEqual([g.done, g.wx.k, g.wx.t], [true, 'snow', 20]);
});

test('more fumbles are lost in rain and snow', () => {
  const G = engine(14), n = { dry: 0, wet: 0 }, lost = { dry: 0, wet: 0 };
  for (let i = 0; i < 20; i++) {
    const L = start(G, 1970);
    while (L.phase === 'regular') G.simWeek(L);
    for (const g of L.schedule.flat()) {
      const k = ['rain', 'snow', 'sleet', 'ice'].includes(g.wx.k) ? 'wet' : 'dry';
      n[k] += 2; lost[k] += g.box.st[0].fum + g.box.st[1].fum;
    }
  }
  assert.ok(lost.wet / n.wet > 1.4 * lost.dry / n.dry,`wet ${(lost.wet / n.wet).toFixed(2)}, dry ${(lost.dry / n.dry).toFixed(2)}`);
});

// The same seasons with and without weather effects. The table it prints is the balance report.
test('weather changes seasons only slightly', () => {
  const run = (calm, year) => {
    const s = { n: 0, pts: 0, py: 0, ry: 0, int: 0, fg: 0, fav: 0, decided: 0, kinds: {} };
    for (let i = 0; i < 40; i++) {
      const G = engine(1000 + i * 7, calm), L = start(G, year);
      while (L.phase === 'regular') {
        const week = L.schedule[L.week], rating = L.teams.map(t => G.teamOverall(L, t.id));
        G.simWeek(L);
        for (const g of week) {
          s.kinds[g.wx.k] = (s.kinds[g.wx.k] || 0) + 1;
          if (g.hs !== g.as && rating[g.h] !== rating[g.a]) { s.decided++; if ((g.hs > g.as) === (rating[g.h] > rating[g.a])) s.fav++; }
        }
      }
      for (const t of Object.values(L.tstats[year])) { s.n += t.g; s.py += t.py; s.ry += t.ry; s.int += t.giv; s.fg += t.fg; }
      for (const t of L.teams) s.pts += t.pf;
    }
    return { pts: s.pts / s.n, pass: 100 * s.py / (s.py + s.ry), py: s.py / s.n, ry: s.ry / s.n, int: s.int / s.n, fg: s.fg / s.n, fav: 100 * s.fav / s.decided, kinds: s.kinds };
  };
  for (const year of [1970, 2024]) {
    const on = run(false, year), off = run(true, year);
    const total = Object.values(on.kinds).reduce((a, b) => a + b, 0);
    console.log(`${year}, 40 seasons, with / without weather`);
    for (const k of ['pts', 'pass', 'py', 'ry', 'int', 'fg', 'fav']) console.log(`  ${k}: ${on[k].toFixed(2)} / ${off[k].toFixed(2)}`);
    console.log('  ' + Object.entries(on.kinds).map(([k, v]) => `${k} ${(100 * v / total).toFixed(1)}%`).join(', '));
    assert.ok(Math.abs(on.pts - off.pts) < 1, 'points');
    assert.ok(Math.abs(on.py - off.py) < 8, 'passing yards');
    assert.ok(Math.abs(on.fav - off.fav) < 3, 'better team');
  }
});
