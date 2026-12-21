// #1591 (DEBT T278 (1)) over the wire: a hero released while a question about it waits. The rules are in packages/rules/test/release-waiting.test.js; this is the table server's
// part: who is told what, and what `leave` (the server releases a leaving player's heroes with the DM's role, tables.js) does while the question waits.
//   - a player's own release of the hero whose action waits is refused, to that player alone, and nothing is sent to anyone else;
//   - the DM's release of a hero that is only asked is allowed: the player is no longer sent the question, and the DM's answer finishes the other player's action;
//   - a player who leaves while a question about their hero waits (the server releases the leaving player's heroes with the DM's role): a hero that is only asked is released
//     and the DM answers; a hero whose action is the leaver's is refused the release, so the hero stays theirs, the DM is handed a note by the engine (a to-do card and a timeline entry, DEBT T330), and the server releases it as the DM
//     once no question waits on it: after the answer, after an undo of the action, and when a saved table is read in again (DEBT T329, #1592). The server keeps no list for this:
//     a hero is owed a release when its owner is no seat at the table, which is true again after a restart.
// No hidden thing is added by this: the refusal is sent to the player whose hero it is and says nothing the question's own prompt did not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current } from "../../rules/src/engine.js";
import { createTables } from "../src/tables.js";

function client(tables) {
  const raw = [];
  const session = tables.connect({ send: (m) => raw.push(JSON.parse(JSON.stringify(m))) });
  return { raw, session, say: (m) => session.receive(m), last: (t) => raw.findLast((m) => m.t === t), count: (t) => raw.filter((m) => m.t === t).length };
}
// The DM, and Pat and Kim seated. The wizard is Pat's, with Shield on Ask, and the fighter Kim's, beside it; a foe far off keeps the fight going.
function table() {
  const saved = {};
  const tables = createTables({ seed: () => 5, save: (t) => { saved[t.code] = JSON.stringify(t); } });
  const dm = client(tables), pat = client(tables), kim = client(tables);
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  const who = {};
  for (const [name, c] of [["Pat", pat], ["Kim", kim]]) {
    c.say({ t: "join", code, name });
    who[name] = c.last("welcome").userId;
    dm.say({ t: "approve", userId: who[name], ok: true });
  }
  const t = tables.get(code), s = t.state;
  for (const id of Object.keys(s.entities)) if (!["wizard", "fighter", "m1"].includes(id)) delete s.entities[id];
  for (const x of Object.values(s.map.levels[0].tiles)) x.t = "grass";
  Object.assign(s.entities.wizard, { owner: who.Pat, ownerName: "Pat", spells: [...s.entities.wizard.spells, "shield"], reactions: { shield: "ask" } });
  Object.assign(s.entities.fighter, { owner: who.Kim, ownerName: "Kim" });
  s.settings.autoEngage = false;
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  t.seq = (t.seq ?? 0) + 1;
  for (const c of [dm, pat, kim]) c.say({ t: "sync" });
  const act = (c, action) => { const n = c.raw.length; c.say({ t: "act", action }); return c.raw.slice(n).find((m) => m.t === "error")?.error; };
  const must = (c, action) => assert.equal(act(c, action), undefined);
  must(dm, { type: "place", actor: "wizard", to: { q: 0, r: 0 } });
  must(dm, { type: "place", actor: "fighter", to: { q: 1, r: 0 } });
  must(dm, { type: "place", actor: "m1", to: { q: 6, r: 0 } });
  must(dm, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
  for (let i = 0; i < 20 && current(s) !== "fighter"; i++) must(dm, { type: "endTurn", actor: current(s) });
  assert.equal(current(s), "fighter");
  must(kim, { type: "attack", actor: "fighter", target: "wizard", attack: "longsword" });
  assert.equal(s.pending.ask.reactor, "wizard", "Pat's wizard is asked about Shield, on Kim's attack");
  return { tables, t, s, dm, pat, kim, who, act, must, saved, code };
}

test("Kim's hero, whose attack waits, cannot be given up by Kim; only Kim is told why", () => {
  const { s, dm, pat, kim, act } = table();
  const before = { pat: pat.raw.length, dm: dm.raw.length };
  const err = act(kim, { type: "release", entity: "fighter" });
  assert.match(err, /Answer the waiting question first/);
  assert.equal(s.entities.fighter.owner !== null, true);
  assert.equal(pat.raw.length, before.pat, "Pat is sent nothing");
  assert.equal(dm.raw.length, before.dm, "nor the DM");
  assert.match(act(dm, { type: "release", entity: "fighter" }), /Answer the waiting question first/);
});

test("the DM releases the wizard that is asked; Pat is no longer asked, and the DM's answer finishes Kim's attack", () => {
  const { s, dm, pat, kim, act, must } = table();
  assert.match(act(pat, { type: "release", entity: "wizard" }), /Answer the waiting question first/);
  must(dm, { type: "release", entity: "wizard" });
  assert.equal(s.entities.wizard.owner, null);
  const n = s.pending.n;
  assert.match(act(pat, { type: "react", prompt: n, take: null }), /isn't yours to control/);
  must(dm, { type: "react", prompt: n, take: "shield", slot: 1 });
  assert.equal(s.pending, undefined, "the table is not left waiting");
  assert.ok(kim.raw.findLast((m) => m.t === "update").events.some((e) => e.type === "attack" && e.actor === "fighter"), "Kim's attack finished");
});

test("Pat leaves while the question about their wizard waits: the server's release is allowed (it is only asked), and the DM's answer finishes Kim's attack", () => {
  const { s, dm, pat, kim, must } = table();
  assert.ok(s.pending.n > 0, "put to a player");
  pat.say({ t: "leave" });
  assert.equal(s.entities.wizard.owner, null);
  must(dm, { type: "react", prompt: s.pending.n, take: null });
  assert.equal(s.pending, undefined, "the table is not left waiting");
  assert.ok(kim.raw.findLast((m) => m.t === "update").events.some((e) => e.type === "attack" && e.actor === "fighter"), "Kim's attack finished");
});

const eventsOf = (c, from) => c.raw.slice(from).filter((m) => m.t === "update").flatMap((m) => m.events ?? []);

test("Kim leaves while her own attack waits: the release is refused, the DM is told by a note, and the answer frees the fighter at once (DEBT T329)", () => {
  const { s, dm, pat, kim, who, must } = table();
  const was = { pat: pat.raw.length, dm: dm.raw.length };
  kim.say({ t: "leave" });
  assert.equal(s.entities.fighter.owner, who.Kim, "still Kim's: the action waiting is hers, run again as her seat");
  const told = eventsOf(dm, was.dm).filter((e) => e.type === "manual");
  assert.equal(told.length, 1, "the DM is told once");
  assert.match(told[0].text, /^Kim left the table, but .+ is still theirs/);
  assert.equal(pat.raw.slice(was.pat).filter((m) => m.t === "update").length, 0, "Pat is sent no update for it");
  const patAt = pat.raw.length;
  must(dm, { type: "react", prompt: s.pending.n, take: null });
  assert.equal(s.pending, undefined, "the table is not left waiting");
  assert.equal(s.entities.fighter.owner, null, "the server released the hero as soon as nothing waited on it");
  assert.equal(s.entities.fighter.ownerName, null);
  const fromPat = eventsOf(pat, patAt), fromDm = eventsOf(dm, was.dm);
  assert.equal(fromPat.filter((e) => e.type === "released").length, 1, "Pat gets the released event the DM's own release would have sent");
  assert.ok(fromPat.every((e) => e.type !== "manual"), "and no note");
  assert.ok(fromDm.some((e) => e.type === "released" && e.id === "fighter"));
});

test("Kim leaves while her attack waits, and the DM undoes the attack: the fighter is released", () => {
  const { s, dm, pat, who, kim, must } = table();
  kim.say({ t: "leave" });
  assert.equal(s.entities.fighter.owner, who.Kim);
  const patAt = pat.raw.length;
  dm.say({ t: "undo" });
  assert.equal(s.pending, undefined, "the attack is taken back");
  assert.equal(s.entities.fighter.owner, null);
  assert.equal(eventsOf(pat, patAt).filter((e) => e.type === "released").length, 1);
  must(dm, { type: "endTurn", actor: "fighter" });        // the table plays on
});

test("Kim leaves and the DM undoes after answering: the release stays (it is never undone), and the DM can answer the question again (DEBT T330)", () => {
  const { s, dm, pat, kim, must, act } = table();
  kim.say({ t: "leave" });
  must(dm, { type: "react", prompt: s.pending.n, take: null });
  assert.equal(s.entities.fighter.owner, null);
  dm.say({ t: "undo" });
  assert.equal(s.pending, undefined, "the Undo of the answer goes on back past the attack (#2026): the DM is not left on the question");
  dm.say({ t: "redo" });
  assert.ok(s.pending, "a Redo puts the question back, waiting, as it was");
  assert.equal(s.entities.fighter.owner, null, "a release is never undone (history.js): nobody owns the fighter");
  // A player cannot use the way the DM has: Pat is asked, and answering runs Kim's attack, which Pat does not control.
  const patAt = pat.raw.length, before = JSON.stringify(s);
  assert.match(act(pat, { type: "react", prompt: s.pending.n, take: null }), /isn't yours to control/);
  assert.equal(JSON.stringify(s), before, "a refusal changes nothing");
  assert.equal(pat.raw.slice(patAt).filter((m) => m.t === "update").length, 0);
  // The DM's answer is taken, the attack is finished, and the table moves on.
  const dmAt = dm.raw.length;
  must(dm, { type: "react", prompt: s.pending.n, take: null });
  assert.equal(s.pending, undefined, "the table is not left waiting");
  assert.ok(eventsOf(dm, dmAt).some((e) => e.type === "attack" && e.actor === "fighter"), "Kim's attack finished");
  assert.equal(s.entities.fighter.owner, null);
  must(dm, { type: "endTurn", actor: "fighter" });
});

test("the answer can be undone and given again, as often as the DM likes, and the attack's own undo still works", () => {
  const { s, dm, kim, must } = table();
  kim.say({ t: "leave" });
  for (let i = 0; i < 2; i++) {
    must(dm, { type: "react", prompt: s.pending.n, take: null });
    assert.equal(s.pending, undefined);
    dm.say({ t: "undo" });
    assert.equal(s.pending, undefined, "the Undo of the answer goes back past the attack (#2026)");
    dm.say({ t: "redo" });
    assert.ok(s.pending, "a Redo puts the question back");
  }
  dm.say({ t: "undo" });
  assert.equal(s.pending, undefined, "the attack is taken back");
  must(dm, { type: "endTurn", actor: "fighter" });
});

test("the note about a seat that left is in the DM's to-do tray and the timeline, and in no player's view (DEBT T330)", () => {
  const { s, dm, pat, kim, who } = table();
  const was = { pat: pat.raw.length, dm: dm.raw.length };
  kim.say({ t: "leave" });
  const cards = s.todo.cards.filter((c) => c.kind === "manual" && c.name === "A seat that left");
  assert.equal(cards.length, 1, "one card for the DM");
  assert.equal(cards[0].actor, "fighter");
  assert.match(cards[0].text, /^Kim left the table, but .+ is still theirs/);
  assert.ok(s.timeline.some((e) => e.type === "manual" && e.name === "A seat that left"), "and in the timeline");
  assert.equal(s.entities.fighter.owner, who.Kim, "the hero is still held");
  // A DM who comes back later is sent the state with the card in it.
  const sees = (c, from = 0) => JSON.stringify(c.raw.slice(from));
  dm.say({ t: "sync" });
  const sent = dm.raw.findLast((m) => m.t === "update" && m.state)?.state;
  assert.equal(sent.todo.cards.filter((c) => c.name === "A seat that left").length, 1, "a DM who syncs later is sent the card");
  // No player is sent the note, nor the tray, in an update or on a sync.
  pat.say({ t: "sync" });
  assert.doesNotMatch(sees(pat, was.pat), /A seat that left|left the table|todo/);
  // Nothing more is told when the hero is released after the answer: the one note stands, and one card.
  assert.equal(s.todo.cards.filter((c) => c.name === "A seat that left").length, 1);
});

test("while the question still waits the hero is held, and an action that does not answer it does not free it", () => {
  const { s, dm, who, kim, must } = table();
  kim.say({ t: "leave" });
  must(dm, { type: "say", text: "Hold on" });
  assert.equal(s.entities.fighter.owner, who.Kim);
  assert.ok(s.pending);
});

test("a saved table is read in again: the release is re-derived", () => {
  const { s, dm, kim, saved, code, who } = table();
  const token = dm.last("welcome").token;
  kim.say({ t: "leave" });
  const file = JSON.parse(saved[code]);
  assert.equal(file.state.entities.fighter.owner, who.Kim);
  // Read in while the question waits: still held, and released by the DM's answer.
  const again = createTables({ seed: () => 5, load: () => [JSON.parse(JSON.stringify(file))], save: () => {} });
  const t2 = again.get(code);
  assert.equal(t2.state.entities.fighter.owner, who.Kim, "a question waits on it");
  const dm2 = client(again);
  dm2.say({ t: "resume", code, token });
  assert.equal(dm2.last("welcome")?.role, "dm");
  dm2.say({ t: "act", action: { type: "react", prompt: t2.state.pending.n, take: null } });
  assert.equal(dm2.raw.find((m) => m.t === "error"), undefined);
  assert.equal(t2.state.pending, undefined);
  assert.equal(t2.state.entities.fighter.owner, null, "released after the answer, on the table read in again");
  // Read in with no question waiting (the server stopped between the answer and the release): released at once.
  const none = JSON.parse(JSON.stringify(file));
  delete none.state.pending;
  const later = createTables({ seed: () => 5, load: () => [none], save: () => {} });
  assert.equal(later.get(code).state.entities.fighter.owner, null);
  assert.equal(later.get(code).state.entities.fighter.ownerName, null);
  assert.ok(s.pending, "the first table is untouched");
});
