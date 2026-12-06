// #1379 (code review A3 and A5): a seat that is gone reads and acts nothing from any connection, and a message named after an
// Object.prototype function is an unknown message like any other.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createTables } from "../src/tables.js";

// A fake connection that records what it is sent (as it would arrive over the wire) and whether the server closed it.
function client(tables) {
  const got = [], c = { got, closed: false };
  c.session = tables.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m))), close: () => { c.closed = true; } });
  return Object.assign(c, { say: (m) => c.session.receive(m), last: (t) => got.findLast((m) => m.t === t) });
}
function seatedTwice() {
  const tables = createTables({ seed: () => 5 });
  const dm = client(tables);
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  const one = client(tables);
  one.say({ t: "join", code, name: "Pat" });
  dm.say({ t: "approve", userId: one.last("welcome").userId, ok: true });
  const two = client(tables);                                  // the same player in a second tab
  two.say({ t: "resume", code, token: one.last("welcome").token });
  assert.equal(two.last("welcome").userId, one.last("welcome").userId);
  assert.ok(two.last("update"), "the second tab is sent the game");
  return { tables, code, dm, one, two, userId: one.last("welcome").userId };
}
// Every message a seated member may send, as a player would send it (an action of each kind a player's tab would send after leaving).
const SEATED = (t) => [
  { t: "sync" }, { t: "history", limit: 50 }, { t: "export" }, { t: "undo" }, { t: "redo" }, { t: "rewind", to: "fight" }, { t: "leave" },
  { t: "approve", userId: "x", ok: true }, { t: "reseatCode", userId: "x" }, { t: "packData", id: "x" }, { t: "pack", packs: [] }, { t: "world", pack: null },
  { t: "act", action: { type: "claim", entity: "rogue" } }, { t: "act", action: { type: "say", as: null, text: "STILL-HERE" } }, { t: "act", action: { type: "rest" } },
  ...Object.keys(t.state.entities).map((id) => ({ t: "act", action: { type: "claim", entity: id } })),
];

test("a player who leaves from one tab: the other tab is told, closed, and is sent nothing more and acts on nothing", () => {
  const { tables, code, dm, one, two, userId } = seatedTwice();
  one.say({ t: "act", action: { type: "claim", entity: "fighter" } });
  const t = tables.get(code);
  assert.equal(t.state.entities.fighter.owner, userId);
  const had = two.got.length;
  one.say({ t: "leave" });
  assert.equal(t.state.entities.fighter.owner, null, "the hero is freed");
  assert.deepEqual(dm.last("lobby").members.map((m) => m.name), ["Dana"]);
  assert.deepEqual(two.got.slice(had), [{ t: "error", error: "You left the table.", expired: true }], "the other tab is told, once");
  assert.equal(two.closed, true, "and closed");
  assert.equal(one.closed, false, "the tab that left stays open (it may join again)");
  // Whatever the other tab sends now is answered with nothing and changes nothing; the DM hears nothing of it.
  const state = JSON.stringify(t.state), dmHad = dm.got.length, saved = two.got.length;
  for (const msg of SEATED(t)) two.say(msg);
  dm.say({ t: "act", action: { type: "advanceTime", minutes: 10 } });           // a change at the table after it left: not sent to the old tab
  assert.equal(two.got.length, saved, `the old tab was sent ${JSON.stringify(two.got.slice(saved)).slice(0, 300)}`);
  assert.equal(JSON.stringify({ ...t.state, clock: undefined, timeline: undefined }), JSON.stringify({ ...JSON.parse(state), clock: undefined, timeline: undefined }), "nothing it sent changed the game");
  assert.ok(!Object.values(t.state.entities).some((e) => e.owner === userId), "no hero is owned by the seat that left");
  assert.ok(!JSON.stringify(dm.got.slice(dmHad)).includes("STILL-HERE"), "the DM hears nothing from it");
  assert.equal(t.members.some((m) => m.id === userId), false);
});

test("a connection whose member is no longer at the table is refused every seated message (the guard in receive, not only the closed tab)", () => {
  const { tables, code, one, two, userId } = seatedTwice();
  const t = tables.get(code);
  t.members = t.members.filter((m) => m.id !== userId);       // the seat gone some other way than this tab's own `leave`
  const state = JSON.stringify(t.state);
  for (const c of [one, two]) {
    for (const msg of SEATED(t)) {
      const n = c.got.length;
      c.say(msg);
      assert.deepEqual(c.got.slice(n), [{ t: "error", error: "Join a table first." }], `${JSON.stringify(msg)} was answered`);
    }
  }
  assert.equal(JSON.stringify(t.state), state, "nothing changed");
});

test("a message named after an Object.prototype function is an unknown message: no throw, the same answer as any unknown one", () => {
  const tables = createTables({ seed: () => 5 });
  const answer = (msg, seat) => {
    const c = client(tables);
    if (seat) c.say({ t: "host", name: "Dana" });
    const n = c.got.length;
    assert.doesNotThrow(() => c.say(msg), `${JSON.stringify(msg)} threw`);
    return c.got.slice(n);
  };
  const names = ["hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toString", "toLocaleString", "valueOf", "constructor", "__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"];
  for (const seat of [false, true]) {
    const unknown = answer({ t: "no-such-message" }, seat);
    for (const t of names) assert.deepEqual(answer({ t }, seat), unknown, `${t} (${seat ? "seated" : "not seated"})`);
  }
});
