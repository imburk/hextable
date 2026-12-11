// The party's view counts the darkness and fog it may know of (#1656, DEBT T372; docs/specs/maps-and-objects.md, sight, "Build notes: the party's dark and fog from a creature it may know of").
// Under the sight rule `light` an effect's `terrain` (Darkness, a Fog Cloud's fog, Daylight) counts in what the party sees only where its caster is of the party or one the party is not kept from
// (not `hidden`, not `hiding`, not `melded`, not in a region not revealed), or where players are sent the effect (`zoneSent`). The engine's own judgements (`canSee`, `sees`) read every effect.
// The twins through the table server are packages/server/test/twin-party-dark.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { derive } from "../src/derive.js";
import { apply, makeEntity } from "../src/engine.js";
import { newGame } from "../src/scenario.js";
import { canSee, lightAt, lightSources } from "../src/sight.js";
import { partyLook, partyView, remember } from "../src/vision.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const wizard = { name: "Wyn", class: "wizard", level: 17, subclass: "evoker", abilities: { str: 10, dex: 14, con: 12, int: 18, wis: 12, cha: 10 }, skills: ["arcana"], spells: ["darkness", "fog-cloud"] };
const at = (q, r) => ({ q, r, z: 0 });

// A bright field, the party's wizard at (0,0), a foe at (6,0) and a pile at (6,2), under the light rule.
function table() {
  const s = newGame(5);
  for (const id of Object.keys(s.entities)) delete s.entities[id];
  for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
  s.map.levels[0].light = "bright";
  s.settings.autoEngage = false;
  s.settings.sight = "light";
  s.entities.wyn = makeEntity(derive(wizard).record, { id: "wyn", kind: "pc", side: "party", owner: "pat", ownerName: "Pat", pos: at(0, 0) });
  s.entities.wyn.sheet = structuredClone(wizard);
  Object.assign(s.entities.wyn, { slots: { 1: 4, 2: 4 }, slotsMax: { 1: 4, 2: 4 } });
  s.entities.foe = makeEntity(derive(wizard).record, { id: "foe", kind: "monster", side: "foe", name: "Seen", pos: at(6, 0) });
  s.map.objects.push({ id: "stash", def: "pile", level: s.map.levels[0].id, at: { q: 6, r: 2 }, state: "lying", contents: [{ id: "s1", item: "ring-of-protection" }] });
  return s;
}
// A creature of `side` at `pos` that casts `spell` at `hex` through the DM's hand.
function caster(s, id, side, pos, spell, slot, hex) {
  s.entities[id] = makeEntity(derive(wizard).record, { id, kind: side === "party" ? "pc" : "monster", side, name: id, pos });
  Object.assign(s.entities[id], { spells: [spell], slots: { [slot]: 1 }, slotsMax: { [slot]: 1 }, hp: 500, maxHp: 500 });
  ok(apply(s, { type: "cast", actor: id, spell, hex, slot }, DM));
  return s.effects.find((x) => x.spell === spell && x.source === id);
}
const seenFoe = (s) => partyView(s).creatures.has("foe");
const seenPile = (s) => partyView(s).objects.has("stash");

test("with no Darkness the party sees the foe and the pile", () => {
  const s = table();
  assert.ok(seenFoe(s) && seenPile(s));
});

test("the party's own Darkness over the pile and the foe hides them from the party", () => {
  const s = table();
  const fx = caster(s, "own", "party", at(1, 1), "darkness", 2, at(6, 1));
  assert.ok(fx.terrain.dark);
  assert.equal(partyLook(s), s, "nothing is left out: the effect is the party's");
  assert.ok(!seenFoe(s), "the foe in the Darkness is not seen");
  assert.ok(!seenPile(s), "the pile in it is not in view");
});

test("a Darkness of a creature the DM keeps hidden is not counted by the party's view, but is by the engine's own sight", () => {
  const s = table();
  const fx = caster(s, "lurk", "foe", at(5, 6), "darkness", 2, at(6, 1));
  s.entities.lurk.hidden = true;
  assert.ok(fx.terrain.dark);
  assert.ok(seenFoe(s), "the foe is seen as with no Darkness");
  assert.ok(seenPile(s), "and the pile");
  assert.ok(!partyLook(s).effects.find((x) => x.id === fx.id).terrain, "the look leaves its terrain out");
  assert.ok(s.effects.find((x) => x.id === fx.id).terrain, "and the state keeps it");
  assert.equal(lightAt(s, at(6, 1), lightSources(s, { party: true })), "bright", "the light the party's view is judged by");
  assert.equal(lightAt(s, at(6, 1)), "dark", "the engine's own light");
  assert.equal(canSee(s, s.entities.wyn, s.entities.foe), "no", "a party creature's attack is judged by the whole state");
});

test("whether the effect is counted follows the caster: shown, it counts at once (the cached view does not survive the change); hidden again, it does not; gone, it does not", () => {
  const s = table();
  caster(s, "lurk", "foe", at(5, 6), "darkness", 2, at(6, 1));
  s.entities.lurk.hidden = true;
  assert.ok(seenFoe(s));
  s.entities.lurk.hidden = false;
  assert.ok(!seenFoe(s), "a caster the DM does not hide, only out of the party's sight, is one the party may know of: its Darkness counts");
  assert.ok(!seenPile(s));
  s.entities.lurk.hidden = true;
  assert.ok(seenFoe(s) && seenPile(s));
  s.entities.lurk.hidden = false; s.entities.lurk.hiding = true;
  assert.ok(seenFoe(s), "a hiding caster is kept from the party");
  delete s.entities.lurk.hiding;
  assert.ok(!seenFoe(s));
  s.entities.lurk.melded = true;
  assert.ok(seenFoe(s), "a caster merged with stone is kept from the party");
  s.entities.lurk.melded = false;
  delete s.entities.lurk;
  assert.ok(seenFoe(s), "a caster no longer in the state is one the party is kept from");
});

test("a caster in a region the DM has not revealed is kept from the party; revealing it brings the Darkness in", () => {
  const s = table();
  s.map.regions.push({ id: "vault", name: "Vault", level: s.map.levels[0].id, hexes: ["5,6", "4,6", "5,7", "6,6", "4,7", "6,5"], revealed: false });
  caster(s, "lurk", "foe", at(5, 6), "darkness", 2, at(6, 1));
  s.map.regions[0].revealed = false;      // a creature that acts inside a place shows it (world.js `showPlace`): not here, in a state set by hand
  assert.ok(seenFoe(s), "the Darkness of a creature in an unexplored place is not counted");
  s.map.regions[0].revealed = true;
  assert.ok(!seenFoe(s), "explored, it is a creature the party may know of");
});

test("an effect players are sent counts whoever cast it: a hidden caster's Darkness with a zone over cells the party sees", () => {
  const s = table();
  const fx = caster(s, "lurk", "foe", at(5, 6), "darkness", 2, at(6, 1));
  s.entities.lurk.hidden = true;
  assert.ok(seenFoe(s), "without a zone it is not sent, so not counted");
  fx.zone = { area: { shape: "sphere", size: 15 }, on: [], steps: [], hexes: fx.terrain.hexes, origin: fx.terrain.origin };
  remember(s);      // the engine does this after every action: what the party has made out is what players may be sent
  assert.ok(partyLook(s).effects.find((x) => x.id === fx.id).terrain, "its terrain counts: players are sent its zone over what the party can see");
  assert.ok(!seenFoe(s), "so the foe in it is not seen");
});

test("the look is the state itself when no effect is left out, and a look is its own look", () => {
  const s = table();
  assert.equal(partyLook(s), s);
  caster(s, "lurk", "foe", at(5, 6), "darkness", 2, at(6, 1));
  s.entities.lurk.hidden = true;
  const l = partyLook(s);
  assert.notEqual(l, s);
  assert.equal(partyLook(l), l);
  assert.equal(l.map, s.map);
});
