// Cliff Keep traps, finding and spikes (#1540, DEBT T272 (1), (2)): what an object kind is found with, and an item a use spends.
//   - `find: { action, skill, feet, note }` in an object kind's data: the two pits and the Rolling Stone are found by a Study action (Intelligence (Investigation), DC 15, within 5 feet), the statue's plate and the darts'
//     plate by a Search (Wisdom (Perception), DC 15). The Study action is `{ type: 'search', mode: 'study' }`: the name `study` is the teleportation circle's one-minute study (engine/travel.js).
//   - What only a Study finds is not found by a Search, nor by a passive score in passing; what a Search finds is not found by a Study.
//   - `find.note`: the DM alone is told what the SRD leaves to the DM when the plate of the statue or the darts is found (the glyph, the dart holes).
//   - `use.cost: { item, bundle? }`: the Iron Spike a wedge needs and spends, read out of the gear's names ("Iron Spikes (10)" is ten), asked before anything changes.
// The twin (what players are sent when a Study meets a hidden thing) is packages/server/test/twin-study.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, PACKS } from "../src/content/index.js";
import { readEntry } from "../src/content/reader.js";
import { lintPack } from "../src/content/schema.js";
import { apply, current } from "../src/engine.js";
import { usesFor } from "../src/engine/features.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";
import { viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const obj = (s, id) => s.map.objects.find((o) => o.id === id);
const thing = (id, def, q, r, more = {}) => ({ id, def, level: "ground", at: { q, r }, state: CONTENT.objects[def].initial, ...more });
const of = (res, type) => res.events.filter((e) => e.type === type);

// An open stone floor with the given objects on it. Pat's fighter stands at -2,0 (the rest of the party is out of the way).
function floor(objects = []) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { type: "stone", t: "stone" }]));
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "floor", name: "A floor", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], objects }) }, DM));
  apply(s, { type: "setting", key: "autoEngage", value: false }, DM);
  apply(s, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" }, PAT);
  ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 0 } }, DM));
  [["wizard", 5, -5], ["cleric", 5, -4], ["rogue", 5, -3]].forEach(([id, q, r]) => ok(apply(s, { type: "place", actor: id, to: { q, r } }, DM)));
  for (const e of Object.values(s.entities)) if (e.side === "party") e.hp = e.maxHp = 400;
  return s;
}
const study = (s, actor = "fighter", by = PAT) => apply(s, { type: "search", mode: "study", actor }, by);
const search = (s, actor = "fighter", by = PAT) => apply(s, { type: "search", actor }, by);
// A DC of 1 is always met, one of 40 never: the roll is not what these tests are about.
const EASY = { dc: { find: 1 } }, HARD = { dc: { find: 40 } };
const PIT = (more = {}) => thing("pit", "hidden-pit", -1, 0, more);

test("the pack lints, and the linter holds the new keys to what they mean", () => {
  assert.deepEqual(lintPack(PACKS[0]), []);
  const bad = (id, change) => { const o = structuredClone(CONTENT.objects[id]); change(o); return lintPack({ pack: PACKS[0].pack, objects: [o] }).join(" | "); };
  assert.match(bad("hidden-pit", (o) => { o.find.action = "wander"; }), /`find.action` is one of search, study/);
  assert.match(bad("hidden-pit", (o) => { o.find.skill = "perception"; }), /`find.skill` for a study is investigation/);
  assert.match(bad("poisoned-darts", (o) => { o.find.skill = "investigation"; }), /`find.skill` for a search is perception/);
  assert.match(bad("hidden-pit", (o) => { o.find.feet = 12; }), /`find.feet` is how close the finder must be/);
  assert.match(bad("hidden-pit", (o) => { o.find.feet = 35; }), /`find.feet`/);
  assert.match(bad("hidden-pit", (o) => { o.find.note = ""; }), /`find.note` is text/);
  assert.match(bad("hidden-pit", (o) => { o.use[0].cost = { item: "Iron Spikes (10)" }; }), /`cost.item` is the name of an item/);
  assert.match(bad("hidden-pit", (o) => { o.use[0].cost = { item: "Iron Spike", bundle: 1 }; }), /`cost.bundle` is a whole number from 2 to 100/);
  assert.match(bad("hidden-pit", (o) => { o.use[0].cost = "Iron Spike"; }), /`cost` is \{ item, bundle\? \}/);
  assert.match(bad("lever", (o) => { o.find = { to: "up" }; }), /only for something with a hidden state/);
  // A kind that says nothing of how it is found is a Search, as every kind was.
  assert.deepEqual(lintPack({ pack: PACKS[0].pack, objects: [CONTENT.objects["secret-door"]] }), []);
});

test("the SRD's traps say what they are found with", () => {
  const by = (id) => { const f = CONTENT.objects[id].find; return [f.action, f.skill, f.feet, CONTENT.objects[id].dc.find]; };
  assert.deepEqual(by("hidden-pit"), ["study", "investigation", 5, 15]);
  assert.deepEqual(by("spiked-pit"), ["study", "investigation", 5, 15]);
  assert.deepEqual(by("rolling-stone"), ["study", "investigation", 5, 15]);
  assert.deepEqual(by("fire-casting-statue"), ["search", "perception", undefined, 15]);
  assert.deepEqual(by("poisoned-darts"), ["search", "perception", undefined, 15]);
  for (const id of ["hidden-pit", "spiked-pit", "fire-casting-statue", "poisoned-darts", "rolling-stone"]) assert.deepEqual(CONTENT.objects[id].use[0].cost, { item: "Iron Spike", bundle: 10 }, `${id}: the wedge spends a spike`);
  for (const id of ["hidden-pit", "spiked-pit", "fire-casting-statue", "poisoned-darts", "rolling-stone"]) assert.notEqual(CONTENT.objects[id].tier, "auto", "no trap is raised to auto: the DM keeps something of each");
});

test("a Study rolls Intelligence (Investigation) against a pit within 5 feet, and finds it when the roll meets the DC", () => {
  const s = floor([PIT(EASY)]);
  const before = structuredClone(s.rng);
  const r = ok(study(s));
  const c = of(r, "check")[0];
  assert.deepEqual([c.type, c.id, c.ability, c.skill, c.search, c.study, c.found], ["check", "fighter", "int", "investigation", true, true, 1]);
  assert.notDeepEqual(s.rng, before, "a d20 was rolled");
  assert.equal(c.dice.length, 1);
  assert.equal(obj(s, "pit").state, "found");
  assert.deepEqual(of(r, "object").map((e) => [e.object, e.state]), [["pit", "found"]]);
  // The roll is the fighter's Intelligence (Investigation): its bonus is what the sheet gives.
  assert.equal(c.total, c.roll + c.bonus);
  const hard = floor([PIT(HARD)]);
  const miss = ok(study(hard));
  assert.equal(of(miss, "check")[0].found, 0);
  assert.equal(obj(hard, "pit").state, "hidden", "a roll that fails finds nothing");
  assert.equal(of(miss, "object").length, 0);
});

test("the pit's DC is DC 15 as the SRD says: a roll that is 14 or less misses it, 15 or more finds it", () => {
  const s = floor([PIT()]);
  assert.equal(CONTENT.objects["hidden-pit"].dc.find, 15);
  let low = null, high = null;
  for (let seed = 1; seed < 300 && !(low && high); seed++) {
    const c = structuredClone(s); c.rng = seed;
    const r = ok(study(c)), ch = of(r, "check")[0];
    const found = obj(c, "pit").state === "found";
    assert.equal(found, ch.total >= 15, `seed ${seed}: total ${ch.total}`);
    if (found) high = ch.total; else low = ch.total;
  }
  assert.ok(low !== null && high !== null, "both outcomes were met");
});

test("a Study reaches 5 feet: a pit two hexes away is not found, however high the roll", () => {
  const s = floor([thing("far", "hidden-pit", 0, 0, EASY), thing("near", "hidden-pit", -2, 1, EASY)]);
  const r = ok(study(s));
  assert.equal(of(r, "check")[0].found, 1);
  assert.equal(obj(s, "far").state, "hidden");
  assert.equal(obj(s, "near").state, "found");
});

test("a Search does not find what only a Study finds, and a Study does not find what only a Search finds", () => {
  const s = floor([PIT(EASY), thing("darts", "poisoned-darts", -1, 1, EASY), thing("stone", "rolling-stone", -3, 0, EASY)]);
  const a = ok(search(structuredClone(s))), c = structuredClone(s);
  ok(search(c));
  assert.equal(obj(c, "pit").state, "hidden");
  assert.equal(obj(c, "stone").state, "hidden");
  assert.equal(obj(c, "darts").state, "found", "the plate of the darts is a Search's");
  assert.equal(of(a, "check")[0].found, 1);
  const d = structuredClone(s);
  const r = ok(study(d));
  assert.equal(obj(d, "darts").state, "hidden", "a Study leaves the darts' plate");
  assert.equal(obj(d, "pit").state, "found");
  assert.equal(obj(d, "stone").state, "found");
  assert.equal(of(r, "check")[0].found, 2);
  assert.equal(of(r, "check")[0].skill, "investigation");
});

test("a Search still reaches 15 feet and rolls Wisdom (Perception), as before", () => {
  const s = floor([thing("darts", "poisoned-darts", 1, 0, EASY)]);      // 3 hexes: 15 feet
  const r = ok(search(s)), c = of(r, "check")[0];
  assert.deepEqual([c.ability, c.skill, c.search, c.study, c.found], ["wis", "perception", true, undefined, 1]);
  assert.equal(obj(s, "darts").state, "found");
});

test("passive scores find what a Search finds and never what only a Study finds", () => {
  for (const rule of ["traps", "all"]) {
    const s = floor([PIT(EASY), thing("darts", "poisoned-darts", -3, 1, EASY), thing("secret", "falling-net", -3, 0, EASY)]);
    ok(apply(s, { type: "setting", key: "passiveFind", value: rule }, DM));
    ok(apply(s, { type: "place", actor: "fighter", to: { q: -2, r: 1 } }, DM));
    const r = ok(apply(s, { type: "move", actor: "fighter", to: { q: -2, r: 0 } }, PAT));
    assert.equal(obj(s, "pit").state, "hidden", `${rule}: the pit beside it is not noticed in passing`);
    assert.ok(of(r, "noticed").some((e) => e.object === "darts"), `${rule}: the plate of the darts is`);
    if (rule === "all") assert.ok(of(r, "noticed").some((e) => e.object === "secret"), "all: and a falling net too");
  }
});

test("finding the darts' plate tells the DM alone what the SRD leaves to them (the statue's plate leaves nothing since #1665: its glyph is a second find), and so does a second find", () => {
  const s = floor([thing("statue", "fire-casting-statue", -1, 0, EASY), thing("darts", "poisoned-darts", -1, 1, EASY), PIT({ ...EASY, id: "pit", at: { q: -2, r: 1 } })]);
  const r = ok(search(s));
  const notes = r.events.filter((e) => e.type === "manual");
  assert.equal(notes.length, 1, "the statue's plate has nothing left to the DM; the darts' path does");
  assert.ok(notes.every((e) => e.partial === true && e.actor === null), "partial: for the DM");
  assert.ok(notes.some((e) => /path/.test(e.text) && e.name === "Poisoned Darts"));
  const seen = viewEvents(r.events, s, { role: "player", userId: "pat" });
  assert.ok(!seen.some((e) => e.type === "manual"), "the players are sent neither");
  // The second find (the glyph, the holes) tells the DM alone what the engine leaves to them there: the tool and the plugs.
  let second = null;
  for (let seed = 1; seed < 300 && !second; seed++) { const c = structuredClone(s); c.rng = seed; const x = search(c); if (x.ok && of(x, "check")[0].found === 2) { second = x; s.rng = seed; } }
  assert.ok(second, "a seed that finds both");
  ok(search(s));
  const more = second.events.filter((e) => e.type === "manual");
  assert.ok(more.every((e) => e.partial === true && e.actor === null), "partial: for the DM");
  assert.ok(more.some((e) => /sharp tool/.test(e.text) && e.name === "Fire-Casting Statue") && more.some((e) => /nothing to plug/.test(e.text) && e.name === "Poisoned Darts"));
  assert.ok(!viewEvents(second.events, s, { role: "player", userId: "pat" }).some((e) => e.type === "manual"), "the players are sent neither");
  // A pit has nothing left to the DM when it is found.
  const p = ok(study(s));
  assert.equal(p.events.filter((e) => e.type === "manual").length, 0);
  // Found in passing, the plate tells the DM as well.
  const n = floor([thing("darts", "poisoned-darts", -3, 1, EASY)]);
  ok(apply(n, { type: "setting", key: "passiveFind", value: "traps" }, DM));
  ok(apply(n, { type: "place", actor: "fighter", to: { q: -2, r: 1 } }, DM));
  const walked = ok(apply(n, { type: "move", actor: "fighter", to: { q: -2, r: 0 } }, PAT));
  assert.ok(of(walked, "noticed").length === 1 && walked.events.some((e) => e.type === "manual" && /path/.test(e.text)));
});

test("a Study in a fight costs the action, on the creature's own turn; a mode that is not search or study is refused and changes nothing", () => {
  const s = floor([PIT(EASY)]);
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -4, r: 4 }, name: "Goblin" }, DM));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 12 }, DM));
  const order = s.encounter.order.map((x) => x.id);
  const other = order.find((id) => id !== "fighter" && s.entities[id].side === "party") ?? order.find((id) => id !== "fighter");
  s.encounter.turn = order.indexOf("fighter");
  const snap = structuredClone(s);
  const bad = apply(s, { type: "search", mode: "wander", actor: "fighter" }, PAT);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /mode of "search" or "study"/);
  assert.deepEqual(s, snap, "a refused action changes nothing");
  ok(apply(s, { type: "place", actor: "wizard", to: { q: -1, r: 1 } }, DM));
  if (current(s) !== "wizard") { const away = apply(s, { type: "search", mode: "study", actor: "wizard" }, DM); assert.ok(!away.ok, "not its turn"); assert.match(away.error, /isn't .*turn/); }
  assert.ok(other);
  const before = s.encounter.budget.action;
  ok(study(s));
  assert.equal(s.encounter.budget.action, before - 1);
  assert.equal(obj(s, "pit").state, "found");
  const twice = study(s);
  assert.equal(twice.ok, false, "the action is spent");
});

test("a creature the party does not know of that studies rolls nothing and finds nothing; the DM alone is told", () => {
  const s = floor([PIT(EASY)]);
  ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 3 }, name: "Lurker", hidden: true }, DM));
  const id = Object.keys(s.entities).find((k) => s.entities[k].name === "Lurker");
  s.entities[id].pos = { q: -1, r: 1, z: 0 };
  const rng = structuredClone(s.rng);
  const r = ok(study(s, id, DM));
  assert.equal(of(r, "check").length, 0, "no check is rolled");
  assert.deepEqual(s.rng, rng, "no die is drawn");
  assert.equal(obj(s, "pit").state, "hidden", "the pit is not found");
  assert.equal(of(r, "object").length, 0);
  const m = r.events.filter((e) => e.type === "manual");
  assert.equal(m.length, 1);
  assert.ok(m[0].partial && /Hidden Pit \(DC 1\)/.test(m[0].text) && /rolls nothing/.test(m[0].text));
  assert.deepEqual(viewEvents(r.events, s, { role: "player", userId: "pat" }), [], "players are sent nothing");
  // A creature the party knows of studies as anyone does.
  const known = floor([PIT(EASY)]);
  ok(apply(known, { type: "spawn", monster: "goblin-warrior", at: { q: 3, r: 3 }, name: "Seen" }, DM));
  const kid = Object.keys(known.entities).find((k) => known.entities[k].name === "Seen");
  known.entities[kid].pos = { q: -1, r: 1, z: 0 };
  const kr = ok(study(known, kid, DM));
  assert.equal(of(kr, "check")[0].skill, "investigation");
  assert.equal(obj(known, "pit").state, "found");
});

test("a Study finds nothing in a place the party has not been shown", () => {
  const s = floor([PIT(EASY)]);
  s.map.regions.push({ id: "vault", name: "Vault", level: "ground", hexes: ["-1,0", "-1,1"], revealed: false });
  const rng = structuredClone(s.rng);
  const r = ok(study(s));
  assert.equal(of(r, "check")[0].found, 0);
  assert.equal(obj(s, "pit").state, "hidden");
  assert.notDeepEqual(s.rng, rng, "the roll is made all the same: it does not say that nothing is there");
});

// ---------- the Iron Spike ----------
const wedge = (s, by = PAT) => apply(s, { type: "use", actor: "fighter", object: "pit", verb: "wedge" }, by);
const gearOf = (s) => s.entities.fighter.gear;

test("the wedge needs an Iron Spike in the gear, and a creature with none is refused with a plain reason, before anything changes", () => {
  const s = floor([PIT({ state: "found" })]);
  gearOf(s).length = 0; gearOf(s).push("Rope");
  const snap = structuredClone(s);
  const r = wedge(s);
  assert.equal(r.ok, false);
  assert.equal(r.error, "Fighter has no Iron Spike: wedge an iron spike under the lid needs one.".replace("Fighter", s.entities.fighter.name));
  assert.deepEqual(s, snap, "nothing changed");
  const offer = usesFor(s, s.entities.fighter).find((u) => u.verb === "wedge");
  assert.equal(offer.why, `${s.entities.fighter.name} has no Iron Spike.`);
  assert.equal(obj(s, "pit").state, "found");
});

test("a wedge spends one spike: a bare spike is used up, a bundle counts down, and a gear event says so", () => {
  const cases = [
    [["Rope", "Iron Spike"], ["Rope"]],
    [["Iron Spikes (10)"], ["Iron Spikes (9)"]],
    [["Rope", "Iron Spikes (2)"], ["Rope", "Iron Spikes (1)"]],
    [["Iron Spikes (1)", "Torch"], ["Torch"]],
    [["Iron Spikes"], ["Iron Spikes (9)"]],
    [["10 Iron Spikes"], ["9 Iron Spikes"]],
    [["iron spikes x3"], ["iron spikes x2"]],
    [["Iron Spikes (0)", "Iron Spike"], ["Iron Spikes (0)"]],
  ];
  for (const [have, left] of cases) {
    const s = floor([PIT({ state: "found" })]);
    gearOf(s).length = 0; gearOf(s).push(...have);
    const r = ok(wedge(s));
    assert.deepEqual(gearOf(s), left, `${have.join(", ")}`);
    assert.equal(obj(s, "pit").state, "safe");
    const g = of(r, "gear");
    assert.deepEqual(g.map((e) => [e.id, e.item, e.taken, e.why]), [["fighter", "Iron Spike", true, "used"]]);
    assert.ok(r.events.findIndex((e) => e.type === "gear") < r.events.findIndex((e) => e.type === "object"), "the spike is told first");
  }
  // A count of nought is no spike; a name of another kind is not one either.
  for (const have of [["Iron Spikes (0)"], ["Spike Growth scroll"], ["Spikes"], []]) {
    const s = floor([PIT({ state: "found" })]);
    gearOf(s).length = 0; gearOf(s).push(...have);
    assert.equal(wedge(s).ok, false, have.join(", "));
    assert.equal(obj(s, "pit").state, "found");
  }
});

test("ten wedges use up a bundle of ten, the eleventh is refused; the DM's own change of state needs no spike", () => {
  const s = floor(Array.from({ length: 11 }, (_, i) => thing(`p${i}`, "hidden-pit", -1, 0, { state: "found", at: { q: -1 - (i % 2), r: i % 3 === 2 ? 1 : 0 } })).map((o, i) => ({ ...o, at: { q: -1, r: 0 }, id: `p${i}` })));
  gearOf(s).length = 0; gearOf(s).push("Iron Spikes (10)");
  for (let i = 0; i < 10; i++) ok(apply(s, { type: "use", actor: "fighter", object: `p${i}`, verb: "wedge" }, PAT));
  assert.deepEqual(gearOf(s), []);
  const last = apply(s, { type: "use", actor: "fighter", object: "p10", verb: "wedge" }, PAT);
  assert.equal(last.ok, false);
  assert.match(last.error, /has no Iron Spike/);
  // "Or a similar object" is the DM's: the DM sets the pit's state with its own tool, or gives a spike.
  const dm = ok(apply(s, { type: "setObject", object: "p10", state: "safe" }, DM));
  assert.equal(obj(s, "p10").state, "safe");
  assert.ok(dm.ok);
  ok(apply(s, { type: "give", actor: "fighter", item: "Iron Spike" }, DM));
  assert.deepEqual(gearOf(s), ["Iron Spike"]);
});

test("a use whose check fails keeps the item it would have spent (nothing in the pack has both yet)", () => {
  // The pack has no use with a check and a cost, so one is made here: a lock to pick that costs a wire.
  const def = { ...structuredClone(CONTENT.objects["trapdoor"]), id: "hb-wire-door", states: { closed: { name: "closed", blocks: [] }, open: { name: "open", blocks: [] } }, initial: "closed",
    use: [{ id: "tie", name: "Tie it open", from: ["closed"], to: "open", time: "action", check: { ability: "dex", skill: "sleight-of-hand", dc: 40 }, cost: { item: "Wire", bundle: 5 } }] };
  CONTENT.objects[def.id] = def;
  try {
    const s = floor([thing("w", def.id, -1, 0)]);
    gearOf(s).length = 0; gearOf(s).push("Wire");
    const r = ok(apply(s, { type: "use", actor: "fighter", object: "w", verb: "tie" }, PAT));
    assert.equal(of(r, "gear").length, 0);
    assert.deepEqual(gearOf(s), ["Wire"], "a failed check keeps the wire");
    assert.equal(obj(s, "w").state, "closed");
  } finally { delete CONTENT.objects[def.id]; }
});

test("the reader says what a Study finds, what a Search finds and what a wedge spends", () => {
  const pit = readEntry("objects", CONTENT.objects["hidden-pit"]);
  const text = JSON.stringify(pit);
  assert.match(text, /the Study action \(an Intelligence \(Investigation\) check against the find DC, from within 5 feet/);
  assert.match(text, /the Search action does not find it, and neither does a creature's passive score in passing/);
  assert.match(text, /Iron Spike/);
  assert.match(text, /bare plural name/);
  const statue = JSON.stringify(readEntry("objects", CONTENT.objects["fire-casting-statue"]));
  assert.match(statue, /the Search action \(a Perception check against the find DC, from within 15 feet/);
  assert.match(statue, /the DM alone is told/);
});
