// "My notes" (#2333): what is typed is not carried to another table, and Edit does not drop it unasked. The panel on a stand-in for its few elements.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { initDmNotes } from "../dmnotes.js";

function panel() {
  const els = {};
  const el = (id) => (els[id] ??= { value: "", textContent: "", hidden: false, focus() {}, scrollIntoView() {} });
  el("dmn-form").reset = () => { el("dmn-title").value = ""; el("dmn-text").value = ""; };
  let state = { notebook: [{ id: "n1", title: "A's note" }, { id: "n2", title: "Other" }] };
  const acts = [];
  const nb = initDmNotes({ mount: { set innerHTML(v) {}, querySelector: (q) => el(q.slice(1)) }, state: () => state, isDM: () => true, act: (a) => (acts.push(a), true), busy: () => false });
  nb.refresh();
  const button = (id, what) => {
    const marks = new Set();
    const b = { dataset: { act: what }, textContent: what === "edit" ? "Edit" : "Delete", classList: { add: (c) => marks.add(c), remove: (c) => marks.delete(c), contains: (c) => marks.has(c) } };
    b.closest = (q) => (q === "button" ? b : { dataset: { id } });
    return b;
  };
  return { nb, acts, el, button, tap: (b) => el("dmn-list").onclick({ target: b }), save: () => el("dmn-form").onsubmit({ preventDefault() {} }), at: (s) => { state = s; } };
}

test("after leaving a table, what was typed for it does not overwrite the next table's note of the same id", () => {
  const p = panel();
  p.tap(p.button("n1", "edit"));
  p.el("dmn-title").value = "words for table A";
  p.nb.fresh();
  p.at({ notebook: [{ id: "n1", title: "B's note" }] });
  p.nb.refresh();
  assert.equal(p.el("dmn-title").value, "");
  assert.equal(p.el("dmn-save").textContent, "Add note");
  p.save();
  assert.deepEqual(p.acts, [], "nothing is sent");
  assert.ok(p.el("dmn-list").innerHTML.includes("B&#39;s note"));
});

test("the app clears the panel on leaving a table and on taking a seat at one", () => {
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app.slice(app.indexOf("function reallyLeave")).split("\n}\n")[0], /DMN\.fresh\(\)/);
  assert.match(app, /T = transport; S = null; DMN\.fresh\(\);/);
});

test("Edit asks before it drops a note half written, or changes to another; with nothing typed it just opens", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const p = panel();
  p.el("dmn-title").value = "half written";
  const b = p.button("n1", "edit");
  p.tap(b);
  assert.equal(p.el("dmn-title").value, "half written");
  assert.equal(b.textContent, "Tap again: drop what you wrote");
  p.tap(b);
  assert.equal(p.el("dmn-title").value, "A's note");
  assert.equal(b.textContent, "Edit");
  const other = p.button("n2", "edit");
  p.tap(other);
  assert.equal(p.el("dmn-title").value, "Other", "nothing was changed, so nothing is asked");
  p.el("dmn-text").value = "changed";
  p.tap(b);
  assert.equal(p.el("dmn-text").value, "changed");
  t.mock.timers.tick(3000);
  assert.equal(b.textContent, "Edit", "the question lapses");
});
