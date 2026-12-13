// The DM override (#1733): one block at the top of DM tools with the things that unstick a game. It sends only actions the engine already has,
// so this test sends exactly what app.js sends to the engine as the DM, and reads the page and the code for the wiring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply, current } from '../../rules/src/engine.js';
import { RESISTANCE } from '../../rules/src/reactions.js';
import { newGame } from '../../rules/src/scenario.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const html = read('packages/client/index.html'), app = read('packages/client/app.js'), css = read('packages/client/drawer.css');
const DM = { role: 'dm', userId: 'dm' };
const ok = (s, a, ctx = DM) => { const r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); return r; };

const IDS = ['dmo-who', 'dmo-amt', 'dmo-heal', 'dmo-dmg', 'dmo-full', 'dmo-move', 'dmo-skip', 'dmo-undo', 'dmo-window'];

test('the block is on the first screen of DM tools: in the DM panel, above the list of screens, not inside one', () => {
  const at = html.indexOf('id="dm-override"');
  assert.ok(at > html.indexOf('<section id="dm"'), 'inside the DM tools panel');
  assert.ok(at < html.indexOf('id="dm-index"'), 'above the screens, so no bar has to be opened first');
  assert.ok(at < html.indexOf('id="dm-sec-fight"'));
  const block = html.slice(at, html.indexOf('<div id="dm-table">'));
  assert.ok(!/data-sec=/.test(block.split('\n')[0]), 'it is not an accordion section (that would be a third tap)');
  for (const id of IDS) assert.equal(block.split(`id="${id}"`).length, 2, `${id} appears once`);
});

test('every control is wired in app.js, and nothing in the block answers a player\'s question (the DM\'s own card does)', () => {
  for (const id of IDS.filter((x) => !['dmo-who', 'dmo-amt'].includes(x))) assert.ok(app.includes(`$('${id}').onclick`), `${id} has a click`);
  assert.ok(app.includes("$('dmo-who').onchange"));
  const mine = app.slice(app.indexOf('function renderOverride'), app.indexOf('function renderDM'));
  assert.ok(!/type: 'react'/.test(mine), 'a question is answered on its card, where the menu has folded away under it');
});

test('it is shown only to the DM, and adds no layering: no z-index, no fixed position', () => {
  assert.ok(/box\.hidden = !isDM\(\)/.test(app));
  const mine = css.slice(css.indexOf('/* DM override (#1733)'));
  assert.ok(!/z-index|position\s*:/.test(mine));
  for (const id of ['dmo-heal', 'dmo-dmg', 'dmo-full', 'dmo-move', 'dmo-skip', 'dmo-window']) assert.ok(html.includes(`id="${id}"`));
  assert.ok(/min-height: 44px/.test(mine));
  assert.ok(/#dm\.pin > #dm-override \{ display: none; \}/.test(mine), 'with a screen open the page is pinned and the block gives way, or the bars after the open one run off the screen');
});

test('the actions it sends are accepted from the DM: harm, mend, setHp, place, endTurn', () => {
  const s = newGame(5);
  ok(s, { type: 'setting', key: 'autoEngage', value: false });
  const f = s.entities.fighter, hp = f.hp;
  ok(s, { type: 'harm', actor: 'fighter', amount: 3 }); assert.equal(s.entities.fighter.hp, hp - 3);
  ok(s, { type: 'mend', actor: 'fighter', amount: 2 }); assert.equal(s.entities.fighter.hp, hp - 1);
  ok(s, { type: 'setHp', actor: 'fighter', hp: f.maxHp }); assert.equal(s.entities.fighter.hp, f.maxHp);
  ok(s, { type: 'setHp', actor: 'fighter', hp: 0 }); ok(s, { type: 'setHp', actor: 'fighter', hp: f.maxHp });
  const to = { q: f.pos.q, r: f.pos.r + 6 };
  ok(s, { type: 'place', actor: 'wizard', to }); assert.deepEqual({ q: s.entities.wizard.pos.q, r: s.entities.wizard.pos.r }, to);
  ok(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 });
  const was = current(s);
  ok(s, { type: 'endTurn', actor: was }); assert.notEqual(current(s), was);
  // None of them is for a player to send.
  for (const a of [{ type: 'harm', actor: 'fighter', amount: 1 }, { type: 'setHp', actor: 'fighter', hp: 1 }, { type: 'place', actor: 'fighter', to }]) {
    assert.equal(apply(s, a, { role: 'player', userId: 'nobody' }).ok, false, a.type);
  }
});

test('the engine has no way to clear a waiting question but `react`: the DM\'s answer, under the number it was asked under (a negative one for the DM\'s own)', () => {
  const s = newGame(5);
  ok(s, { type: 'setting', key: 'autoEngage', value: false });
  const f = s.entities.fighter.pos;
  ok(s, { type: 'spawn', monster: 'adult-green-dragon', at: { q: f.q + 3, r: f.r }, name: 'Verdigris' });
  const d = Object.values(s.entities).find((e) => e.name === 'Verdigris');
  d.saveBonus = { str: -60, dex: -60, con: -60, int: -60, wis: -60, cha: -60 };
  ok(s, { type: 'reactions', actor: d.id, set: { [RESISTANCE]: 'ask' } });
  ok(s, { type: 'save', who: d.id, ability: 'wis', dc: 14, condition: 'paralyzed' });
  assert.ok(s.pending, 'something waits');
  assert.equal(apply(s, { type: 'react', prompt: s.pending.n + 1, take: null }, DM).ok, false, 'a wrong number is refused');
  assert.ok(s.pending, 'and nothing changed');
  ok(s, { type: 'react', prompt: s.pending.n, take: null });
  assert.equal(s.pending, undefined);
});
