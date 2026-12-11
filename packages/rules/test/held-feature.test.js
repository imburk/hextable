// #1628 (DEBT T363): `target.creature.held` on a feature's action (a homebrew subclass's), not only a creature's: aimed at a creature the actor holds it works; at one it does not hold it is refused in `heldRefusal`'s words.
// A Grappled condition with no holds listed (the DM put it on) is refused too, and the refusal says the DM applies it by hand; it is not accepted as a hold (it names no grappler).
// docs/specs/rules-expansion.md, "Build notes: the key of a sleep save is on the part, and a held target for a feature".
// The college is invented for this test ("College of the Iron Grip", a pack "iron-grip-folk"); no published subclass is used.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { makeEntity } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { loadPack, overlayOf, using } from "../src/content/registry.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "it was refused"); assert.match(r.error, re); return r; };

const P = "iron-grip-folk", hb = (n) => `hb-${P}-${n}`;
const GRIP = { action: { time: "bonus", target: { creature: { range: [5, 5], held: true } }, effects: [{ damage: "1d6", type: "bludgeoning" }] } };
const doc = (grants) => ({ format: "hextable-pack", v: 1, pack: { id: P, name: "Iron Grip Folk", version: 1, license: "CC0, by the author", attribution: "Written for a test." }, subclasses: [{
  id: hb("college-of-the-iron-grip"), name: "College of the Iron Grip", class: "bard", source: `homebrew:${P}`, checked: false, text: "Sworn to the grip.",
  features: [{ id: hb("iron-grip"), name: "Iron Grip", level: 3, tier: "auto", checked: false, text: "A crushing blow, at a creature the bard holds.", grants }] }] });
const load = (grants) => { const r = loadPack(doc(grants)); assert.ok(r.ok, (r.problems ?? []).join("; ")); return overlayOf([r.pack]); };
const ON = () => load(GRIP);

const sheet = { name: "Zaa", class: "bard", level: 5, subclass: hb("college-of-the-iron-grip"), abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 18 },
  skills: ["performance", "persuasion", "insight"], expertise: ["performance", "persuasion"], weapons: ["dagger"], spells: ["vicious-mockery"] };
const HOLD = (by) => ({ source: by, holds: [{ by, with: "grip", escape: 14, range: 10 }] });
// The hero in a field with Gob (1,0) and Bo (2,0, 10 feet off; Gob is between), each of 300 Hit Points.
function field() {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(sheet).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
  s.entities.hero.sheet = structuredClone(sheet);
  ok(apply(s, { type: "claim", entity: "hero", user: "pat", userName: "Pat" }, PAT));
  for (const [key, at, name] of [["gob", { q: 1, r: 0 }, "Gob"], ["bo", { q: 1, r: -1 }, "Bo"]]) {
    s[key] = ok(apply(s, { type: "spawn", monster: "goblin-warrior", at, name }, DM)).events[0].id;
    Object.assign(s.entities[s[key]], { hp: 300, maxHp: 300, ac: 1 });
  }
  return s;
}
const grip = (s, target, ctx = PAT) => apply(s, { type: "feature", actor: "hero", feature: hb("iron-grip"), target }, ctx);
const dealt = (r, id) => r.events.filter((x) => x.type === "damage" && x.target === id);

test("the pack lints: `held` is allowed on a feature's action", () => {
  assert.ok(ON());
});

test("a feature's action aimed at a creature the actor holds works", () => {
  using(ON(), () => {
    const s = field();
    s.entities[s.gob].cond.grappled = HOLD("hero");
    const r = ok(grip(s, s.gob));
    assert.ok(dealt(r, s.gob).length, "Gob took the blow");
    assert.ok(s.entities[s.gob].hp < 300);
  });
});

test("it is refused at a creature the actor does not hold, and nothing is changed", () => {
  using(ON(), () => {
    const s = field();
    s.entities[s.gob].cond.grappled = HOLD("hero");
    const before = JSON.stringify(s);
    no(grip(s, s.bo), /Bo is not Grappled by Zaa: Iron Grip works only on a creature Zaa holds\./);
    assert.equal(JSON.stringify(s), before, "a refused action changes nothing");
    s.entities[s.bo].cond.grappled = HOLD(s.gob);           // held by another creature
    no(grip(s, s.bo), /Bo is not Grappled by Zaa/);
    assert.equal(s.entities[s.bo].hp, 300);
  });
});

test("a Grappled condition with no holds listed is refused, and the refusal says the DM applies it by hand", () => {
  using(ON(), () => {
    const s = field();
    s.entities[s.bo].cond.grappled = { source: "dm" };       // put on by hand: who holds is not known
    const before = JSON.stringify(s);
    const r = no(grip(s, s.bo), /Bo is Grappled by a hold the engine does not keep.*The DM applies it by hand\./);
    assert.doesNotMatch(r.error, /not Grappled by Zaa/);
    assert.equal(JSON.stringify(s), before, "nothing is changed");
    no(grip(s, s.bo, DM), /The DM applies it by hand/);      // the DM is refused too: it is the DM's to apply, as a manual line
  });
});
