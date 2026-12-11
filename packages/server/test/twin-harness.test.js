// The twin-world harness itself (twin.js): it passes a table that hides what it should, and it names the first difference when
// a table does not.
import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { describe, firstDifference, normalise, twin, twinRun } from "./twin.js";

const SCENARIO = {
  setup(w) { w.must({ type: "setting", key: "autoEngage", value: false }); w.state.entities.fighter.owner = w.ids.Pat; },
  steps: [
    { by: "Pat", act: { type: "say", as: "fighter", text: "Hello" } },
    { by: "dm", act: { type: "advanceTime", minutes: 5 } },
    { by: "Sam", act: { type: "move", actor: "fighter", to: { q: 0, r: 0 } } },     // refused: not Sam's
  ],
};
const spawn = (hidden) => (w) => w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 5, r: 3 }, name: "Grishnak", hidden });

test("a hidden creature changes nothing any player is sent", () => {
  twin(SCENARIO, spawn(true));
});

test("a creature in plain sight is told apart, and the report names the player, the message and the path", () => {
  const { diffs } = twinRun(SCENARIO, spawn(false));
  assert.ok(diffs.length > 0, "a visible goblin must make a difference");
  assert.ok(["Pat", "Sam"].includes(diffs[0].who));
  const text = describe(diffs);
  assert.match(text, /first difference: message #\d+/);
  assert.match(text, /path:/);
  assert.throws(() => twin(SCENARIO, spawn(false)), /twin: /);
});

test("a hidden thing may be put in part-way, with a plain counterpart", () => {
  twin(SCENARIO, { at: 1, hide: spawn(true), plain: () => {} });
});

test("firstDifference gives a path", () => {
  assert.deepEqual(firstDifference({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] }), { path: "a[1].b", a: 2, b: 3 });
  assert.equal(firstDifference({ a: 1 }, { a: 1 }), null);
});

// #1684: the table code is six characters from A-Z and 2-9. Masking it in the text of a message (not in its strings) turned a run of
// digits in a number into `<code>` when the code was made of digits, and the message was no longer JSON, in one world only.
test("the table code is masked in strings only: a number that holds the same digits is left alone", () => {
  const swaps = [["784577", "<code>", true], ["abcDEF123456", "<id:Pat>"], ["", "<empty>"], [undefined, "<none>"]];
  const text = JSON.stringify({ t: "welcome", code: "784577", lift: 0.7845772638299538, n: 784577, "784577": 1, said: "table 784577, not x784577 or 7845771", by: "abcDEF123456", esc: "a\"784577\"\n" });
  const out = normalise(text, swaps);
  assert.deepEqual(JSON.parse(out), { t: "welcome", code: "<code>", lift: 0.7845772638299538, n: 784577, "<code>": 1, said: "table <code>, not x784577 or 7845771", by: "<id:Pat>", esc: "a\"<code>\"\n" });
  assert.equal(normalise(text, []), text, "with nothing to mask, the bytes are the bytes");
});

test("a table whose code is the digits of a number in its messages is still told in the same words", () => {
  // The valley's tiles carry a lift of 0.7845772638299538 (seed 5); make the table's code the digits 784577 (the first six calls of
  // randomInt over the 31-letter alphabet are the code), as it would be by chance one table in about 887 million.
  const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", want = "784577", real = crypto.randomInt;
  let n = 0;
  crypto.randomInt = (...a) => (n < 6 && a.length === 1 && a[0] === ALPHABET.length ? ALPHABET.indexOf(want[n++]) : real(...a));
  syncBuiltinESMExports();
  try {
    const res = twin(SCENARIO, spawn(true));
    assert.equal(res.plain.w.code, want, "the premise: the table was given that code");
    const num = JSON.stringify(res.plain.raw.dm.find((m) => m.t === "update" || m.t === "view")).match(/\d\.\d*784577\d*/);
    assert.ok(num, "the premise: the code's digits are inside a number the table sends");
  } finally { crypto.randomInt = real; syncBuiltinESMExports(); }
});
