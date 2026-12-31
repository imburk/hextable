// #2371: one `harm` or `mend` on several creatures, through the table server: the DM's one Undo restores every one of them, and a creature the party does not know of,
// named among them, changes nothing a player is sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createTables } from "../src/tables.js";
import { twin } from "./twin.js";

test("one Undo restores every creature of a damage tap, and of a heal that revives", () => {
  const tables = createTables({ seed: () => 5 }), got = [];
  const session = tables.connect({ send: (m) => got.push(JSON.parse(JSON.stringify(m))) });
  session.receive({ t: "host", name: "Dana" });
  const state = () => tables.get(got.find((m) => m.t === "welcome").code).state;
  const act = (action) => { const n = got.length; session.receive({ t: "act", action }); assert.equal(got.slice(n).find((m) => m.t === "error")?.error, undefined); };
  const who = Object.keys(state().entities), hp = () => who.map((id) => [state().entities[id].hp, !!state().entities[id].dead]);
  assert.ok(who.length > 2);
  const whole = hp();
  act({ type: "harm", who, amount: 3 });
  assert.notDeepEqual(hp(), whole);
  assert.equal(got.findLast((m) => m.t === "undoable").undo.length, 1);
  session.receive({ t: "undo" });
  assert.deepEqual(hp(), whole);
  assert.deepEqual(got.findLast((m) => m.t === "undoable").undo, []);
  act({ type: "setHp", actor: who[0], hp: 0 });
  act({ type: "condition", actor: who[1], condition: "prone", on: true });
  state().entities[who[0]].dead = true;
  const before = hp();
  act({ type: "mend", who, amount: 4, revive: true });
  assert.equal(state().entities[who[0]].dead, false);
  session.receive({ t: "undo" });
  assert.deepEqual(hp(), before);
});

// The hidden creature is hurt to death by the tap in one world and barely scratched in the other, and has another name there: neither shows, in the Undo's line either.
test("a hidden creature among those a tap hits is told to no player", () => {
  const hurt = (hp, name) => (w) => {
    w.must({ type: "spawn", monster: "goblin-warrior", at: { q: -5, r: 0 }, name, hidden: true });
    const o = Object.values(w.state.entities).find((e) => e.name === name);
    o.hp = o.maxHp = hp;
    w.lurker = o.id;
  };
  twin({
    players: ["Pat"],
    setup: () => {},
    steps: [
      (w) => { w.must({ type: "harm", who: [w.lurker, "fighter"], amount: 9 }); assert.equal(!!w.state.entities[w.lurker]?.dead, w.variant === "hidden"); },
      { by: "Pat", send: { type: "sync" } },
      (w) => w.dm.say({ t: "undo" }),
      (w) => w.must({ type: "mend", who: ["fighter", w.lurker], amount: 2 }),
    ],
  }, { hide: hurt(5, "Lurker"), plain: hurt(500, "Watcher") });
});
