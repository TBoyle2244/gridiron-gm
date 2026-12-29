'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

// A pretend browser: enough of Web Audio to see what was scheduled and where it went
function browser(store = {}) {
  const sources = [], listeners = {}, timers = [];
  const param = () => ({ value: 0, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime(v) { this.value = v; }, cancelScheduledValues() {} });
  const node = kind => ({ kind, out: [], gain: param(), frequency: param(), detune: param(), Q: param(), threshold: param(), ratio: param(),
    connect(to) { this.out.push(to); }, disconnect() { this.out = []; }, start() { sources.push(this); }, stop() {} });
  let made = 0, ctx = null;
  class AudioContext {
    constructor() { made++; ctx = this; this.state = 'running'; this.currentTime = 1; this.sampleRate = 100; this.destination = node('speakers'); }
    createGain() { return node('gain'); }
    createOscillator() { return node('osc'); }
    createBufferSource() { return node('buffer'); }
    createBiquadFilter() { return node('filter'); }
    createConvolver() { return node('reverb'); }
    createDynamicsCompressor() { return node('limiter'); }
    createBuffer(c, len) { return { getChannelData: () => new Float32Array(len) }; }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    resume() { this.state = 'running'; return Promise.resolve(); }
  }
  const document = { hidden: false, addEventListener(e, f) { (listeners[e] = listeners[e] || []).push(f); } };
  const localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  const sandbox = { window: { AudioContext }, document, localStorage, setInterval: f => { timers.push(f); return 1; }, setTimeout: () => 0 };
  vm.runInNewContext(read('sound.js'), sandbox);
  return { G: sandbox.window.GameSound, store, sources, document, AudioContext,
    get ctx() { return ctx; }, get made() { return made; },
    fire: e => (listeners[e] || []).forEach(f => f()),
    tick: () => timers.forEach(f => f()) };
}

// Is there a route from this sound to the speakers with no switch turned off along the way?
const audible = n => n.kind === 'speakers' || (!(n.kind === 'gain' && n.gain.value === 0 && n.isSwitch) && (n.out || []).some(audible));
// The switches are the gains that feed the limiter
function markSwitches(sources) {
  const seen = new Set();
  const walk = n => { if (!n || seen.has(n) || !n.out) return; seen.add(n); if (n.out.some(o => o.kind === 'limiter')) n.isSwitch = true; n.out.forEach(walk); };
  sources.forEach(walk);
}

test('both settings are saved and read back', () => {
  const b = browser();
  const make = () => b.G.createSound({ key: 'gg', songs: b.G.SONGS, fx: b.G.FX });
  const a = make();
  assert.deepStrictEqual({ ...a.on }, { music: true, fx: true });
  a.toggle('music');
  assert.strictEqual(b.store['gg-music'], '0');
  assert.deepStrictEqual({ ...make().on }, { music: false, fx: true });
  a.toggle('fx'); a.toggle('music');
  assert.deepStrictEqual({ ...make().on }, { music: true, fx: false });
});

test('one copy picks up a change made by another', () => {
  const b = browser();
  const one = b.G.createSound({ key: 'gg', songs: {}, fx: {} }), two = b.G.createSound({ key: 'gg', songs: {}, fx: {} });
  one.toggle('fx'); two.sync();
  assert.strictEqual(two.on.fx, false);
});

// Play the stadium (crowd plus band) and an effect, then report what can be heard
function listen(store) {
  const b = browser(store);
  const s = b.G.createSound({ key: 'gg', songs: b.G.SONGS, fx: b.G.FX });
  s.music('stadium'); b.fire('pointerdown');
  // step through half a minute, so the drumline has come in
  for (let i = 0; i < 200; i++) { b.ctx.currentTime += 0.2; b.tick(); }
  const songSources = b.sources.splice(0);
  s.sfx('tap');
  return { b, s, songSources, effect: b.sources.splice(0) };
}

test('effects off means no effect plays while music still can, and the reverse', () => {
  const noFx = listen({ 'gg-fx': '0' });
  assert.strictEqual(noFx.effect.length, 0);
  markSwitches(noFx.songSources);
  assert.ok(noFx.songSources.some(audible), 'the band can still be heard');

  const noMusic = listen({ 'gg-music': '0' });
  assert.ok(noMusic.effect.length > 0);
  markSwitches(noMusic.effect.concat(noMusic.songSources));
  assert.ok(noMusic.effect.some(audible));
});

test('the crowd follows Sound effects and the band follows Music, in all four combinations', () => {
  for (const music of [true, false]) for (const fx of [true, false]) {
    const { s, songSources } = listen({});
    if (!music) s.toggle('music');
    if (!fx) s.toggle('fx');
    markSwitches(songSources);
    // the crowd is looped noise through a band-pass filter at 520 or 1100
    const isCrowd = n => n.kind === 'buffer' && [520, 1100].includes(n.out[0] && n.out[0].frequency.value);
    const crowd = songSources.filter(isCrowd), band = songSources.filter(n => !isCrowd(n));
    assert.ok(crowd.length && band.length);
    assert.strictEqual(crowd.some(audible), fx, `crowd with music ${music}, effects ${fx}`);
    assert.strictEqual(band.some(audible), music, `band with music ${music}, effects ${fx}`);
  }
});

test('the old arcade mute is carried over once', () => {
  const b = browser({ 'gg-arcade-sound': '0' });
  b.G.carryOldMute();
  assert.deepStrictEqual(b.store, { 'gg-music': '0', 'gg-fx': '0' });
  b.store['gg-music'] = '1';
  b.G.carryOldMute();
  assert.strictEqual(b.store['gg-music'], '1');
  const c = browser({ 'gg-arcade-sound': '1' });
  c.G.carryOldMute();
  assert.deepStrictEqual(c.store, {});
});

test('hiding the page suspends a shared context, and nothing starts before a tap', () => {
  const b = browser();
  let shared = null;
  const s = b.G.createSound({ key: 'gg', songs: b.G.SONGS, fx: {}, context: () => shared || (shared = new b.AudioContext()) });
  s.music('stadium');
  b.document.hidden = true; b.fire('visibilitychange'); b.document.hidden = false; b.fire('visibilitychange');
  assert.strictEqual(b.made, 0);
  b.fire('pointerdown');
  b.document.hidden = true; b.fire('visibilitychange');
  assert.strictEqual(shared.state, 'suspended');
  b.document.hidden = false; b.fire('visibilitychange');
  assert.strictEqual(shared.state, 'running');
});

test('every effect that is called really exists', () => {
  const b = browser();
  const ui = read('ui.js'), drive = read('drive-src.html');
  const called = [...ui.matchAll(/(?:fxPlay|SOUND\.sfx)\(([^)]*)\)/g), ...ui.matchAll(/ui\.cue = ('[a-z]+')/g), ...ui.matchAll(/refused\(e\) \{ if \(e\) ui\.cue = ('[a-z]+')/g)]
    .flatMap(m => [...m[1].matchAll(/'([a-z]+)'/g)].map(x => x[1]));
  assert.ok(called.includes('kickoff') && called.includes('no') && called.includes('pick'));
  for (const name of called) assert.ok(b.G.FX[name], `FX.${name}`);
  const made = new Set([...drive.matchAll(/^ {4}(\w+)\(/gm)].map(m => m[1]).concat(['whistle', 'cheer', 'unlock', 'later', 'hush', 'ctx']));
  for (const m of drive.matchAll(/SND\.(\w+)\(/g)) assert.ok(made.has(m[1]), `SND.${m[1]}`);
});

test('every song parses', () => {
  const b = browser();
  for (const [name, song] of Object.entries(b.G.SONGS)) {
    assert.ok(b.G.songBeats(song) > 0, name);
    for (const t of song.tracks) assert.ok(b.G.parse(t.play).notes.length > 0, `${name} ${t.inst}`);
  }
});

test('both pages use only the two shared settings', () => {
  assert.ok(!read('drive-src.html').includes('arcade-sound'));
  assert.ok(!read('ui.js').includes('arcade-sound'));
});
