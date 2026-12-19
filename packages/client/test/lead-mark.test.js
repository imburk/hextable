// #1945, table-ui.md T3b ("The lead"): who the strip, the Turns row and the log call the leader, and what a change of lead says. Pure parts (tracker.js) against the real engine;
// the app's wiring is pinned by reading app.js (it starts the whole client and cannot be imported).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'leadmark-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const T = await import(pathToFileURL(join(tmp, 'tracker.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

const DM = { role: 'dm', userId: 'dm' }, P1 = { role: 'player', userId: 'u1' }, P2 = { role: 'player', userId: 'u2' };
// A party of three: the starter's first three heroes. `owners` says who plays which (default: a is u1's, b is u2's, c nobody's).
function trio(owners = ['u1', 'u2', undefined]) {
  const s = newGame(7), ids = Object.values(s.entities).filter((e) => e.side === 'party' && e.kind === 'pc').map((e) => e.id).slice(0, 3);
  assert.equal(ids.length, 3);
  for (const id of Object.keys(s.entities)) if (s.entities[id].side === 'party' && !ids.includes(id)) delete s.entities[id];
  ids.forEach((id, i) => { if (owners[i]) s.entities[id].owner = owners[i]; });
  return { s, ids };
}
// The engine's answer to an action, with the state before it kept: { before, after, events }.
function step(s, a, who) {
  const before = structuredClone(s), r = apply(s, a, who);
  assert.ok(r.ok, r.error);
  return { before, after: s, events: r.events };
}

test('leaderIds: the party follows one hero, the others lead nobody; nobody leads in a fight', () => {
  const { s, ids } = trio();
  const [a, b] = ids, v = (x) => structuredClone(x);
  for (const id of ids.slice(1)) s.entities[id].follow = a;      // the starter's state: the party follows the first hero
  assert.deepEqual([...T.leaderIds(s)], [a]);
  s.entities[ids[2]].follow = b;
  assert.deepEqual([...T.leaderIds(s)].sort(), [a, b].sort(), 'two people leading are two leaders');
  s.entities[ids[2]].dead = true; s.entities[b].follow = undefined; delete s.entities[b].follow;
  assert.deepEqual([...T.leaderIds(s)], [], 'a follower who is dead leads nobody; b follows nobody now');
  const f = v(s); f.entities[b].follow = a; f.encounter = { round: 1, turn: 0, order: [] };
  assert.equal(T.leaderIds(f).size, 0, 'no lead in a fight');
  assert.equal(T.leaderIds(null).size, 0);
});

test('a second player taps Lead: the new leader is named, the old leader is told', () => {
  const { s, ids } = trio(['u1', 'u2', 'u2']), [a, b, c] = ids;      // u2 plays b and c: both fall in behind b, and a, who led them, is left with nobody
  step(s, { type: 'partyFollow', leader: a }, DM);
  assert.deepEqual([...T.leaderIds(s)], [a]);
  const { before, after, events } = step(s, { type: 'partyFollow', leader: b, shape: 'column' }, P2);
  const ch = T.leadChange(T.leaderIds(before), after, events);
  assert.equal(ch.takes.length, 1);
  assert.equal(ch.takes[0].id, b);
  assert.equal(ch.takes[0].ev.type, 'follow'); assert.equal(ch.takes[0].ev.leader, b);
  assert.deepEqual(ch.left, [a], 'the old leader is the one to tell');
  assert.deepEqual([...T.leaderIds(after)], [b], 'the mark moved with the lead');
  assert.equal(after.entities[a].follow, undefined, 'a is asked, not moved (#1811): it follows nobody and leads nobody');
  assert.equal(after.entities[c].follow, b);
});

test('the same tap again changes nothing: no line, no toast', () => {
  const { s, ids } = trio(), [, b] = ids;
  step(s, { type: 'partyFollow', leader: b }, DM);
  const { before, after, events } = step(s, { type: 'partyFollow', leader: b, shape: 'pairs' }, P2);
  assert.deepEqual(T.leadChange(T.leaderIds(before), after, events), { takes: [], left: [] });
});

test('the DM gives the lead to a third hero; the first state and a fight say nothing', () => {
  const { s, ids } = trio(), [a, , c] = ids;
  step(s, { type: 'partyFollow', leader: a }, DM);
  const { before, after, events } = step(s, { type: 'partyFollow', leader: c }, DM);
  const ch = T.leadChange(T.leaderIds(before), after, events);
  assert.deepEqual(ch.takes.map((t) => t.id), [c]); assert.deepEqual(ch.left, [a]);
  assert.deepEqual(T.leadChange(null, after, events), { takes: [], left: [] }, 'a state with nothing before it (first, a reload) is not news');
  const fight = structuredClone(after); fight.encounter = { round: 1, turn: 0, order: [] };
  assert.deepEqual(T.leadChange(T.leaderIds(before), fight, events), { takes: [], left: [] }, 'in a fight nobody leads');
});

test('a player leads only those who agreed: with nobody agreeing, nothing changes hands', () => {
  const { s, ids } = trio(['u1', 'u2', undefined]), [a, b, c] = ids;
  step(s, { type: 'partyFollow', leader: a }, DM);
  const { before, after, events } = step(s, { type: 'partyFollow', leader: b }, P2);      // a and c are asked; b only steps out of the line
  assert.equal(after.entities[c].follow, a);
  assert.deepEqual(T.leadChange(T.leaderIds(before), after, events), { takes: [], left: [] }, 'a still leads c: no new leader, nobody to tell');
  assert.deepEqual([...T.leaderIds(after)], [a]);
});

test('a plain follow makes its target a leader, said once', () => {
  const { s, ids } = trio(), [a, b] = ids;
  const { before, after, events } = step(s, { type: 'follow', actor: a, leader: b }, P1);
  const ch = T.leadChange(T.leaderIds(before), after, events);
  assert.deepEqual(ch.takes.map((t) => t.id), [b]); assert.deepEqual(ch.left, []);
});

test('the Turns row of the leader carries the tag and the crown, the others do not', () => {
  const { s, ids } = trio(), [a, b] = ids;
  step(s, { type: 'partyFollow', leader: a }, DM);
  const row = (id) => T.rowHTML(s, { e: s.entities[id], now: false }, { dm: true, mine: () => true });
  assert.match(row(a), /<span class="tr-lead">Leads the party<\/span>/);
  assert.doesNotMatch(row(b), /Leads the party/);
  step(s, { type: 'partyFollow', leader: b }, DM);
  assert.doesNotMatch(row(a), /Leads the party/); assert.match(row(b), /Leads the party/);
});

test('the words: "Tor takes the lead."', () => assert.equal(T.takesLeadWords('Tor'), 'Tor takes the lead.'));

test('app.js wires them: the log line, the toast to the old leader only, the chip', () => {
  const src = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(src, /takesLead\.has\(ev\)\) return withLuck\(\[`\$\{takesLeadWords\(name\(ev\.leader\)\)\}/, 'the follow line says who takes the lead');
  assert.match(src, /leadChange\(first \? null : leadsSeen, S, events\)/);
  assert.match(src, /!mine\(l\) && ch\.left\.some\(\(id\) => S\.entities\[id\] && mine\(S\.entities\[id\]\)\)\) toast\(takesLeadWords/, 'told: the old leader\'s player, never the one who took it');
  assert.match(src, /class="pr\$\{leads \? ' lead' : ''\}/, 'the chip carries the mark');
});

test('the log line of the follow that puts the party behind a new leader (read out of app.js)', () => {
  const src = readFileSync(join(here, '../app.js'), 'utf8');
  const line = src.split('\n').find((l) => l.startsWith("  if (ev.type === 'follow' && ev.leader && takesLead.has(ev))")) ?? assert.fail('describe has the line');
  const names = { rogue: 'Rogue', fighter: 'Fighter' }, tagged = new WeakSet();
  const f = new Function('takesLead', 'takesLeadWords', 'name', 'withLuck', 'kindOf', `return (ev) => { ${line}\n return null; };`)(tagged, T.takesLeadWords, (id) => names[id], (d) => d, () => 'x');
  const ev = { type: 'follow', id: 'rogue', leader: 'fighter' };
  assert.equal(f(ev), null, 'an ordinary follow keeps its own line');
  tagged.add(ev);
  assert.deepEqual(f(ev), ['Fighter takes the lead. Rogue follows Fighter.', '', 'x']);
});

test('the pawn label of the leader carries the leading mark outside a fight, and only then (#1945)', () => {
  const { s, ids } = trio(), [a, b] = ids;
  step(s, { type: 'partyFollow', leader: a }, DM);
  const marks = (id) => T.labelMarks(s, s.entities[id], T.leaderIds(s));
  assert.deepEqual(marks(a), ['leading']);
  assert.deepEqual(marks(b), ['following']);
  step(s, { type: 'partyFollow', leader: b }, DM);
  assert.ok(!marks(a).includes('leading'), 'the mark moved with the lead'); assert.deepEqual(marks(b), ['leading']);
  s.entities[b].dead = true;
  assert.deepEqual(marks(b), [], 'a dead creature has no marks');
  const f = structuredClone(s); f.entities[b].dead = false; f.encounter = { round: 1, turn: 0, order: [] };
  assert.deepEqual(T.labelMarks(f, f.entities[a], T.leaderIds(f)), [], 'in a fight nobody leads or follows');
  s.entities[a].hp = 0; s.entities[a].cond = { ...s.entities[a].cond, prone: true };
  assert.ok(T.labelMarks(s, s.entities[a], new Set([a])).includes('dying'), 'the old marks are kept');
});

test('render-three.js draws the mark: it has words for it and asks labelMarks', () => {
  const src = readFileSync(join(here, '../render-three.js'), 'utf8');
  assert.match(src, /leading: '[^']*Leading'/);
  assert.match(src, /labelMarks\(state, e, leaders\)/);
});
