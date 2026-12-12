// #1726: the `object` event says which state an object left (`was`), so the log can say "unlocked"; never a hidden state, which would tell a player what a covered thing was.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { twin } from "../../server/test/twin.js";
import { CONTENT } from "../src/content/index.js";
import { apply, current } from "../src/engine.js";
import * as H from "../src/hex.js";
import { newMap } from "../src/map.js";
import { newGame } from "../src/scenario.js";

// ---- the log's words and the Ritual choice live in the client, which imports the rules as ./shared: lay the two side by side in a temporary folder, as the client's own tests do ----
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), "objwas-"));
cpSync(join(here, "../src"), join(tmp, "shared"), { recursive: true });
cpSync(join(here, "../../client"), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { objectLogWords } = await import(pathToFileURL(join(tmp, "logview.js")));
const { rankExplore, spellRow } = await import(pathToFileURL(join(tmp, "actionpanel.js")));
const dist = null, n = (id) => `<${id}>`;

const DM = { role: "dm", userId: "dm" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function floor(objects) {
  const tiles = Object.fromEntries(H.range({ q: 0, r: 0 }, 6).map((h) => [H.col(h), { t: "stone" }]));
  const s = newGame(8);
  ok(apply(s, { type: "loadMap", map: newMap({ id: "floor", name: "A floor", starts: [{ q: -4, r: 0 }], levels: [{ id: "ground", name: "Ground", z: 0, tiles }], objects }) }, DM));
  return s;
}
const thing = (id, def, q, r, state) => ({ id, def, level: "ground", at: { q, r }, state: state ?? CONTENT.objects[def].initial });
const objectEvents = (r) => r.events.filter((e) => e.type === "object");

test("a chest taken out of locked tells the state it left, and so does one locked again", () => {
  const s = floor([thing("c1", "chest", 2, 0, "locked")]);
  const open = objectEvents(ok(apply(s, { type: "setObject", object: "c1", state: "closed" }, DM)));
  assert.equal(open.length, 1);
  assert.equal(open[0].was, "locked");
  assert.equal(open[0].state, "closed");
  const shut = objectEvents(ok(apply(s, { type: "setObject", object: "c1", state: "locked" }, DM)));
  assert.equal(shut[0].was, "closed");
});

test("an object taken out of a hidden state does not tell it: no `was` for a covered pit or a secret door", () => {
  const s = floor([thing("p1", "pit-trap", 2, 0), { ...thing("d1", "secret-door", 3, 0), edge: 5 }]);
  assert.equal(s.map.objects.find((o) => o.id === "p1").state, "hidden");
  for (const [id, to] of [["p1", "found"], ["d1", "closed"]]) {
    const ev = objectEvents(ok(apply(s, { type: "setObject", object: id, state: to }, DM)));
    assert.equal(ev.length, 1);
    assert.equal(ev[0].state, to);
    assert.ok(!("was" in ev[0]), `${id}: left a hidden state, so it says nothing of it`);
  }
  // From a state that is not hidden it is told again.
  const back = objectEvents(ok(apply(s, { type: "setObject", object: "p1", state: "open" }, DM)));
  assert.equal(back[0].was, "found");
});


// #1726: Knock and a key take a chest out of `locked` into `closed`: the log says it is unlocked, not that it is "now closed" (which reads as a lid shut).
test('log words: a chest out of locked says unlocked, into locked says locked, and anything else is the state it is now', () => {
  const chest = { type: 'object', object: 'c1', name: 'Strongbox', stateName: 'closed' };
  assert.equal(objectLogWords({ ...chest, state: 'closed', was: 'locked' }, n, dist), 'The strongbox is unlocked.');
  assert.equal(objectLogWords({ ...chest, state: 'closed', was: 'locked', actor: 'p1' }, n, dist), '<p1>: the strongbox is unlocked.');
  assert.equal(objectLogWords({ ...chest, state: 'locked', stateName: 'locked', was: 'closed' }, n, dist), 'The strongbox is locked.');
  assert.equal(objectLogWords({ ...chest, state: 'closed', was: 'open' }, n, dist), 'The strongbox is now closed.', 'shut after being open: still closed');
  assert.equal(objectLogWords({ ...chest, state: 'closed' }, n, dist), 'The strongbox is now closed.', 'no `was` (a hidden state it left): the state it is now');
  assert.equal(objectLogWords({ ...chest, state: 'broken', stateName: 'broken open', was: 'locked' }, n, dist), 'The strongbox is now broken open.', 'forced is not unlocked');
});

// #1726: a prepared Ritual spell out of a fight is not held back by an empty slot level (it is cast as a Ritual, no slot), says which it is, and in a fight is the slot cast again.
test('a ritual spell row: castable with no slot left outside a fight (no slot, 10 min), greyed in a fight; one not prepared is not offered', () => {
  const s = newGame(7), w = s.entities.wizard;
  w.spells.push('detect-magic');
  w.slots = { ...w.slots, 1: 0 };
  const row = () => rankExplore(s, w).find((r) => r.id === 'ritual:detect-magic');
  assert.equal(row().why, '', 'no slot left: the Ritual needs none');
  assert.match(row().sub, /no slot/);
  assert.equal(spellRow(s, w, 'detect-magic').why, '');
  assert.ok(!rankExplore(s, w).some((r) => r.id === 'ritual:alarm'), 'only what is prepared');
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  const cur = s.entities[current(s)];
  Object.assign(cur, { spells: ['detect-magic'], slots: { 1: 0 }, slotsMax: { 1: 1 } });
  assert.match(spellRow(s, cur, 'detect-magic').why, /no level 1 spell slots left/i, 'in a fight a Ritual is not cast: the slot rule');
  assert.match(rankExplore(s, cur).find((r) => r.id === 'ritual:detect-magic').sub, /Slot/);
});

// ---- What an object was (#1726): the `object` event says which state it left, so the log can say "unlocked", but never a hidden one. The hidden thing is that state itself. The object has two hidden states (covered, and
// buried, which nobody can tell apart); in one world it is covered, in the other buried, and the DM brings it to the same open state. The players are sent the object only once it is in a state anyone sees, and must
// be told nothing of which it left: with `was` sent from a hidden state the two worlds differ by that one field. ----
const TWO_COVERS = { id: "twin-two-covers", name: "Hatch", kind: "thing", source: "Hextable", tier: "auto", checked: false, initial: "hidden", find: { to: "open" }, use: [], text: "A hatch the party has not found.",
  states: { hidden: { name: "covered", blocks: [], hidden: true }, buried: { name: "buried", blocks: [], hidden: true }, open: { name: "open", blocks: [] } } };
test("object was: an object the DM brings out of a hidden state is sent the same whichever hidden state it was in, and a chest out of locked is told as locked", () => {
  CONTENT.objects[TWO_COVERS.id] = TWO_COVERS;
  try {
    const put = (state) => (w) => {
      w.state.map.objects.push({ id: "hatch", def: TWO_COVERS.id, level: w.state.map.levels[0].id, at: { q: 1, r: 1 }, state });
    };
    const r = twin({
      players: ["Pat"],
      setup(w) {
        const s = w.state;
        for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
        w.must({ type: "setting", key: "autoEngage", value: false });
        for (const [id, q, rr] of [["fighter", -8, 0], ["rogue", -8, 1], ["cleric", 0, 0], ["wizard", -8, 2]]) w.must({ type: "place", actor: id, to: { q, r: rr } });
        Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat" });
        s.map.objects.push({ id: "box", def: "chest", level: s.map.levels[0].id, at: { q: 2, r: 1 }, state: "locked" });
        w.putIn();
      },
      steps: [
        { by: "dm", act: { type: "setObject", object: "hatch", state: "open" } },
        { by: "dm", act: { type: "setObject", object: "box", state: "closed" } },
        { by: "Pat", send: { type: "sync" } },
      ],
    }, { hide: put("buried"), plain: put("hidden") });
    const told = (raw, id) => raw.Pat.flatMap((m) => m.events ?? []).filter((e) => e.type === "object" && e.object === id);
    const hatch = told(r.hidden.raw, "hatch"), box = told(r.hidden.raw, "box");
    assert.equal(r.hidden.w.state.map.objects.find((o) => o.id === "hatch").state, "open", "the hidden case happened: the buried hatch was brought out");
    assert.equal(hatch.length, 1, "Pat is told the hatch is open");
    assert.ok(!("was" in hatch[0]), "and not what it was");
    assert.equal(box.length, 1);
    assert.equal(box[0].was, "locked", "a state anyone sees is told");
  } finally { delete CONTENT.objects[TWO_COVERS.id]; }
});
