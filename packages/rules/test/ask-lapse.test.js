// The lapse of a question put to a player (docs/specs/prompts.md, stage P3, #2326): `react` with `lapse`, from the host alone, taken as "Let it stand". The server's clock is
// packages/server/test/ask-clock.test.js.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, SETTINGS, SETTING_TEXT } from "../src/engine.js";
import { newGame } from "../src/scenario.js";

const DM = { role: "dm" }, HOST = { role: "dm", userId: "server", host: true }, PAT = { role: "player", userId: "pat" };
// Pat's fighter fails a save the DM calls for, with Heroic Inspiration to use, and is asked.
function asked(owner = "pat") {
  const s = newGame(5);
  Object.assign(s.entities.fighter, { inspired: true, ...(owner && { owner, ownerName: "Pat" }) });
  const res = apply(s, { type: "save", who: "fighter", ability: "dex", dc: 40 }, DM);
  assert.ok(res.ok, res.error);
  return s;
}
const lapse = (s, more = {}) => ({ type: "react", prompt: s.pending.n, lapse: true, ...more });
const refused = (s, action, ctx, words) => {
  const before = JSON.stringify(s), res = apply(s, action, ctx);
  assert.equal(res.ok, false);
  assert.match(res.error, words);
  assert.equal(JSON.stringify(s), before, "a refusal changes nothing");
};

test("the host's lapse lets the roll stand: nothing is spent, and the answer is recorded as the clock's", () => {
  const s = asked();
  const res = apply(s, lapse(s), HOST);
  assert.ok(res.ok, res.error);
  assert.equal(s.pending, undefined);
  assert.equal(s.entities.fighter.inspired, true);
  const answered = res.events.find((e) => e.type === "reactionAnswered");
  assert.deepEqual([answered.take, answered.by], [null, "clock"]);
  assert.ok(res.events.some((e) => e.type === "save" && e.success === false));
});

test("only the host may let a question lapse, and only a player's; a lapse takes nothing", () => {
  const s = asked();
  for (const ctx of [PAT, DM, { ...PAT, host: true }]) for (const action of [lapse(s), lapse(s, { prompt: 999 }), lapse(s, { lapse: false })]) refused(s, action, ctx, /Only the table's clock/);
  refused(s, lapse(s, { take: s.pending.ask.options[0].reaction }), HOST, /A lapse takes nothing/);
  refused(s, lapse(s, { slot: 1 }), HOST, /A lapse takes nothing/);
  refused(s, lapse(s, { prompt: s.pending.n + 1 }), HOST, /already been answered/);
  delete s.entities.fighter.owner;
  refused(s, lapse(s), HOST, /the DM's to answer/);
});

test("askWait is a table setting of 60 (the default), 30, 120 or 0, each said in words", () => {
  assert.deepEqual(SETTINGS.askWait, [60, 30, 120, 0]);
  for (const v of SETTINGS.askWait) assert.equal(typeof SETTING_TEXT.askWait[v], "string");
  const s = newGame(5);
  assert.equal(s.settings.askWait, undefined, "absent means 60: an old game is read as it is");
  assert.ok(apply(s, { type: "setting", key: "askWait", value: 0 }, DM).ok);
  assert.equal(apply(s, { type: "setting", key: "askWait", value: 45 }, DM).ok, false);
});
