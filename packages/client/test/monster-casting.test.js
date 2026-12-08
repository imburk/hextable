// A monster's Spellcasting on the DM's screen (issue #1522, DEBT M6 stage 2): the Archmage (Cliff Keep's Warden) lists its spells in the Features group by line of the stat block,
// grouped as at will or so many a day with the uses left, its chooser offers only the spells that cost an Action or a Bonus Action, and the Reaction spells are set on the sheet.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as reactionsheet.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'monster-casting-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (p) => import(pathToFileURL(join(tmp, p)).href);
const AP = await imp('actionpanel.js');
const CL = await imp('classes.js');
const RX = await imp('reactionsheet.js');
const { apply } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const { view } = await imp('shared/view.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function game() {
  const s = newGame(7);
  ok(apply(s, { type: 'spawn', monster: 'archmage', at: { q: 2, r: 0 }, name: 'Warden' }, DM));
  const w = Object.values(s.entities).find((e) => e.name === 'Warden');
  return { s, w };
}
const rowsOf = (s, w) => AP.featureRows(s, w);

test('each line of the Archmage\'s Spellcasting is a row named by its spells, at will or so many a day with the uses left', () => {
  const { s, w } = game(), rows = rowsOf(s, w);
  assert.equal(rows.length, 9);
  const by = (t) => rows.find((r) => r.label === t);
  assert.match(rows[0].label, /^Detect Magic, .*Prestidigitation$/);
  assert.match(rows[0].sub, /^At will · 8 spells$/);
  assert.equal(by('Lightning Bolt').sub, '2 a day, 2 left at level 7');
  assert.equal(by('Cone of Cold').sub, '1 a day, 1 left at level 9');
  assert.equal(by('Misty Step').sub, '3 a day, 3 left');
  assert.ok(rows.every((r) => r.label !== 'Spellcasting'), 'no row is only the trait\'s name');
  // The chooser opens for the rows that cast, not for the Reaction line.
  assert.deepEqual(CL.chooserButtons(s, w).map((b) => b.label), rows.filter((r) => r.kind === 'chooser').map((r) => r.label));
  assert.equal(CL.chooserButtons(s, w).length, 8);
});

test('the uses left follow a cast', () => {
  const { s, w } = game();
  ok(apply(s, { type: 'cast', actor: w.id, spell: 'misty-step' }, DM));
  assert.equal(rowsOf(s, s.entities[w.id]).find((r) => r.label === 'Misty Step').sub, '3 a day, 2 left');
});

test('Counterspell and Shield are one row with no button of its own: the Reactions tab sets them, and the cost says a use of Protective Magic', () => {
  const { s, w } = game(), r = rowsOf(s, w).find((x) => x.label === 'Counterspell, Shield');
  assert.equal(r.kind, 'none');
  assert.match(r.sub, /Reaction, set on the Reactions tab · 3 a day, 3 left/);
  assert.ok(!CL.chooserButtons(s, w).some((b) => /Counterspell/.test(b.label)));
  const html = RX.reactionsHtml(s, w, { dm: true });
  assert.match(html, /data-rx="counterspell"/);
  assert.match(html, /data-rx="shield"/);
  assert.match(html, /Spends a use of Protective Magic, no spell slot \(3 of 3 left\)/);
  assert.doesNotMatch(html, /Spends a spell slot/);
  ok(apply(s, { type: 'reactions', actor: w.id, set: { shield: 'always' } }, DM));
  assert.match(RX.reactionsHtml(s, s.entities[w.id], { dm: true }), /<option value="always" selected>Always/);
});

test('a line splits into the spells that cast now and the Reaction spells, for a monster and not for a hero', () => {
  const { w } = game(), f = (id) => w.feats.find((x) => x.id === id);
  assert.ok(CL.isMonsterCast(w, f('spellcasting-3')));
  assert.ok(!CL.isMonsterCast({ ...w, kind: 'pc' }, f('spellcasting-3')), 'not for a hero');
  const m = CL.monsterCast(w, f('misty-step'));
  assert.deepEqual(m.casts, ['misty-step']);
  assert.equal(m.label, 'Misty Step');
  const p = CL.monsterCast(w, f('protective-magic'));
  assert.deepEqual(p.casts, []);
  assert.deepEqual(p.reacts, ['counterspell', 'shield']);
});

test('a player is sent nothing of the Warden\'s spells', () => {
  const { s, w } = game();
  const v = view(s, { role: 'player', userId: 'p1' });
  const seen = v.entities[w.id];
  if (seen) { assert.equal(seen.feats, undefined); assert.equal(seen.uses, undefined); assert.equal(seen.castAbil, undefined); }
  assert.doesNotMatch(JSON.stringify(v.entities[w.id] ?? {}), /Counterspell|Lightning|Misty|spellcasting|protective-magic/i);
});
