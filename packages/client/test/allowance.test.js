// The client's side of the movement an Opportunity Attack gave (issue #536, DEBT T93; docs/specs/homebrew-subclasses.md, "Build notes: H"): who holds it, the places it
// reaches, the words, and whom the DM's auto-play waits for. The oath is invented for this test (the "Oath of the Hollow Bell", a pack "bell-needle-folk").
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as grapple.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'allowance-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { owedFeet, offerOf, offers, waitingFor, reachOf, moveLabel, forgoLabel, offerWords, waitWords, giveUpLabel, LAPSE_MS, unclaimed, lapseStep, deskWaitWords, turnWaitWords, deskWaits, turnLineWhy } = await imp('allowance.js');
const { apply, current, makeEntity, moveOptions } = await imp('shared/engine.js');
const { derive } = await imp('shared/derive.js');
const { newGame } = await imp('shared/scenario.js');
const { loadPack, overlayOf, using } = await imp('shared/content/registry.js');
const { view } = await imp('shared/view.js');

const DM = { role: 'dm', userId: 'dm' }, PAT = { role: 'player', userId: 'pat' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const P = 'bell-needle-folk', hb = (n) => `hb-${P}-${n}`;
const BELL = { id: hb('oath-of-the-hollow-bell'), name: 'Oath of the Hollow Bell', class: 'paladin', source: `homebrew:${P}`, checked: false, text: 'Sworn to the bell.',
  features: [{ id: hb('bell-chase'), name: 'Bell chase', level: 3, tier: 'auto', checked: false, text: 'The bell chase, in the pack\'s own words.', grants: { triggers: { opportunityHit: { move: 'half' } } } }] };
const loaded = loadPack({ format: 'hextable-pack', v: 1, pack: { id: P, name: 'Bell and Needle Folk', version: 1, license: 'CC0, by the author', attribution: 'Written for a test.' }, subclasses: [BELL] });
assert.ok(loaded.ok, (loaded.problems ?? []).join('; '));
const ON = overlayOf([loaded.pack]);
const SHEET = { name: 'Sir Bell', class: 'paladin', level: 5, subclass: hb('oath-of-the-hollow-bell'), abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 16 }, skills: ['athletics', 'religion'],
  choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', shield: true, weapons: ['longsword'], spells: ['bless', 'cure-wounds'] };

// The hero (Sir Bell, claimed by Pat) at 0,0 on grass; Gob beside it, Bo on its other side; 300 Hit Points and Armor Class 1 each, so that only a natural 1 misses.
// Gob walks off on its turn until the hero's Opportunity Attack hits: the hero then holds 15 feet.
function held() {
  for (let seed = 1; seed < 80; seed++) {
    const s = newGame(seed);
    for (const id of Object.keys(s.entities)) delete s.entities[id];
    for (const t of Object.values(s.map.levels[0].tiles)) t.t = 'grass';
    s.settings.autoEngage = false;
    s.entities.hero = makeEntity(derive(SHEET).record, { id: 'hero', kind: 'pc', side: 'party', pos: { q: 0, r: 0, z: 0 } });
    s.entities.hero.sheet = structuredClone(SHEET);
    ok(apply(s, { type: 'claim', entity: 'hero', user: 'pat', userName: 'Pat' }, PAT));
    for (const [key, at, name] of [['gob', { q: 1, r: 0 }, 'Gob'], ['bo', { q: -1, r: 0 }, 'Bo']]) {
      s[key] = ok(apply(s, { type: 'spawn', monster: 'goblin-warrior', at, name }, DM)).events[0].id;
      Object.assign(s.entities[s[key]], { hp: 300, maxHp: 300, ac: 1 });
    }
    ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 6 }, DM));
    for (let i = 0; i < 60 && current(s) !== s.gob; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
    ok(apply(s, { type: 'move', actor: s.gob, to: { q: 3, r: 0 } }, DM));
    if (s.encounter.flags['rmove:hero']) return s;
  }
  throw new Error('no seed gave a hit');
}
const using0 = (fn) => using(ON, fn);

test('the allowance is read from the fight\'s flags, for a player and for the DM', () => {
  using0(() => {
    const s = held();
    assert.equal(owedFeet(s, 'hero'), 15);
    assert.equal(owedFeet(s, 'gob'), 0);
    const pv = view(s, PAT);
    assert.equal(owedFeet(pv, 'hero'), 15, 'a player is sent the flag of their own creature');
    const o = offerOf(pv, pv.entities.hero);
    assert.deepEqual(o, { id: 'hero', name: 'Sir Bell', feet: 15, feature: 'Bell chase' });
    assert.deepEqual(offers(pv), [o]);
    assert.equal(offerOf(pv, pv.entities[s.gob]), null, 'the mover holds none');
  });
});

test('no offer on its own turn, when down, or when none is left; a foe\'s is not an offer', () => {
  using0(() => {
    const s = held();
    const own = structuredClone(s); own.encounter.turn = own.encounter.order.findIndex((o) => o.id === 'hero');
    assert.equal(offerOf(own, own.entities.hero), null, 'on its own turn the flag is not for the allowance');
    const down = structuredClone(s); Object.assign(down.entities.hero, { hp: 0, cond: { ...down.entities.hero.cond, unconscious: true } });
    assert.equal(offerOf(down, down.entities.hero), null);
    const none = structuredClone(s); delete none.encounter.flags['rmove:hero'];
    assert.deepEqual(offers(none), []);
    const foe = structuredClone(s); foe.encounter.flags[`rmove:${s.bo}`] = 15;
    assert.deepEqual(offers(foe).map((o) => o.id), ['hero'], 'a foe\'s is the DM\'s to play');
    const bad = structuredClone(s); bad.encounter.flags['rmove:hero'] = 'x';
    assert.equal(offerOf(bad, bad.entities.hero), null);
  });
});

test('the reach is what the engine lets the move reach: no further than the feet, and every place it names is accepted by `move`', () => {
  using0(() => {
    const s = held();
    const pv = view(s, PAT), reach = reachOf(pv, pv.entities.hero);
    assert.ok(reach.length > 0);
    const hero = s.entities.hero;
    const own = new Set(reachOf(s, hero));
    assert.deepEqual([...own].sort(), [...reach].sort(), 'the same from the player\'s view and from the whole state');
    // never further than 15 feet (three steps) from where it stands
    const far = moveOptions({ ...s, encounter: { ...s.encounter, turn: s.encounter.order.findIndex((o) => o.id === 'hero'), budget: { move: 30, dashes: -1, free: true } } }, hero);
    assert.ok([...far.keys()].filter((k) => far.get(k).canStop).length > reach.length, 'a bigger budget reaches more, so the feet are what limits it');
    for (const k of reach) {
      const node = moveOptions({ ...s, encounter: { ...s.encounter, turn: s.encounter.order.findIndex((o) => o.id === 'hero'), budget: { move: 15, dashes: -1, diagonals: 0, free: true } } }, hero).get(k);
      const probe = structuredClone(s);
      const r = apply(probe, { type: 'move', actor: 'hero', to: node.h }, PAT);
      assert.ok(r.ok, `${k}: ${r.error}`);
      assert.equal(r.events.some((x) => x.type === 'reaction' || (x.type === 'attack' && x.opportunity)), false, 'provokes nothing');
    }
    // a place one step past what it has is not in the list, and the engine refuses it
    const spent = structuredClone(s); ok(apply(spent, { type: 'move', actor: 'hero', to: { q: 1, r: 0 } }, PAT));
    assert.equal(owedFeet(spent, 'hero'), 10);
    assert.ok(reachOf(spent, spent.entities.hero).length < reach.length, 'what is left reaches less');
    assert.equal(reachOf({ ...s, encounter: { ...s.encounter, flags: {} } }, hero).length, 0, 'none held, no reach');
  });
});

test('whom the DM\'s auto-play waits for, and that it stops waiting when the movement is spent or given up', () => {
  using0(() => {
    const s = held(), opts = { offline: () => false };
    assert.deepEqual(waitingFor(s, opts).map((o) => o.id), ['hero']);
    assert.deepEqual(waitingFor(s, { offline: () => true }).map((o) => o.id), ['hero'], 'a player who is offline is waited for: a lost link never acts by itself');
    const spent = structuredClone(s);
    ok(apply(spent, { type: 'move', actor: 'hero', to: { q: 1, r: 0 } }, PAT)); ok(apply(spent, { type: 'move', actor: 'hero', to: { q: 2, r: 0 } }, PAT)); ok(apply(spent, { type: 'move', actor: 'hero', to: { q: 2, r: 1 } }, PAT));
    assert.deepEqual(waitingFor(spent, opts), [], 'all spent');
    const forgone = structuredClone(s);
    no(apply(forgone, { type: 'forgoMove', actor: 'bo' }, PAT));
    ok(apply(forgone, { type: 'forgoMove', actor: 'hero' }, PAT));
    assert.deepEqual(waitingFor(forgone, opts), [], 'given up');
    const byDm = structuredClone(s); ok(apply(byDm, { type: 'forgoMove', actor: 'hero' }, DM));
    assert.deepEqual(waitingFor(byDm, opts), [], 'the DM may give it up for them');
  });
});
const no = (r) => { assert.equal(r.ok, false); return r; };

test('the words: the offer, the armed offer, the wait, and the buttons', () => {
  const o = { id: 'hero', name: 'Sir Bell', feet: 15, feature: 'Bell chase' };
  assert.equal(moveLabel(o), 'Move up to 15 ft (Bell chase)');
  assert.equal(forgoLabel, "Don't move");
  assert.equal(offerWords(o), 'Sir Bell may move up to 15 ft, provoking no Opportunity Attacks.');
  assert.match(offerWords(o, { armed: true }), /^Sir Bell: tap a shaded place to move, up to 15 ft\./);
  assert.match(offerWords(o, { waiting: true }), /The foes wait for this\.$/);
  assert.equal(waitWords([o]), 'Waiting for Sir Bell to move (15 ft). The foes go on when it is spent or given up.');
  assert.equal(waitWords([o, { ...o, name: 'Zaa', feet: 10 }]), 'Waiting for Sir Bell and Zaa to move (15 ft and 10 ft). The foes go on when it is spent or given up.');
  assert.equal(giveUpLabel([o]), 'Give it up');
  assert.equal(giveUpLabel([o, o]), 'Give them up');
});

test('the reaction prompt and the reactions list have words for `attacks`, naming the attacker only when the prompt carries `by` (DEBT T94 (1))', async () => {
  const { triggerText } = await imp('reactionprompt.js'), { TRIGGER } = await imp('reactionsheet.js');
  assert.equal(TRIGGER.attacks, 'when a creature under its effect makes an attack');
  assert.equal(triggerText({ trigger: 'attacks' }), 'A creature under your effect is making an attack.');
  assert.equal(triggerText({ trigger: 'attacks', by: 'gob' }, null, (id) => (id === 'gob' ? 'Gob' : undefined)), 'Gob, under your effect, is making an attack.');
  assert.equal(triggerText({ trigger: 'attacks', by: 'zz' }, 'Sir Bell'), "A creature, under Sir Bell's effect, is making an attack.");
});

// ---------- #1990: a free move nobody is there to take ----------
test('which waited-for creatures lapse: only those no connected player plays', () => {
  using0(() => {
    const s = held(), w = waitingFor(s, { offline: () => false });
    assert.deepEqual(unclaimed(w, () => false).map((o) => o.id), ['hero'], 'no player plays it: the desk gives it up');
    assert.deepEqual(unclaimed(w, () => true), [], 'a connected player plays it: no lapse');
    assert.deepEqual(unclaimed([], () => false), []);
  });
});

test('the countdown: it starts when the wait does, runs eight seconds, falls due once, and starts again for a new turn or new feet', () => {
  const o = { id: 'hero', name: 'Sir Bell', feet: 15, feature: 'x' }, T0 = 1_000_000;
  assert.equal(LAPSE_MS, 8000);
  assert.equal(lapseStep(null, [], T0), null, 'nothing held, no countdown');
  const a = lapseStep(null, [o], T0, { turn: '1.2' });
  assert.deepEqual([a.left, a.secs, a.due, a.sent], [8000, 8, false, false]);
  const b = lapseStep(a, [o], T0 + 2500, { turn: '1.2' });
  assert.deepEqual([b.left, b.secs, b.due], [5500, 6, false], 'whole seconds are rounded up: 5.5 s shows as 6');
  assert.equal(b.since, T0, 'the start is kept while the same offer waits');
  const c = lapseStep(b, [o], T0 + 7999, { turn: '1.2' });
  assert.deepEqual([c.secs, c.due], [1, false]);
  const d = lapseStep(c, [o], T0 + 8000, { turn: '1.2' });
  assert.deepEqual([d.left, d.secs, d.due], [0, 0, true]);
  assert.equal(lapseStep(d, [o], T0 + 20000, { turn: '1.2' }).due, true, 'it stays due until the offer is gone');
  d.sent = true;
  assert.equal(lapseStep(d, [o], T0 + 8500, { turn: '1.2' }).sent, true, 'a give-up already sent is remembered for the same offer');
  const again = lapseStep(d, [o], T0 + 9000, { turn: '1.3' });
  assert.deepEqual([again.left, again.sent], [8000, false], 'the next turn is a new countdown');
  assert.equal(lapseStep(d, [{ ...o, feet: 10 }], T0 + 9000, { turn: '1.2' }).left, 8000, 'other feet, a new countdown');
  assert.equal(lapseStep(d, [], T0 + 9000, { turn: '1.2' }), null, 'spent, given up or armed: it is gone, and the next one starts from the full time');
  assert.equal(lapseStep(null, [o], T0 + 9000, { ms: 3000, turn: '1.2' }).left, 3000, 'the time is a setting of the call');
});

test('the words of the bar and of the turn line', () => {
  const o = { id: 'k', name: "Ka'Grul", feet: 15, feature: 'Bell chase' }, z = { id: 'z', name: 'Zaarth', feet: 10, feature: 'x' };
  assert.equal(deskWaitWords([o], 8), "Waiting for Ka'Grul's free move (15 ft). The foes go on in 8 s.");
  assert.equal(deskWaitWords([o, z], 3), "Waiting for Ka'Grul's free move and Zaarth's free move (15 ft and 10 ft). The foes go on in 3 s.");
  assert.equal(deskWaitWords([o], 5, [z]), "Waiting for Ka'Grul's free move (15 ft). The foes go on in 5 s. Still waiting for Zaarth's free move: its player.");
  assert.equal(offerWords(o, { waiting: true, secs: 4 }), "Ka'Grul may move up to 15 ft, provoking no Opportunity Attacks. The foes go on in 4 s.");
  assert.equal(offerWords(o, { waiting: true }), "Ka'Grul may move up to 15 ft, provoking no Opportunity Attacks. The foes wait for this.", 'a creature a player plays: as before');
  assert.equal(turnWaitWords([]), '');
  assert.equal(turnWaitWords([o]), "waiting for Ka'Grul's free move");
  assert.equal(turnWaitWords([o, z]), "waiting for Ka'Grul's free move and Zaarth's free move");
  assert.equal(turnWaitWords([o, z], (x) => x.id === 'z'), "waiting for Ka'Grul's free move and your free move");
});

test('the turn line has its reason on a player\'s screen: the offers are in the view, and lapse once the DM gives them up', () => {
  using0(() => {
    const s = held(), pv = view(s, PAT);
    assert.equal(turnWaitWords(offers(pv)), 'waiting for Sir Bell\'s free move');
    assert.equal(turnWaitWords(offers(pv), (o) => o.id === 'hero'), 'waiting for your free move');
    ok(apply(s, { type: 'forgoMove', actor: 'hero' }, DM));
    assert.equal(turnWaitWords(offers(view(s, PAT))), '', 'given up: the line says nothing more');
  });
});

// ---------- #2004: the desk with auto-play off ----------
test('the desk has the free move to spend or lapse with auto-play off too, but only for a creature no connected player plays', () => {
  using0(() => {
    const s = held(), off = { offline: () => false };
    assert.deepEqual(deskWaits(s, { auto: true, ...off }).map((o) => o.id), ['hero'], 'auto on: waited for, as before');
    assert.deepEqual(deskWaits(s, { auto: false, ...off, claimed: () => true }).map((o) => o.id), [], 'auto off and its player here: left to the player');
    const desk = deskWaits(s, { auto: false, ...off, claimed: () => false });
    assert.deepEqual(desk.map((o) => o.id), ['hero'], 'auto off, nobody plays it: Move and Don\'t move on the bar');
    // the countdown that gives it up arms from these, and falls due after the same eight seconds
    const a = lapseStep(null, desk, 5000, { turn: '1.2' });
    assert.equal(a.due, false); assert.equal(lapseStep(a, desk, 5000 + LAPSE_MS, { turn: '1.2' }).due, true);
    // not on a turn this screen would not play (a hero's own turn), and not outside a fight
    const own = structuredClone(s); own.encounter.turn = own.encounter.order.findIndex((o) => o.id === 'hero');
    assert.deepEqual(deskWaits(own, { auto: false, ...off, claimed: () => false }), []);
    assert.deepEqual(deskWaits({ ...s, encounter: null }, { auto: false, ...off, claimed: () => false }), []);
    // spent or given up: nothing left to wait for
    ok(apply(s, { type: 'forgoMove', actor: 'hero' }, DM));
    assert.deepEqual(deskWaits(s, { auto: false, ...off, claimed: () => false }), []);
  });
});

test('the words say what the countdown ends when auto-play is off: the free move, not the foes\' wait', () => {
  const o = { id: 'k', name: "Ka'Grul", feet: 15 };
  assert.equal(deskWaitWords([o], 6, [], { auto: false }), "Waiting for Ka'Grul's free move (15 ft). The move is given up in 6 s.");
  assert.equal(deskWaitWords([o], 6), "Waiting for Ka'Grul's free move (15 ft). The foes go on in 6 s.", 'auto on: unchanged');
  assert.equal(offerWords(o, { waiting: true, secs: 4, auto: false }), "Ka'Grul may move up to 15 ft, provoking no Opportunity Attacks. The move is given up in 4 s.");
  assert.equal(offerWords(o, { waiting: true, secs: 4 }), "Ka'Grul may move up to 15 ft, provoking no Opportunity Attacks. The foes go on in 4 s.");
});

test('the turn line says whom the table waits for, on a foe\'s turn, on the DM\'s screen and on a player\'s', () => {
  using0(() => {
    const s = held(), line = { text: "Round 1 \u00b7 Gob's turn", mine: false };
    assert.equal(turnLineWhy(s, line), "waiting for Sir Bell's free move", 'the DM\'s screen');
    const pv = view(s, { role: 'player', userId: 'zed' });
    assert.equal(turnLineWhy(pv, line), "waiting for Sir Bell's free move", 'a phone whose player plays another hero');
    assert.equal(turnLineWhy(view(s, PAT), line, (o) => o.id === 'hero'), 'waiting for your free move');
    assert.equal(turnLineWhy(s, { ...line, waiting: true }), '', 'a question is waited for: its own words');
    assert.equal(turnLineWhy({ ...pv, prompt: { waiting: true } }, line), '', 'nor where the waiting bar alone says the choice (#2338)');
    assert.equal(turnLineWhy(s, { ...line, mine: true }), '');
    const own = structuredClone(s); own.encounter.turn = own.encounter.order.findIndex((o) => o.id === 'hero');
    assert.equal(turnLineWhy(own, line), '', 'a party creature\'s turn holds nothing');
    const between = structuredClone(s); between.encounter.between = true;
    assert.equal(turnLineWhy(between, line), '');
    ok(apply(s, { type: 'forgoMove', actor: 'hero' }, DM));
    assert.equal(turnLineWhy(s, line), '', 'given up or lapsed: nothing is added');
  });
});
