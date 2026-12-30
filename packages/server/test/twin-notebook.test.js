// The DM's notebook (#2333) is in nothing any player is sent: two worlds, in one of which the DM writes, edits, deletes, undoes and
// redoes notes while the players watch and act.
import assert from "node:assert/strict";
import { test } from "node:test";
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
