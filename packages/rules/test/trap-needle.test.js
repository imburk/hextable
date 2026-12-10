// Poisoned Needle (#1577, DEBT T307 (4)): a failed Sleight of Hand check to disarm it sets it off ("On a failed check, the creature triggers the trap"), and the Poisoned condition lasts 1 hour and ends then, by the clock.
// New vocabulary: `onFail: { to?, effects? }` on a `use` with a `check`, and `ends: { after }` on a condition step of a map object. Every test goes through apply(). docs/specs/maps-and-objects.md, "Build notes: the needle's failed
// disarm and its hour (#1577)".
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, PACKS } from "../src/content/index.js";
import { readEntry } from "../src/content/reader.js";
import { lintPack } from "../src/content/schema.js";
import { apply } from "../src/engine.js";
import * as H from "../src/hex.js";
import { firings, lintMap, newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const of = (res, type) => res.events.filter((e) => e.type === type);
const obj = (s, id) => s.map.objects.find((o) => o.id === id);

function lock(state = "found") {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 4).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(8);
  const n = { id: "n", def: "poisoned-needle", level: "ground", at: { q: 0, r: 0 }, state };
  ok(apply(s, { type: "loadMap", map: newMap({ id: "floor", name: "A floor", starts: [{ q: -2, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], objects: [n] }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -1, r: 0 } }, DM));
  [["wizard", 3, -3], ["cleric", 3, -2], ["rogue", 3, -1]].forEach(([id, q, r]) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM)));
  s.entities.fighter.hp = s.entities.fighter.maxHp = 400;
  return s;
}
const useOn = (s, verb = "disarm") => apply(s, { type: "use", actor: "fighter", object: "n", verb }, PAT);
const withDice = (s, act, want) => {
  for (let seed = 1; seed < 400; seed++) { const c = structuredClone(s); c.rng = seed; const r = act(c); if (r.ok && want(r, c)) return { s: c, r }; }
  throw new Error("no seed gave the wanted outcome");
};
const hasPoison = (s) => !!s.entities.fighter.cond?.poisoned;

test("a failed disarm sets the needle off: the save, the damage and the Poisoned condition; a successful one disarms it and nothing else happens", () => {
  const s0 = lock();
  const done = withDice(s0, (c) => useOn(c), (r, c) => obj(c, "n").state === "safe");
  assert.equal(of(done.r, "save").length + of(done.r, "damage").length, 0);
  assert.equal(hasPoison(done.s), false);
  const bad = withDice(s0, (c) => useOn(c), (r, c) => obj(c, "n").state === "sprung" && of(r, "save")[0].success === false);
  assert.equal(of(bad.r, "check").find((e) => e.skill === "sleight-of-hand").success, false);
  assert.deepEqual([of(bad.r, "save")[0].abil, of(bad.r, "save")[0].dc], ["con", 11]);
  assert.deepEqual([of(bad.r, "damage")[0].dtype, of(bad.r, "damage")[0].dice[0].sides], ["poison", 10]);
  assert.ok(hasPoison(bad.s), "Poisoned");
  const held = withDice(s0, (c) => useOn(c), (r, c) => obj(c, "n").state === "sprung" && of(r, "save")[0].success === true);
  const roll = of(held.r, "damage")[0];
  assert.equal(roll.amount, Math.floor(roll.dice[0].value / 2), "half damage on a save");
  assert.equal(hasPoison(held.s), false, "and none of the condition");
});

test("the hour: Poisoned is on just before an hour and gone just after, by the clock, with no `manual` step to end it", () => {
  const bad = withDice(lock(), (c) => useOn(c, "open-lock"), (r) => of(r, "save")[0].success === false);
  assert.doesNotMatch(of(bad.r, "manual").map((e) => e.text).join(" "), /the DM ends it/);
  assert.ok(hasPoison(bad.s));
  const fx = bad.s.effects.find((x) => x.parts.some((p) => p.target === "fighter" && p.cond === "poisoned"));
  assert.equal(fx.lasts, "1 hour");
  ok(apply(bad.s, { type: "advanceTime", minutes: 59 }, DM));
  assert.ok(hasPoison(bad.s), "still poisoned at 59 minutes");
  ok(apply(bad.s, { type: "advanceTime", minutes: 2 }, DM));
  assert.equal(hasPoison(bad.s), false, "gone after the hour");
  assert.ok(!bad.s.effects.some((x) => x.parts.some((p) => p.cond === "poisoned")), "and no effect is left over");
});

test("the linter holds `onFail` and a timed condition to what they mean", () => {
  assert.deepEqual(lintPack(PACKS[0]), []);
  const bad = (id, change) => { const o = structuredClone(CONTENT.objects[id]); change(o); return lintPack({ pack: PACKS[0].pack, objects: [o] }).join(" | "); };
  assert.match(bad("poisoned-needle", (o) => { o.use[1].onFail = { to: "sprung" }; }), /`onFail` is what happens when the use's `check` fails: the use has no `check`/);
  assert.match(bad("poisoned-needle", (o) => { o.use[0].onFail = {}; }), /`onFail` needs effects or a state/);
  assert.match(bad("poisoned-needle", (o) => { o.use[0].onFail.to = "nowhere"; }), /`onFail.to` must be one of its states/);
  assert.match(bad("poisoned-needle", (o) => { o.use[0].onFail.when = "never"; }), /onFail/);
  assert.match(bad("poisoned-needle", (o) => { o.use[0].onFail.effects[0].onFail[1].ends = { after: "soon" }; }), /timed duration/);
  // A timed end belongs to a spell of duration instant or a step of an object: a spell that lasts times its conditions out already.
  const spell = structuredClone(CONTENT.spells["hold-person"]); spell.effects = spell.effects.map((st) => (st.save ? { ...st, onFail: st.onFail.map((x) => (x.condition ? { ...x, ends: { after: "1 minute" } } : x)) } : st));
  assert.match(lintPack({ pack: PACKS[0].pack, spells: [spell] }).join(" | "), /`ends.after` is for a spell/);
});

test("the needle is `auto`: the lock's link sets it off, and the reader says what a failed disarm and the hour do", () => {
  assert.equal(CONTENT.objects["poisoned-needle"].tier, "auto");
  const r = readEntry("object", CONTENT.objects["poisoned-needle"]);
  assert.deepEqual(r.problems ?? [], []);
  const text = r.lines.join("\n");
  assert.match(text, /If the check fails, the time is spent/);
  assert.match(text, /ends after 1 hour/);
  assert.doesNotMatch(text, /If the check fails, nothing else happens/);
  assert.doesNotMatch(r.text, /no lock is linked to/);
  assert.match(text, /Tier: auto/, "and the reader gives it as auto");
});

// ---------- a lock that sets the needle off (#1585, DEBT T324 (1), T307 (4)) ----------
// A chest, locked, with the needle linked to it by `{ when: "closed", sets: "sprung", fires: true, uses: ["pick"] }`: opening the lock with a pick (Thieves' Tools) that works springs the needle on the creature that
// picked it; the proper key, Knock, a force, the DM's hand and a pick that fails do not. docs/specs/maps-and-objects.md, "Build notes: a lock that sets a needle off (#1585)".
const LINK = { object: "n", when: "closed", sets: "sprung", fires: true, uses: ["pick"] };
function chest({ needle = "found", links = [LINK], pick = 1, key = "Iron key" } = {}) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(8);
  const objects = [
    { id: "c", def: "chest", level: "ground", at: { q: 0, r: 0 }, state: "locked", key, dc: { pick, force: 1 }, links },
    { id: "n", def: "poisoned-needle", level: "ground", at: { q: 4, r: 0 }, state: needle },
  ];
  ok(apply(s, { type: "loadMap", map: newMap({ id: "floor", name: "A floor", starts: [{ q: -2, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -1, r: 0 } }, DM));
  [["wizard", 5, -5], ["cleric", 5, -4], ["rogue", 5, -3]].forEach(([id, q, r]) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM)));
  Object.assign(s.entities.fighter, { hp: 400, maxHp: 400 });
  s.entities.fighter.gear.push("Thieves' Tools", "Iron key");
  s.entities.wizard.spells.push("knock");
  Object.assign(s.entities.wizard, { slots: { 1: 4, 2: 3 }, slotsMax: { 1: 4, 2: 3 } });
  return s;
}
const on = (s, verb) => apply(s, { type: "use", actor: "fighter", object: "c", verb }, PAT);
const stung = (r) => of(r, "save").length > 0 && of(r, "triggered").some((e) => e.object === "n");
const asPoisoned = (s) => !!s.entities.fighter.cond?.poisoned;

test("a pick that opens a linked lock springs the needle on the creature that picked it: the lock opens, the table is told, the save, the damage and the hour are the needle's own", () => {
  for (const needle of ["hidden", "found"]) {
    const s = chest({ needle });
    const done = withDice(s, (c) => on(c, "pick"), (r, c) => of(r, "save")[0]?.success === false);
    assert.equal(obj(done.s, "c").state, "closed", "the lock opened");
    assert.equal(obj(done.s, "n").state, "sprung");
    const t = of(done.r, "triggered");
    assert.deepEqual(t.map((e) => [e.object, e.id]), [["n", "fighter"]], "the table is told the needle went off, for the fighter");
    assert.deepEqual([of(done.r, "save")[0].id, of(done.r, "save")[0].abil, of(done.r, "save")[0].dc], ["fighter", "con", 11]);
    assert.ok(of(done.r, "damage").length === 1 && of(done.r, "damage")[0].dtype === "poison");
    assert.ok(asPoisoned(done.s), "Poisoned on a failed save");
    const fx = done.s.effects.find((x) => x.parts.some((p) => p.target === "fighter" && p.cond === "poisoned"));
    assert.equal(fx.lasts, "1 hour", "and for the hour");
    const held = withDice(s, (c) => on(c, "pick"), (r) => of(r, "save")[0]?.success === true);
    assert.equal(obj(held.s, "n").state, "sprung");
    assert.equal(asPoisoned(held.s), false, "a save that holds: half damage and no condition");
    assert.equal(of(held.r, "damage")[0].amount, Math.floor(of(held.r, "damage")[0].dice[0].value / 2));
  }
});

test("a pick that fails opens nothing and the needle stays quiet; it can be tried again", () => {
  const s = chest({ pick: 40 });
  const r = ok(on(s, "pick"));
  assert.equal(obj(s, "c").state, "locked");
  assert.equal(obj(s, "n").state, "found");
  assert.equal(of(r, "save").length + of(r, "triggered").length, 0);
});

test("the proper key does not set the needle off, nor does Knock, a force, the DM's hand or a key use on the lock", () => {
  let s = chest();
  assert.equal(stung(ok(on(s, "unlock"))), false);
  assert.equal(obj(s, "c").state, "closed");
  assert.equal(obj(s, "n").state, "found", "the key opened it");
  s = chest();
  const k = ok(apply(s, { type: "cast", actor: "wizard", spell: "knock", slot: 2, object: "c" }, DM));
  assert.equal(obj(s, "c").state, "closed", "Knock opened the lock");
  assert.equal(of(k, "triggered").length + of(k, "save").length, 0);
  assert.equal(obj(s, "n").state, "found", "Knock sets nothing off");
  // Forced: "opens the lock with any object other than the proper key" is a lock opened by an object put in it. Forcing breaks the lid and puts nothing in the lock.
  s = chest();
  const f = ok(on(s, "force"));
  assert.equal(obj(s, "c").state, "broken");
  assert.equal(of(f, "triggered").length + of(f, "save").length, 0);
  assert.equal(obj(s, "n").state, "found");
  // The DM's hand.
  s = chest();
  const d = ok(apply(s, { type: "setObject", object: "c", state: "closed" }, DM));
  assert.equal(of(d, "triggered").length + of(d, "save").length, 0);
  assert.equal(obj(s, "n").state, "found");
  assert.equal(of(d, "manual").length, 0, "nothing was meant to go off: the DM is not told of a link that was never followed");
});

test("a needle already disarmed or sprung does nothing when its lock is picked", () => {
  for (const needle of ["safe", "sprung"]) {
    const s = chest({ needle });
    const r = ok(on(s, "pick"));
    assert.equal(obj(s, "c").state, "closed");
    assert.equal(obj(s, "n").state, needle);
    assert.equal(of(r, "save").length + of(r, "triggered").length, 0);
    assert.equal(asPoisoned(s), false);
  }
});

test("a lock with no link, or a link that only sets a state, does not set the needle off: the DM uses the needle's own use", () => {
  const s = chest({ links: [] });
  ok(on(s, "pick"));
  assert.equal(obj(s, "n").state, "found");
  const t = chest({ links: [{ object: "n", when: "closed", sets: "sprung", fires: true }] });
  const r = ok(on(t, "pick"));
  assert.equal(obj(t, "n").state, "found", "a link with no `uses` follows a step or a turn, not a use");
  assert.match(of(r, "manual").map((e) => e.text).join(" "), /linked to set Poisoned Needle off, but no creature set Chest off/);
});

test("a creature the party does not know of that picks the lock sets nothing off, and the DM alone is told", () => {
  const s = chest();
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -1, r: 1 }, name: "Lurker", hidden: true }, DM));
  const lurker = Object.values(s.entities).find((e) => e.name === "Lurker");
  lurker.gear = ["Thieves' Tools"];
  const r = ok(apply(s, { type: "use", actor: lurker.id, object: "c", verb: "pick" }, DM));
  assert.equal(obj(s, "c").state, "closed", "the hidden creature's pick worked (DC 1)");
  assert.equal(obj(s, "n").state, "found", "the needle was left alone");
  assert.equal(of(r, "save").length + of(r, "triggered").length, 0, "no save, no dice, nothing told");
  assert.match(of(r, "manual").map((e) => e.text).join(" "), /Lurker, which the party does not know of, worked Chest/);
});

test("the linter holds a lock's link to what it means: `uses` names a way of opening with a tool, that leads to the state the link follows, and fires", () => {
  const lint = (link, extra = {}) => lintMap(newMap({ id: "f", name: "F", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "G", z: 0, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 3).map((h) => [H.col(h), { t: "stone" }])) }], objects: [
    { id: "c", def: "chest", level: "ground", at: { q: 0, r: 0 }, state: "locked", key: "k", links: [{ ...LINK, ...link }] },
    { id: "n", def: "poisoned-needle", level: "ground", at: { q: 2, r: 0 }, state: "found", ...extra }] })).join(" | ");
  assert.equal(lint({}), "", "a pick on a chest, to its closed state, fires the needle");
  assert.match(lint({ uses: ["unlock"] }), /"unlock", which opens with the proper key/);
  assert.match(lint({ uses: ["force"] }), /"force", which uses no tool/);
  assert.match(lint({ uses: ["open"] }), /"open", which uses no tool/);
  assert.match(lint({ uses: ["jimmy"] }), /"jimmy", which its kind does not have/);
  assert.match(lint({ uses: [] }), /`uses` is not a list/);
  assert.match(lint({ uses: "pick" }), /`uses` is not a list/);
  assert.match(lint({ when: "open" }), /link naming a state that does not exist|which leads to "closed"/);
  assert.match(lint({ when: "broken", sets: "sprung" }), /follows "broken" naming the use "pick", which leads to "closed"/);
  assert.match(lint({ fires: undefined }), /`uses` that does not fire/);
  assert.match(lint({ sets: "found" }), /no trigger with steps that leads to "found"/, "the needle goes off only into `sprung`");
  assert.match(lint({ sets: "safe" }), /no trigger with steps that leads to "safe"/);
});

test("what a link can fire: the needle's `open-lock` (no check, key or cost), and not its `disarm`", () => {
  const needle = CONTENT.objects["poisoned-needle"];
  assert.deepEqual(firings(needle).map((t) => [t.from, t.to]), [[["hidden", "found"], "sprung"]]);
  const lintTo = (sets) => lintMap(newMap({ id: "f", name: "F", starts: [{ q: 0, r: 0 }], levels: [{ id: "ground", name: "G", z: 0, tiles: Object.fromEntries(H.range({ q: 0, r: 0 }, 3).map((h) => [H.col(h), { t: "stone" }])) }], objects: [
    { id: "c", def: "chest", level: "ground", at: { q: 0, r: 0 }, state: "locked", key: "k", links: [{ ...LINK, sets }] },
    { id: "n", def: "poisoned-needle", level: "ground", at: { q: 2, r: 0 }, state: "found" }] })).join(" | ");
  assert.equal(lintTo("sprung"), "");
  assert.match(lintTo("safe"), /no trigger with steps that leads to "safe"/, "the disarm rolls a check, so no link sets it off");
});
