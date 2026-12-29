/* The sound kit and this game's tunes and effects. Everything is made live with Web Audio: no audio files. */
window.GameSound = (() => {
// Sound kit: every sound in the game is made live in code, so there are no audio files to download.
// The same file is used in several of Tanner's games; each game's own tunes and effects are in its sounds file.
const NOTE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
function midi(n) {
  const m = /^([a-g])([#b]?)(\d)$/.exec(n);
  if (!m) throw new Error(`Bad note: ${n}`);
  return 12 * (Number(m[3]) + 1) + NOTE[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}
const hz = m => 440 * 2 ** ((m - 69) / 12);

// Tunes are written as text: "c4:1 e4+g4:.5 -:1" = note:beats, + for chords, - for a rest. | is only for reading.
function parse(text) {
  const out = []; let at = 0;
  for (const tok of text.split(/\s+/)) {
    if (!tok || tok === '|') continue;
    const [name, len] = tok.split(':'), beats = Number(len);
    if (!(beats > 0)) throw new Error(`Bad length: ${tok}`);
    if (name !== '-') out.push({ at, beats, notes: name.split('+').map(n => (/^\d+$/.test(n) ? Number(n) : /^[a-g][#b]?\d$/.test(n) ? midi(n) : n)) });
    at += beats;
  }
  return { notes: out, beats: at };
}
// Backing parts from chord names. vamp('C Am', 'R:1 C:1 F:1 C:1') plays the pattern once per chord:
// R = low root, F = low fifth, C = whole chord, 1 3 5 8 = single chord notes going up.
function vamp(chords, pattern) {
  return chords.trim().split(/\s+/).filter(c => c !== '|').map(c => {
    const m = /^([A-G][#b]?)(m|7|m7|dim|sus)?$/.exec(c); if (!m) throw new Error(`Bad chord: ${c}`);
    const root = midi(m[1].toLowerCase() + '3'), up = root > 55 ? root - 12 : root, q = m[2] || '';
    const third = q === 'sus' ? 5 : q[0] === 'm' || q === 'dim' ? 3 : 4, fifth = q === 'dim' ? 6 : 7, top = q.endsWith('7') ? 10 : 12;
    const pick = { R: up - 12, F: up - 12 + fifth, C: [up + third, up + fifth, up + top].join('+'), 1: up, 3: up + third, 5: up + fifth, 8: up + top };
    return pattern.split(/\s+/).map(k => { const [n, len] = k.split(':'); return `${n === '-' ? '-' : pick[n]}:${len}`; }).join(' ');
  }).join(' ');
}
const songBeats = song => Math.max(...song.tracks.map(t => parse(t.play).beats));

// The instruments. Each takes (time, pitch, seconds, volume).
function makeBand(ctx, out) {
  const wet = ctx.createConvolver(), len = Math.floor(ctx.sampleRate * 1.6), ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3; }
  wet.buffer = ir; const wetGain = ctx.createGain(); wetGain.gain.value = 0.22; wet.connect(wetGain); wetGain.connect(out);
  const hiss = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  { const d = hiss.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }

  // Volume that rises over `a`, holds, then fades over `r`
  function env(t, dur, vol, a, r, room) {
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + a);
    g.gain.setValueAtTime(vol, Math.max(t + a, t + dur)); g.gain.linearRampToValueAtTime(0, Math.max(t + a, t + dur) + r);
    g.connect(out); if (room) g.connect(wet); return g;
  }
  function pluck(t, dur, vol, room) {
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur); g.connect(out); if (room) g.connect(wet); return g;
  }
  function osc(type, f, t, end, to, detune = 0) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); o.detune.value = detune; o.connect(to); o.start(t); o.stop(end); return o;
  }
  function filter(type, f, to, q = 0.7) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.connect(to); return b; }
  function wobble(o, t, end, depth, rate) { const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(depth, t + 0.35); g.connect(o.detune); osc('sine', rate, t, end, g); }

  // Hiss shaped by a filter: drums, wind, crowds, gunfire. Sweeps from f to f2.
  function noise(t, dur, vol, f, type = 'lowpass', { f2 = f, a = 0.003, q = 0.7, room = false } = {}) {
    vol *= 1.8; // filtering takes a lot out of it
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, a + 0.01));
    g.connect(out); if (room) g.connect(wet);
    const b = filter(type, f, g, q); b.frequency.setValueAtTime(f, t); b.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const s = ctx.createBufferSource(); s.buffer = hiss; s.loop = true; s.connect(b); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  // A pitch that slides, for thumps, horns, sirens and whistles
  function slide(t, f, f2, dur, vol, type = 'sine', room = false) {
    const o = osc(type, f, t, t + dur + 0.02, pluck(t, dur, vol, room)); o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  }

  const play = {
    brass(t, m, d, v) { const e = t + d + 0.15, lp = filter('lowpass', 500, env(t, d * 0.85, v * 0.5, 0.04, 0.1, true), 1);
      lp.frequency.setValueAtTime(400, t); lp.frequency.linearRampToValueAtTime(700 + v * 5000, t + 0.08); osc('sawtooth', hz(m), t, e, lp, -4); osc('sawtooth', hz(m), t, e, lp, 5); },
    bugle(t, m, d, v) { const e = t + d + 0.2, o = osc('sawtooth', hz(m), t, e, filter('lowpass', 1900, env(t, d * 0.92, v * 0.5, 0.05, 0.14, true), 1.5)); wobble(o, t, e, 9, 5); },
    strings(t, m, d, v) { const e = t + d + 0.5, lp = filter('lowpass', 1500, env(t, d * 0.9, v * 0.3, 0.18, 0.4, true)); for (const c of [-8, 0, 8]) wobble(osc('sawtooth', hz(m), t, e, lp, c), t, e, 6, 4.6); },
    flute(t, m, d, v) { const e = t + d + 0.15, g = env(t, d * 0.88, v * 0.55, 0.05, 0.1, true); wobble(osc('sine', hz(m), t, e, g), t, e, 14, 5.2); osc('sine', hz(m) * 2, t, e, env(t, d * 0.8, v * 0.09, 0.05, 0.1)); noise(t, 0.05, v * 0.06, 3500, 'bandpass'); },
    piano(t, m, d, v) { const n = Math.max(0.5, Math.min(2.4, d * 1.6)); osc('triangle', hz(m), t, t + n, pluck(t, n, v * 0.75, true)); osc('sine', hz(m) * 2.001, t, t + n * 0.5, pluck(t, n * 0.5, v * 0.22)); osc('sine', hz(m) * 4.01, t, t + 0.15, pluck(t, 0.14, v * 0.08)); },
    guitar(t, m, d, v) { const n = Math.max(0.45, Math.min(1.8, d * 1.5)), lp = filter('lowpass', 2600, pluck(t, n, v * 0.6, true)); lp.frequency.setValueAtTime(3000, t); lp.frequency.exponentialRampToValueAtTime(500, t + n); osc('sawtooth', hz(m), t, t + n, lp); osc('triangle', hz(m), t, t + n, lp, 3); },
    bass(t, m, d, v) { const n = Math.min(1.2, d * 1.1); osc('triangle', hz(m), t, t + n, pluck(t, n, v)); osc('sine', hz(m), t, t + n, pluck(t, n, v * 0.5)); },
    synth(t, m, d, v) { osc('square', hz(m), t, t + d + 0.1, filter('lowpass', 1800, env(t, d * 0.8, v * 0.3, 0.01, 0.06))); },
    organ(t, m, d, v) { const e = t + d + 0.1; [[1, 0.4], [2, 0.25], [3, 0.12], [4, 0.08]].forEach(([k, a]) => osc('sine', hz(m) * k, t, e, env(t, d * 0.9, v * a, 0.012, 0.05, true))); },
    // drums ignore the pitch
    snare(t, m, d, v) { noise(t, 0.13, v * 0.7, 1900, 'highpass', { room: true }); slide(t, 210, 160, 0.08, v * 0.35, 'triangle'); },
    roll(t, m, d, v) { for (let x = 0; x < d; x += 0.055) noise(t + x, 0.07, v * (0.2 + 0.45 * x / d), 2100, 'highpass'); },
    kick(t, m, d, v) { slide(t, 130, 45, 0.18, v); },
    boom(t, m, d, v) { slide(t, 95, 38, 0.5, v, 'sine', true); noise(t, 0.09, v * 0.25, 300); },
    hat(t, m, d, v) { noise(t, 0.045, v * 0.35, 7500, 'highpass'); },
    brush(t, m, d, v) { noise(t, 0.16, v * 0.25, 3500, 'bandpass', { a: 0.03 }); },
    clap(t, m, d, v) { for (const x of [0, 0.011, 0.024]) noise(t + x, x ? 0.11 : 0.02, v * 0.5, 1300, 'bandpass', { q: 1.2, room: true }); },
    crash(t, m, d, v) { noise(t, 1.3, v * 0.4, 5000, 'highpass', { room: true }); },
    crowd(t, m, d, v) { for (const [f, w] of [[520, 1], [1100, 0.5]]) { const g = env(t, d, v * w, Math.min(1, d / 3), 1.2); const s = ctx.createBufferSource(); s.buffer = hiss; s.loop = true; s.connect(filter('bandpass', f, g, 0.8)); s.start(t, Math.random()); s.stop(t + d + 1.3); } }, // the murmur of a full building
    stomp(t, m, d, v) { slide(t, 85, 45, 0.16, v); noise(t, 0.07, v * 0.3, 500); },
  };
  return { play, noise, slide, note: (inst, name, t, d, v) => play[inst](t, midi(name), d, v),
    tune(song, t) { schedule({ play }, song, t, -1, Infinity); return songBeats(song) * 60 / song.bpm; } };
}

// Start every note of a song that falls between two times (in seconds from the song's start)
const cache = new WeakMap();
function schedule(band, song, t0, from, to, ambient) {
  if (!cache.has(song)) cache.set(song, song.tracks.map(t => ({ ...t, ...parse(t.play) })));
  const beat = 60 / song.bpm, total = songBeats(song);
  for (const tr of cache.get(song)) for (let rep = 0; rep * tr.beats < total - 0.001; rep++) for (const n of tr.notes) {
    const at = (rep * tr.beats + n.at) * beat;
    if (at <= from || at > to) continue;
    const b = tr.amb && ambient ? ambient : band; // crowd noise has its own player: it follows Sound effects, not Music
    for (const p of n.notes) (typeof p === 'number' ? b.play[tr.inst] : b.play[p])(t0 + at, typeof p === 'number' ? p + (tr.shift || 0) : 0, n.beats * beat, tr.vol);
  }
}

// The arcade game used to have its own on/off switch. Someone who muted it stays muted.
function carryOldMute(key = 'gg') {
  try {
    if (localStorage.getItem(`${key}-arcade-sound`) === '0') { localStorage.setItem(`${key}-music`, '0'); localStorage.setItem(`${key}-fx`, '0'); }
    localStorage.removeItem(`${key}-arcade-sound`);
  } catch { /* private mode */ }
}

// The game's sound system. songs = { name: song }, fx = { name: (band, time, arg) => {} }
function createSound({ key, songs, fx, musicLevel = 0.5, gap = 6, context = null }) {
  let ctx = null, band, tunes, musicBus, fxBus, limit, ambBus = null, amb = null, list = null, idx = 0, cur = null, timer = null;
  const last = {};
  const read = k => { try { return localStorage.getItem(`${key}-${k}`) !== '0'; } catch { return true; } };
  const write = (k, on) => { try { localStorage.setItem(`${key}-${k}`, on ? '1' : '0'); } catch { /* private mode */ } };
  const on = { music: read('music'), fx: read('fx') };

  function init() {
    if (ctx) { if (ctx.state !== 'running' && !document.hidden) ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ctx = context ? context() : new AC(); if (!ctx) return; // a game that already has sound shares one player
    limit = ctx.createDynamicsCompressor(); limit.threshold.value = -9; limit.ratio.value = 10;
    const out = ctx.createGain(); out.gain.value = 0.7; limit.connect(out); out.connect(ctx.destination); // browsers turn limited sound back up; this keeps it from clipping
    musicBus = ctx.createGain(); musicBus.gain.value = on.music ? musicLevel : 0; musicBus.connect(limit);
    fxBus = ctx.createGain(); fxBus.gain.value = on.fx ? 0.9 : 0; fxBus.connect(limit);
    tunes = makeBand(ctx, musicBus); band = makeBand(ctx, fxBus);
    timer = setInterval(tick, 120);
  }
  // Does any of these tunes carry crowd noise?
  const hasCrowd = names => !!names && names.some(n => songs[n] && songs[n].tracks.some(t => t.amb));
  function tick() {
    // A tune with a crowd keeps time even with Music off, so the two switches can change at any moment
    if (!list || (!on.music && !hasCrowd(list)) || ctx.state !== 'running' || document.hidden) return;
    const now = ctx.currentTime;
    if (!cur) cur = { song: songs[list[idx % list.length]], t0: now + 0.3, done: -1 };
    const len = songBeats(cur.song) * 60 / cur.song.bpm, to = now + 0.5 - cur.t0;
    if (!ambBus && hasCrowd(list)) { ambBus = ctx.createGain(); ambBus.gain.value = on.fx ? musicLevel : 0; ambBus.connect(limit); amb = makeBand(ctx, ambBus); }
    if (to > cur.done) { schedule(tunes, cur.song, cur.t0, Math.max(cur.done, now - cur.t0 - 0.05), to, amb); cur.done = to; }
    if (now > cur.t0 + len + (cur.song.gap ?? gap) - 0.3) { idx++; cur = null; }
  }
  // Which tunes to loop through. Asking for the same ones again changes nothing.
  function music(names) {
    const next = names ? [].concat(names) : null;
    if (String(next) === String(list)) return;
    list = next; idx = 0; cur = null;
    if (ambBus) { const old = ambBus; ambBus = amb = null; old.gain.setTargetAtTime(0, ctx.currentTime, 0.1); setTimeout(() => old.disconnect(), 600); } // never two crowds
    if (ctx) { const g = musicBus.gain, t = ctx.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(0, t); g.setValueAtTime(0, t + 0.55); g.linearRampToValueAtTime(on.music ? musicLevel : 0, t + 0.9); }
  }
  // Turn the music down (or back up) smoothly, for example while people are talking
  function ramp(bus, v, tc) { if (!bus) return; bus.gain.cancelScheduledValues(ctx.currentTime); bus.gain.setTargetAtTime(v, ctx.currentTime, tc); }
  function level(v) { if (v === musicLevel) return; musicLevel = v; if (ctx) { if (on.music) ramp(musicBus, v, 0.25); if (on.fx) ramp(ambBus, v, 0.25); } }
  // Dip the music for a moment so a big effect can be heard
  function duck(dur) { if (!ctx || !on.music) return; const now = ctx.currentTime, g = musicBus.gain; g.cancelScheduledValues(now); g.setTargetAtTime(musicLevel * 0.15, now, 0.08); g.setTargetAtTime(musicLevel, now + dur, 0.5); }
  // The same effect again and again sounds mechanical: nudge its pitch and level a touch (never louder)
  function varied(k) {
    const p = 0.97 + Math.random() * 0.06, v = 0.88 + Math.random() * 0.12;
    return { ...k,
      noise: (t, d, vol, f, type, o) => k.noise(t, d, vol * v, f * p, type, o && o.f2 ? { ...o, f2: o.f2 * p } : o),
      slide: (t, f, f2, d, vol, type, room) => k.slide(t, f * p, f2 * p, d, vol * v, type, room) };
  }
  function sfx(name, arg) {
    if (!ctx || !on.fx || ctx.state !== 'running' || !fx[name]) return;
    const now = ctx.currentTime, since = now - (last[name] ?? -9); if (since < 0.05) return; last[name] = now;
    const dur = fx[name](since < 1 ? varied(band) : band, now + 0.01, arg);
    // Long effects push the music down so both don't fight
    if (dur > 1) duck(dur);
  }
  function apply(which) {
    if (!ctx) return;
    if (which === 'music') ramp(musicBus, on.music ? musicLevel : 0, 0.05);
    else { ramp(fxBus, on.fx ? 0.9 : 0, 0.05); ramp(ambBus, on.fx ? musicLevel : 0, 0.05); }
    if (which === 'music' && !hasCrowd(list)) cur = null;
  }
  function toggle(which) {
    on[which] = !on[which]; write(which, on[which]); apply(which);
    return on[which];
  }
  // Pick up a switch changed on the other page of the game
  function sync() { for (const k of ['music', 'fx']) { const v = read(k); if (v !== on[k]) { on[k] = v; apply(k); } } }
  // Where a game's own effects plug in, so they go through the same switch and limiter
  function input() { if (!ctx) init(); return fxBus || null; }
  // Browsers only allow sound after a tap, and phones pause it when you leave the page
  for (const e of ['pointerdown', 'pointerup', 'keydown']) document.addEventListener(e, init, true);
  document.addEventListener('visibilitychange', () => { if (!ctx) return; if (document.hidden) ctx.suspend(); else ctx.resume().catch(() => {}); });
  return { music, sfx, toggle, level, duck, sync, input, on, get state() { return ctx ? ctx.state : 'off'; }, get playing() { return list && cur ? list[idx % list.length] : null; } };
}

// Gridiron GM's music and sound effects. Every tune is original.

const OFFICE = 'Em Em A7 A7 | Em Em A7 B7 | C D Em Em | C D Em B7';
const FIGHT = 'Bb Bb F F | C7 C7 F F | Bb Bb F D7 | Gm C7 F F';
const POST = 'Dm Dm Bb C | Dm Dm Gm A | Bb C Dm Dm | Gm A Dm Dm';
const DRAFT = 'Am F Dm E | Am F G E';
const SUMMER = 'G C G D | Em C D D | G C G D | Em C D G';
const DRUMLINE = 'snare:.5 snare:.25 snare:.25 snare:.5 snare:.5 snare:.25 snare:.25 snare:.5 snare:.5 snare:.5';

const SONGS = {
  // Front office: a cool 1970s groove, like an old highlight film
  office: { bpm: 96, tracks: [
    { inst: 'organ', vol: 0.15, play: '-:1 b4:.5 d5:.5 e5:2 | -:1 e5:.5 d5:.5 b4:1 g4:1 | -:1 c#5:.5 e5:.5 g5:2 | e5:1 c#5:1 a4:2 | -:1 b4:.5 d5:.5 e5:1 g5:1 | f#5:.5 e5:.5 d5:1 b4:2 | -:1 c#5:.5 e5:.5 g5:1 e5:1 | d#5:3 -:1 | e5:1.5 g5:.5 e5:2 | f#5:1.5 a5:.5 f#5:2 | g5:1 e5:1 b4:2 | -:4 | e5:1.5 g5:.5 e5:2 | f#5:1.5 a5:.5 f#5:2 | g5:1 f#5:.5 e5:.5 b4:2 | d#5:2 f#5:2' },
    { inst: 'bass', vol: 0.36, play: vamp(OFFICE, 'R:.75 R:.25 -:.5 1:.5 F:.5 -:.5 F:.5 1:.5') },
    { inst: 'guitar', vol: 0.12, play: vamp(OFFICE, '-:.5 C:.25 C:.25 -:1 -:.5 C:.25 C:.25 -:1') },
    { inst: 'kick', vol: 0.34, play: 'kick:1.5 kick:.5 kick:2' }, { inst: 'snare', vol: 0.18, play: '-:1 snare:1' }, { inst: 'hat', vol: 0.13, play: 'hat:.5' }] },
  // Game week: the marching band's fight song
  fight: { bpm: 132, tracks: [
    { inst: 'brass', vol: 0.2, play: 'd5:1 f5:1 d5:.5 a#4:.5 d5:1 | f5:2 d5:2 | c5:1 a4:.5 c5:.5 f5:1 c5:1 | a4:3 -:1 | g4:1 a#4:1 c5:1 e5:1 | g5:1.5 e5:.5 c5:2 | a5:1 g5:.5 f5:.5 c5:1 a4:1 | f5:3 -:1 | a#4:.5 c5:.5 d5:1 f5:1 d5:1 | a#5:2 f5:2 | a5:1 f5:1 c5:1 f5:1 | f#5:3 -:1 | g5:1 f5:.5 d5:.5 a#4:1 d5:1 | e5:1 g5:1 e5:1 c5:1 | f5:1 c5:1 a4:1 c5:1 | f5:2 f5:1 -:1' },
    { inst: 'brass', vol: 0.1, play: vamp(FIGHT, '-:1 C:.75 -:.25 -:1 C:.75 -:.25') },
    { inst: 'bass', vol: 0.34, play: vamp(FIGHT, 'R:1 -:1 F:1 -:1') },
    { inst: 'snare', vol: 0.12, play: DRUMLINE }, { inst: 'kick', vol: 0.34, play: 'kick:2 kick:1 kick:1' }, { inst: 'crash', vol: 0.12, play: 'crash:16' }] },
  // The playoffs: cold air and big drums
  playoffs: { bpm: 100, tracks: [
    { inst: 'brass', vol: 0.22, play: 'd4:1.5 a4:.5 d5:2 | c5:1 a4:1 f4:2 | a#4:1.5 c5:.5 d5:2 | c5:1.5 a#4:.5 g4:2 | d4:1.5 a4:.5 d5:2 | f5:1 e5:1 d5:2 | g5:1.5 f5:.5 d5:2 | c#5:3 -:1 | d5:1.5 f5:.5 a#5:2 | g5:1.5 e5:.5 c5:2 | a5:1 f5:1 d5:2 | -:4 | g5:1 f5:1 d5:2 | e5:1 c#5:1 a4:2 | d5:4 | -:4' },
    { inst: 'strings', vol: 0.18, play: vamp(POST, 'C:.5 C:.5 C:.5 C:.5 C:.5 C:.5 C:.5 C:.5') },
    { inst: 'bass', vol: 0.32, play: vamp(POST, 'R:2 R:1 F:1') },
    { inst: 'boom', vol: 0.5, play: 'boom:1.5 boom:.5 boom:2' }, { inst: 'snare', vol: 0.12, play: '-:2 snare:.5 snare:.5 snare:.25 snare:.25 snare:.25 snare:.25' }] },
  // Draft day: on the clock
  draft: { bpm: 112, tracks: [
    { inst: 'synth', vol: 0.13, play: vamp(DRAFT, '1:.5 5:.5 8:.5 5:.5 3:.5 5:.5 8:.5 5:.5') },
    { inst: 'strings', vol: 0.18, play: vamp(DRAFT, 'C:4') },
    { inst: 'bass', vol: 0.34, play: vamp(DRAFT, 'R:.5 R:.5 -:1 R:.5 R:.5 F:1') },
    { inst: 'hat', vol: 0.14, play: 'hat:1' }, { inst: 'kick', vol: 0.3, play: 'kick:2' }, { inst: 'clap', vol: 0.1, play: '-:3 clap:1' }] },
  // The offseason: a slow summer afternoon
  summer: { bpm: 88, tracks: [
    { inst: 'guitar', vol: 0.2, play: 'd5:1.5 b4:.5 g4:2 | e5:1 d5:.5 c5:.5 g4:2 | b4:1 d5:1 g5:2 | f#5:3 -:1 | g5:1 f#5:.5 e5:.5 b4:2 | e5:1 d5:.5 c5:.5 e5:2 | d5:1 a4:1 f#4:2 | a4:3 -:1 | d5:1.5 b4:.5 g4:2 | e5:1 g5:1 e5:2 | d5:1 b4:1 d5:2 | a4:3 -:1 | b4:1 d5:.5 e5:.5 g5:2 | e5:1 d5:.5 c5:.5 g4:2 | a4:1 b4:.5 a4:.5 f#4:2 | g4:4' },
    { inst: 'guitar', vol: 0.1, play: vamp(SUMMER, 'R:.5 5:.5 8:.5 5:.5 F:.5 5:.5 8:.5 5:.5') },
    { inst: 'bass', vol: 0.26, play: vamp(SUMMER, 'R:3 F:1') }, { inst: 'brush', vol: 0.14, play: '-:1 brush:1' }] },
  // In the stadium, while you play: the crowd, with the drumline now and then
  stadium: { bpm: 112, gap: 0, tracks: [
    { inst: 'crowd', vol: 0.09, play: 'crowd:8', amb: true },
    { inst: 'snare', vol: 0.07, play: '-:32 ' + Array(4).fill(DRUMLINE).join(' ') + ' -:48' },
    { inst: 'kick', vol: 0.18, play: '-:32 ' + Array(4).fill('kick:1 kick:1 kick:.5 kick:.5 kick:1').join(' ') + ' -:48' },
    { inst: 'brass', vol: 0.09, play: '-:64 a#4:.5 d5:.5 f5:1 d5:.5 f5:1.5 | a#4:.5 d5:.5 f5:1 g5:1 f5:1 | -:24' }] },
};

const crowd = (k, t, size, dur) => {
  k.noise(t, dur, 0.12 + size * 0.24, 850, 'bandpass', { a: 0.25, f2: 1300, room: true }); k.noise(t + 0.1, dur * 0.9, 0.05 + size * 0.1, 2600, 'bandpass', { a: 0.3 });
};
// Each effect gets the instruments, the start time and sometimes a size from 0 to 1. It returns its length in seconds.
const FX = {
  tap: (k, t) => { k.noise(t, 0.03, 0.1, 2200, 'bandpass'); },
  week: (k, t) => { k.slide(t, 2700, 2750, 0.32, 0.12); k.slide(t, 2820, 2860, 0.32, 0.07); k.noise(t + 0.02, 0.3, 0.05, 2800, 'bandpass'); },
  win: (k, t) => { crowd(k, t, 0.7, 1.7); ['a#4', 'd5', 'f5'].forEach((n, i) => k.note('brass', n, t + 0.1 + i * 0.12, 0.12, 0.28)); k.note('brass', 'a#5', t + 0.46, 0.5, 0.3); return 1.8; },
  lose: (k, t) => { k.noise(t, 1.1, 0.22, 480, 'bandpass', { f2: 280, a: 0.2, q: 1.4, room: true }); k.note('brass', 'f4', t + 0.1, 0.3, 0.2); k.note('brass', 'd4', t + 0.45, 0.6, 0.2); return 1.3; },
  title: (k, t) => { crowd(k, t, 1, 4); [['f4', 0], ['a#4', 0.2], ['d5', 0.4], ['f5', 0.6], ['d5', 0.95], ['f5', 1.1], ['a#5', 1.3]].forEach(([n, d], i) => k.note('brass', n, t + d, i === 6 ? 1.4 : 0.16, 0.34)); k.note('boom', 'c3', t + 1.3, 1, 0.5); k.note('crash', 'c3', t + 1.3, 1, 0.4); return 4; },
  pick: (k, t) => { k.note('organ', 'g4', t, 0.14, 0.22); k.note('organ', 'c5', t + 0.16, 0.14, 0.22); k.note('organ', 'e5', t + 0.32, 0.45, 0.22); return 0.8; },
  sign: (k, t) => { k.noise(t, 0.16, 0.12, 3200, 'bandpass', { f2: 4600, a: 0.04 }); k.noise(t + 0.17, 0.12, 0.12, 4200, 'bandpass', { f2: 2800, a: 0.03 }); k.slide(t + 0.36, 1900, 1880, 0.35, 0.13, 'triangle'); },
  trade: (k, t) => { for (const s of [0, 0.36]) for (let i = 0; i < 6; i++) k.slide(t + s + i * 0.045, i % 2 ? 1320 : 1060, i % 2 ? 1320 : 1060, 0.06, 0.12, 'triangle'); },
  release: (k, t) => { k.slide(t, 300, 140, 0.25, 0.25, 'triangle'); k.noise(t + 0.03, 0.09, 0.2, 500, 'lowpass'); },
  no: (k, t) => { k.slide(t, 190, 165, 0.16, 0.14, 'square'); k.slide(t + 0.18, 165, 140, 0.24, 0.14, 'square'); },
  kickoff: (k, t) => { k.slide(t, 2700, 2750, 0.4, 0.12); crowd(k, t + 0.2, 0.6, 2); return 2.1; },
};

return { createSound, carryOldMute, songBeats, parse, SONGS, FX };
})();
