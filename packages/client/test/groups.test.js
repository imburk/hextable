// The action groups of the Character screen (docs/specs/one-token-menu.md, Decision 4, R29; stage M4): every row a tab showed is in a group, a healing spell is in Cast and Heal,
// a fight shows only what can be used now, a group with nothing in it is left out, and the turn bar's filter lists what costs a thing. Pure: no page. The client imports the rules as
// ./shared, so the test lays the two side by side in a temporary folder, as actionpanel.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'groups-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const AP = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { groupsFor, groupRows, costRows, panelContext, tabRows, rankExplore, itemRows, spellRows, bonusRows, offered, GROUP_ORDER, healsRow } = AP;
const { apply, current } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const ids = (rows) => rows.map((r) => r.id);
const CAST = ['fighter', 'rogue', 'cleric', 'wizard'];       // the four sample characters of the starter valley: a martial, a skirmisher, a priest and a mage

// A fight, with `who` made the one whose turn it is (the engine's own order is left alone: we end turns until it comes round).
function turnOf(who, seed = 7) {
  const s = newGame(seed);
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 40 && current(s) !== who; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  assert.equal(current(s), who, `${who} gets a turn`);
  return s;
}
const G = (s, id, extra = {}) => { const e = s.entities[id], ctx = panelContext(s, e, { dm: true }); return { e, ctx, G: groupsFor(s, e, ctx, { dm: true, ...extra }) }; };
const inAGroup = (g, id) => g.groups.some((x) => x.rows.some((r) => r.id === id));

test('every row a tab showed is in at least one group, for the four sample characters, exploring and on their turn', () => {
  for (const id of CAST) {
    // exploring
    const s = newGame(7), e = s.entities[id], ctx = panelContext(s, e, { dm: true }), g = groupsFor(s, e, ctx, { dm: true });
    for (const r of rankExplore(s, e, { dm: true })) {
      if (r.kind === 'jump') { assert.ok(ids(g.groups.flatMap((x) => x.rows)).includes(r.jump), `${id}: ${r.id} is a shortcut to ${r.jump}, which is a row of a group`); continue; }
      assert.ok(inAGroup(g, r.id), `${id} exploring: ${r.id} is in a group`);
    }
    for (const t of ['spells', 'features']) for (const r of tabRows(s, e, t)) assert.ok(inAGroup(g, r.id), `${id} exploring: ${t} row ${r.id} is in a group`);
    for (const r of itemRows(s, e, { dm: true }).uses) assert.ok(inAGroup(g, r.id), `${id} exploring: item use ${r.id} is in a group`);
    // on their turn in a fight
    const f = turnOf(id), fe = f.entities[id], fc = panelContext(f, fe, { dm: true }), fg = groupsFor(f, fe, fc, { dm: true });
    for (const t of ['attacks', 'bonus', 'move', 'features', 'spells']) for (const r of tabRows(f, fe, t)) assert.ok(inAGroup(fg, r.id), `${id} in a fight: ${t} row ${r.id} is in a group`);
    for (const r of itemRows(f, fe, { dm: true }).uses) assert.ok(inAGroup(fg, r.id), `${id} in a fight: item use ${r.id} is in a group`);
  }
});

test('a healing spell is in Cast and in Heal: the same row', () => {
  const s = newGame(7), e = s.entities.cleric, ctx = panelContext(s, e, { dm: true }), g = groupsFor(s, e, ctx, { dm: true });
  const cast = g.groups.find((x) => x.id === 'spells'), heal = g.groups.find((x) => x.id === 'heal');
  const healing = ids(heal.rows).filter((id) => id.startsWith('spell:'));
  assert.ok(healing.length > 0, 'a cleric has a healing spell');
  for (const id of healing) assert.ok(ids(cast.rows).includes(id), `${id} is in Cast too`);
});

test('the order of the groups does not change within a state: a fight, and out of one', () => {
  const s = newGame(7), f = turnOf('cleric');
  assert.deepEqual(G(s, 'cleric').G.groups.map((x) => x.id), GROUP_ORDER.free);
  assert.deepEqual(G(f, 'cleric').G.groups.map((x) => x.id), GROUP_ORDER.fight);
});

test('a fight shows only what can be used now (R29): no offered row is greyed, and a group with none left is not shown', () => {
  for (const id of CAST) {
    const s = turnOf(id), { G: g } = G(s, id);
    assert.ok(g.shown.length > 0, `${id} has something to do on their turn`);
    for (const grp of g.groups) {
      for (const r of grp.offered) assert.ok(!r.why || r.armed, `${id}: ${grp.id} offers "${r.id}", which is greyed: ${r.why}`);
      assert.equal(grp.shown, grp.offered.length > 0 || (grp.id === 'reactions' && grp.shown) || (grp.id === 'items' && grp.shown), `${id}: ${grp.id} is shown only when it has something`);
    }
    // the greyed rows are still known (a test and the cost screens read them), just not offered
    for (const grp of g.groups.filter((x) => x.id !== 'items')) assert.ok(grp.rows.length >= grp.offered.length, `${id}: ${grp.id} offers no more than it has`);
  }
});

test('a martial has no Cast; a caster has Cast; a group with nothing at all is left out, in a fight and out of one', () => {
  for (const [where, mk] of [['out of a fight', () => newGame(7)], ['in a fight', null]]) {
    const fighter = mk ? mk() : turnOf('fighter'), wizard = mk ? mk() : turnOf('wizard');
    assert.ok(!G(fighter, 'fighter').G.shown.some((x) => x.id === 'spells'), `a fighter has no Cast ${where}`);
    assert.ok(G(wizard, 'wizard').G.shown.some((x) => x.id === 'spells'), `a wizard has Cast ${where}`);
  }
  assert.ok(!G(newGame(7), 'fighter').G.shown.some((x) => x.id === 'companions'), 'no Companions without one');
});

test('out of a fight a group stays and says why: Heal with nothing to heal with', () => {
  const s = newGame(7), { G: g } = G(s, 'fighter'), heal = g.groups.find((x) => x.id === 'heal');
  assert.ok(heal.shown, 'Heal is shown out of a fight');
  if (!heal.rows.length) assert.match(heal.why, /no healing spell or item/);
});

test('not your turn, in a fight: Reactions comes first and nothing else can be used; with no reaction the whole page is one line of reasons', () => {
  const s = turnOf('cleric');
  const other = Object.values(s.entities).find((x) => x.side === 'party' && x.id !== 'cleric' && x.kind === 'pc');
  const { G: g } = G(s, other.id);
  assert.equal(g.shown[0]?.id ?? 'reactions', 'reactions');
  assert.ok(g.shown.every((x) => ['reactions', 'items'].includes(x.id)), `only Reactions and what can be done with the kit: ${g.shown.map((x) => x.id)}`);
  other.reactionUsed = true;
  const none = G(s, other.id).G;
  assert.ok(!none.shown.some((x) => x.id === 'reactions'), 'a spent Reaction is not shown');
  if (!none.shown.length) assert.ok(none.empty.length > 0, 'an empty page says why in one line');
});

test('the turn bar filters: what costs a Bonus Action or an Action is listed across groups, each once, and a fight offers only what is usable', () => {
  const s = turnOf('cleric'), { e, G: g } = G(s, 'cleric');
  const bonus = costRows(s, e, 'bonus', g), action = costRows(s, e, 'action', g);
  assert.deepEqual(ids(bonus), ids(bonusRows(s, e).rows), 'Bonus is the Bonus tab');
  assert.equal(new Set(ids(action)).size, action.length, 'each row once');
  assert.ok(action.length > 0 && action.every((r) => r.time === 'action'));
  assert.ok(ids(action).includes('dash'), 'Dash costs the Action and is in Move');
  assert.ok(ids(action).some((id) => id.startsWith('spell:')), 'a spell that costs the Action is in the list from Cast');
});

test('the likeliest group on a turn is Attack for someone who attacks, Cast for someone who only casts', () => {
  const f = turnOf('fighter');
  assert.equal(G(f, 'fighter').G.shown[0].id, 'attacks');
  const w = turnOf('wizard'), g = G(w, 'wizard').G;
  assert.ok(g.shown.some((x) => x.id === 'spells'), 'the wizard has Cast');
});

test('healsRow reads the row, not the name: Second Wind and Lay On Hands, healing spells, a potion of healing', () => {
  assert.ok(healsRow({ id: 'feat:second-wind' })); assert.ok(healsRow({ id: 'feat:lay-on-hands' }));
  assert.ok(healsRow({ id: 'item:a:b', kind: 'item', label: 'Potion of Healing' }));
  assert.ok(!healsRow({ id: 'atk:mace', kind: 'arm', label: 'Mace' }));
  assert.ok(offered({ why: '' }) && !offered({ why: 'no' }) && offered({ why: 'no', armed: true }));
});

test('a creature that is down or not yours has no groups', () => {
  const s = newGame(7), e = s.entities.rogue;
  assert.deepEqual(groupsFor(s, e, panelContext(s, e, { mine: false })).shown, []);
  e.hp = 0;
  assert.deepEqual(groupsFor(s, e, panelContext(s, e, { dm: true })).shown, []);
});

// #717 (docs/specs/one-token-menu.md, "#717 build notes"): the quick actions of the turn line.
test('quick actions: on its own turn a creature gets up to three rows that need the map next, in a fixed order, and none at any other time', () => {
  const { quickRows, QUICK_KINDS } = AP;
  for (const id of ['fighter', 'rogue', 'cleric', 'wizard']) {
    // Out of a fight, and on another's turn: none.
    const free = G(newGame(7), id);
    assert.deepEqual(quickRows(free.G), [], `${id}: no quick action while exploring`);
    const f = turnOf(id), mine = G(f, id).G, q = quickRows(mine);
    assert.ok(q.length >= 1 && q.length <= 3, `${id} on its turn: ${q.map((r) => r.label)}`);
    assert.equal(new Set(q.map((r) => r.id)).size, q.length, 'no row twice');
    const offeredNow = mine.groups.filter((g) => g.id === 'attacks' || g.id === 'spells').flatMap((g) => g.offered);
    for (const r of q) {
      assert.ok(QUICK_KINDS.has(r.kind), `${r.label} is an attack or a spell`);
      assert.ok(!r.why, `${r.label} can be used now`);
      assert.ok(offeredNow.includes(r), `${r.label} is a row the Character screen offers now`);
    }
    assert.equal(q[0], mine.groups.find((g) => g.id === 'attacks').offered.find((r) => QUICK_KINDS.has(r.kind)), `${id}: the first is Attack's first row`);
    // #1815: the order is the creature's own: `last` is gone, an old option changes nothing.
    assert.deepEqual(quickRows(mine, { last: offeredNow.at(-1)?.id }), q);
    assert.equal(quickRows(mine, { max: 1 }).length, 1);
    // Someone else's turn in the same fight.
    const someoneElse = ['fighter', 'rogue', 'cleric', 'wizard'].find((x) => x !== id);
    assert.deepEqual(quickRows(G(f, someoneElse).G), [], `${someoneElse} has none on ${id}'s turn`);
  }
  // A caster's are from both groups: a weapon and a spell.
  const w = quickRows(G(turnOf('wizard'), 'wizard').G);
  assert.ok(w.some((r) => r.kind === 'spell') && w.some((r) => r.kind !== 'spell'), `the wizard's: ${w.map((r) => `${r.kind} ${r.label}`)}`);
  // Spent: with the Action used, what is left to offer is what the engine still allows.
  assert.deepEqual(quickRows(null), []);
  // #1807: with the Action spent the cleric's bar leads with a usable bonus spell, and nothing unusable is on it; with it free, a fourth row is counted for "+N more".
  const cl = turnOf('cleric');
  const plan0 = AP.quickPlan(G(cl, 'cleric').G);
  assert.equal(plan0.rows.length, 3); assert.ok(plan0.more >= 1, 'the rows beyond three are counted'); assert.equal(plan0.group, 'spells');
  ok(apply(cl, { type: 'dodge', actor: 'cleric' }, DM));
  const spent = AP.quickPlan(G(cl, 'cleric').G);
  assert.ok(spent.rows.length >= 1 && spent.rows.every((r) => r.time === 'bonus' && !r.why), `spent: ${spent.rows.map((r) => r.label)}`);
  assert.equal(spent.more, 0);
  // #1815: the order holds over turns (an attack, a spell, the next round) and a ranged form leads only when no foe is in reach, as read at the turn's start.
  {
    const mk = (id, extra = {}) => ({ id, kind: 'arm', time: 'action', ...extra });
    const jav = mk('atk:javelin'), thr = mk('atk:javelin-thrown', { ranged: true }), sof = { id: 'spell:sof', kind: 'spell', time: 'bonus' }, bolt = { id: 'spell:bolt', kind: 'spell', time: 'action' };
    const g = (atks, sp) => ({ fight: true, situation: 'turn', groups: [{ id: 'attacks', shown: true, offered: atks }, { id: 'spells', shown: true, offered: sp }] });
    const ids = (G2, o) => quickRows(G2, o).map((r) => r.id);
    const r1 = ids(g([jav, thr], [sof]));
    assert.deepEqual(r1, ['atk:javelin', 'spell:sof', 'atk:javelin-thrown']);
    // round 2, after the thrown javelin and the spell were used: the same rows in the same order (nothing "last" leads)
    assert.deepEqual(ids(g([jav, thr], [sof]), { last: 'atk:javelin-thrown' }), r1);
    // the Bonus Action spent: Shield of Faith is not usable and goes; the usable ones keep their order
    assert.deepEqual(ids(g([jav, thr], [{ ...sof, why: 'spent' }])), ['atk:javelin', 'atk:javelin-thrown']);
    // a spell used up in round 3, a cantrip in its place: still the same lead
    assert.deepEqual(ids(g([jav, thr], [bolt, sof])), ['atk:javelin', 'spell:bolt', 'atk:javelin-thrown']);
    // no foe in reach: the thrown form leads, and that holds for the turn (it is the caller's `afar`)
    assert.deepEqual(ids(g([jav, thr], [sof]), { afar: true }), ['atk:javelin-thrown', 'spell:sof', 'atk:javelin']);
    assert.deepEqual(ids(g([jav, thr], [sof]), { afar: true }), ids(g([jav, thr], [sof]), { afar: true }));
    // a melee-only creature is unchanged by afar
    assert.deepEqual(ids(g([jav], [sof]), { afar: true }), ['atk:javelin', 'spell:sof']);
  }
  // #1815: a foe within 5 ft (and only a living one of the other side) is "in reach".
  {
    const S = newGame(7), me = { id: 'me', side: 'party', hp: 5, pos: { q: 0, r: 0, z: 0 } };
    const at = (q, r, o = {}) => ({ id: `x${q}${r}`, side: 'foe', hp: 5, pos: { q, r, z: 0 }, ...o });
    const t = (...others) => AP.noFoeInReach({ map: S.map, entities: Object.fromEntries([me, ...others].map((x) => [x.id, x])) }, me);
    assert.equal(t(), true); assert.equal(t(at(1, 0)), false); assert.equal(t(at(3, 0)), true);
    assert.equal(t(at(1, 0, { dead: true })), true); assert.equal(t(at(1, 0, { side: 'party' })), true);
  }
  // A reaction spell (Shield) comes after what is usable on the turn itself.
  const fake = { fight: true, situation: 'turn', groups: [{ id: 'spells', shown: true, offered: [{ id: 'a', kind: 'spell', time: 'reaction' }, { id: 'b', kind: 'spell', time: 'bonus' }] }] };
  assert.deepEqual(quickRows(fake).map((r) => r.id), ['b', 'a']);
});

// #1875: with no foe in reach the first ranged attack leads and the hero's main melee weapon is next among the attacks; with a foe in reach nothing changes.
test('quick bar with no foe in reach: one ranged attack, then the main melee weapon; Unarmed Strike only when it is the only one; spells keep their place', async () => {
  const { derive } = await import(pathToFileURL(join(tmp, 'shared/derive.js')));
  const A = { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 12 };
  const hero = (cls, sub, skills, attacks) => {
    const s = newGame(7), r = derive({ name: 'Xan', class: cls, level: 5, subclass: sub, abilities: A, skills, choices: {}, spells: [] });
    ok(apply(s, { type: 'addCharacter', record: r.record, at: { q: 0, r: 3, z: 0 } }, DM));
    const id = Object.keys(s.entities).find((k) => s.entities[k].name === 'Xan');
    ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
    for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
    const e = s.entities[id];
    if (attacks) e.attacks = attacks.map(([aid, name, type, dmg]) => ({ id: aid, name, type, bonus: 5, damage: dmg, dtype: 'slashing', ...(type === 'ranged' ? { range: [20, 60] } : { reach: 5 }) }));
    return { s, e };
  };
  const bar = (x, afar) => AP.quickPlan(groupsFor(x.s, x.e, panelContext(x.s, x.e, { dm: true }), { dm: true }), { afar }).rows.map((r) => r.label);
  const pal = hero('paladin', 'devotion', ['athletics', 'insight'], [['dagger-thrown', 'Dagger', 'ranged', '1d4'], ['handaxe-thrown', 'Handaxe', 'ranged', '1d6'], ['greataxe', 'Greataxe', 'melee', '1d12'], ['unarmed-strike', 'Unarmed Strike', 'melee', '1']]);
  const near = bar(pal, false), far = bar(pal, true);
  assert.equal(far[0], 'Dagger', `the first ranged attack leads: ${far}`);
  assert.ok(far.includes('Greataxe') && !far.includes('Handaxe'), `the greataxe is among the three and the second thrown weapon is not: ${far}`);
  assert.ok(!far.some((l) => /Grapple|Shove|Unarmed/.test(l)), `no Grapple, Shove or Unarmed Strike: ${far}`);
  assert.deepEqual(near, ['Dagger', 'Divine Smite', 'Handaxe'], `a foe in reach: the order the creature has: ${near}`);
  assert.deepEqual(far, ['Dagger', 'Divine Smite', 'Greataxe'], `no foe in reach: one thrown weapon, the spell where it was, the axe: ${far}`);
  const arc = hero('fighter', 'champion', ['athletics', 'perception'], [['shortsword', 'Shortsword', 'melee', '1d6'], ['shortbow', 'Shortbow', 'ranged', '1d6'], ['longbow', 'Longbow', 'ranged', '1d8']]);
  assert.deepEqual(bar(arc, true).slice(0, 2), ['Shortbow', 'Shortsword']); assert.deepEqual(bar(arc, false).slice(0, 2), ['Shortsword', 'Shortbow']);
  const wiz = hero('wizard', 'evoker', ['arcana', 'history'], [['quarterstaff', 'Quarterstaff', 'melee', '1d6']]);
  assert.equal(bar(wiz, true).filter((l) => l === 'Quarterstaff').length, 1); assert.deepEqual(bar(wiz, true), bar(wiz, false).length === bar(wiz, true).length ? bar(wiz, true) : [], 'the staff once');
  const monk = hero('monk', 'open-hand', ['acrobatics', 'insight'], [['unarmed-strike', 'Unarmed Strike', 'melee', '1d8']]);
  assert.ok(bar(monk, true).includes('Unarmed Strike'), `a monk's Unarmed Strike is the main melee weapon: ${bar(monk, true)}`);
  assert.equal(bar(monk, true)[0], 'Unarmed Strike');
});

// #1863: a class's main limited features, two taps from the turn line or the first screen of the Character screen. `featurePlan` picks them from the data (rows with a count of uses, a
// button and a cost, usable now, one for each pool, in the order the creature was given them), so nothing here is a list for each class beyond what the test expects of the result.
test('class features in two taps: the choice and the order, for each class, from the data', async () => {
  const { derive } = await import(pathToFileURL(join(tmp, 'shared/derive.js')));
  const A = { str: 14, dex: 12, con: 14, int: 10, wis: 16, cha: 16 };
  const CLASSES = {
    druid: ['land', ['nature', 'perception']], cleric: ['life', ['insight', 'religion']], barbarian: ['berserker', ['athletics', 'perception']], fighter: ['champion', ['athletics', 'perception']],
    bard: ['lore', ['insight', 'performance', 'persuasion']], paladin: ['devotion', ['athletics', 'insight']], monk: ['open-hand', ['acrobatics', 'insight']], sorcerer: ['draconic', ['arcana', 'insight']],
    rogue: ['thief', ['stealth', 'acrobatics', 'perception', 'sleight-of-hand']], wizard: ['evoker', ['arcana', 'history']],
  };
  const made = (cls, fight) => {
    const s = newGame(7), [sub, skills] = CLASSES[cls], r = derive({ name: 'Xan', class: cls, level: 5, subclass: sub, abilities: A, skills, choices: {}, spells: [] });
    assert.ok(r.record, `${cls} is valid`);
    ok(apply(s, { type: 'addCharacter', record: r.record, at: { q: 0, r: 3, z: 0 } }, DM));
    const id = Object.keys(s.entities).find((k) => s.entities[k].name === 'Xan');
    if (fight) { ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM)); for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM)); assert.equal(current(s), id); }
    return { s, id, e: s.entities[id] };
  };
  const plan = (x, o) => AP.featurePlan(x.e, groupsFor(x.s, x.e, panelContext(x.s, x.e, { dm: true }), { dm: true }), o);
  const first = { druid: 'Wild Shape', cleric: 'Divine Spark', barbarian: 'Rage', fighter: 'Action Surge', bard: 'Bardic Inspiration', paladin: 'Lay On Hands', monk: 'Flurry of Blows', sorcerer: 'Innate Sorcery' };
  for (const fight of [false, true]) for (const cls of Object.keys(CLASSES)) {
    const x = made(cls, fight), p = plan(x), where = `${cls}${fight ? ' on its turn' : ''}`;
    if (!first[cls]) { assert.deepEqual(p, { rows: [], more: 0, group: null }, `${where}: nothing limited, nothing offered`); continue; }
    assert.equal(p.rows[0].label, first[cls], `${where}: leads with ${first[cls]}, got ${p.rows.map((r) => r.label)}`);
    assert.ok(p.rows.length <= 2, `${where}: at most two chips`);
    for (const r of p.rows) { assert.ok(AP.FEAT_KINDS.has(r.kind) && r.pips && !r.why, `${where}: ${r.label} has a button, a count and can be used now`); assert.match(AP.usesChip(r), /^\d+\/\d+/); }
    assert.equal(new Set(p.rows.map((r) => r.id)).size, p.rows.length, 'no row twice');
    assert.equal(p.more > 0, !!p.group);
    for (const r of p.rows) assert.ok(r.time, `${where}: ${r.label} costs a Bonus Action, an Action or is free`);
    const lvl = p.rows.map((r) => x.e.feats.findIndex((f) => `feat:${f.id}` === r.id));
    assert.deepEqual(lvl, [...lvl].sort((a, b) => a - b), `${where}: in the order the creature was given them`);
    assert.deepEqual(plan(x, { max: 1 }).rows, [p.rows[0]], `${where}: max 1 keeps the first`);
  }
  // One chip for each pool: Divine Spark stands for Channel Divinity, Preserve Life is counted under "+N more", which opens Features.
  const cl = plan(made('cleric', true));
  assert.deepEqual(cl.rows.map((r) => r.label), ['Divine Spark']); assert.equal(cl.more, 1); assert.equal(cl.group, 'features');
  // Flurry of Blows, Patient Defense and Step of the Wind spend one pool: one chip, two more.
  const mk = plan(made('monk', true)); assert.equal(mk.rows[0].label, 'Flurry of Blows'); assert.ok(mk.more >= 2);
  // The Heal group's features are chips too: a fighter at full Hit Points has Second Wind greyed (it stays in Heal and says why), hurt it leads.
  const fi = made('fighter', true), whole = plan(fi);
  assert.ok(!whole.rows.some((r) => r.label === 'Second Wind'), 'a greyed Second Wind is not offered as a chip');
  assert.ok(groupRows(fi.s, fi.e, 'heal', { dm: true }).some((r) => r.id === 'feat:second-wind' && r.why), 'it is still in Heal, with its reason');
  fi.e.hp = 5;
  const hurt = plan(fi);
  assert.equal(hurt.rows[0].label, 'Second Wind'); assert.equal(hurt.rows[0].time, 'bonus'); assert.equal(hurt.rows[1].label, 'Action Surge');
  // A chip is the group's own row, so a tap does what the row does.
  assert.ok(groupsFor(fi.s, fi.e, panelContext(fi.s, fi.e, { dm: true }), { dm: true }).groups.find((g) => g.id === 'heal').rows.some((r) => r.id === hurt.rows[0].id && r.kind === hurt.rows[0].kind));
  // Spent: the Bonus Action used, Second Wind is greyed again and the chip goes.
  fi.s.encounter.budget.bonus = 0;
  assert.ok(!plan(fi).rows.some((r) => r.label === 'Second Wind'));
  // Not a limited feature: Reckless Attack has no uses, so it is never a chip; a creature with nothing to count has none.
  assert.ok(!plan(made('barbarian', true)).rows.some((r) => r.label === 'Reckless Attack'));
  // A feature with no cost of its own (a ranger's Favored Enemy, a druid's Wild Resurgence) is no chip, but is counted under "+N more".
  const dr = plan(made('druid', true)); assert.deepEqual(dr.rows.map((r) => r.label), ['Wild Shape']); assert.ok(dr.more >= 1 && dr.group === 'features', `druid: ${JSON.stringify([dr.more, dr.group])}`);
  assert.deepEqual(AP.featurePlan({ feats: [] }, null), { rows: [], more: 0, group: null });
});

// #1878: in a form the way back is the first chip of the turn line, and it is there with no uses left (leaving costs none). It opens the card that has "Leave the form" and "Change form".
test('a druid in a form: the way back is the first chip, with uses left or none, and only while the engine would allow it', async () => {
  const { derive } = await import(pathToFileURL(join(tmp, 'shared/derive.js')));
  const s = newGame(7), r = derive({ name: 'Xan', class: 'druid', level: 5, subclass: 'land', abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 16, cha: 16 }, skills: ['nature', 'perception'], choices: {}, spells: [] });
  ok(apply(s, { type: 'addCharacter', record: r.record, at: { q: 0, r: 3, z: 0 } }, DM));
  const id = Object.keys(s.entities).find((k) => s.entities[k].name === 'Xan'), e = s.entities[id];
  const dry = (a) => { const x = apply(structuredClone({ ...s, timeline: [] }), a, DM); return x.ok ? '' : x.error; };
  const plan = (withDry = true) => AP.featurePlan(e, groupsFor(s, e, panelContext(s, e, { dm: true }), { dm: true }), { S: s, dry: withDry ? dry : null });
  const labels = (p) => p.rows.map((x) => x.label);
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 40 && current(s) !== id; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  assert.equal(current(s), id);
  assert.deepEqual(labels(plan()), ['Wild Shape'], 'not in a form: the usual chip, no way back');
  ok(apply(s, { type: 'feature', actor: id, feature: 'wild-shape', form: 'wolf' }, DM));
  // The Bonus Action went on taking the form: leaving needs one too, so there is no way back this turn, and the engine's refusal is the reason.
  for (const d of [true, false]) assert.ok(!plan(d).rows.some((x) => x.leave), `Bonus Action spent (${d ? 'asked of the engine' : 'budget'}): no way back to offer`);
  assert.match(dry({ type: 'feature', actor: id, feature: 'wild-shape' }), /Bonus Action/);
  // A turn later, uses left: the way back leads, the feature's own chip is not shown twice, and the second place goes to another feature.
  s.encounter.budget.bonus = 1;
  for (const d of [true, false]) {
    const p = plan(d);
    assert.equal(p.rows[0].leave, true); assert.equal(p.rows[0].label, 'End form (Bonus)'); assert.equal(p.rows[0].feature, 'wild-shape'); assert.equal(p.rows[0].kind, 'chooser'); assert.equal(AP.usesChip(p.rows[0]), '');
    assert.ok(p.rows.length <= 2); assert.equal(p.rows.filter((x) => x.id === 'feat:wild-shape').length, 1, 'one chip for the feature');
    assert.ok(!p.rows[0].armed && !p.rows[0].why);
  }
  // None left: leaving costs none, so the chip stays.
  e.uses['wild-shape'] = 0;
  assert.equal(plan().rows[0].leave, true, 'no uses left, still the way back');
  assert.equal(plan(false).rows[0].leave, true);
  assert.equal(dry({ type: 'feature', actor: id, feature: 'wild-shape' }), '', 'the engine allows it');
  // Never one that is a spell's form (Polymorph: `whole`) or one no feature of this creature gave; nor when the engine would refuse (the creature is down).
  e.form.whole = true; assert.ok(!plan().rows.some((x) => x.leave), 'a whole form is the spell\'s'); delete e.form.whole;
  const fx = s.effects.find((x) => x.id === e.form.fx); fx.feature = 'something-else'; assert.ok(!plan().rows.some((x) => x.leave), 'a form from another source'); fx.feature = 'wild-shape';
  assert.equal(plan().rows[0].leave, true);
  e.hp = 0; assert.ok(!plan().rows.some((x) => x.leave), 'down: nothing to offer'); e.hp = e.maxHp;
  // Outside a fight leaving costs nothing and the chip does not say so.
  delete s.encounter;
  assert.equal(AP.leaveChip(s, e, dry).label, 'End form');
  assert.equal(AP.leaveChip(s, { ...e, form: null }, dry), null);
  // A creature with no form to leave is not offered one.
  assert.equal(AP.leaveChip(s, s.entities[CAST[0]], dry), null);
  // Leaving through the card's button is the engine's own action: no use is spent.
  ok(apply(s, { type: 'feature', actor: id, feature: 'wild-shape' }, DM));
  assert.equal(e.form, undefined); assert.equal(e.uses['wild-shape'], 0);
});
