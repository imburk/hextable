// #1759: a chat line is not an undo step. The DM's Undo takes back the last real step and the chat stays.
import assert from "node:assert/strict";
import { test } from "node:test";
import { moveOptions } from "../../rules/src/engine.js";
import * as H from "../../rules/src/hex.js";
import { createReceiver } from "../../rules/src/patch.js";
import { createTables } from "../src/tables.js";

function client(tables) {
  const got = [];
  const c = { got };
  const receiver = createReceiver(() => c.session.receive({ t: "sync" }));
  c.receiver = receiver;
  c.session = tables.connect({
    send(m) {
      const msg = JSON.parse(JSON.stringify(m));
      if (msg.t !== "update") return got.push(msg);
      const u = receiver.receive(msg);
      if (u) got.push({ t: "update", seq: msg.seq, events: u.events });
    },
  });
  return Object.assign(c, {
    say: (m) => c.session.receive(m),
    last: (t) => got.findLast((m) => m.t === t),
    count: (t) => got.filter((m) => m.t === t).length,
  });
}
function seated(tables) {
  const dm = client(tables);
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  const player = client(tables);
  player.say({ t: "join", code, name: "Pat" });
  dm.say({ t: "approve", userId: player.last("welcome").userId, ok: true });
  return { dm, player, code };
}
const freeHex = (state, id) => H.parse([...moveOptions(state, state.entities[id])].find(([, v]) => v.canStop)[0]);
const lines = (state) => state.timeline.filter((e) => e.type === "say").map((e) => e.text);

test("undo after chat lines takes back the last game step and leaves the chat", () => {
  const tables = createTables({ seed: () => 5 });
  const { dm, player, code } = seated(tables);
  const state = tables.get(code).state;
  const whole = JSON.stringify(state.entities);
  dm.say({ t: "act", action: { type: "move", actor: "fighter", to: freeHex(state, "fighter") } });
  assert.equal(dm.last("undoable").undo.length, 1);
  const afterMove = JSON.stringify(state.entities);

  player.say({ t: "act", action: { type: "say", as: null, text: "back in a sec" } });
  dm.say({ t: "act", action: { type: "say", as: null, text: "ok" } });
  assert.deepEqual(lines(state), ["back in a sec", "ok"]);
  assert.equal(dm.last("undoable").undo.length, 1, "the chat adds no step");
  assert.ok(!dm.last("undoable").undo.some((l) => /said|spoke/.test(l)));
  assert.equal(JSON.stringify(state.entities), afterMove);

  dm.say({ t: "undo" });
  assert.equal(dm.last("update").events[0].type, "undone");
  assert.doesNotMatch(dm.last("update").events[0].label, /said|spoke/);
  assert.equal(JSON.stringify(state.entities), whole, "the move is taken back");
  assert.deepEqual(lines(state), ["back in a sec", "ok"], "the chat stays");
  assert.deepEqual(dm.last("undoable").undo, []);
  assert.equal(player.count("undoable"), 0, "players are never sent the history");
});

test("a refused chat line changes nothing and sends no undo list", () => {
  const tables = createTables({ seed: () => 5 });
  const { dm, player, code } = seated(tables);
  const state = tables.get(code).state;
  const whole = JSON.stringify(state), told = dm.count("undoable");
  player.say({ t: "act", action: { type: "say", as: null, text: "   " } });
  assert.equal(player.last("error")?.t, "error");
  assert.equal(JSON.stringify(state), whole);
  assert.equal(dm.count("undoable"), told);
});
