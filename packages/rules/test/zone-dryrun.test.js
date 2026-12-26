// Try it on a spell that leaves a zone: after the cast one creature does the first thing in the zone's own `on`, and what it took is shown and counted (#2201).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dryRun, DRYRUN_LIMITS } from '../src/content/dryrun.js';

const save = { save: 'con', half: true, onFail: [{ damage: '2d8', type: 'acid' }] };
const mire = (on, more = {}) => ({
  id: 'hb-z-mire', name: 'Mire', source: 'homebrew:z', level: 2, school: 'conjuration', classes: ['wizard'], time: 'action', range: 60, components: ['v', 's'], duration: '1 minute',
  concentration: true, ritual: false, target: { area: { shape: 'sphere', size: 10 } }, effects: [save], zone: { on }, tier: 'auto', checked: false, text: 'A sour mire.', ...more,
});
const emanation = { target: { area: { shape: 'emanation', size: 15 } }, range: 'self' };
const cone = { target: { area: { shape: 'cone', size: 15 } }, range: 'self' };

test('each way a zone works is played once after the cast, and said', () => {
  for (const [on, more, said] of [
    [['enter'], {}, /^Then .+ walks into the area:$/], [['enter', 'turnEnd'], emanation, /walks into the area:$/], [['enter'], cone, /walks into the area:$/],
    [['turnStart'], {}, /standing in the area, starts its turn:$/], [['turnEnd'], {}, /standing in the area, ends its turn:$/],
    [['step'], {}, /walks 5 feet within the area:$/], [['casterTurnEnd'], {}, /^Then the caster's turn ends/], [['casterTurnStart'], {}, /^Then the caster's next turn starts/],
  ]) {
    const r = dryRun('spell', mire(on, more), { runs: 3 }), what = `${on} ${JSON.stringify(more)}`;
    assert.ok(r.ok && r.ran, `${what}: ${r.problems}`);
    const at = r.summary.lines.findIndex((l) => said.test(l));
    assert.ok(at > 0, `${what}: ${r.summary.text}`);
    assert.match(r.summary.lines.slice(at).join('\n'), /saves on CON[\s\S]*takes \d+ acid damage/, what);
    assert.match(r.summary.lines.at(-1), /^Over 3 casts \(seeds 1 to 3\), each followed by one /, what);
    assert.ok(r.repeated.avgDamage > 0 && r.events.some((e) => e.type === 'zone' && e.why === on[0]), what);
    assert.doesNotMatch(r.summary.text, /not played|did nothing|could not/, what);
  }
});

test('a zone that affects nobody as it appears is not said to have reached anybody, and only the one entry is counted', () => {
  const r = dryRun('spell', mire(['enter']), { runs: 20 });
  assert.match(r.summary.text, /Laid over \d+ creatures: .*As it appears it affects none of them\./);
  assert.ok(r.repeated.maxDamage <= 16 && r.repeated.saves === 20, JSON.stringify(r.repeated));
  const also = dryRun('spell', mire(['enter'], { zone: { on: ['enter'], atCast: true } }), { runs: 20 });
  assert.ok(also.repeated.saves > 20 && also.summary.text.includes('Reached '), also.summary.text);
});

test('a zone that only heals is walked into by a friend, who regains Hit Points', () => {
  const r = dryRun('spell', mire(['enter'], { effects: [{ heal: '2d4' }] }), { runs: 5 });
  assert.match(r.summary.text, /walks into the area:\n\w+ regains \d+ Hit Points\./);
  assert.ok(r.repeated.avgHealing > 0);
});

test('the zone play is the same for the same seed and stays inside the dry run\'s ceilings', () => {
  const a = dryRun('spell', mire(['enter', 'turnEnd']), { seed: 4 });
  assert.equal(JSON.stringify(a), JSON.stringify(dryRun('spell', mire(['enter', 'turnEnd']), { seed: 4 })));
  assert.ok(a.repeated.runs <= DRYRUN_LIMITS.runs && a.events.length <= DRYRUN_LIMITS.shown);
});

test('a friend caught in a tried spell starts at half its Hit Points: a scratch does not kill it', () => {
  const { zone, ...scratch } = mire(['enter'], { duration: 'instant', concentration: false, effects: [{ damage: '1d4', type: 'acid' }] });
  const r = dryRun('spell', scratch, { runs: 1 }), hit = r.events.filter((e) => e.type === 'damage');
  assert.ok(zone && hit.some((e) => e.target === 'fighter'), 'a friend is caught');
  for (const e of hit) assert.ok(Number.isInteger(e.hp) && e.hp > 0, `${e.target} is at ${e.hp}`);
});
