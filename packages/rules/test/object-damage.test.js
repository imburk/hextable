// Map objects hit by area spells, part 1 (#1256): objects may carry Hit Points, and Shatter ("a nonmagical object that isn't being worn or carried also takes the damage") damages the ones in its sphere:
// the spell's damage total once, the same for each object, no save; at 0 Hit Points an object goes to the state its definition `breaks` into. What the engine cannot do it hands to the DM: an object with no
// Hit Points, or with none to break into. An object the party has not found is left alone; a worn, carried or magical object is skipped.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current } from "../src/engine.js";
import { CONTENT, SPELLS } from "../src/content/index.js";
import { lintEntry } from "../src/content/schema.js";
import { newGame } from "../src/scenario.js";
import { newMap, lintMap } from "../src/map.js";
import { gridOf } from "../src/grid.js";
import { playerView } from "../src/view.js";
import { OBJECT_FIELDS } from "../src/view-fields.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

function field() {
  const tiles = {};
  for (let q = -6; q <= 12; q++) for (let r = -6; r <= 6; r++) tiles[`${q},${r}`] = { t: "grass" };
  return newMap({ id: "field", name: "Field", starts: [{ q: 0, r: 0 }], levels: [{ id: "g", name: "G", z: 0, tiles }] });
}
const obj = (id, def, q, r, state, more = {}) => ({ id, def, level: "g", at: { q, r }, state, ...more });
function yard(objects = []) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
  ok(apply(s, { type: "loadMap", map: field() }, DM));
  s.settings.autoEngage = false;
  Object.assign(s.entities.wizard, { pos: { q: 0, r: 0, z: 0 }, slots: { 2: 3, 3: 3 }, slotsMax: { 2: 3, 3: 3 }, hp: 500, maxHp: 500 });
  const id = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 5 } }, DM)).events.find((e) => e.type === "spawned").id;
  Object.assign(s.entities[id], { hp: 5000, maxHp: 5000 });
  s.entities.wizard.spells.push("shatter", "fireball");
  s.map.objects.push(...objects);
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
  for (let i = 0; i < 30 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
  assert.equal(current(s), "wizard");
  return s;
}
const shatter = (s, q = 4, r = 0, slot = 2) => apply(s, { type: "cast", actor: "wizard", spell: "shatter", hex: { q, r }, slot }, DM);
const get = (s, id) => s.map.objects.find((o) => o.id === id);
const lines = (r) => r.events.filter((e) => e.type === "object");
const notes = (r) => r.events.filter((e) => e.type === "manual" && e.partial && /Shatter/.test(e.text));

test("the entry: Shatter carries the step, lints, and is assist (an object with no Hit Points is the DM's)", () => {
  const sp = SPELLS.shatter.def;
  assert.ok(sp.effects.some((st) => st.objects?.damage === true));
  assert.equal(sp.tier, "assist");
  assert.equal(sp.checked, true);
  assert.deepEqual(lintEntry("spells", { ...structuredClone(sp), id: "hb-t-shatter", name: "T shatter", source: "homebrew:t", checked: false }, { pack: "t" }), []);
  assert.ok(!/DM damages unworn/.test(sp.text), "the sentence the engine now covers is gone from the text");
});

test("the linter: { damage: true } is one op per step, and needs a damage step in the spell to take the total from", () => {
  const base = SPELLS.shatter.def;
  const lint = (x) => lintEntry("spells", { ...structuredClone(base), id: "hb-t-shat", name: "T shat", source: "homebrew:t", checked: false, ...x }, { pack: "t" });
  assert.deepEqual(lint({}), []);
  assert.ok(lint({ effects: [{ objects: { damage: true, ignite: true } }] }).some((m) => /objects/.test(m)), "one op per step");
  assert.ok(lint({ effects: [{ objects: { damage: false } }] }).some((m) => /objects/.test(m)));
  assert.ok(lint({ effects: [{ objects: { damage: true, push: 10 } }] }).some((m) => /objects/.test(m)));
  assert.ok(lint({ effects: [{ objects: { damage: true } }] }).some((m) => /objects/.test(m) && /damage/.test(m)), "no damage step: no total");
  assert.ok(lint({ duration: "1 minute", concentration: true }).some((m) => /an `objects` step is for/.test(m)));
});

test("object data: hp, maxHp, breaks, size, loose on a definition; hp, maxHp, held, magical, loose, size on a placed object", () => {
  const def = (x) => lintEntry("objects", { ...structuredClone(CONTENT.objects.chest), id: "hb-t-chest", name: "T chest", source: "homebrew:t", checked: false, ...x }, { pack: "t" });
  assert.deepEqual(def({ hp: 10, breaks: "broken", size: "small", loose: true }), []);
  assert.ok(def({ hp: 0 }).some((m) => /hp/.test(m)));
  assert.ok(def({ hp: 2.5 }).some((m) => /hp/.test(m)));
  assert.ok(def({ breaks: "smashed" }).some((m) => /breaks/.test(m)), "a state the definition has");
  assert.ok(def({ size: "huge-ish" }).some((m) => /size/.test(m)));
  assert.ok(def({ size: "tiny" }).length === 0 && def({ size: "gargantuan" }).length === 0);
  assert.ok(def({ loose: "yes" }).some((m) => /loose/.test(m)));
  const map = field();
  const bad = (more) => lintMap({ ...map, objects: [obj("c", "chest", 1, 1, "closed", more)] });
  assert.deepEqual(bad({ hp: 5, maxHp: 10, loose: true, held: false, magical: true, size: "small" }), []);
  assert.ok(bad({ hp: 11, maxHp: 10 }).some((m) => /Hit Points/.test(m)));
  assert.ok(bad({ hp: -1 }).some((m) => /hp/.test(m)));
  assert.ok(bad({ maxHp: 0 }).some((m) => /maxHp/.test(m)));
  assert.ok(bad({ held: 1 }).some((m) => /held/.test(m)));
  assert.ok(bad({ magical: "y" }).some((m) => /magical/.test(m)));
  assert.ok(bad({ loose: 0 }).some((m) => /loose/.test(m)));
  assert.ok(bad({ size: "big" }).some((m) => /size/.test(m)));
});

test("the Hextable definitions: the chest and the barrel or crate carry the SRD's resilient hp for their size, the loose ones are marked, the rest have none", () => {
  const o = CONTENT.objects;
  assert.equal(o.chest.hp, 10); assert.equal(o.chest.size, "small"); assert.equal(o.chest.breaks, "broken");
  assert.equal(o.crate.hp, 18); assert.equal(o.crate.size, "medium"); assert.equal(o.crate.breaks, "broken");
  for (const id of ["crate", "chest", "pile", "campfire", "brazier"]) assert.equal(o[id].loose, true, id);
  for (const id of ["door-wooden", "portcullis", "secret-door", "lever", "statue", "ladder", "winch", "brazier", "campfire", "pile"]) assert.equal(o[id].hp, undefined, `${id} has no hp (the SRD's table does not name it)`);
  for (const id of Object.keys(o)) if (!["crate", "chest", "pile", "campfire", "brazier"].includes(id)) assert.notEqual(o[id].loose, true, id);
});

test("Shatter damages the objects of its sphere: the same total for each, no save, the survivors told and the broken one put in its state", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing", { hp: 1000 }), obj("b", "chest", 5, 0, "closed", { hp: 1000 }), obj("weak", "chest", 4, 1, "closed", { hp: 1 }), obj("far", "crate", 9, 0, "standing", { hp: 1000 })]);
  const r = ok(shatter(s));
  const took = 1000 - get(s, "a").hp;
  assert.ok(took >= 3 && took <= 24, `3d8 is 3 to 24: ${took}`);
  assert.equal(get(s, "b").hp, 1000 - took, "the same total for each object");
  assert.equal(get(s, "a").maxHp, 1000);
  assert.equal(get(s, "far").hp, 1000, "beyond the sphere");
  assert.equal(get(s, "weak").hp, 0);
  assert.equal(get(s, "weak").state, "broken");
  assert.equal(get(s, "a").state, "standing");
  const by = (id) => lines(r).filter((e) => e.object === id);
  assert.deepEqual(by("a").map((e) => e.verb), ["damaged"]);
  assert.deepEqual(by("b").map((e) => e.verb), ["damaged"]);
  assert.deepEqual(by("weak").map((e) => [e.verb, e.state]), [["broke", "broken"]]);
  assert.deepEqual(by("far"), []);
  for (const e of lines(r)) assert.ok(!("hp" in e) && !("maxHp" in e) && !JSON.stringify(e).includes("1000"), "no number of hit points in an event");
});

test("a definition's hp is the default: the first blow sets the placed object's hp and maxHp from it", () => {
  const s = yard([obj("c", "chest", 4, 0, "closed"), obj("k", "crate", 4, 1, "standing")]);
  ok(shatter(s));
  const c = get(s, "c"), k = get(s, "k");
  assert.equal(c.maxHp, 10); assert.equal(k.maxHp, 18);
  assert.equal(c.hp, Math.max(0, 10 - (18 - k.hp)), "the same total");
  assert.equal(c.state, c.hp === 0 ? "broken" : "closed");
});

test("no hp, or none to break into, is the DM's: one partial note, nothing changed", () => {
  CONTENT.objects["test-stump"] = { id: "test-stump", name: "Stump", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "there", hp: 2, use: [], text: "t", states: { there: { name: "there", blocks: [] } } };
  try {
    const s = yard([obj("lv", "lever", 4, 0, "up"), obj("st", "test-stump", 4, 1, "there")]);
    const r = ok(shatter(s));
    assert.equal(get(s, "lv").hp, undefined);
    assert.equal(get(s, "lv").state, "up");
    assert.equal(get(s, "st").hp, 0, "it took the damage: 3d8 is at least 3");
    assert.equal(get(s, "st").state, "there");
    const n = notes(r);
    assert.equal(n.length, 2);
    assert.ok(n.every((e) => e.partial));
    assert.ok(n.some((e) => /Lever/.test(e.text) && /no Hit Points/.test(e.text)));
    assert.ok(n.some((e) => /Stump/.test(e.text) && /nothing to break into|breaks into nothing|no state to break/.test(e.text)));
  } finally { delete CONTENT.objects["test-stump"]; }
});

test("held and magical objects are skipped; so is one already in the state it breaks into", () => {
  const s = yard([obj("h", "chest", 4, 0, "closed", { hp: 50, held: true }), obj("m", "chest", 4, 1, "closed", { hp: 50, magical: true }), obj("done", "chest", 5, 0, "broken", { hp: 0 })]);
  const r = ok(shatter(s));
  assert.equal(get(s, "h").hp, 50);
  assert.equal(get(s, "m").hp, 50);
  assert.equal(get(s, "done").hp, 0);
  assert.equal(lines(r).length, 0);
});

test("an object the party has not found is left as it is, and only the DM is told", () => {
  CONTENT.objects["test-hidden-crate"] = { id: "test-hidden-crate", name: "Crate", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "hidden", find: { to: "there" }, hp: 1, breaks: "smashed", use: [], text: "t",
    states: { hidden: { name: "unnoticed", blocks: [], hidden: true }, there: { name: "there", blocks: [] }, smashed: { name: "smashed", blocks: [] } } };
  try {
    CONTENT.objects["test-hidden-vault"] = { ...CONTENT.objects["test-hidden-crate"], id: "test-hidden-vault", name: "Vault", hp: 1000 };      // too sturdy to break: only the guard on a hidden state keeps it whole
    const s = yard([obj("hc", "test-hidden-crate", 4, 0, "hidden"), obj("hv", "test-hidden-vault", 4, 1, "hidden")]);
    const r = ok(shatter(s));
    for (const id of ["hc", "hv"]) { assert.equal(get(s, id).state, "hidden", id); assert.equal(get(s, id).hp, undefined, id); }
    assert.equal(lines(r).length, 0);
    const n = notes(r);
    assert.equal(n.length, 1);
    assert.ok(n[0].partial && /Crate/.test(n[0].text) && /Vault/.test(n[0].text) && /not found/.test(n[0].text));
  } finally { delete CONTENT.objects["test-hidden-crate"]; delete CONTENT.objects["test-hidden-vault"]; }
});

test("a break that would shut a creature in or block a way is left whole to the DM", () => {
  CONTENT.objects["test-door-crate"] = { id: "test-door-crate", name: "Barrier", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "up", hp: 1, breaks: "rubble", use: [], text: "t",
    states: { up: { name: "up", blocks: [] }, rubble: { name: "rubble", blocks: ["move"] } } };
  try {
    const s = yard([obj("bar", "test-door-crate", 4, 0, "up")]);
    const r = ok(shatter(s));
    assert.equal(get(s, "bar").state, "up");
    assert.equal(get(s, "bar").hp, undefined, "nothing half done");
    assert.ok(notes(r).some((e) => /Barrier/.test(e.text) && e.partial));
  } finally { delete CONTENT.objects["test-door-crate"]; }
});

test("a wall shelters an object; a cast that reaches no object adds nothing", () => {
  const plain = ok(shatter(yard(), 4, 0));
  assert.equal(lines(plain).length + notes(plain).length, 0);
  const s = yard([obj("near", "crate", 5, 0, "standing", { hp: 1000 }), obj("sheltered", "crate", 7, 0, "standing", { hp: 1000 }), obj("beyond", "crate", 8, 0, "standing", { hp: 1000 })]);
  const c = gridOf(s.map).center({ q: 6, r: 0 });
  s.map.walls.push({ id: "w1", level: "g", kind: "wall", a: [c[0], c[1] - 40], b: [c[0], c[1] + 40] });
  assert.deepEqual(lintMap(s.map), []);
  ok(shatter(s, 5, 0));
  assert.ok(get(s, "near").hp < 1000);
  assert.equal(get(s, "sheltered").hp, 1000, "inside the sphere but behind the wall");
  assert.equal(get(s, "beyond").hp, 1000);
});

test("what players are sent: no hp, maxHp, loose, held, magical or size; the fields are classified", () => {
  const s = yard([obj("a", "crate", 4, 0, "standing", { hp: 777, maxHp: 888, loose: true, held: false, magical: false, size: "large" })]);
  const view = JSON.stringify(playerView(s));
  assert.ok(view.includes('"id":"a"'), "the object is sent");
  for (const k of ["hp", "maxHp", "loose", "held", "magical", "size"]) assert.equal(OBJECT_FIELDS[k], "withheld", k);
  assert.ok(!view.includes("777") && !view.includes("888") && !view.includes('"loose"') && !view.includes('"held"') && !view.includes('"magical"'));
  const sent = playerView(s).map.objects.find((o) => o.id === "a");
  for (const k of Object.keys(sent)) assert.notEqual(OBJECT_FIELDS[k] ?? "unlisted", "withheld", `${k} is sent`);
  for (const k of Object.keys(get(s, "a"))) assert.ok(Object.hasOwn(OBJECT_FIELDS, k), `${k} is classified`);
});
