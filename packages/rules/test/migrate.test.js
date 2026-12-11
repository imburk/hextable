// Bringing a saved game up to date (migrate.js). Here: the owner of a bar on casting's DC (#1631, DEBT T344 (2)). A bar keeps whose DC its repeated save is on its part (`noCast.by`, effects.js `noCast`); one saved
// with the owner on the effect (`dcBy`, #1602) has it moved onto the part, and one saved with no owner at all gets `DC_UNKNOWN`: read as a creature gone, its DC is not sent to players, whoever laid it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { DC_UNKNOWN } from "../src/durations.js";
import { migrate } from "../src/migrate.js";
import { newGame } from "../src/scenario.js";
import { view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };

// A Befuddlement bar on the party's wizard as a game saved before #1631 kept it: the caster on the effect (`dcBy`), or (before #1602) nowhere. Its save is due in a day.
function saved(dcBy) {
  const s = newGame(3);
  s.entities.wizard.owner = "pat";
  s.clock = Number.isFinite(s.clock) ? s.clock : 0;
  s.effects = [{ id: "fx900", name: "Befuddlement", spell: "befuddlement", source: "wizard", conc: false, lasts: "until its parts end", until: null, bound: true, noSpells: true, ...(dcBy !== undefined ? { dcBy } : {}),
    parts: [{ target: "wizard", noCast: { save: "int", dc: 17, days: 30, next: s.clock + 1440 } }] }];
  return s;
}
const bar = (s) => s.effects.find((x) => x.id === "fx900");

test("T344 (2): a bar saved with its caster on the effect has it moved onto the part", () => {
  const s = migrate(saved("cleric"));
  assert.equal(bar(s).parts[0].noCast.by, "cleric");
  assert.ok(!("dcBy" in bar(s)));
  assert.equal(view(s, PAT).effects.find((x) => x.id === "fx900").parts[0].noCast.dc, 17, "a party creature's DC is sent");
  assert.ok(!("by" in view(s, PAT).effects.find((x) => x.id === "fx900").parts[0].noCast), "the owner never is");
});

test("T344 (2): a bar saved with no caster on record is of an unknown owner: its DC is not sent, in the state or with its save", () => {
  const s = migrate(saved(undefined));
  assert.equal(bar(s).parts[0].noCast.by, DC_UNKNOWN);
  assert.equal(s.entities[DC_UNKNOWN], undefined, "no creature has that id");
  const part = view(s, PAT).effects.find((x) => x.id === "fx900").parts[0];
  assert.ok(!("dc" in part.noCast), JSON.stringify(part));
  assert.equal(view(s, DM).effects.find((x) => x.id === "fx900").parts[0].noCast.dc, 17, "the DM keeps it");
  s.entities.wizard.saveBonus = { int: -100 };
  const r = ok(apply(s, { type: "advanceTime", minutes: 1440 }, DM));
  const sv = r.events.find((e) => e.type === "save" && e.id === "wizard" && e.against === "Befuddlement");
  assert.ok(sv, "the bar's save was rolled");
  assert.equal(sv.by, DC_UNKNOWN);
  const sent = viewEvents(r.events, s, PAT).find((e) => e.type === "save" && e.id === "wizard");
  assert.ok(sent && !("dc" in sent) && !("by" in sent), JSON.stringify(sent));
});

test("T344 (2): the step runs on parked places, leaves a bar that has its owner alone, and running it again changes nothing", () => {
  const s = saved(undefined);
  const now = { id: "fx901", name: "Befuddlement", spell: "befuddlement", source: "fighter", conc: false, lasts: "until its parts end", until: null, bound: true, noSpells: true,
    parts: [{ target: "fighter", noCast: { save: "int", dc: 15, days: 30, next: 99, by: null } }] };
  s.effects.push(now);
  s.parked = { cave: { map: structuredClone(s.map), entities: {}, effects: [{ ...structuredClone(saved("mage").effects[0]), id: "fx902" }], since: 0 } };
  migrate(s);
  assert.equal(s.effects.find((x) => x.id === "fx901").parts[0].noCast.by, null, "a map object's bar keeps that it is no creature's");
  assert.equal(s.parked.cave.effects[0].parts[0].noCast.by, "mage");
  assert.ok(!("dcBy" in s.parked.cave.effects[0]));
  const once = JSON.stringify(s);
  migrate(s);
  assert.equal(JSON.stringify(s), once);
});
