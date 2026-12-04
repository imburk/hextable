// A creature the party does not know of that casts a spell of a minute or longer (or studies a circle) moves the clock as anyone's casting does (DEBT W82 (1), issue #1266; owner's answer on the
// board, 4 Dec: move the clock, leave out only the creature's own messages). What every player is sent must be exactly what they are sent when the DM moves the clock by the same minutes with
// `advanceTime`: the `time` event, the dying hero's saves, the lasting effect that runs out, the Short Rest that closes, and nothing of the creature, its spell or its id.
//
// The two worlds are not "with and without a creature" but "the hidden creature casts" against "the DM moves the clock by the same minutes"; the creature stands in both.
import assert from "node:assert/strict";
import { test } from "node:test";
import { unknown } from "../../rules/src/vision.js";
import { twin } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);

// `where`: "dm" (hidden by the DM) or "away" (out of the party\'s sight, under the sight rule `light` in the dark; a creature in an unexplored region shows the region when it acts, `showPlace`, which is a rule of its own).
function scenario({ where, spell, ritual, minutes, slot = 1 }) {
  let ghost = null, clock0 = null;
  return twin({
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
      w.must({ type: "setting", key: "autoEngage", value: false });
      if (where === "away") { w.must({ type: "setting", key: "sight", value: "light" }); s.map.levels[0].light = "dark"; }      // not the rooms rule: the party knows only the creatures it can see, and in the dark it sees none far off
      for (const [id, q, r] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", -6, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r } });
      Object.assign(s.entities.fighter, { owner: w.ids.Pat, ownerName: "Pat" });
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 6, r: 0 }, name: "Ghost", ...(where === "dm" ? { hidden: true } : {}) });
      ghost = byName(w, "Ghost").id;
      Object.assign(s.entities[ghost], { spells: [spell], slots: { [slot]: 2 }, slotsMax: { [slot]: 2 }, level: 5 });
      // The hero is dying, and a lasting effect of one minute is on the fighter: the time has things to do.
      Object.assign(s.entities.rogue, { hp: 0, dying: true });
      s.entities.rogue.cond.unconscious = true;
      if (!s.entities.cleric.spells.includes("bless")) s.entities.cleric.spells.push("bless");
      w.must({ type: "cast", actor: "cleric", spell: "bless", slot: 1, targets: ["fighter"] });
      w.must({ type: "shortRest", open: true, ids: ["fighter", "cleric"] });
    },
    steps: [
      (w) => { clock0 = w.state.clock; assert.ok(w.state.restOpen, "a Short Rest is open"); },
      // The one thing that differs between the worlds is the next step, put in by `hide` and `plain` below.
      { by: "dm", act: { type: "setting", key: "autoEngage", value: false } },
      (w) => {
        assert.equal(w.state.clock, clock0 + minutes, "the clock moved by the minutes, in both worlds");
        assert.ok(!w.state.restOpen, "the open Short Rest closed");
        assert.ok(!w.state.effects.some((x) => x.spell === "bless"), "the minute's lasting effect ran out");
      },
    ],
  }, {
    at: 1,
    hide: (w) => {
      assert.ok(byName(w, "Ghost"), "the hidden creature stands in its world");
      assert.ok(unknown(w.state, byName(w, "Ghost")), "the party does not know of the Ghost");
      const err = w.act("dm", { type: "cast", actor: ghost, spell, slot, ...(ritual ? { ritual: true } : {}), at: { q: 7, r: 0 } });
      assert.equal(err, undefined, `the hidden cast was refused: ${err}`);
      // The DM, alone, was told the clock moved because of it.
      const told = w.raw.dm.flatMap((m) => (m.t === "update" ? m.events ?? [] : [])).find((e) => e.type === "manual" && e.partial === true && e.actor === ghost && /moved the clock/.test(e.text));
      assert.ok(told, "the DM was sent a manual event naming the hidden caster: the clock moved because of its cast");
    },
    plain: (w) => { w.must({ type: "advanceTime", minutes }); },
  });
}

test("a hidden creature's one-hour casting (Find Familiar), hidden by the DM, is sent the same as the DM's advanceTime of an hour", () => { scenario({ where: "dm", spell: "find-familiar", minutes: 60 }); });
test("a hidden creature's one-minute casting (Phantom Steed as a minute's cast), hidden by the DM, is sent the same as advanceTime of a minute", () => { scenario({ where: "dm", spell: "phantom-steed", slot: 3, minutes: 1 }); });
test("a ritual (Detect Magic, ten minutes) cast by a creature out of the party's sight is sent the same as advanceTime of ten minutes", () => { scenario({ where: "away", spell: "detect-magic", ritual: true, minutes: 10 }); });
test("an hour's casting (Find Familiar) by a creature out of the party's sight is sent the same as advanceTime of an hour", () => { scenario({ where: "away", spell: "find-familiar", minutes: 60 }); });
