'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sandbox = { module: { exports: {} } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'engine.js'), 'utf8'), sandbox);
const G = sandbox.module.exports;

// the teams as the game names them in a given season
function league(year) {
  const teams = G.TEAMS_1970.map(a => ({ pfr: a[0], city: a[2] }));
  for (let y = 1970; y <= year; y++) for (const e of G.EVENTS[y] || []) {
    if (e.t === 'expand') teams.push({ pfr: e.team[0], city: e.team[2] });
    else if (e.t === 'rename') { const t = teams.find(x => x.pfr === e.pfr); if (e.city) t.city = e.city; if (e.newPfr) t.pfr = e.newPfr; }
  }
  return { year, teams };
}
const home = (pfr, year, teamsYear = year) => {
  const L = league(teamsYear);
  return G.venue(L, L.teams.findIndex(t => t.pfr === pfr), year);
};
const MONTHS = [8, 9, 10, 11, 12, 1, 2];

test('every team-season from 1970 has a stadium, and every home has its own weather', () => {
  for (let y = 1970; y <= 2060; y++) {
    const L = league(y);
    L.teams.forEach((t, i) => {
      const v = G.venue(L, i), at = `${t.pfr} ${y}`;
      assert.ok(v && !v.generic && v.name && v.city, at);
      assert.ok(['out', 'dome', 'retr'].includes(v.roof) && ['grass', 'turf'].includes(v.surface), at);
      for (const g of [v, ...v.also]) for (const m of MONTHS) {
        const c = G.climate(g.metro, m);
        assert.ok(!c.estimated.includes('everything (general fallback)'), `${at} ${g.metro}`);
        for (const k of ['hi', 'lo', 'wind', 'rain', 'snow', 'sleet', 'ice']) assert.ok(Number.isFinite(c[k]), `${at} ${k}`);
        assert.ok(c.hi >= c.lo && c.rain >= 0 && c.rain + c.snow + c.sleet + c.ice <= 1, `${at} month ${m}`);
      }
    });
  }
});

test('changes land in the right season', () => {
  assert.strictEqual(home('crd', 2006).surface, 'grass');
  assert.strictEqual(home('crd', 2006).roof, 'retr');
  assert.strictEqual(home('buf', 2025).surface, 'turf');
  assert.strictEqual(home('buf', 2026).surface, 'grass');
  assert.strictEqual(home('jax', 2027).city, 'Orlando');
  assert.strictEqual(home('jax', 2028).city, 'Jacksonville');
  assert.strictEqual(home('oti', 1998).surface, 'turf');
  assert.strictEqual(home('ram', 1995).also[0].name, 'Busch Stadium');
  assert.strictEqual(home('ram', 1995, 2026).name, 'Trans World Dome', 'asking about the past from a later league');
});

test('renamed stadiums carry the name of the season asked for', () => {
  for (const [pfr, year, name] of [
    ['nyg', 2010, 'New Meadowlands Stadium'], ['nyg', 2011, 'MetLife Stadium'],
    ['kan', 2020, 'Arrowhead Stadium'], ['kan', 2021, 'GEHA Field at Arrowhead Stadium'], ['kan', 2026, 'Arrowhead Stadium'],
    ['rai', 1997, 'Oakland-Alameda County Coliseum'], ['rai', 1998, 'Network Associates Coliseum'], ['rai', 2012, 'O.co Coliseum'], ['rai', 2019, 'RingCentral Coliseum'],
    ['tam', 1995, 'Tampa Stadium'], ['tam', 1996, "Houlihan's Stadium"],
    ['atl', 1974, 'Atlanta Stadium'], ['atl', 1975, 'Atlanta-Fulton County Stadium']
  ]) assert.strictEqual(home(pfr, year).name, name, `${pfr} ${year}`);
  assert.strictEqual(home('pit', 1983).turf, 'AstroTurf');
});

test('Green Bay is bitter in December, Tampa only cool, rainy cities rainier than dry ones', () => {
  const gb = G.climate('Green Bay', 12), tb = G.climate('Tampa Bay', 12);
  assert.ok(gb.hi <= 35 && gb.lo <= 22 && gb.snow > 0.1 && gb.ice > 0);
  assert.ok(tb.hi >= 65 && tb.hi <= 80 && tb.snow === 0 && tb.sleet === 0 && tb.ice === 0);
  for (const m of [10, 11, 12, 1, 2]) for (const dry of ['Phoenix', 'Las Vegas']) {
    assert.ok(G.climate('Seattle', m).rain > 2 * G.climate(dry, m).rain, `${dry} month ${m}`);
  }
});

test('custom, moved and unknown teams get sensible defaults', () => {
  const L = { year: 2050, teams: [{ pfr: 'xxx', city: 'Chicago' }, { pfr: 'yyy', city: 'Boise' }, { pfr: 'gnb', city: 'London' }] };
  assert.strictEqual(G.venue(L, 0).name, 'Soldier Field');
  for (const i of [1, 2]) {
    const v = G.venue(L, i);
    assert.deepStrictEqual([v.generic, v.roof, v.surface, v.name], [true, 'out', 'grass', `${L.teams[i].city} Stadium`]);
    assert.ok(G.climate(v.metro, 11).estimated.includes('everything (general fallback)'));
  }
});

test('weeks map to months', () => {
  assert.strictEqual(G.weekMonth(1970, 1), 9);
  assert.strictEqual(G.weekMonth(2026, 18), 1);
  assert.strictEqual(G.weekMonth(2026, 21), 2);
});

test('the table play still uses is unchanged', () => {
  const s = G.stadium(league(1970), league(1970).teams.findIndex(t => t.pfr === 'buf'), 1973);
  assert.deepStrictEqual([s.name, s.roof, s.clim], ['Highmark Stadium', 'out', 'cold']);
});
