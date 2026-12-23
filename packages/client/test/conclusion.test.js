// The rewards card (docs/specs/table-ui.md, Decision 4) is drawn from what a viewer is sent. Players get a pending marker, then the
// published record without the base figure, a foe's XP or a foe they did not know of. These words are made from that and nothing else.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'conclusion-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { foeLine, shares, logLine, xpFact, xpToLevel, readyToLevel, resultLine } = await import(pathToFileURL(join(tmp, 'conclusion.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { view } = await import(pathToFileURL(join(tmp, 'shared/view.js')));

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

function won() {
  const s = newGame(11);
  const foe = Object.values(s.entities).find((e) => e.side === 'foe' && e.hp > 0 && !e.hidden);
  ok(apply(s, { type: 'startEncounter', center: foe.pos, radius: 40 }, DM));
  for (const e of Object.values(s.entities)) if (e.side === 'foe' && e.hp > 0) ok(apply(s, { type: 'harm', actor: e.id, amount: 999 }, DM));
  return s;
}

test('before publishing a player has a marker and nothing to draw from; after it the words come from the shaped record', () => {
  const s = won();
  assert.equal(s.conclusion.published, false);
  assert.deepEqual(Object.keys(view(s, PAT).conclusion).sort(), ['fight', 'id', 'pending']);
  const pc = Object.values(s.entities).find((e) => e.kind === 'pc');
  ok(apply(s, { type: 'conclusion', edit: { bonus: [{ amount: 50, reason: 'Freed the prisoner' }], loot: { add: [{ name: 'Shortbow', to: pc.id }, { name: '35 gp' }] } } }, DM));
  ok(apply(s, { type: 'conclusion', publish: true }, DM));
  const c = view(s, PAT).conclusion, name = (id) => s.entities[id]?.name;
  assert.equal(c.published, true);
  const sh = shares(c, name);
  assert.notEqual(sh.each, null);
  const line = logLine(c, name);
  assert.match(line, /^The fight is won\. Experience: \d+ XP each, including 50 for Freed the prisoner\. Found: Shortbow \(.+\), 35 gp\.$/);
  assert.match(foeLine(c.foes), /\w/);
  assert.ok(!/\d+ XP/.test(foeLine(c.foes)), 'the foes line carries no XP');
  assert.equal(resultLine({ result: 'ended' }), 'The fight has ended.');
});

test('a hero who died is marked on its row; one who is only down is not (#1824)', () => {
  const c = { party: ['a', 'b', 'c'], xp: { per: { a: 100, b: 100, c: 0 } } }, name = (id) => id.toUpperCase();
  const sh = shares(c, name, (id) => id === 'c');
  assert.equal(sh.each, null, 'a share of 0 beside 100 is listed one by one');
  assert.deepEqual(sh.rows.map((r) => !!r.died), [false, false, true]);
  assert.equal(sh.rows[2].n, 0);
  assert.ok(!shares(c, name).rows.some((r) => r.died), 'without the question nobody is marked');
  assert.ok(!shares({ party: ['a', 'b'], xp: { per: { a: 100, b: 100 } } }, name, () => false).rows.some((r) => r.died));
});

test('the same foes are counted together, and XP against the next level reads from the character', () => {
  assert.equal(foeLine([{ name: 'Goblin warrior 1', counts: true }, { name: 'Goblin warrior 2', counts: true }, { name: 'Wolf', counts: true }, { name: 'Ogre', counts: false }]), 'Goblin warrior x2, Wolf');
  const e = { kind: 'pc', level: 3, xp: 1150 };
  assert.equal(xpToLevel(e), '1,150 of 2,700 XP for level 4');
  assert.match(xpFact(e), /XP 1,150 \/ 2,700/);
  assert.equal(readyToLevel(e), false);
  assert.equal(readyToLevel({ ...e, xp: 2700 }), true);
  assert.equal(xpFact({ kind: 'npc' }), '');
});

test('heroes dying when the fight is won are named, with their tally, and the others are not (#1228)', async () => {
  const { dyingHeroes, dyingLine, tally, dyingHow } = await import(pathToFileURL(join(tmp, 'conclusion.js')));
  const s = won();
  assert.deepEqual(dyingHeroes(s), []);
  const [a, b, c] = Object.values(s.entities).filter((e) => e.kind === 'pc');
  a.hp = 0; a.death = { s: 1, f: 2 }; b.hp = 0; b.death = { s: 0, f: 0 }; c.hp = 0; c.cond.stable = {};
  const list = dyingHeroes(s);
  assert.deepEqual(list.map((e) => e.id), [a.id, b.id]);
  assert.equal(dyingLine(list), `The fight is over, but ${a.name} and ${b.name} are dying.`);
  assert.equal(dyingLine([a]), `The fight is over, but ${a.name} is dying.`);
  assert.equal(tally(a), '1 success and 2 failures');
  assert.equal(tally({ death: { s: 0, f: 0 } }), '0 successes and 0 failures');
  assert.match(dyingHow, /Medicine/);
  // a player's view holds what the words need
  const v = view(s, PAT);
  assert.equal(dyingHeroes(v).length, 2);
  assert.deepEqual(Object.keys(v.conclusion).sort(), ['fight', 'id', 'pending']);
  a.dead = true; assert.equal(dyingHeroes(s).length, 1);
});

test('the waiting line tells the others to heal a dying hero, and the hero only that they are dying (T383)', async () => {
  const { waitLine, dyingHow } = await import(pathToFileURL(join(tmp, 'conclusion.js')));
  const s = won();
  const [a, b] = Object.values(s.entities).filter((e) => e.kind === 'pc');
  a.hp = 0; a.death = { s: 0, f: 0 };
  assert.match(waitLine(s, () => false), new RegExp(`${a.name} is dying\\. Heal or stabilise them\\.`), 'the others are told');
  const own = waitLine(s, (e) => e.id === a.id);
  assert.doesNotMatch(own, /Heal or stabilise them/);
  assert.match(own, /You are dying/);
  assert.doesNotMatch(own, new RegExp(`${a.name} is dying`));
  b.hp = 0; b.death = { s: 0, f: 0 };
  const mixed = waitLine(s, (e) => e.id === a.id);
  assert.match(mixed, new RegExp(`${b.name} is dying\\. Heal or stabilise them\\.`)); assert.match(mixed, /You are dying/);
  assert.doesNotMatch(waitLine(won()), /dying/);
  assert.match(dyingHow, /as time passes/);
});

test('initConclusion draws the wait line with the ctx\'s owns, so the dying hero\'s own player is not told to heal themself (T383)', async () => {
  const { initConclusion } = await import(pathToFileURL(join(tmp, 'conclusion.js')));
  const el = () => { const o = { hidden: false, textContent: '', dataset: {}, style: {}, children: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false } }; return new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => el()), set: (t, k, v) => { t[k] = v; return true; } }); };
  const made = [];
  globalThis.document = { createElement: () => { const x = el(); made.push(x); return x; }, body: el(), getElementById: () => null, addEventListener() {}, querySelector: () => null };
  try {
    const s = won(); const [a, b] = Object.values(s.entities).filter((e) => e.kind === 'pc');
    a.hp = 0; a.death = { s: 0, f: 0 }; b.hp = 0; b.death = { s: 0, f: 0 };
    const v = view(s, PAT); v.conclusion = { ...v.conclusion, pending: true };
    const prefs = { get: () => null, set() {} };
    const lineFor = (owns) => { made.length = 0; const cc = initConclusion({ act() {}, state: () => v, isDM: () => false, owns, solo: () => false, code: () => 'x', prefs, levelUp() {} }); cc.sync(v); return made.find((x) => x.id === 'cc-wait').textContent; };
    const mine = lineFor((e) => e.id === a.id);
    assert.match(mine, /You are dying/); assert.doesNotMatch(mine, new RegExp(`${a.name} is dying`)); assert.match(mine, new RegExp(`${b.name} is dying\\. Heal`));
    assert.doesNotMatch(lineFor(() => false), /You are dying/);
  } finally { delete globalThis.document; }
});

test('carried by the foes: one edit per row, a pack item as that item, and the DM sees it added after the tap (#1914)', async () => {
  const { carryEdit, carryLeft } = await import(pathToFileURL(join(tmp, 'conclusion.js')));
  const { foeCarry } = await import(pathToFileURL(join(tmp, 'shared/rewards.js')));
  const s = won();
  const dead = Object.values(s.entities).filter((e) => e.side === 'foe' && e.hp <= 0);
  ok(apply(s, { type: 'give', actor: dead[0].id, item: 'Rusty key' }, DM));
  ok(apply(s, { type: 'give', actor: dead[0].id, item: 'Defender' }, DM));
  const rows = foeCarry(s, s.conclusion).find((f) => f.id === dead[0].id).lines;
  assert.deepEqual(rows.map(carryLeft), [1, 1]);
  assert.deepEqual(carryEdit(rows[0]), { loot: { add: [{ name: 'Rusty key', qty: 1 }] } });
  assert.deepEqual(carryEdit(rows[1]), { loot: { add: [{ name: 'Defender', qty: 1, item: 'defender' }] } });
  ok(apply(s, { type: 'conclusion', edit: carryEdit(rows[1]) }, DM));
  const after = foeCarry(s, s.conclusion).find((f) => f.id === dead[0].id).lines;
  assert.deepEqual(after.map(carryLeft), [1, 0], 'the Defender shows as added, the key does not');
  assert.equal(s.conclusion.loot[0].from, undefined, 'no foe is named on the line: the players are not told of one');
  ok(apply(s, { type: 'conclusion', publish: true }, DM));
  assert.ok(!JSON.stringify(view(s, PAT).conclusion).includes('Rusty key'), 'a key nobody added is nobody\'s news');
});

// #2074 (KT52 finding 8): a DM who sits down again, on another device that remembers nothing, is not shown the rewards they already showed.
test('#2074: a published card is not replayed to a DM who arrives; a player and a card that was up through a reconnect still have it', async () => {
  const { initConclusion } = await import(pathToFileURL(join(tmp, 'conclusion.js')));
  const el = () => ({ hidden: true, textContent: '', innerHTML: '', classList: { toggle() {}, remove() {}, add() {}, contains: () => false }, dataset: {}, setAttribute() {}, addEventListener() {}, append() {}, focus() {}, querySelector: () => ({ scrollTop: 0 }) });
  let made = [];
  const log = { listeners: {}, addEventListener(t, f) { this.listeners[t] = f; } };
  globalThis.document = { createElement: () => { const x = el(); made.push(x); return x; }, body: el(), getElementById: (id) => (id === 'log-rewards' ? log : id === 'cc-title' ? el() : null), activeElement: null };
  try {
    const s = won();
    ok(apply(s, { type: 'conclusion', publish: true }, DM));
    const desk = (who, v) => {
      made = [];
      const mem = new Map(), prefs = { get: (k) => mem.get(k), set: (k, x) => mem.set(k, x) };      // a device that remembers nothing
      const cc = initConclusion({ act() {}, state: () => v(), isDM: () => who === DM, owns: () => false, solo: () => false, code: () => 'x', prefs, levelUp() {} });
      return { cc, card: made.find((x) => x.className === undefined) };
    };
    const published = view(s, DM);
    let d = desk(DM, () => published);
    d.cc.fresh(); d.cc.sync(published);
    assert.equal(d.card.hidden, true, 'settled: not replayed to the DM who arrives');
    log.listeners.click();
    assert.equal(d.card.hidden, false, 'the Log still brings it back');
    d.cc.fresh(); d.cc.sync(published);
    assert.equal(d.card.hidden, false, 'up through a reconnect: it stays');
    const theirs = view(s, PAT);
    d = desk(PAT, () => theirs);
    d.cc.fresh(); d.cc.sync(theirs);
    assert.equal(d.card.hidden, false, 'a player who arrives is shown it');
    // A DM who is at the table when it is published sees it.
    const live = won();
    let now = view(live, DM);
    d = desk(DM, () => now);
    d.cc.fresh(); d.cc.sync(now);
    ok(apply(live, { type: 'conclusion', publish: true }, DM));
    now = view(live, DM); d.cc.sync(now);
    assert.equal(d.card.hidden, false);
  } finally { delete globalThis.document; }
});
