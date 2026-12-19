// `refresh` on a monster (#613): a placed monster made again from its current stat block, the pack's or the table's own homebrew, with its id, name, place,
// side, Hit Points as damage taken, conditions, lasting effects, what it has spent and whether it is hidden kept. The one list of what a remade creature keeps is
// `carryPlay` (sheets.js); the kept-or-remade list of a monster is above `refreshMonster` there.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { CONTENT, MONSTER_ACTIONS, MONSTERS } from "../src/content/index.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";
import { MONSTER_FIELDS } from "../src/engine/sheets.js";
import { describeStep, createHistory, mark } from "../src/history.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const json = (x) => JSON.stringify(x);
const spawn = (s, monster, over = {}) => {
  // The first free place beside (4, 3): the valley is not flat everywhere.
  for (let n = 0; n < 60; n++) {
    const at = over.at ?? { q: 2 + (n % 8), r: 3 + Math.floor(n / 8) };
    const r = apply(s, { type: "spawn", monster, ...over, at }, DM);
    if (r.ok) return r.events.find((e) => e.type === "spawned").id;
    if (over.at) assert.fail(r.error);
  }
  assert.fail("no room to spawn");
};
const refresh = (s, id, ctx = DM) => apply(s, { type: "refresh", actor: id }, ctx);
const refused = (s, id, re) => { const was = json(s); const r = refresh(s, id); assert.equal(r.ok, false, `refresh of ${id} was not refused`); assert.match(r.error, re); assert.equal(json(s), was, "a refusal changes nothing"); };

test("every monster of the pack: refreshing one just placed changes nothing at all (the list of what a block makes is complete)", () => {
  const known = new Set([...MONSTER_FIELDS.remade, ...MONSTER_FIELDS.settled]);
  for (const id of Object.keys(MONSTERS)) {
    const s = newGame(5), at = spawn(s, id), was = json(s.entities[at]);
    const r = ok(refresh(s, at));
    assert.equal(json(s.entities[at]), was, `${id}: a refreshed new monster is the same, key by key`);
    assert.deepEqual(r.events, [{ type: "edited", id: at, hush: true }]);
    // Every field a block's creature is made with is named: remade (the block's word) or settled (carried from what it spent).
    for (const k of Object.keys(s.entities[at])) if (!["id", "tpl", "kind", "side", "owner", "name", "pos", "cond", "death", "dead", "reactionUsed", "gear"].includes(k)) assert.ok(known.has(k), `${id}: "${k}" is neither remade nor settled`);
  }
});

test("an old save: a monster made before the block gained something has it after a refresh, and keeps who and where it is, the damage and the DM's changes", () => {
  const s = newGame(5), id = spawn(s, "goblin-warrior", { name: "Snik" });
  const e = s.entities[id];
  // The block as an older game made it: another Armor Class, no bow, a missing trait, other senses.
  Object.assign(e, { ac: 11, hp: 7, maxHp: 7 });
  e.actions = e.actions.filter((a) => a.id !== "shortbow"); e.attacks = e.attacks.filter((a) => a.id !== "shortbow");
  e.senses = {}; e.skillBonus = {};
  ok(apply(s, { type: "harm", actor: id, amount: 3, dtype: "fire" }, DM));
  ok(apply(s, { type: "condition", actor: id, condition: "prone" }, DM));
  ok(apply(s, { type: "setSpeed", actor: id, mode: "fly", feet: 30, hover: true }, DM));
  ok(apply(s, { type: "setSpeed", actor: id, mode: "walk", feet: 15 }, DM));
  ok(apply(s, { type: "give", actor: id, item: "Rope" }, DM));
  ok(apply(s, { type: "give", actor: id, coins: { gp: 4 } }, DM));
  ok(apply(s, { type: "reveal", actor: id, hidden: true }, DM));
  Object.assign(e, { tempHp: 4, tempFx: "fx1", hiding: { dc: 14 }, reactionUsed: true, light: { bright: 10, dim: 10 }, enc: "enc-1", look: { color: "#112233" }, side: "party", owner: "pat", ownerName: "Pat", stealthNoted: ["fighter"] });
  const keep = ["id", "tpl", "name", "kind", "side", "owner", "ownerName", "pos", "cond", "hidden", "hiding", "tempHp", "tempFx", "reactionUsed", "light", "enc", "look", "speedSet", "gear", "coins", "stealthNoted", "death", "dead"];
  const was = Object.fromEntries(keep.map((k) => [k, structuredClone(e[k])]));
  assert.ok(was.hidden && was.cond.prone && was.speedSet && was.gear.includes("Rope") && was.coins.gp === 4, "the setup happened");
  const hpBefore = e.hp;
  ok(refresh(s, id));
  const n = s.entities[id];
  for (const k of keep) assert.deepEqual(n[k], was[k], `${k} stays`);
  assert.equal(n.ac, MONSTERS["goblin-warrior"].ac, "the block's Armor Class");
  assert.ok(n.actions.some((a) => a.id === "shortbow") && n.attacks.some((a) => a.id === "shortbow"), "the bow is back");
  assert.deepEqual(n.senses, MONSTERS["goblin-warrior"].senses);
  assert.deepEqual(n.skillBonus, MONSTERS["goblin-warrior"].skillBonus);
  assert.equal(n.maxHp, 10, "the block's Hit Points");
  assert.equal(n.hp, 10 - (7 - hpBefore), "the damage it had taken stays taken: (its old maximum 7, now 10)");
  assert.equal(n.speed, 15, "a Speed the DM set stays");
  assert.equal(n.speeds.fly, 30);
  assert.equal(n.hover, true);
  assert.ok(Object.keys(n).length >= Object.keys(MONSTERS["goblin-warrior"]).length);
});

test("a creature at 0 Hit Points stays at 0 and a dead one stays dead; a hurt one keeps its damage and never goes below 1", () => {
  const s = newGame(5), id = spawn(s, "goblin-warrior");
  const e = s.entities[id];
  e.maxHp = 6; e.hp = 1;                                           // an old, lower maximum: 5 taken
  ok(refresh(s, id));
  assert.equal(s.entities[id].hp, 5, "10 less 5 taken");
  s.entities[id].hp = 1; s.entities[id].maxHp = 70;                  // 69 taken: more than the block's maximum
  ok(refresh(s, id));
  assert.equal(s.entities[id].hp, 1, "an creature that is up has 1 at least");
  ok(apply(s, { type: "setHp", actor: id, hp: 0 }, DM));
  s.entities[id].maxHp = 4;
  ok(refresh(s, id));
  assert.equal(s.entities[id].hp, 0);
  assert.equal(s.entities[id].dead, true, "a creature that died stays dead");
  assert.equal(s.entities[id].maxHp, 10);
  const lich = spawn(s, "goblin-warrior");
  s.entities[lich].dead = true; s.entities[lich].hp = 0; s.entities[lich].remains = "dust"; s.entities[lich].diedAt = 3;
  ok(refresh(s, lich));
  assert.deepEqual([s.entities[lich].dead, s.entities[lich].hp, s.entities[lich].remains, s.entities[lich].diedAt], [true, 0, "dust", 3], "a corpse is a corpse still");
});

test("what it has spent stays spent: a recharge, uses a day, a feature's uses, Legendary actions and Resistance", () => {
  const s = newGame(5);
  // Uses a day: three at the old block, one left; the block now says one a day.
  const q = spawn(s, "quasit");
  const scare = (id) => s.entities[id].actions.find((a) => a.id === "scare");
  assert.equal(scare(q).uses.n, 1);
  scare(q).uses = { per: "day", n: 3 }; s.entities[q].charges = { scare: 1 };
  ok(refresh(s, q));
  assert.deepEqual(s.entities[q].charges, { scare: 0 }, "three, two used, is now none left of one");
  ok(refresh(s, q));
  assert.deepEqual(s.entities[q].charges, { scare: 0 });
  // Some left stays some left; an unused action has no record.
  const d = spawn(s, "dretch");
  assert.equal(s.entities[d].charges, undefined);
  ok(refresh(s, d));
  assert.equal(s.entities[d].charges, undefined, "nothing was spent, so nothing is noted");
  s.entities[d].charges = { "fetid-cloud": 0, "gone-action": 0 };
  ok(refresh(s, d));
  assert.deepEqual(s.entities[d].charges, { "fetid-cloud": 0 }, "spent, and an action the block does not have takes its record away");
  // A recharge.
  const a = spawn(s, "ankheg");
  s.entities[a].spent = { "acid-spray": true, "gone-action": true };
  ok(refresh(s, a));
  assert.deepEqual(s.entities[a].spent, { "acid-spray": true });
  // A casting monster's feature uses.
  const c = spawn(s, "couatl"), feat = s.entities[c].feats.find((f) => f.uses);
  assert.ok(feat, "it has a feature with uses");
  s.entities[c].uses[feat.id] = 0;
  ok(refresh(s, c));
  assert.equal(s.entities[c].uses[feat.id], 0, "the spent use stays spent");
  // Legendary counters.
  const dr = spawn(s, "adult-black-dragon");
  Object.assign(s.entities[dr].legend, { acts: 2, resisted: 1, again: { tail: true }, lair: true, show: true });
  const legend = structuredClone(s.entities[dr].legend);
  ok(refresh(s, dr));
  assert.deepEqual(s.entities[dr].legend, legend);
  assert.ok(MONSTER_ACTIONS["adult-black-dragon"].length);
});

test("a Hit Point maximum gained from a lasting effect (Aid) is not lost, nor given twice; one lowered by a drain stays lowered", () => {
  const s = newGame(5), id = spawn(s, "ogre");
  const base = s.entities[id].maxHp;
  s.effects = [{ id: "fx7", name: "Aid", spell: "aid", source: "cleric", parts: [{ target: id, hpMax: 5 }, { target: "fighter", hpMax: 5 }, { target: id, hpMax: 9, ended: true }] }];
  s.entities[id].maxHp += 5; s.entities[id].hp += 5;
  ok(refresh(s, id));
  assert.equal(s.entities[id].maxHp, base + 5, "the block's maximum and what Aid gave");
  assert.equal(s.entities[id].hp, base + 5, "unhurt stays unhurt");
  s.effects = [];
  Object.assign(s.entities[id], { maxLost: 8, maxLostHits: 1, maxHp: base - 8, hp: base - 8 });
  ok(refresh(s, id));
  assert.deepEqual([s.entities[id].maxHp, s.entities[id].maxLost, s.entities[id].maxLostHits], [base - 8, 8, 1]);
});

test("in a fight it keeps its place in the order and what it has used this turn", () => {
  const s = newGame(5), id = "m1";
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 14 }, DM));
  for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), id);
  ok(apply(s, { type: "dodge", actor: id }, DM));
  const order = json(s.encounter), used = json(s.encounter.budget);
  assert.ok(used.includes("action"), "the turn has a budget");
  ok(refresh(s, id));
  assert.equal(json(s.encounter), order, "the order, the round, the turn and the budget are as they were");
  assert.equal(current(s), id);
  assert.equal(json(s.encounter.budget), used);
  const other = s.encounter.order.find((o) => o.id !== id && s.entities[o.id].kind === "npc").id;
  ok(refresh(s, other));
  assert.equal(json(s.encounter), order, "one that is waiting for its turn too");
});

test("refusals, each with a plain reason, and nothing changes", () => {
  const s = newGame(5);
  const hand = spawn(s, "goblin-warrior", { name: "Typed" });
  delete s.entities[hand].tpl;
  refused(s, hand, /typed in by hand and has no stat block/);
  const gone = spawn(s, "goblin-warrior", { name: "Gone" });
  s.entities[gone].tpl = "goblin-chieftain-of-old";
  refused(s, gone, /Gone's stat block "goblin-chieftain-of-old" is not in this table's rules, so there is nothing to refresh from/);
  s.entities[gone].tpl = "hb-lost-pack-thing";
  refused(s, gone, /homebrew pack is not loaded/);
  refused(s, "nobody", /./);
  // A summon from a block, with its caster's numbers.
  const fam = spawn(s, "wolf", { name: "Familiar" });
  ok(apply(s, { type: "bond", actor: fam, to: "wizard", kind: "familiar" }, DM));
  s.entities[fam].bond.source = "find-familiar";          // what a spell's summon step writes on its bond (a bond the DM made has no source)
  refused(s, fam, /made by a spell, and its numbers came from its caster/);
  s.entities[fam].bond.source = null; s.entities[fam].bond.fx = "fx1";
  refused(s, fam, /made by a spell, and its numbers came from its caster/);
  s.entities[fam].bond.fx = null; s.entities[fam].bond.source = "dominate-beast"; s.entities[fam].bond.dominated = true;
  refused(s, fam, /made by a spell, and its numbers came from its caster/);
  const block = Object.keys(CONTENT.summons)[0];
  if (block) {
    const tpl = s.entities.m2; const keep = tpl.tpl;
    tpl.tpl = block;
    refused(s, "m2", /made by a spell/);
    tpl.tpl = keep;
  }
  // Another form.
  const frm = spawn(s, "goblin-warrior", { name: "Shape" });
  s.entities[frm].form = { name: "Cat" };
  refused(s, frm, /in the form of a Cat\. Leave the form first/);
  // A lowered score.
  const dr = spawn(s, "goblin-warrior", { name: "Drained" });
  s.entities[dr].abilLost = { str: 2 }; s.entities[dr].abil.str -= 2;
  refused(s, dr, /lowered STR score.*Restore it first/);
  // Only the DM.
  const ok1 = spawn(s, "goblin-warrior");
  const was = json(s);
  assert.match(refresh(s, ok1, PAT).error, /Only the DM/);
  assert.equal(json(s), was);
  // A creature whose block makes it larger than it is, with no room: refused. With room it grows, and a dead one's size is not asked about.
  const og = spawn(s, "ogre", { name: "Tight" });
  s.entities[og].size = "medium";
  const at = s.entities[og].pos;
  for (const n of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]]) apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: at.q + n[0], r: at.r + n[1] } }, DM);
  refused(s, og, /There isn't room for Tight to be large there|Someone is in the way of Tight growing/);
  assert.equal(s.entities[og].size, "medium");
  s.entities[og].dead = true; s.entities[og].hp = 0;
  ok(refresh(s, og));
  assert.equal(s.entities[og].size, "large", "a body fills no space: it is made again at its block's size");
});

test("a homebrew monster of the table's pack is made again from the pack as it is now; without the pack it is refused", () => {
  const mk = (ac) => {
    const m = { ...structuredClone(CONTENT.monsters["goblin-warrior"]), id: "hb-ember-folk-goblin", name: "Ember Goblin", source: "homebrew:ember-folk", checked: false, text: "A goblin of embers.", ac };
    const loaded = loadPack({ format: "hextable-pack", v: 1, pack: { id: "ember-folk", name: "ember-folk", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, monsters: [m] });
    assert.ok(loaded.ok, loaded.problems?.join("; "));
    return overlayOf([loaded.pack]);
  };
  const s = newGame(5);
  let id;
  using(mk(13), () => { id = spawn(s, "hb-ember-folk-goblin", { name: "Cinder" }); });
  assert.equal(s.entities[id].ac, 13);
  using(mk(17), () => {
    ok(apply(s, { type: "harm", actor: id, amount: 4, dtype: "fire" }, DM));
    ok(refresh(s, id));
  });
  assert.equal(s.entities[id].ac, 17, "the pack's number now");
  assert.equal(s.entities[id].name, "Cinder");
  assert.equal(s.entities[id].hp, 6, "the damage taken");
  refused(s, id, /homebrew pack is not loaded/);
});

test("a refreshed monster is told to no player: the event is the DM's alone, for a creature the party knows of or not", () => {
  const s = newGame(5), seen = spawn(s, "goblin-warrior"), unseen = spawn(s, "goblin-warrior", { hidden: true });
  for (const id of [seen, unseen]) {
    const r = ok(refresh(s, id));
    assert.deepEqual(viewEvents(r.events, s, PAT), [], `${id}: no event for a player`);
    assert.equal(viewEvents(r.events, s, DM).length, 1);
  }
});

test("one undo step; the history names it, and tells players nothing", () => {
  const s = newGame(5), id = spawn(s, "goblin-warrior", { hidden: true }), h = createHistory();
  s.entities[id].actions = s.entities[id].actions.filter((a) => a.id !== "shortbow");
  const start = json(s), before = mark(s);
  const r = ok(refresh(s, id));
  const label = describeStep({ type: "refresh", actor: id }, r.events, before, s);
  assert.equal(label.label, "Refreshed from sheet");
  assert.equal(label.shown, null, "players are told nothing of a refreshed monster");
  h.record(before, s, label);
  assert.notEqual(json(s), start);
  assert.equal(h.list().length, 1);
  assert.ok(h.undo(s));
  assert.equal(json(s), start, "back as it was, byte for byte");
  assert.ok(h.redo(s));
  assert.ok(s.entities[id].actions.some((a) => a.id === "shortbow"));
});

test("refreshing everyone (no actor) still means the party's characters: a monster is not touched by it", () => {
  const s = newGame(5), was = json(Object.fromEntries(Object.entries(s.entities).filter(([, e]) => e.kind === "npc")));
  s.entities.m1.ac = 3;
  const r = ok(apply(s, { type: "refresh" }, DM));
  assert.equal(s.entities.m1.ac, 3);
  assert.ok(!r.events.some((e) => e.id === "m1"));
  assert.notEqual(was, "");
});

test("a pet or mount the DM bonded is made again from its block and stays bonded", () => {
  const s = newGame(5);
  const pet = spawn(s, "wolf", { name: "Pet" });
  ok(apply(s, { type: "bond", actor: pet, to: "wizard", kind: "pet" }, DM));
  const e = s.entities[pet], bond = json(e.bond), side = e.side;
  e.hp = Math.max(1, e.hp - 3); e.ac += 5; const hp = e.hp;
  ok(refresh(s, pet));
  assert.equal(json(s.entities[pet].bond), bond, "its bond is as it was");
  assert.equal(s.entities[pet].side, side);
  assert.equal(s.entities[pet].hp, hp, "the damage it had taken stays");
  assert.equal(s.entities[pet].ac, MONSTERS.wolf.ac, "its Armor Class is the block's again");
});
