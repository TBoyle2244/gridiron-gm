'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const G = require(path.join(__dirname, '..', 'src', 'engine.js'));

test('every weather kind has its own icon, and old saves without one do not break', () => {
  const icons = ['dome', 'clear', 'cold', 'wind', 'rain', 'snow', 'sleet', 'ice'].map(k => G.wxIcon({ k }));
  assert.ok(icons.every(s => s.startsWith('<svg')));
  assert.strictEqual(new Set(icons).size, 8);
  assert.strictEqual(G.wxIcon(undefined), '');
});
