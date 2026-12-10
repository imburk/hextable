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
import { newMap } from "../src/map.js";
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

test("the needle stays `assist` (its lock trigger is the DM's), and the reader says what a failed disarm and the hour do", () => {
  assert.equal(CONTENT.objects["poisoned-needle"].tier, "assist");
  const r = readEntry("object", CONTENT.objects["poisoned-needle"]);
  assert.deepEqual(r.problems ?? [], []);
  const text = r.lines.join("\n");
  assert.match(text, /If the check fails, the time is spent/);
  assert.match(text, /ends after 1 hour/);
  assert.doesNotMatch(text, /If the check fails, nothing else happens/);
  assert.match(r.text, /no lock is linked to/, "the entry says the lock trigger is the DM's");
  assert.match(text, /Tier: assist/, "and the reader gives it as assist");
});
