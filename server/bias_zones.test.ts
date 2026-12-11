import assert from 'node:assert/strict';
import { validateBias } from './bias';
const base = { date: '2026-12-11', generated_at: '2026-12-11T09:33:00+05:30', status: 'ok', bias: 'bullish', confidence: 'moderate', headline: 'Leaning up', summary: 'x' };
const ok = validateBias({ ...base, zones: [{ name: 'Bull Breaker 1 Hour', kind: 'support', low: 25597.8, high: 25670, note: 'held on a wick' }] });
assert.equal(ok.ok, true); if (ok.ok) { assert.equal(ok.value.zones.length, 1); assert.equal(ok.value.zones[0].kind, 'support'); assert.equal(ok.warnings.length, 0); }
const none = validateBias(base); assert.equal(none.ok, true); if (none.ok) assert.deepEqual(none.value.zones, []);
for (const bad of [{ kind: 'floor', name: 'a', low: 1, high: 2 }, { kind: 'support', name: 'a', low: 3, high: 2 }, { kind: 'support', name: '', low: 1, high: 2 }, { kind: 'support', name: 'a', low: 'x', high: 2 }])
  assert.equal(validateBias({ ...base, zones: [bad] }).ok, false);
assert.equal(validateBias({ ...base, zones: Array(9).fill({ kind: 'support', name: 'a', low: 1, high: 2 }) }).ok, false);
console.log('bias zones: all checks passed');
