// Message ids (#2278, docs/specs/popout-windows.md row 0): an `act` frame may carry `id`; its sender alone is answered with `re`.
import test from "node:test";
import assert from "node:assert/strict";
import { createTables, messageId } from "../src/tables.js";

function table() {
  const saved = [], journalled = [];
  const journal = { setCap() {}, before: () => 1, accepted: (_t, line) => journalled.push(JSON.stringify(line)), restored() {}, reset() {}, close() {} };
  const tables = createTables({ seed: () => 5, save: (...a) => saved.push(JSON.stringify(a)), journal });
  const member = () => { const got = [], conn = { send: (m) => got.push(JSON.stringify(m)) }; const s = tables.connect(conn); return { got, say: (m) => s.receive(m), since(n) { return got.slice(n).map((x) => JSON.parse(x)); } }; };
  const dm = member(); dm.say({ t: "host", name: "Dana" });
  const code = JSON.parse(dm.got.find((x) => x.includes('"welcome"'))).code;
  const pat = member(); pat.say({ t: "join", code, name: "Pat" });
  dm.say({ t: "approve", userId: JSON.parse(pat.got.find((x) => x.includes('"welcome"'))).userId, ok: true });
  return { tables, code, dm, pat, member, journalled, saved };
}
const ask = (who, frame) => { const n = who.got.length; who.say(frame); return who.since(n); };

test("an id is answered to its sender alone, after the update, and reaches nothing else", () => {
  const w = table(), patAt = w.pat.got.length;
  const got = ask(w.dm, { t: "act", id: "secret-id-1", action: { type: "setHp", actor: "fighter", hp: 3 } });
  assert.deepEqual(got.at(-1), { t: "ack", re: "secret-id-1" });
  assert.ok(got.length > 1, "the update came first");
  assert.equal(got.filter((m) => m.t === "ack").length, 1);
  const elsewhere = JSON.stringify([w.pat.since(patAt), w.tables.get(w.code).state, w.journalled]);
  assert.ok(!elsewhere.includes("secret-id-1"), "not to another player, the state, the timeline or the journal");
  assert.ok(w.journalled.length > 0 && w.saved.length > 0, "both were written, so the check above saw them");
  assert.ok(!w.saved.join("").includes("secret-id-1"), "nor the save");
  assert.ok(w.pat.since(patAt).length > 0 && !w.pat.since(patAt).some((m) => m.t === "ack" || "re" in m));
});

test("a refusal carries re and a code with the words; without an id it is the bytes of today", () => {
  const w = table(), action = { type: "setHp", actor: "nobody", hp: 3 };
  const plain = ask(w.dm, { t: "act", action });
  assert.equal(plain.length, 1);
  assert.deepEqual(Object.keys(plain[0]), ["t", "error"]);
  assert.deepEqual(ask(w.dm, { t: "act", id: 7, action }), [{ t: "error", error: plain[0].error, re: 7, code: "refused" }]);
  assert.deepEqual(ask(w.dm, { t: "act", id: 8, action: "x" }), [{ t: "error", error: "That isn't an action.", re: 8, code: "invalid" }]);
  assert.deepEqual(ask(w.dm, { t: "act", id: 9, action: { type: "say", text: "x".repeat(5000) } }), [{ t: "error", error: "That action is too large.", re: 9, code: "too-large" }]);
  const accepted = ask(w.dm, { t: "act", action: { type: "setHp", actor: "fighter", hp: 2 } });
  assert.ok(accepted.length > 0 && !accepted.some((m) => m.t === "ack"), "no id, no ack");
});

test("a sender not seated is told so with re", () => {
  const w = table(), stranger = w.member();
  assert.deepEqual(ask(stranger, { t: "act", id: 1, action: { type: "ping" } }), [{ t: "error", error: "Join a table first.", re: 1, code: "not-seated" }]);
  assert.deepEqual(ask(stranger, { t: "act", action: { type: "ping" } }), [{ t: "error", error: "Join a table first." }]);
});

test("an id is a short string or a whole number; any other is refused and nothing is done", () => {
  for (const ok of ["a", "x".repeat(64), 0, 12]) assert.equal(messageId(ok), ok);
  assert.equal(messageId(undefined), undefined);
  for (const bad of ["", "x".repeat(65), -1, 1.5, 2 ** 60, null, {}, [], true]) assert.equal(messageId(bad), null, JSON.stringify(bad));
  const w = table(), before = w.tables.get(w.code).state.entities.fighter.hp;
  const got = ask(w.dm, { t: "act", id: { a: 1 }, action: { type: "setHp", actor: "fighter", hp: 1 } });
  assert.deepEqual(got, [{ t: "error", error: "That message id cannot be used.", code: "bad-id" }]);
  assert.equal(w.tables.get(w.code).state.entities.fighter.hp, before);
});
