// A dead hero bars nobody (#2367): their player may claim or bring another without the table rule `moreHeroes`; a hero at 0 Hit Points who is not dead still counts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { pregens } from "../src/content/srd52/pregens.js";
import { createHistory, describeStep, mark, undoable } from "../src/history.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" };
function table() {
  const s = newGame(5), h = createHistory();
  const go = (ctx, a) => { const b = mark(s), r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); if (undoable(a)) h.record(b, s, describeStep(a, r.events, b, s)); return r; };
  const no = (ctx, a, why) => { const r = apply(s, a, ctx); assert.equal(r.ok, false, a.type); assert.match(r.error, why); };
  go(DM, { type: "setting", key: "level", value: { min: 1, max: 5 } });
  go(PAT, { type: "claim", entity: "fighter", user: "pat", userName: "Pat" });
  return { s, h, go, no };
}
const claim = { type: "claim", entity: "rogue", user: "pat", userName: "Pat" };
const sheet = () => ({ ...structuredClone(pregens[0].sheet), name: "Kerrin" });

test("down but not dead, the hero still counts; dead, the player claims another, and the DM's Undo leaves them both", () => {
  const { s, h, go, no } = table();
  go(DM, { type: "harm", actor: "fighter", amount: s.entities.fighter.hp });
  assert.ok(s.entities.fighter.hp === 0 && !s.entities.fighter.dead);
  no(PAT, claim, /already have a character/);
  no(PAT, { type: "offer", sheet: sheet() }, /already have a character/);
  go(DM, { type: "harm", actor: "fighter", amount: 200 });
  assert.equal(s.entities.fighter.dead, true);
  go(PAT, claim);
  assert.equal(s.entities.rogue.owner, "pat");
  assert.equal(s.entities.fighter.owner, "pat", "the dead one is theirs still");
  assert.ok(h.undo(s), "the death is taken back");
  assert.ok(!s.entities.fighter.dead);
  assert.deepEqual([s.entities.fighter.owner, s.entities.rogue.owner], ["pat", "pat"], "both stay theirs; the DM or the player releases one");
  go(PAT, { type: "release", entity: "rogue" });
  no(PAT, claim, /already have a character/);
});

test("a player whose hero is dead brings one of their own, offered and admitted", () => {
  const { s, go } = table();
  go(DM, { type: "harm", actor: "fighter", amount: 200 });
  go(PAT, { type: "offer", sheet: sheet() });
  go(DM, { type: "admit", user: "pat", ack: true });
  assert.ok(Object.values(s.entities).some((e) => e.name === "Kerrin" && e.owner === "pat"));
});

test("a living hero left in another place still counts, and a dead one left there does not", () => {
  for (const dead of [false, true]) {
    const { s, go, no } = table();
    s.parked = { cellar: { entities: { fighter: { ...s.entities.fighter, ...(dead ? { dead } : {}) } }, effects: [], kept: s.clock, since: s.clock } };
    delete s.entities.fighter;
    if (dead) { go(PAT, claim); continue; }
    no(PAT, claim, /already have a character/);
    no(PAT, { type: "offer", sheet: sheet() }, /already have a character/);
    go(DM, { type: "claim", entity: "rogue", user: "pat", userName: "Pat" });      // the DM's gift is not barred
  }
});
