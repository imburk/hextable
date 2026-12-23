// The Hands row (docs/specs/hands.md, Decision 11; stage R10c, #1998): what is in each hand, what Draw and Stow cost in words, "Draw and attack", the log line and the DM's rule.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as actionpanel.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'handsrow-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const H = await imp('handsrow.js');
const { attackRows, groupsFor, groupRows, readyFirst, panelContext } = await imp('actionpanel.js');
const { handsLine } = await imp('logview.js');
const { handsRule, HANDS_LINE, HANDS_NAMES, loadRule, LOAD_LINE, LOAD_NAMES } = await imp('tablecontrols.js').catch(() => ({}));
const { apply, current, makeEntity, SETTINGS } = await imp('shared/engine.js');
const { derive } = await imp('shared/derive.js');
const { newGame } = await imp('shared/scenario.js');
const { viewEvents } = await imp('shared/view.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const A = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 };
const sheetOf = (more) => ({ name: 'Brenna', class: 'fighter', level: 5, subclass: 'champion', abilities: A, skills: ['athletics', 'perception'], choices: { 'fighting-style': 'defense' }, weapons: ['longsword', 'longbow'], ...more });
function field(more = {}, rule = true) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== 'm1') delete s.entities[id];
  s.settings.autoEngage = false;
  const sheet = sheetOf(more);
  s.entities.hero = makeEntity(derive(sheet).record, { id: 'hero', kind: 'pc', side: 'party', pos: { q: 0, r: 0, z: 0 }, owner: 'pat', ownerName: 'pat' });
  s.entities.hero.sheet = structuredClone(sheet);
  ok(apply(s, { type: 'place', actor: 'm1', to: { q: 3, r: 0 } }, DM));
  if (rule) ok(apply(s, { type: 'setting', key: 'weaponsInHand', value: 'on' }, DM));
  return s;
}
const fight = (s) => {
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 6 }, DM));
  for (let i = 0; i < 20 && current(s) !== 'hero'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
};

test('the row: a chip for each hand, the weapon held, the Shield, empty; none for a monster or a form', () => {
  const s = field();
  const h = H.handsRow(s, s.entities.hero);
  assert.deepEqual(h.chips.map((c) => [c.kind, c.label]), [['weapon', 'Longsword'], ['empty', 'empty']]);
  assert.deepEqual(h.draws.map((d) => d.key), ['longbow']);
  assert.equal(H.handsSummary(s, s.entities.hero), 'Longsword');
  const t = field({ shield: true });
  assert.deepEqual(H.handsRow(t, t.entities.hero).chips.map((c) => c.kind), ['weapon', 'shield']);
  assert.equal(H.handsRow(t, t.entities.hero).draws[0].why, 'Brenna has no hand free for Longbow.', 'no hand free: the engine\'s words');
  assert.equal(H.handsSummary(t, t.entities.hero), 'Longsword and Shield');
  assert.equal(H.handsRow(s, s.entities.m1), null, 'a monster keeps no hands');
  s.entities.hero.form = { kept: { attacks: [] } };
  assert.equal(H.handsRow(s, s.entities.hero), null, 'a creature in a form has its weapons in the form');
});

test('a two-handed weapon in hand: its chip says both hands to attack, the second hand\'s chip stays; a grapple chip always shows (#2002)', () => {
  const s = field({ weapons: ['greatsword', 'dagger'] });
  const hero = s.entities.hero, h = () => H.handsRow(s, hero);
  assert.deepEqual(hero.hands, ['greatsword']);
  assert.deepEqual(h().chips.map((c) => [c.kind, c.label, !!c.both]), [['weapon', 'Greatsword', true], ['empty', 'empty', false]], 'Decision 2: holding it costs one hand');
  assert.match(H.handsHtml(h()), /ap-hand weapon both[^>]*><b>Greatsword<\/b><small>Stow · both hands to attack<\/small>/);
  assert.match(H.handsHtml(h()), /data-hand="empty"/, 'the other hand can still draw');
  assert.equal(h().draws.find((d) => d.key === 'dagger').why, '');
  hero.hands = ['dagger'];
  assert.doesNotMatch(H.handsHtml(h()), /both hands/, 'a Dagger is one-handed');
  // a grapple is a hand: a weapon and a Shield and a held creature are three chips, and the grapple is the last of them
  hero.shield = true;
  s.entities.m1.cond = { grappled: { holds: [{ by: 'hero', with: 'hand' }] } };
  assert.deepEqual(h().chips.map((c) => c.kind), ['weapon', 'shield', 'hold'], 'a third held thing does not cut the grapple off');
  assert.equal(h().chips.at(-1).label, s.entities.m1.name);
  hero.hands = [];
  assert.deepEqual(h().chips.map((c) => c.kind), ['shield', 'hold']);
  hero.shield = false;
  assert.deepEqual(h().chips.map((c) => c.kind), ['hold', 'empty']);
});

test('costs in words: free outside a fight, with the attack, the one interaction, then the Utilize action; the engine\'s own reason when it is not the turn', () => {
  const s = field();
  assert.equal(H.handsRow(s, s.entities.hero).draws[0].words, 'free');
  assert.equal(H.handsRow(s, s.entities.hero).stows.longsword.words, 'free');
  fight(s);
  const h = () => H.handsRow(s, s.entities.hero);
  assert.equal(h().draws[0].words, 'free: your one interaction');
  assert.deepEqual(h().draws[0].send, { type: 'wield', actor: 'hero', draw: 'longbow' });
  ok(apply(s, { type: 'wield', actor: 'hero', stow: 'longsword' }, DM));
  assert.equal(h().draws[0].words, 'Utilize action', 'the interaction is used');
  assert.equal(H.costWords({ time: 'attack' }), 'free with your attack');
  assert.equal(H.costWords({ time: null }), 'free');
  const t = field();
  fight(t);
  while (current(t) === 'hero') ok(apply(t, { type: 'endTurn', actor: 'hero' }, DM));
  assert.match(H.handsRow(t, t.entities.hero).draws[0].why, /isn't Brenna's turn/);
});

test('"Draw and attack": the rule on and the weapon sheathed, the row arms the attack with first; off, the row is as it was', () => {
  const s = field({ weapons: ['longsword', 'dagger', 'longbow'] });
  fight(s);
  const row = () => attackRows(s, s.entities.hero).find((r) => r.id === 'atk:dagger');
  assert.equal(row().mode.extra.first.draw, 'dagger');
  assert.match(row().sub, /^Draw and attack · /);
  assert.deepEqual(attackRows(s, s.entities.hero).find((r) => r.id === 'atk:longsword').mode, { kind: 'attack', id: 'longsword' }, 'the weapon in hand is the plain row');
  assert.equal(row().armed, false);
  assert.equal(attackRows(s, s.entities.hero, { mode: row().mode }).find((r) => r.id === 'atk:dagger').armed, true, 'armed with its own change');
  assert.equal(attackRows(s, s.entities.hero, { mode: row().mode }).find((r) => r.id === 'atk:longsword').armed, false);
  ok(apply(s, { type: 'place', actor: 'm1', to: { q: 1, r: 0 } }, DM));
  const act = { type: 'attack', actor: 'hero', target: 'm1', attack: 'dagger', ...row().mode.extra };
  const r = ok(apply(s, act, DM));
  assert.ok(r.events.some((e) => e.type === 'hands' && e.drew === 'dagger' && e.by === 'attack'), 'the one send draws and attacks');
  assert.equal(attackRows(s, s.entities.hero).find((r) => r.id === 'atk:longbow').kind, 'hands', 'a Longbow beside a sword takes two changes, and one is all a row can send: the sentence');
  const off = field({ weapons: ['longsword', 'dagger'] }, false); fight(off);
  assert.equal(attackRows(off, off.entities.hero).find((r) => r.id === 'atk:dagger').mode.extra, undefined);
  assert.doesNotMatch(attackRows(off, off.entities.hero).find((r) => r.id === 'atk:dagger').sub, /Draw/);
});

test('a weapon no one change makes ready is a dimmed row that opens the Hands row with the engine\'s sentence', () => {
  const s = field({ shield: true, weapons: ['greatsword', 'longsword'] });
  fight(s);
  const g = attackRows(s, s.entities.hero).find((r) => r.id === 'atk:greatsword');
  assert.equal(g.kind, 'hands');
  assert.equal(g.dim, true);
  assert.match(g.handsWhy, /Two-Handed weapon and needs both hands/);
  assert.match(g.sub, /^Hands full/);
  assert.equal(g.why, '', 'not greyed away: it is kept, so the tap can say why');
});

test('a Bonus Action attack carries no change: its row is the sentence, not a draw', () => {
  const s = field({ weapons: ['longsword', 'dagger'] });
  const hf = H.drawFirst(s, s.entities.hero, s.entities.hero.attacks.find((a) => a.id === 'dagger'), { bonus: true });
  assert.equal(hf.first, null);
  assert.match(hf.why, /not in hand/);
  assert.equal(H.drawFirst(field({}, false), field({}, false).entities.hero, s.entities.hero.attacks[0]), null, 'the rule off: nothing');
});

test('the HTML of the row: a button for each weapon and empty hand, what a tap offers under it', () => {
  const s = field();
  const h = H.handsRow(s, s.entities.hero);
  const html = H.handsHtml(h);
  assert.match(html, /data-hand="stow:longsword"/);
  assert.match(html, /data-hand="empty"/);
  assert.doesNotMatch(html, /data-wield/);
  const stow = H.handsHtml(h, { open: 'stow:longsword' });
  assert.match(stow, /data-wield="stow:longsword"[^>]*>.*Stow Longsword/s);
  const draw = H.handsHtml(h, { open: 'empty' });
  assert.match(draw, /data-wield="draw:longbow"/);
  assert.match(draw, /Draw Longbow<\/span><small>free</);
  assert.equal(H.handsHtml(null), '');
  assert.match(H.sheetHandsHtml(s, s.entities.hero), /In hand: Longsword\./);
  assert.equal(H.sheetHandsHtml(s, s.entities.m1), '');
});

test('the hands row goes in the Attack group; the log says who drew or stowed what, and a throw says nothing', () => {
  const s = field();
  fight(s);
  const ctx = panelContext(s, s.entities.hero, { dm: true });
  assert.ok(groupsFor(s, s.entities.hero, ctx, { dm: true }).groups.find((g) => g.id === 'attacks').rows.some((r) => r.id === 'atk:longbow'));
  const name = (id) => (id === 'hero' ? 'Brenna' : id);
  const w = (id, k) => (k === 'longsword' ? 'Longsword' : null);
  assert.equal(handsLine({ type: 'hands', id: 'hero', hands: [], stowed: 'longsword', by: 'free' }, name, w), 'Brenna stows their Longsword.');
  assert.equal(handsLine({ type: 'hands', id: 'hero', hands: [], drew: 'longsword', by: 'utilize' }, name, w), 'Brenna draws their Longsword (Utilize action).');
  assert.equal(handsLine({ type: 'hands', id: 'm1', drew: true }, name, w), 'm1 draws a weapon.');
  assert.equal(handsLine({ type: 'hands', id: 'hero', hands: [], by: 'thrown' }, name, w), null);
  assert.equal(handsLine({ type: 'attack', id: 'hero' }, name, w), null);
  const r = ok(apply(s, { type: 'wield', actor: 'hero', stow: 'longsword' }, DM));
  assert.match(handsLine(r.events.find((e) => e.type === 'hands'), name, (id, k) => H.carriedKeys(s.entities[id]).includes(k) ? 'Longsword' : null), /stows their Longsword/);
  assert.ok(viewEvents, 'events as players are told them are the same type');
});

test('the table rule control: off by default, a line for each value, the engine\'s two choices', () => {
  assert.deepEqual(Object.keys(HANDS_NAMES), SETTINGS.weaponsInHand);
  assert.deepEqual(Object.keys(HANDS_LINE), SETTINGS.weaponsInHand);
  for (const v of SETTINGS.weaponsInHand) assert.ok(HANDS_LINE[v].length > 40 && HANDS_LINE[v].length < 140, `${v}: one line`);
  assert.deepEqual(handsRule(undefined), { value: 'off', text: HANDS_LINE.off });
  assert.deepEqual(handsRule({ weaponsInHand: 'on' }), { value: 'on', text: HANDS_LINE.on });
  assert.equal(handsRule({ weaponsInHand: 'maybe' }).value, 'off');
});

test('the house rule control: loadBesideShield, off by default, a line for each value, the engine\'s two choices (#2002)', () => {
  assert.deepEqual(Object.keys(LOAD_NAMES), SETTINGS.loadBesideShield);
  assert.deepEqual(Object.keys(LOAD_LINE), SETTINGS.loadBesideShield);
  for (const v of SETTINGS.loadBesideShield) assert.ok(LOAD_LINE[v].length > 40 && LOAD_LINE[v].length < 140, `${v}: one line`);
  assert.deepEqual(loadRule(undefined), { value: 'off', text: LOAD_LINE.off });
  assert.deepEqual(loadRule({ loadBesideShield: 'on' }), { value: 'on', text: LOAD_LINE.on });
  assert.equal(loadRule({ loadBesideShield: 'maybe' }).value, 'off');
});

test('the Attack group lists what is in hand first, then what one change draws, then the dimmed rows; the header names what can be used (#2008)', () => {
  const s = field({ weapons: ['longsword', 'dagger', 'longbow'] });
  s.entities.hero.attacks.sort((a, b) => (a.id === 'longsword') - (b.id === 'longsword'));        // the sheet lists the held weapon last, as a sheet may
  fight(s);
  const ids = (list) => list.filter((r) => r.id.startsWith('atk:')).map((r) => r.id);
  const raw = ids(attackRows(s, s.entities.hero));
  assert.match(raw[0], /^atk:longsword/, 'the rule is on: the raw order puts the weapon in hand first (#2017), as it is no longer last in the sheet');
  const g = groupsFor(s, s.entities.hero, panelContext(s, s.entities.hero, { dm: true }), { dm: true }).groups.find((x) => x.id === 'attacks');
  const mine = (list) => ids(list).filter((x) => ['atk:longsword', 'atk:dagger', 'atk:longbow'].includes(x));
  assert.deepEqual(mine(g.rows), ['atk:longsword', 'atk:dagger', 'atk:longbow'], 'in hand, then Draw and attack, then the dimmed row');
  assert.equal(g.rows.find((r) => r.id === 'atk:longbow').kind, 'hands');
  assert.deepEqual(mine(g.offered), mine(g.rows), 'a fight shows them in the same order');
  assert.match(g.tip, /^Longsword/, 'the header names what is in hand, not the sheathed weapon');
  assert.doesNotMatch(g.tip, /Longbow/);
  assert.deepEqual(readyFirst([{ id: 'a', unready: true, kind: 'hands' }, { id: 'b', unready: true }, { id: 'c' }]).map((r) => r.id), ['c', 'b', 'a']);
  const rule = field({ weapons: ['longsword', 'longbow'] }, false); fight(rule);
  assert.deepEqual(ids(groupRows(rule, rule.entities.hero, 'attacks')), ids(attackRows(rule, rule.entities.hero)), 'the rule off: no row is unready, the order is the sheet\'s');
});

// #2015 (hands.md, Decision 12): a lit held light is a chip and a thing held; a Sling beside a Shield is refused for the Shield, with the same short reason on the dim row and the Hands row.
test('a lit torch: a chip "Torch (lit)" and the hand it takes, with the rule on; none with it off, or for a custom light, or when put out', () => {
  const s = field({ shield: true });
  const hero = s.entities.hero, h = () => H.handsRow(s, hero);
  hero.light = { bright: 20, dim: 20, item: 'torch' };
  assert.deepEqual(h().chips.map((c) => [c.kind, c.label]), [['weapon', 'Longsword'], ['shield', 'Shield'], ['light', 'Torch (lit)']]);
  assert.equal(H.handsSummary(s, hero), 'Longsword and Shield and Torch (lit)');
  assert.match(H.handsHtml(h()), /ap-hand light[^>]*><b>Torch \(lit\)<\/b><small>In hand<\/small>/);
  hero.shield = false;
  assert.deepEqual(h().chips.map((c) => c.kind), ['weapon', 'light'], 'weapon and torch fill the hands');
  assert.equal(h().draws[0].why, 'Brenna has no hand free for Longbow.');
  hero.light = { bright: 15, dim: 30, item: 'lamp' };
  assert.equal(h().chips.at(-1).label, 'Lamp (lit)');
  hero.light = { bright: 30, dim: 30, item: 'hooded-lantern-lowered' };
  assert.equal(h().chips.at(-1).label, 'Hooded Lantern (lit)');
  hero.light = { bright: 20, dim: 20 };
  assert.deepEqual(h().chips.map((c) => c.kind), ['weapon', 'empty'], 'a light of the DM\'s radii takes no hand');
  assert.equal(h().draws[0].why, '');
  hero.light = { bright: 5, dim: 5, item: 'candle' };
  assert.deepEqual(h().chips.map((c) => c.kind), ['weapon', 'empty'], 'a candle is not a held light here');
  delete hero.light;
  assert.deepEqual(h().chips.map((c) => c.kind), ['weapon', 'empty'], 'put out: the hand is free');
  const off = field({}, false);
  off.entities.hero.light = { bright: 20, dim: 20, item: 'torch' };
  assert.deepEqual(H.handsRow(off, off.entities.hero).chips.map((c) => c.kind), ['weapon', 'empty'], 'rule off: nothing changes');
  assert.equal(H.handsSummary(off, off.entities.hero), 'Longsword');
});

test('a Sling beside a Shield: the same short reason on the dim attack row, the drawFirst and the Draw offer; loadBesideShield on, as before', () => {
  const s = field({ shield: true, weapons: ['longsword', 'sling'] });
  fight(s);
  const hero = s.entities.hero, sling = hero.attacks.find((a) => a.id === 'sling');
  const hf = H.drawFirst(s, hero, sling);
  assert.equal(hf.why, 'A Sling needs a hand free of your Shield to load (table rule).');
  assert.equal(hf.first, null);
  assert.equal(hf.short, H.SHIELD_NOTE);
  const row = attackRows(s, hero).find((r) => r.id === 'atk:sling');
  assert.equal(row.kind, 'hands');
  assert.equal(row.handsWhy, hf.why);
  assert.match(row.sub, /^Shield in the way \(table rule\)/);
  hero.hands = [];                        // a hand is free to draw it, and the Hands row says why it would not load
  const d = H.handsRow(s, hero).draws.find((x) => x.key === 'sling');
  assert.equal(d.why, '');
  assert.equal(d.note, H.SHIELD_NOTE);
  assert.match(H.handsHtml(H.handsRow(s, hero), { open: 'empty' }), /Draw Sling<\/span><small>[^<]*Shield in the way \(table rule\)/);
  ok(apply(s, { type: 'setting', key: 'loadBesideShield', value: 'on' }, DM));
  assert.equal(H.drawFirst(s, hero, sling).why, 'Sling is not in hand. Draw it first.');
  assert.equal(H.drawFirst(s, hero, sling).short, 'Sheathed');
  assert.equal(H.handsRow(s, hero).draws.find((x) => x.key === 'sling').note, undefined);
});

// #2089: beside a Shield the house rule gives one shot; the panel offers Reload (the Action) under the dim attack row, and the setting's words say the rule.
test('a shot beside a Shield: the Sling row is greyed with the engine\'s words, Reload is offered and takes the Action, then the row waits for the next turn', () => {
  const s = field({ shield: true, weapons: ['sling'] });
  ok(apply(s, { type: 'setting', key: 'loadBesideShield', value: 'on' }, DM));
  ok(apply(s, { type: 'place', actor: 'm1', to: { q: 1, r: 0 } }, DM));
  s.entities.m1.hp = s.entities.m1.maxHp = 500;
  fight(s);
  const hero = s.entities.hero, rows = () => attackRows(s, hero), sling = () => rows().find((r) => r.id === 'atk:sling'), again = () => rows().find((r) => r.id === 'reload:sling');
  assert.equal(sling().why, '');
  assert.equal(again(), undefined, 'loaded: no Reload');
  ok(apply(s, { type: 'attack', actor: 'hero', target: 'm1', attack: 'sling' }, DM));
  assert.match(sling().why, /^Sling is not loaded\..*Reload/);
  assert.match(again().why, /already used an action/);
  ok(apply(s, { type: 'endTurn', actor: 'hero' }, DM));
  for (let i = 0; i < 20 && current(s) !== 'hero'; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  const r = again();
  assert.deepEqual([r.label, r.kind, r.time, r.why], ['Reload Sling', 'send', 'action', '']);
  assert.deepEqual(rows().map((x) => x.id).slice(0, 2), ['atk:sling', 'reload:sling']);
  assert.ok(groupsFor(s, hero, panelContext(s, hero, { dm: true }), { dm: true }).groups.find((g) => g.id === 'attacks').offered.some((x) => x.id === 'reload:sling'));
  ok(apply(s, r.send, DM));
  assert.equal(again(), undefined);
  assert.match(sling().why, /already used an action|was reloaded this turn/);
  s.encounter.budget.action = 1;
  assert.match(sling().why, /^Sling was reloaded this turn\./);
});

test('the setting\'s words for the house rule say one shot and Reload (#2089)', () => {
  assert.match(LOAD_NAMES.on, /One shot, then Reload takes the Action/);
  assert.match(LOAD_LINE.on, /one shot with a Shield on the other arm, then Reload takes the Action.*house rule/i);
});
