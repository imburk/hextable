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

// #2020 (T1b): the turn line's quick actions are gone; what they were is the first rows of the Attack and Cast sections of the sheet, in the order the sheet has (a tap on a foe still attacks with the first weapon).
test('on its own turn the Attack section offers usable attack rows first, none twice, and a creature that is not up has none to offer', () => {
  const KINDS = new Set(['arm', 'strike', 'spell']);
  assert.equal(AP.quickRows, undefined, 'the quick bar is gone');
  for (const id of ['fighter', 'rogue', 'cleric', 'wizard']) {
    const f = turnOf(id), mine = G(f, id).G, atk = mine.groups.find((g) => g.id === 'attacks');
    assert.ok(atk?.shown, `${id}: Attack is on the sheet on its turn`);
    const usable = atk.offered.filter((r) => KINDS.has(r.kind) && !r.why);
    assert.ok(usable.length >= 1, `${id}: something to attack with: ${atk.offered.map((r) => r.label)}`);
    assert.equal(atk.offered.find((r) => KINDS.has(r.kind)), usable[0], `${id}: the first row is usable`);
    for (const g of mine.groups.filter((x) => x.id === 'attacks' || x.id === 'spells')) assert.equal(new Set(g.offered.map((r) => r.id)).size, g.offered.length, `${id}: no row twice in ${g.id}`);
    const someoneElse = ['fighter', 'rogue', 'cleric', 'wizard'].find((x) => x !== id);
    assert.ok(!(G(f, someoneElse).G.groups.find((g) => g.id === 'attacks')?.offered ?? []).some((r) => KINDS.has(r.kind) && !r.why), `${someoneElse} has no attack to make on ${id}'s turn`);
  }
  const w = G(turnOf('wizard'), 'wizard').G;
  assert.ok(w.groups.some((g) => g.id === 'spells' && g.offered.some((r) => r.kind === 'spell')) && w.groups.some((g) => g.id === 'attacks' && g.offered.some((r) => r.kind !== 'spell')), 'a caster has a weapon and a spell on the sheet');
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
