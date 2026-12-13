// #1746 (5): `offer` and `decline` are never undone (history.js `LOBBY`), so a player may offer a character after a step that took another offer away (the DM's `admit`). Undoing that step put the whole
// offers list back as it was, which dropped the offer made since; the history now puts back the one player's entry the step took away.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/engine.js";
import { pregens } from "../src/content/srd52/pregens.js";
import { createHistory, describeStep, mark, undoable } from "../src/history.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm", userId: "dm" }, PAT = { role: "player", userId: "pat" }, SAM = { role: "player", userId: "sam" }, TOM = { role: "player", userId: "tom" };
const sheet = (name) => ({ ...structuredClone(pregens[0].sheet), name });
const json = (x) => JSON.stringify(x);
function table() {
  const s = newGame(5), h = createHistory();
  const go = (ctx, a) => { const b = mark(s), r = apply(s, a, ctx); assert.ok(r.ok, `${a.type}: ${r.error}`); if (undoable(a)) h.record(b, s, describeStep(a, r.events, b, s)); return r; };
  go(DM, { type: "setting", key: "level", value: { min: 1, max: 5 } });
  return { s, h, go };
}
const names = (s) => s.offers.map((o) => `${o.user}:${o.sheet.name}`);

test("undoing an admission gives its offer back and keeps the offer a player made since", () => {
  const { s, h, go } = table();
  go(PAT, { type: "offer", sheet: sheet("Kerrin") });
  go(SAM, { type: "offer", sheet: sheet("Bram") });
  go(DM, { type: "admit", user: "sam", ack: true });
  assert.deepEqual(names(s), ["pat:Kerrin"]);
  go(TOM, { type: "offer", sheet: sheet("Ysolde") });
  go(PAT, { type: "offer", sheet: sheet("Kerrin II") });         // Pat changes their mind since: the newer offer stays
  assert.deepEqual(names(s), ["tom:Ysolde", "pat:Kerrin II"]);
  assert.ok(h.undo(s));
  assert.deepEqual(names(s).sort(), ["pat:Kerrin II", "sam:Bram", "tom:Ysolde"], "Sam's offer is back and nobody else's is gone");
  assert.equal(Object.values(s.entities).some((e) => e.owner === "sam"), false, "Sam's character is out of the party again");
  assert.ok(h.redo(s));
  assert.deepEqual(names(s).sort(), ["pat:Kerrin II", "tom:Ysolde"], "redo admits Sam again and leaves the others");
  assert.equal(Object.values(s.entities).some((e) => e.owner === "sam"), true);
});

test("undoing an admission with nobody else offering is byte for byte as it was, and an offer made while the list was empty survives", () => {
  const { s, h, go } = table();
  go(PAT, { type: "offer", sheet: sheet("Kerrin") });
  const was = json(s);
  go(DM, { type: "admit", user: "pat", ack: true });
  assert.ok(h.undo(s));
  assert.equal(json(s), was);
  assert.ok(h.redo(s));
  go(SAM, { type: "offer", sheet: sheet("Bram") });
  assert.ok(h.undo(s));
  assert.deepEqual(names(s).sort(), ["pat:Kerrin", "sam:Bram"]);
});

test("a history file with a step that names a player is read back, and one with a bad one is refused", () => {
  const { s, h, go } = table();
  go(PAT, { type: "offer", sheet: sheet("Kerrin") });
  go(DM, { type: "admit", user: "pat", ack: true });
  const dump = h.dump();
  assert.ok(dump.undos.at(-1).ops.some((o) => o.u === "pat"), "the step is told by player");
  const back = createHistory();
  assert.equal(back.restore(structuredClone(dump)), true);
  assert.ok(back.undo(s));
  assert.deepEqual(names(s), ["pat:Kerrin"]);
  const bad = structuredClone(dump);
  bad.undos.at(-1).ops.find((o) => o.u === "pat").p = ["entities"];
  assert.equal(createHistory().restore(bad), false);
});
