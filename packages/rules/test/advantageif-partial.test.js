// DEBT T133: the note a save step's `advantageIf` hands the DM when a tag cannot be judged names the target,
// who may be a creature the players do not know of, so it is DM-only (`partial: true`) and no player view carries it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPELLS } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import { viewEvents } from "../src/view.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

test("an advantageIf the engine cannot judge goes to the DM alone", () => {
  const def = SPELLS["charm-person"].def, was = def.effects[0].advantageIf;
  def.effects[0].advantageIf = ["check.proficient"];   // no check in a save: judged null, handed over
  try {
    const s = newGame(5);
    for (const id of Object.keys(s.entities)) if (id !== "wizard") delete s.entities[id];
    for (const k of Object.keys(s.map.levels[0].tiles)) s.map.levels[0].tiles[k] = { t: "grass" };
    s.settings.autoEngage = false;
    ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
    s.entities.wizard.spells.push("charm-person");
    s.entities.wizard.slots = { 1: 4 }; s.entities.wizard.slotsMax = { 1: 4 };
    const t = s.entities[ok(apply(s, { type: "spawn", monster: "bandit", at: { q: 3, r: 0 } }, DM)).events[0].id];
    ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 10 }, DM));
    for (let i = 0; i < 40 && current(s) !== "wizard"; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM));
    const r = ok(apply(s, { type: "cast", actor: "wizard", spell: "charm-person", targets: [t.id] }, DM));
    const note = r.events.find((x) => x.type === "manual" && /may have Advantage on this save/.test(x.text));
    assert.ok(note, JSON.stringify(r.events.filter((x) => x.type === "manual")));
    assert.equal(note.partial, true);
    const user = s.seats ? Object.keys(s.seats)[0] : "p1";
    const seen = viewEvents(r.events, s, { role: "player", userId: s.entities.wizard.owner ?? user });
    assert.ok(!seen.some((x) => x.type === "manual" && /may have Advantage/.test(x.text ?? "")), "a player is not sent the note");
  } finally { def.effects[0].advantageIf = was; }
});
