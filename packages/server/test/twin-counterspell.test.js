// #1596 (found by the review of #1594, PR #1595): the Archmage's Counterspell starts at "spells of level 1 or higher" (`leveled`), so a creature the party does not know of, one the DM hid
// or one in a room not revealed, counters a seen party caster's spell with no DM opt-in. The players may see that the spell fizzled (it did nothing, its slot was kept); they must not be sent who
// countered it: the creature's id, name, turn, its reaction, or the pool of uses it paid.
// The hidden thing is `Seer`, an Archmage 55 feet from the party's wizard, who casts at `Target`, a goblin the party sees, on her own turn in a fight.
//   how it is unknown:  `dm`   the DM hid it;  `room`   it stands in a room not revealed (the DM's mark taken off by hand, so that the spawn tells the players nothing).
//   its state:          `alive` and able to react;  `dead`;  `gone` (not in the game: the plain world burns its id, DEBT T11).
//   the spell:          `magic-missile` (level 1: countered when it is alive) and `fire-bolt` (a cantrip: the Archmage lets it pass).
// A dead or gone Archmage, and any Archmage against the cantrip, change nothing the players are sent, so those are twins against a world with nobody there.
// An Archmage that counters cannot be set against a world with nobody there: the spell fizzles in one and works in the other, and players are sent that. It is set against a world in which
// a different Archmage the party does not know of counters (another name, another place, hurt, unknown another way): players are sent the same bytes, and neither tells them who it was. The one thing that
// does tell two such Archmages apart is the DC of the Constitution save the wizard makes against the Counterspell: the last case (DEBT T332, #1597). Without the `by` guard of `countered` in `view-events.js` the alive cases fail.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { unknown } from "../../rules/src/vision.js";
import { twin, twinRun } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const hex = (k) => { const [q, r] = k.split(",").map(Number); return { q, r }; };
const AWAY = { q: -9, r: 8 };
const PARTY = ["wizard", "fighter", "rogue", "cleric"];

const field = (w) => {
  const s = w.state, lv = s.map.levels[0];
  for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
  for (const k of Object.keys(lv.tiles)) lv.tiles[k] = { t: "grass" };
  s.map.walls = [];
  s.map.objects = [];
  w.must({ type: "setting", key: "autoEngage", value: false });
  [{ q: -6, r: 0 }, { q: -6, r: -2 }, { q: -6, r: 2 }, { q: -6, r: 4 }].forEach((to, i) => { w.must({ type: "place", actor: PARTY[i], to }); s.entities[PARTY[i]].owner = w.ids.Pat; s.entities[PARTY[i]].ownerName = "Pat"; });
  s.map.regions.push({ id: "yard", name: "Yard", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q < 4), revealed: true });
  s.map.regions.push({ id: "room", name: "Room", level: lv.id, hexes: Object.keys(lv.tiles).filter((k) => hex(k).q >= 4), revealed: false });
  w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -2, r: 0 }, name: "Target" });
  const t = byName(w, "Target");
  t.hp = t.maxHp = 500;
  assert.ok(!unknown(s, t), "the party sees the target");
};
// `how`: "dm" (hidden by the DM) or "room" (in the unrevealed room). `who`: alive, dead or gone. `name`, `at`, `hurt`: what tells two Archmages apart.
const seer = (who, how, name, at, hurt = 0, int = 0) => (w) => {
  w.must({ type: "spawn", monster: "archmage", at: AWAY, name, hidden: true });
  const o = byName(w, name);
  o.pos = { ...hex(at), z: 0 };
  if (how === "room") o.hidden = false;
  if (hurt) o.hp -= hurt;
  if (int) o.abil.int = int;
  if (who === "dead") { o.hp = 0; o.dead = true; }
  if (who === "gone") delete w.state.entities[o.id];
  else assert.ok(unknown(w.state, o), "the party does not know of it");
};
const burn = (w) => { w.must({ type: "spawn", monster: "archmage", at: AWAY, name: "Seer", hidden: true }); delete w.state.entities[byName(w, "Seer").id]; };
const turnOf = (id) => (w) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
const slots1 = (w) => w.state.entities.wizard.slots[1];

const scenario = (spell) => ({
  players: ["Pat"],
  setup: field,
  steps: [
    { by: "dm", act: { type: "startEncounter", center: { q: -3, r: 0 }, radius: 8 } },
    turnOf("wizard"),
    (w) => { w.before = slots1(w); },
    { by: "Pat", act: (w) => ({ type: "cast", actor: "wizard", spell, target: byName(w, "Target").id }) },
    (w) => { w.after = slots1(w); w.left = byName(w, "Seer")?.uses?.["protective-magic"]; w.used = byName(w, "Seer")?.reactionUsed; },
  ],
});
const AT = 0;     // the Archmage is put in before the fight begins

// Every place a message names a creature: a value or a key equal to its id.
const names = (v, id) => (v !== null && typeof v === "object" ? Object.entries(v).some(([k, x]) => k === id || names(x, id)) : v === id);
const sent = (res, w) => {
  const o = byName(w, "Seer");
  return res.raw.Pat.filter((m) => names(m, o.id) || JSON.stringify(m).includes(o.name));
};

for (const how of ["dm", "room"]) for (const spell of ["magic-missile", "fire-bolt"]) for (const who of ["alive", "dead", "gone"]) {
  const countered = who === "alive" && spell === "magic-missile";
  test(`an Archmage the party does not know of (${how}, ${who}) and the wizard's ${spell}: players are sent the same bytes as with nobody there${countered ? " but another Archmage countering" : ""}`, () => {
    const at = "5,0";
    // An Archmage that counters is set against another that does (another name, place and wound, and unknown the other way too); otherwise against nobody.
    const other = (w) => { seer("alive", how === "dm" ? "room" : "dm", "Wraith", "5,-3", 9)(w); };
    const res = twin(scenario(spell), countered
      ? { hide: seer(who, how, "Seer", at), plain: other, at: AT }
      : { hide: seer(who, how, "Seer", at), plain: burn, at: AT });
    const h = res.hidden.w;
    if (!countered) {
      const o = byName(h, "Seer");
      assert.equal(!!o?.reactionUsed, false, "nothing was countered");
      assert.equal(h.after, spell === "fire-bolt" ? h.before : h.before - 1, "the spell was cast, and a leveled one spent its slot");
      if (spell === "magic-missile") assert.ok(res.hidden.raw.Pat.some((m) => (m.events ?? []).some((e) => e.type === "damage")), "the spell did its damage");
      return;
    }
    // The counter happened: the Archmage used its Reaction and a use of Protective Magic, the wizard's slot was kept and its spell did nothing.
    assert.equal(h.used, true, "the Archmage reacted");
    assert.equal(h.left, 2, "a use of Protective Magic was spent");
    assert.equal(h.after, h.before, "the slot was not spent");
    assert.ok(res.hidden.raw.dm.some((m) => (m.events ?? []).some((e) => e.type === "countered" && e.by === byName(h, "Seer").id)), "the DM was told who countered it");
    const pat = res.hidden.raw.Pat.flatMap((m) => m.events ?? []);
    assert.equal(pat.filter((e) => e.type === "countered").length, 1, "Pat is told the spell was countered");
    assert.ok(!pat.some((e) => e.type === "damage" && e.id === byName(h, "Target").id), "the spell did nothing");
    assert.deepEqual(sent(res.hidden, h), [], "Pat is sent nothing that names the Archmage");
    assert.ok(unknown(h.state, byName(h, "Seer")), "the party still does not know of it");
  });
}

// What the fizzle itself shows: a world with nobody there is sent the spell going off, so it is set against a world where the Archmage is gone for its first difference alone. It is the cast: the
// same messages up to the wizard's cast and as many after it (the sequence numbers and the counts), so the dice, the DM's turn and the rest are as the party would see them.
for (const how of ["dm", "room"]) test(`an Archmage the party does not know of (${how}) counters the wizard's magic-missile: against a world with nobody there the first difference is the cast itself, and the message counts are the same`, () => {
  const { diffs } = twinRun(scenario("magic-missile"), { hide: seer("alive", how, "Seer", "5,0"), plain: burn, at: AT });
  assert.equal(diffs.length, 1, "one player");
  const [d] = diffs;
  assert.match(d.step, /step 4 \(Pat act \{"type":"cast"/, "the first difference is at the cast");
  assert.equal(d.plainCount, d.hiddenCount, "Pat is sent as many messages");
  assert.equal(d.index, 17, "the same messages before it");
});

// DEBT T332 (#1597): the Con save the caster makes against a Counterspell has the Archmage's own spell save DC, the one number of the creature Pat could be sent: two Archmages the party does not know of,
// one a better caster, were told apart by it. The save names its reactor (`by`, put on it where the Reaction spell is cast) and a player is sent a party creature's save without its `dc` when that
// creature is one the party does not know of. The DM is sent it whole.
test("an Archmage the party does not know of counters the wizard's magic-missile: the save's DC is not the Archmage's own", () => {
  // The other Archmage is the worse caster (Intelligence 16: DC 15 against 17), the save's roll is the same in both worlds (14) and fails against either DC: only the DC differs.
  const res = twin(scenario("magic-missile"), { hide: seer("alive", "dm", "Seer", "5,0"), plain: seer("alive", "dm", "Seer", "5,0", 0, 16), at: AT });
  const h = res.hidden.w, id = byName(h, "Seer").id;
  assert.ok(h.used, "the Archmage countered");
  const saves = (raw) => raw.flatMap((m) => m.events ?? []).filter((e) => e.type === "save" && e.id === "wizard");
  const dm = saves(res.hidden.raw.dm), pat = saves(res.hidden.raw.Pat);
  assert.equal(dm.length, 1, "the wizard rolled one save");
  assert.equal(dm[0].by, id, "the save names the Archmage it is the DC of");
  assert.equal(typeof dm[0].dc, "number", "the DM is told the DC");
  assert.equal(pat.length, 1, "Pat is told of the save");
  assert.ok(!("dc" in pat[0]) && !("by" in pat[0]), "Pat is sent neither the DC nor the Archmage");
});
