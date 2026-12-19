// Exploring (docs/specs/player-screen.md, Decision 6; #1957): the four fixed verbs, Lead's second line both ways, and a friend who is down. The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as actionpanel.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'exploreverbs-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { exploreRows, exploreVerbs, leadLine, friendRows, rankExplore, tabRows, groupsFor, panelContext, stabilizeRows } = await imp('actionpanel.js');
const { leaderOf } = await imp('formation.js');
const { apply, hideProblem } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const ids = (rows) => rows.map((r) => r.id);
const down = (s, id) => { const t = s.entities[id]; t.hp = 0; t.cond = { ...t.cond, unconscious: true, prone: true }; return t; };
const near = (s, e, t) => { t.pos = { q: e.pos.q + 1, r: e.pos.r, z: e.pos.z }; return t; };       // beside it (reach 5 ft on either grid)

test('verbs: Search, Hide, Follow, Lead, always first and in that order, outside a fight', () => {
  const s = newGame(7);
  for (const who of ['fighter', 'rogue', 'cleric', 'wizard']) {
    const rows = exploreRows(s, s.entities[who], { dm: false });
    assert.deepEqual(ids(rows.slice(0, 4)), ['search', 'hide', 'follow', 'lead'], who);
    assert.ok(rows.slice(0, 4).every((r) => r.verb && !r.grid), 'drawn as the row of four, not as tiles');
    assert.ok(rows.slice(4).every((r) => !r.verb), 'no verb twice');
    assert.ok(!ids(rows.slice(4)).some((x) => ['search', 'hide', 'follow', 'stopFollow', 'lead', 'formation'].includes(x)), 'what is under them is rankExplore\'s rest');
  }
  // They do not move for a door in reach, a find, passive Perception or a hurt party: the rows under them are what changes.
  const e = s.entities.fighter;
  s.map.objects.push({ id: 'door', def: 'door-wooden', level: 'ground', at: { q: e.pos.q, r: e.pos.r }, edge: 0, state: 'closed' });
  s.settings.passiveFind = 'all'; s.entities.cleric.hp = 2;
  for (const found of [false, true]) assert.deepEqual(ids(exploreRows(s, e, { dm: true, found }).slice(0, 4)), ['search', 'hide', 'follow', 'lead']);
  assert.match(exploreRows(s, e, { dm: true })[4].id, /^use:door/, 'a door in reach is the first row under them');
  assert.ok(exploreRows(s, e).some((r) => r.id === 'study'), 'Study stays, under the verbs');
});

test('verbs: what each sends, and a short line under the label', () => {
  const s = newGame(7), e = s.entities.fighter, [search, hide, follow, lead] = exploreVerbs(s, e);
  assert.deepEqual(search.send, { type: 'search', actor: 'fighter' }); assert.match(search.sub, /^Perception [+-]\d+ · 15 ft$/);
  assert.deepEqual(hide.send, { type: 'hide', actor: 'fighter' }); assert.match(hide.sub, /^Stealth [+-]\d+ · DC 15$/);
  assert.equal(follow.kind, 'follow'); assert.ok(follow.send?.leader && follow.send.leader !== 'fighter');
  assert.deepEqual(lead.send, { type: 'partyFollow', leader: 'fighter' }); assert.equal(lead.kind, 'lead');
  for (const r of [search, follow, lead]) assert.equal(r.why, '', r.id);
  assert.equal(hide.why, hideProblem(s, e), 'Hide greys with the engine\'s own reason, as it did');
  assert.deepEqual(exploreVerbs(s, e).map((r) => r.label), ['Search', 'Hide', 'Follow', 'Lead']);
});

test('verbs: each greys with its reason; they stay four', () => {
  const s = newGame(7), e = s.entities.fighter;
  // Hidden already: Hide says so and stays in its place.
  e.hiding = { dc: 14 };
  let v = exploreVerbs(s, e); assert.deepEqual(ids(v), ['search', 'hide', 'follow', 'lead']);
  assert.match(v[1].why, /Already hidden/); assert.equal(v[1].label, 'Hidden'); delete e.hiding;
  // Hide's own reason (the engine's `hideProblem`) is the row's, whatever it is.
  assert.equal(exploreVerbs(s, e)[1].why, hideProblem(s, e));
  // Alone in the party: Follow and Lead are greyed, and say why.
  for (const id of Object.keys(s.entities)) if (id !== 'fighter' && s.entities[id].side === 'party') delete s.entities[id];
  v = exploreVerbs(s, e);
  assert.equal(v[2].why, 'Nobody else in the party to follow.'); assert.equal(v[3].why, 'Nobody else in the party can follow.');
  assert.deepEqual(ids(v), ['search', 'hide', 'follow', 'lead']);
  // A creature of the foes: no Follow, no Lead.
  const f = newGame(7), m = Object.values(f.entities).find((x) => x.side !== 'party');
  v = exploreVerbs(f, m); assert.match(v[2].why, /Only a member of the party/); assert.match(v[3].why, /Only a member of the party/);
  // Following: the Follow verb says so and stops it.
  const g = newGame(7), ge = g.entities.fighter; ge.follow = 'rogue';
  v = exploreVerbs(g, ge); assert.equal(v[2].id, 'stopFollow'); assert.equal(v[2].armed, true); assert.deepEqual(v[2].send, { type: 'follow', actor: 'fighter', leader: null });
  // The action spent: Search says so.
  const h = newGame(7), he = h.entities.fighter;
  ok(apply(h, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  while (h.encounter && h.encounter.order[h.encounter.turn]?.id !== 'fighter' && h.encounter.order[h.encounter.turn]) ok(apply(h, { type: 'endTurn', actor: h.encounter.order[h.encounter.turn].id }, DM));
  v = exploreVerbs(h, he); assert.match(v[2].why, /fight/); assert.match(v[3].why, /fight/);
});

test('verbs: the Explore group of the panel carries them, and the old Formation row is gone from it', () => {
  const s = newGame(7), e = s.entities.fighter;
  ok(apply(s, { type: 'partyFollow', leader: 'fighter' }, DM));
  const ctx = panelContext(s, e, { dm: false, mine: true }), g = groupsFor(s, e, ctx, { dm: false }).groups.find((x) => x.id === 'explore');
  assert.deepEqual(ids(g.rows.filter((r) => r.verb)), ['search', 'hide', 'follow', 'lead']);
  assert.ok(g.rows.some((r) => r.id === 'formation' && r.line), 'the Change button is in the group, as Lead\'s line');
  assert.ok(!g.rows.some((r) => r.label === 'Formation…'), 'no row called Formation…');
  assert.ok(ids(rankExplore(s, e, { under: true })).every((x) => !['search', 'hide', 'follow', 'stopFollow', 'lead', 'formation'].includes(x)));
  assert.ok(ids(rankExplore(s, e)).includes('formation'), 'rankExplore without `under` is as it was');
});

test('Lead\'s line: nothing while nobody leads, "Leading · two abreast · Change" while leading, "Pip leads · Take the lead" otherwise', () => {
  const s = newGame(7), e = s.entities.fighter;
  assert.equal(leadLine(s, e), null, 'nobody leads: no line');
  ok(apply(s, { type: 'partyFollow', leader: 'fighter', shape: 'pairs' }, DM));
  const mine = leadLine(s, e);
  assert.deepEqual([mine.id, mine.kind, mine.text, mine.label, mine.why], ['formation', 'formation', 'Leading · two abreast', 'Change', '']);
  assert.equal(exploreRows(s, e).filter((r) => r.line).length, 1);
  // Another's view of it: the rogue follows the fighter.
  const rogue = s.entities.rogue, theirs = leadLine(s, rogue);
  assert.equal(rogue.follow, 'fighter');
  assert.deepEqual([theirs.id, theirs.kind, theirs.text, theirs.label, theirs.why], ['takeLead', 'lead', `${e.name} leads`, 'Take the lead', '']);
  assert.deepEqual(theirs.send, { type: 'partyFollow', leader: 'rogue' }, 'Take the lead is the engine\'s partyFollow');
  assert.equal(leaderOf(s, rogue).id, 'fighter');
  // Taking the lead moves the line to the other side.
  ok(apply(s, theirs.send, DM));
  assert.equal(leadLine(s, rogue).label, 'Change'); assert.equal(leadLine(s, e).text, `${s.entities.rogue.name} leads`);
  // The shape's words follow the formation.
  s.entities.rogue.formation = { shape: 'wedge' };
  assert.equal(leadLine(s, rogue).text, 'Leading · wedge');
  // Not in a fight.
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  assert.equal(leadLine(s, rogue), null);
});

test('a friend is down: a header in the bad colour with a sign, her healing, then Stabilise with Medicine', () => {
  const s = newGame(7), cleric = s.entities.cleric, rogue = near(s, cleric, down(s, 'rogue'));
  const rows = friendRows(s, cleric);
  const head = rows[0];
  assert.deepEqual([head.id, head.kind, head.bad, head.sign, head.label], ['down:rogue', 'none', true, '⚠', `${rogue.name} is dying (0 HP)`]);
  assert.match(head.sub, /Outside a fight, each 6 seconds that pass rolls .*death save\./);
  assert.ok(rows.every((r) => r.top), 'all of it sits above the tiles');
  const heals = rows.filter((r) => r.kind === 'friendspell');
  assert.ok(heals.some((r) => r.spell === 'cure-wounds') && heals.some((r) => r.spell === 'healing-word'), ids(rows).join());
  for (const r of heals) { assert.equal(r.target, 'rogue'); assert.equal(r.why, '', `${r.id} is in reach`); assert.equal(r.armed, false); assert.match(r.label, new RegExp(` on ${rogue.name}$`)); }
  assert.ok(!heals.some((r) => r.spell === 'sacred-flame' || r.spell === 'shield-of-faith'), 'only what heals');
  const stab = rows.at(-1);
  assert.deepEqual([stab.id, stab.label, stab.why], ['stabilize:rogue', 'Stabilise with Medicine (DC 10)', '']);
  assert.deepEqual(stab.send, { type: 'stabilize', actor: 'cleric', target: 'rogue' });
  assert.equal(ok(apply(s, stab.send, DM)).events.some((x) => x.stabilize === 'rogue'), true, 'the engine takes it');
});

test('a friend is down: the spell arms with her chosen, and it is the engine\'s own Cure Wounds on her that is cast', () => {
  const s = newGame(7), cleric = s.entities.cleric, rogue = near(s, cleric, down(s, 'rogue'));
  const row = friendRows(s, cleric).find((r) => r.spell === 'cure-wounds');
  assert.equal(friendRows(s, cleric, { mode: { kind: 'spell', id: 'cure-wounds', aim: null, picked: ['rogue'] } }).find((r) => r.spell === 'cure-wounds').armed, true);
  assert.equal(friendRows(s, cleric, { mode: { kind: 'spell', id: 'cure-wounds', aim: null, picked: [] } }).find((r) => r.spell === 'cure-wounds').armed, false, 'armed with nobody is not armed on her');
  const r = ok(apply(s, { type: 'cast', actor: 'cleric', spell: row.spell, target: row.target }, DM));
  assert.ok(r.events.some((x) => x.type === 'heal' || x.type === 'healed' || /heal/.test(x.type)), r.events.map((x) => x.type).join());
  assert.ok(rogue.hp > 0);
  assert.deepEqual(friendRows(s, cleric), [], 'nobody is down any more: no block');
});

test('a friend is down: out of reach the rows are greyed with the distance, a stable friend has no Stabilise', () => {
  const s = newGame(7), cleric = s.entities.cleric, rogue = down(s, 'rogue');
  rogue.pos = { q: cleric.pos.q + 6, r: cleric.pos.r, z: cleric.pos.z };
  const rows = friendRows(s, cleric), heal = rows.find((r) => r.spell === 'cure-wounds');
  assert.match(heal.why, new RegExp(`${rogue.name} is \\d+ ft away: Cure Wounds reaches`));
  assert.match(rows.at(-1).why, /out of reach/, 'the engine\'s reason for Stabilise');
  rogue.cond.stable = true;
  const st = friendRows(s, cleric);
  assert.match(st[0].label, /is stable \(0 HP\)/); assert.ok(!st.some((r) => r.id.startsWith('stabilize:')));
});

test('a friend is down: no healing at all says so once, and Stabilise is still there; none for the dead, the hidden, the down selected or a foe', () => {
  const s = newGame(7), fighter = s.entities.fighter, rogue = near(s, fighter, down(s, 'rogue'));
  fighter.spells = [];
  const rows = friendRows(s, fighter);
  assert.deepEqual(ids(rows), ['down:rogue', 'nohealing:rogue', 'stabilize:rogue']);
  assert.equal(rows[1].label, `${fighter.name} has no healing spell or item.`);
  rogue.dead = true; assert.deepEqual(friendRows(s, fighter), [], 'the dead are not "dying"');
  rogue.dead = false; rogue.hidden = true; assert.deepEqual(friendRows(s, fighter), [], 'one the viewer is not told of');
  rogue.hidden = false; fighter.hp = 0; assert.deepEqual(friendRows(s, fighter), [], 'a creature at 0 is on the Down page');
  fighter.hp = fighter.maxHp;
  const m = Object.values(s.entities).find((x) => x.side !== 'party'); m.hp = 0;
  assert.ok(!friendRows(s, fighter).some((r) => r.id === `down:${m.id}`), 'a foe at 0 is not a friend');
});

test('a friend is down: a healing potion is a row that sends with her chosen; out of a fight only, the block is first under the verbs', () => {
  const s = newGame(7), fighter = s.entities.fighter, rogue = near(s, fighter, down(s, 'rogue'));
  fighter.spells = [];
  fighter.sheet = { ...(fighter.sheet ?? {}), items: [{ id: 'i1', item: 'potion-of-healing' }] };
  const rows = friendRows(s, fighter), p = rows.find((r) => r.kind === 'frienditem');
  assert.ok(p, ids(rows).join());
  assert.deepEqual(p.send, { type: 'use', actor: 'fighter', item: 'i1', which: 0, target: 'rogue' });
  assert.ok(!ids(rows).includes('nohealing:rogue'), 'it has one');
  assert.match(p.label, / on /);
  // The block comes straight after the verbs (and Lead's line), before everything else.
  const all = exploreRows(s, fighter), at = all.findIndex((r) => r.id === 'down:rogue');
  assert.equal(at, 4, ids(all).join());
  assert.ok(all.slice(at).findIndex((r) => r.grid) > 0);
  const far = near(s, fighter, rogue); far.pos = { q: fighter.pos.q + 5, r: fighter.pos.r, z: 0 };
  assert.match(friendRows(s, fighter).find((r) => r.kind === 'frienditem').why, /away: it is given within 5 ft/);
  // The same row sent to the engine works.
  far.pos = { q: fighter.pos.q + 1, r: fighter.pos.r, z: 0 };
  const r = ok(apply(s, p.send, DM)); assert.ok(r.events.length > 0); assert.ok(rogue.hp > 0);
});

test('a friend is down: in a fight the header carries no outside-a-fight line, and the Stabilise row takes the Action', () => {
  const s = newGame(7), cleric = s.entities.cleric, rogue = near(s, cleric, down(s, 'rogue'));
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  rogue.hp = 0;
  const rows = friendRows(s, cleric);
  assert.ok(rows.length >= 2, ids(rows).join());
  assert.equal(rows[0].sub, ''); assert.equal(rows.at(-1).sub, 'Takes the Action');
});
