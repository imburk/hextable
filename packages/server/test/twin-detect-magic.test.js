// Detect Magic run by the engine (#1568; docs/specs/rules-expansion.md, "Build notes: Detect Magic run by the engine"), as the table server sends it. The caster's
// player is told whether it senses magic (at the cast, at each Magic action, at the start of its turns in a fight) and the auras it sees, worked out only from
// what the party may know of (the lead's ruling on #1568, DEBT T320): a creature the party does not know of, with or without a magic item, alive or dead, in
// range of the spell changes nothing any player is sent. The DM alone is told of its magic.
import assert from "node:assert/strict";
import { test } from "node:test";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const current = (s) => (s.encounter ? s.encounter.order[s.encounter.turn]?.id ?? null : null);
const toWizard = (w) => { for (let i = 0; i < 12 && current(w.state) !== "wizard"; i++) w.act("dm", { type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), "wizard"); };

const SCRIPTOF = ({ bruteRing = true } = {}) => ({
  players: ["Pat", "Sam"],
  setup(w) {
    const s = w.state;
    for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    w.must({ type: "setting", key: "autoEngage", value: false });
    for (const [id, q, r] of [["fighter", -8, 4], ["rogue", -8, 5], ["cleric", -8, 6], ["wizard", 0, 0]]) w.must({ type: "place", actor: id, to: { q, r } });
    Object.assign(s.entities.wizard, { owner: w.ids.Pat, ownerName: "Pat", slots: { 1: 4 }, slotsMax: { 1: 4 } });
    Object.assign(s.entities.fighter, { owner: w.ids.Sam, ownerName: "Sam" });
    s.entities.wizard.spells.push("detect-magic");
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 2, r: 0 }, name: "Brute" });         // a foe the party sees, with a magic ring
    if (bruteRing) byName(w, "Brute").sheet = { items: [{ id: "b1", item: "ring-of-protection" }] };
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 0 }, name: "Ghost", hidden: true });   // 25 feet away, outside the fight's 3 hexes
    w.putIn();
  },
  steps: [
    { by: "Pat", act: { type: "cast", actor: "wizard", spell: "detect-magic", slot: 1 } },
    { by: "Pat", act: { type: "search", actor: "wizard", mode: "aura" } },
    { by: "dm", act: { type: "startEncounter", center: { q: 0, r: 0 }, radius: 3 } },
    (w) => toWizard(w),
    { by: "Pat", act: { type: "search", actor: "wizard", mode: "aura" } },
    { by: "Pat", act: { type: "say", as: "wizard", text: "Anything?" } },
  ],
});
const SCRIPT = SCRIPTOF();
const ring = (w) => { byName(w, "Ghost").sheet = { items: [{ id: "g1", item: "ring-of-protection" }] }; };
const told = (world, who) => JSON.stringify(world.raw[who]);

test("detect magic: a creature the party does not know of with a magic ring in range changes nothing any player is sent, the caster's player included; the DM is told", () => {
  const { plain, hidden } = twin(SCRIPT, { hide: ring, plain: () => {} });
  assert.equal(byName(hidden.w, "Ghost").sheet.items[0].item, "ring-of-protection", "the hidden creature carries its ring");
  assert.match(told(hidden, "dm"), /magic the party does not know of[^"]*Ghost: Ring of Protection/, "the DM is told of the hidden creature's magic");
  assert.ok(!/Ghost: Ring of Protection/.test(told(plain, "dm")), "and not in the world without the ring");
  for (const who of ["Pat", "Sam"]) assert.ok(!told(hidden, who).includes("Ghost"));
  const pat = told(hidden, "Pat");
  assert.match(pat, /you sense magic within 30 feet/, "the caster's player is told the presence (the Brute's ring)");
  assert.match(pat, /faint aura around: [^"]*Brute/, "and the aura on the foe it sees");
  assert.ok((pat.match(/you sense magic within 30 feet/g) ?? []).length >= 4, "at the cast, at each Magic action and at the start of its turn");
  assert.ok(!/you sense magic|finds no magic it can tell|faint aura around/.test(told(hidden, "Sam")), "another player is sent nothing of it");
});

test("detect magic: a creature the party does not know of without magic, or dead with its ring, is sent the same as none there", () => {
  const gone = (w) => { delete w.state.entities[byName(w, "Ghost").id]; };
  twin(SCRIPT, { hide: () => {}, plain: gone });                                    // there and without magic, against gone
  const dead = (w) => { ring(w); Object.assign(byName(w, "Ghost"), { dead: true, hp: 0 }); };
  const { hidden } = twin(SCRIPT, { hide: dead, plain: () => {} });                // dead with its ring, against alive without
  assert.ok(byName(hidden.w, "Ghost").dead);
});

test("detect magic: with no magic the party may know of in range, the caster's player is told the engine finds none it can tell, with or without the hidden ring", () => {
  const { plain, hidden } = twin(SCRIPTOF({ bruteRing: false }), { hide: ring, plain: () => {} });
  assert.match(told(hidden, "dm"), /magic the party does not know of[^"]*Ghost: Ring of Protection/, "the hidden case happened: the DM is told of it");
  for (const world of [plain, hidden]) {
    assert.match(told(world, "Pat"), /the engine finds no magic it can tell you of within 30 feet; the DM may tell you of more/);
    assert.ok(!/you sense magic/.test(told(world, "Pat")));
  }
});
