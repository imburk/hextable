// The DM's notebook (#2333) is in nothing any player is sent: two worlds, in one of which the DM writes, edits, deletes, undoes and
// redoes notes while the players watch and act.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeTime } from "./fake-time.js";
import { twin } from "./twin.js";

const add = (title, text) => ({ type: "notebook", op: "add", title, text });
// A step the hidden world alone takes, at a point of the script.
const hiddenOnly = (fn) => (w) => { if (w.variant === "hidden") fn(w); };

test("notebook: notes written, edited, deleted and undone while players watch change nothing any player is sent", () => {
  const { hidden } = twin({
    setup(w) {
      for (const [n, id] of [["Pat", "fighter"], ["Sam", "cleric"]]) w.state.entities[id].owner = w.ids[n];
    },
    steps: [
      { by: "Pat", act: { type: "say", as: "fighter", text: "Ready." } },
      hiddenOnly((w) => { w.must(add("CANARY one", "CANARY words")); w.must(add("CANARY two")); }),
      { by: "Pat", send: { t: "history", limit: 200 } },
      { by: "Pat", act: { type: "notebook", op: "delete", id: "n1" } },      // refused in the same words whether there is a note or not
      { by: "Sam", act: add("Mine", "no") },
      hiddenOnly((w) => {
        w.must({ type: "notebook", op: "edit", id: "n1", title: "CANARY one, changed" });
        w.must({ type: "notebook", op: "delete", id: "n2" });
        for (const t of ["undo", "undo", "redo", "undo"]) w.say("dm", { t });
      }),
      { by: "dm", act: { type: "advanceTime", minutes: 10 } },
      { by: "Sam", act: { type: "say", as: "cleric", text: "Onward." } },
      hiddenOnly((w) => w.must(add("CANARY three"))),
    ],
  }, (w) => w.must(add("CANARY before", "CANARY")));
  assert.ok(JSON.stringify(hidden.raw.dm).includes("CANARY one, changed"), "the DM has the notes");
  for (const n of ["Pat", "Sam"]) assert.ok(!JSON.stringify(hidden.raw[n]).includes("CANARY"), n);
});

const whileAsked = (undoIt) => {
  let time = null;
  const { plain, hidden } = twin({
    tables: () => { time = fakeTime(); return { now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer }; },
    setup(w) {
      w.time = time;
      w.state.entities.fighter.owner = w.ids.Pat;
      w.state.entities.fighter.inspired = true;
    },
    steps: [
      { by: "dm", act: { type: "save", who: "fighter", ability: "dex", dc: 40 } },
      (w) => { w.asked = w.state.pending?.n; w.time.pass(20_000); },
      hiddenOnly((w) => {
        w.must(add("CANARY while it waits", "CANARY words"));
        w.must({ type: "notebook", op: "edit", id: "n1", title: "CANARY changed" });
        if (undoIt) { w.say("dm", { t: "undo" }); w.say("dm", { t: "redo" }); }
      }),
      (w) => { w.still = w.state.pending?.n; },
      { by: "Pat", send: { t: "sync" } },
      { by: "Sam", send: { t: "sync" } },
      { by: "Pat", act: (w) => ({ type: "react", prompt: w.state.pending.n, take: null }) },
      (w) => { w.done = w.state.pending === undefined; },
    ],
  }, () => {});
  assert.ok(plain.w.asked !== undefined && hidden.w.still === hidden.w.asked, "the note was written while the question waited");
  assert.ok(hidden.w.done && plain.w.done, "the answer was taken");
  assert.deepEqual(hidden.w.state.notebook, [{ id: "n1", title: "CANARY changed", text: "CANARY words" }]);
  for (const n of ["Pat", "Sam"]) assert.ok(!JSON.stringify(hidden.raw[n]).includes("CANARY"), n);
};
test("notebook: a note written while a player's question waits changes nothing any player is sent, the time left included", () => whileAsked(false));
// An Undo or Redo by the DM while a question waits drops its clock (tables.js, the `undo` handler), so the player asked is told a fresh full wait. So it is
// for any step taken back then, a handout's too: not this file's to change.
test("notebook: a note undone while a player's question waits tells that player nothing", { todo: "#2334: the server's Undo restarts the question's clock and sends it again (tables.js)" }, () => whileAsked(true));
