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

// #2110: a DM typed "35 gp" and pressed the gold button, and the rewards went out without it.
test('#2110: loot and bonus XP typed but not added are added when the card is finished; a half-filled line stops it', async () => {
  const { initConclusion, typedEdit } = await import(pathToFileURL(join(tmp, 'conclusion.js')));
  const empty = { bonus: { amount: '', reason: '' }, loot: { name: '', qty: '1', to: '' } };
  assert.equal(typedEdit(empty), null);
  assert.deepEqual(typedEdit({ ...empty, loot: { name: ' 35 gp ', qty: '1', to: '' } }), { loot: { add: [{ name: '35 gp', qty: 1 }] } });
  assert.deepEqual(typedEdit({ ...empty, bonus: { amount: '50', reason: 'Freed the prisoner' } }), { bonus: [{ amount: 50, reason: 'Freed the prisoner' }] });

  const el = () => ({ hidden: true, textContent: '', innerHTML: '', classList: { toggle() {}, remove() {}, add() {}, contains: () => false }, dataset: {}, on: {}, setAttribute() {}, addEventListener(t, f) { this.on[t] = f; }, append() {}, focus() {}, querySelector: () => ({ scrollTop: 0, focus() {} }), querySelectorAll: () => [] });
  let made = [];
  globalThis.document = { createElement: () => { const x = el(); made.push(x); return x; }, body: el(), getElementById: (id) => (id === 'cc-title' ? el() : null), activeElement: null };
  try {
    for (const solo of [true, false]) {
      const desk = () => {
        made = [];
        const s = won(), sent = [];
        let cc = null;
        cc = initConclusion({ act(a) { sent.push(a); const r = apply(s, a, DM); if (r.ok) cc.sync(view(s, DM)); else cc.refused(r.error); return true; },
          state: () => view(s, DM), isDM: () => true, owns: () => false, solo: () => solo, code: () => 'x', prefs: { get: () => undefined, set() {} }, levelUp() {} });
        cc.sync(view(s, DM));
        const wrap = made[0];
        made[2].on.click();       // the chip: the DM opens the form
        assert.equal(wrap.hidden, false);
        const type = (field, value) => wrap.on.input({ target: { matches: (q) => q === `[${field}]`, value } });
        const press = (cc_) => wrap.on.click({ target: { closest: () => ({ dataset: { cc: cc_ }, disabled: false }) } });
        return { s, sent, wrap, type, press };
      };
      const a = desk();
      a.type('data-nl-name', '35 gp'); a.type('data-nb-amt', '50'); a.type('data-nb-reason', 'Freed the prisoner');
      a.press('publish');
      await new Promise((r) => setTimeout(r, 5));
      assert.deepEqual(a.sent.map((x) => (x.publish ? 'publish' : 'edit')), ['edit', 'publish'], `solo ${solo}`);
      assert.equal(a.s.conclusion.published, true);
      assert.ok(a.s.conclusion.loot.some((l) => /gp/i.test(l.name)), JSON.stringify(a.s.conclusion.loot));
      assert.deepEqual(a.s.conclusion.xp.bonus.map((x) => [x.amount, x.reason]), [[50, 'Freed the prisoner']]);

      // An amount with no reason is refused in the engine's words, and nothing is published.
      const b = desk();
      b.type('data-nb-amt', '50');
      b.press('publish');
      await new Promise((r) => setTimeout(r, 5));
      assert.deepEqual(b.sent.map((x) => (x.publish ? 'publish' : 'edit')), ['edit']);
      assert.equal(b.s.conclusion.published, false);
      assert.match(b.wrap.innerHTML, /Not finished: what you typed was not added/);
      b.type('data-nb-reason', 'Clever'); b.press('publish');
      await new Promise((r) => setTimeout(r, 5));
      assert.equal(b.s.conclusion.published, true);
    }
  } finally { delete globalThis.document; }
});

// #2109: a slow table: the answer to Add has not come back when Finish (or Add again) is pressed, and the box still shows the line.
test('#2109: a line added and then finished before the table has answered is granted once; what is typed meanwhile is kept', async () => {
  const { initConclusion } = await import(pathToFileURL(join(tmp, 'conclusion.js')));
  const el = () => ({ hidden: true, textContent: '', innerHTML: '', classList: { toggle() {}, remove() {}, add() {}, contains: () => false }, dataset: {}, on: {}, setAttribute() {}, addEventListener(t, f) { this.on[t] = f; }, append() {}, focus() {}, querySelector: () => ({ scrollTop: 0, focus() {} }), querySelectorAll: () => [] });
  let made = [];
  globalThis.document = { createElement: () => { const x = el(); made.push(x); return x; }, body: el(), getElementById: (id) => (id === 'cc-title' ? el() : null), activeElement: null };
  const later = () => new Promise((r) => setTimeout(r, 5));
  try {
    const desk = (up = () => true) => {
      made = [];
      const s = won(), sent = [], line = [];
      const cc = initConclusion({ act(a) { if (!up()) return false; sent.push(a); line.push(a); return true; }, state: () => view(s, DM), isDM: () => true, owns: () => false, solo: () => false, code: () => 'x', prefs: { get: () => undefined, set() {} }, levelUp() {} });
      cc.sync(view(s, DM));
      const wrap = made[0]; made[2].on.click();
      const type = (field, value) => wrap.on.input({ target: { matches: (q) => q === `[${field}]`, value } });
      const press = (dataset) => wrap.on.click({ target: { closest: () => ({ dataset, disabled: false }) } });
      const answer = async () => { while (line.length) { const r = apply(s, line.shift(), DM); if (r.ok) cc.sync(view(s, DM)); else cc.refused(r.error); await later(); } };
      return { s, sent, type, press, answer };
    };
    const a = desk();
    a.type('data-nl-name', 'Silver ring'); a.press({ ladd: '' }); a.press({ ladd: '' }); a.press({ cc: 'publish' }); a.press({ cc: 'publish' });
    assert.equal(a.sent.length, 1, 'one Add goes out, and Finish waits for it');
    await a.answer();
    assert.deepEqual(a.sent.map((x) => (x.publish ? 'publish' : 'edit')), ['edit', 'publish']);
    assert.equal(a.s.conclusion.loot.filter((l) => l.name === 'Silver ring').length, 1); assert.equal(a.s.conclusion.published, true);

    const b = desk();
    b.type('data-nl-name', 'Silver ring'); b.press({ ladd: '' }); b.type('data-nl-name', 'Brass key'); b.press({ cc: 'publish' });
    await b.answer();
    assert.deepEqual(b.s.conclusion.loot.map((l) => l.name).filter((n) => /ring|key/.test(n)), ['Silver ring', 'Brass key'], 'something else typed since goes too');
    assert.equal(b.s.conclusion.published, true);

    let up = false; const c = desk(() => up);
    c.type('data-nl-name', 'Silver ring'); c.press({ ladd: '' }); up = true; c.press({ cc: 'publish' });
    await c.answer();
    assert.equal(c.s.conclusion.loot.filter((l) => l.name === 'Silver ring').length, 1, 'an Add that was never sent is not waited for'); assert.equal(c.s.conclusion.published, true);
  } finally { delete globalThis.document; }
});

test('#2305: the form says what showing the rewards will do with each loot line', async () => {
  const { lootWords, carryEdit } = await import(pathToFileURL(join(tmp, 'conclusion.js')));
  const { lootPlan } = await import(pathToFileURL(join(tmp, 'shared/rewards.js')));
  const s = won(), [a] = s.conclusion.party, nameOf = (id) => s.entities[id].name, hero = s.entities[a];
  const say = (name, to = a) => lootWords(lootPlan(s, s.conclusion, { name, qty: 1, to }), to ? s.entities[to] : null, nameOf);
  assert.equal(say('20 gp'), `Coins: 20 GP into ${hero.name}'s purse.`);
  assert.match(say('20 gp', null), /^Coins, shared: .+ GP, .+ GP\.$/);
  assert.equal(say('Spell Scroll of Shield'), `The item Spell Scroll (Shield), onto ${hero.name}'s sheet.`);
  assert.match(say('Potion of Healing', null), /Nobody holds it/);
  assert.equal(say('+1 crossbow'), 'Several match. Pick one, or it is kept as a note on the sheet.');
  assert.equal(say('A torn map'), 'Kept as a note on the sheet.');
  assert.equal(say('A torn map', null), 'A note under Found, on no sheet.');
  assert.equal(say('Leather Armor'), `On ${hero.name}'s gear list, to give or drop.`);
  assert.equal(say('Shortbow'), `On ${hero.name}'s gear list: a weapon they can ready.`);
  assert.match(say('99,999,999 gp'), /^More coins than a purse holds\./);
  hero.coins = { gp: 10_000_000 };
  assert.equal(say('20 gp'), `${hero.name}'s purse is full: kept as a note on the sheet.`);
  assert.match(say('20 gp', null), new RegExp(`${hero.name} 5 GP \\(purse full, a note on the sheet\\)`));
  delete hero.coins;
  assert.deepEqual(carryEdit({ name: 'Longsword +1', qty: 1, added: 0, item: 'weapon-plus-1', base: 'longsword' }), { loot: { add: [{ name: 'Longsword +1', qty: 1, item: 'weapon-plus-1', base: 'longsword' }] } });
});

test('the level-up buttons of the published card stand together, one for each who is ready (#2392)', async () => {
  const { readyHtml } = await import(pathToFileURL(join(tmp, 'conclusion.js')));
  const hero = (id, xp) => ({ id, name: id, kind: 'pc', side: 'party', level: 1, class: 'fighter', xp, hp: 5, maxHp: 10 }), st = { entities: { a: hero('a', 900), b: hero('b', 0), c: hero('c', 900) } };
  const draw = (e) => `<button data-levelup="${e.id}"></button>`, html = readyHtml(st, { party: ['a', 'b', 'c', 'gone'] }, draw);
  assert.equal(html.match(/class="cc-ready"/g).length, 1);
  assert.deepEqual([...html.matchAll(/data-levelup="(\w+)"/g)].map((m) => m[1]), ['a', 'c']);
  assert.equal(readyHtml(st, { party: ['b'] }, draw), '');
});
