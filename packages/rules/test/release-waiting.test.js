// #1591 (DEBT T278 (1)): a hero released while a question about it waits left the table waiting. `react` runs the waiting action again as the person who sent it
// (`pending.ctx`); once that person no longer controls the creature, every answer was refused as "isn't yours to control" and only an undo freed the table.
//
// The way taken (engine/dm.js `release`, reactions.js `questionOn`): a player may not give up a hero the question is about (the one whose action waits, or the one asked), and
// the DM may not give up the one whose action a PLAYER sent, because the DM's answer would run a player's action with the DM's role (see the last test). The DM may give up a
// hero that is only asked: the question goes to the DM, as an unclaimed hero's does, and the action runs again as its sender, who is unchanged.
// The other way round, a hero claimed while the DM's question about it waits, is pinned at the end.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, current, makeEntity } from "../src/engine.js";
import { derive } from "../src/derive.js";
import { createHistory, mark } from "../src/history.js";
import { noteManual } from "../src/todo.js";
import { questionOn } from "../src/reactions.js";
import { newGame } from "../src/scenario.js";
import { viewPrompt } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" }, KIM = { role: "player", userId: "kim" };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const no = (r, re) => { assert.equal(r.ok, false, "should have been refused"); if (re) assert.match(r.error, re); return r; };
const turnOf = (s, id) => { for (let i = 0; i < 20 && current(s) !== id; i++) ok(apply(s, { type: "endTurn", actor: current(s) }, DM)); assert.equal(current(s), id); };
const answer = (s, take, ctx = DM, slot) => apply(s, { type: "react", prompt: s.pending.n, take, ...(slot !== undefined ? { slot } : {}) }, ctx);
const release = (s, entity, ctx) => apply(s, { type: "release", entity }, ctx);
const KA = { name: "Ka", class: "paladin", level: 5, subclass: "devotion", abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ["athletics", "religion"],
  choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };

// Ka, a paladin Pat plays (or nobody, with `owner: null`), beside a goblin she cannot miss. Her hit asks about Divine Smite, of her player or of the DM. Kim plays the rogue.
function smiteField({ owner = "pat" } = {}) {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["rogue", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.hero = makeEntity(derive(KA).record, { id: "hero", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 }, ...(owner ? { owner, ownerName: "Pat" } : {}) });
  s.entities.rogue.owner = "kim";
  ok(apply(s, { type: "place", actor: "rogue", to: { q: -3, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 1, r: 0 } }, DM));
  Object.assign(s.entities.m1, { hp: 500, maxHp: 500, ac: 1 });
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  turnOf(s, "hero");
  return s;
}
const strike = (s, ctx) => apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, ctx);
const smites = (ev) => ev.filter((e) => e.type === "damage" && e.from === "Divine Smite").length;

test("a player's own release of the hero whose action waits is refused, and the answer then finishes the action", () => {
  const s = smiteField();
  ok(strike(s, PAT));
  assert.equal(s.pending.ask.reactor, "hero");
  assert.equal(s.pending.ctx.userId, "pat");
  assert.deepEqual(questionOn(s, s.entities.hero), { sent: true, asked: true });
  const kept = JSON.stringify(s);
  no(release(s, "hero", PAT), /Answer the waiting question first, or undo/);
  assert.equal(JSON.stringify(s), kept, "a refusal changes nothing");
  assert.equal(s.entities.hero.owner, "pat");
  // The DM's release of it is refused too: the action is Pat's.
  no(release(s, "hero", DM), /Answer the waiting question first, or undo/);
  assert.equal(JSON.stringify(s), kept);
  // The question is still there, and answerable, by Pat and by the DM alike.
  const a = ok(answer(s, "divine-smite", PAT, 1));
  assert.equal(s.pending, undefined);
  assert.equal(smites(a.events), 1, "the action finished with the answer");
  assert.ok(a.events.some((e) => e.type === "damage" && e.target === "m1"));
  // Nothing waits any more: now Pat may give the hero up.
  ok(release(s, "hero", PAT));
  assert.equal(s.entities.hero.owner, null);

  const t = smiteField();
  ok(strike(t, PAT));
  no(release(t, "hero", PAT));
  const b = ok(answer(t, null, DM));                  // the DM answers for the player, who may be gone
  assert.equal(t.pending, undefined);
  assert.ok(b.events.some((e) => e.type === "damage" && e.target === "m1"));
  ok(release(t, "hero", DM));
});

test("another player's hero is not refused: only the one the question is about", () => {
  const s = smiteField();
  ok(strike(s, PAT));
  assert.deepEqual(questionOn(s, s.entities.rogue), { sent: false, asked: false });
  ok(release(s, "rogue", KIM));                      // Kim's rogue has nothing to do with it
  ok(answer(s, null, PAT));
  assert.equal(s.pending, undefined);
});

// The wizard (Pat's), asked about Shield when the fighter (Kim's) swings at it: the action is Kim's, the question Pat's.
function shieldField() {
  const s = newGame(7);
  for (const id of Object.keys(s.entities)) if (!["wizard", "fighter", "m1"].includes(id)) delete s.entities[id];
  for (const t of Object.values(s.map.levels[0].tiles)) t.t = "grass";
  s.settings.autoEngage = false;
  s.entities.wizard.spells.push("shield");
  ok(apply(s, { type: "claim", entity: "wizard", user: "pat", userName: "Pat" }, PAT));
  ok(apply(s, { type: "claim", entity: "fighter", user: "kim", userName: "Kim" }, KIM));
  ok(apply(s, { type: "place", actor: "wizard", to: { q: 0, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "fighter", to: { q: 1, r: 0 } }, DM));
  ok(apply(s, { type: "place", actor: "m1", to: { q: 6, r: 0 } }, DM));      // a foe far off, so the fight goes on
  for (const e of Object.values(s.entities)) e.hp = e.maxHp = 500;
  ok(apply(s, { type: "reactions", actor: "wizard", set: { shield: "ask" } }, PAT));
  ok(apply(s, { type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 }, DM));
  turnOf(s, "fighter");
  return s;
}
const swing = (s) => apply(s, { type: "attack", actor: "fighter", target: "wizard", attack: "longsword" }, KIM);

test("a hero that is only asked: its player may not give it up, the DM may, and the DM's answer finishes the player's action", () => {
  const s = shieldField();
  ok(swing(s));
  assert.equal(s.pending.ask.reactor, "wizard");
  assert.equal(s.pending.ask.trigger, "hit");
  assert.ok(s.pending.n > 0, "put to a player");
  assert.deepEqual(questionOn(s, s.entities.wizard), { sent: false, asked: true });
  assert.deepEqual(questionOn(s, s.entities.fighter), { sent: true, asked: false });
  no(release(s, "wizard", PAT), /Answer the waiting question first/);
  assert.equal(s.entities.wizard.owner, "pat");
  // The DM's release is allowed: the wizard's question is the DM's now, as an unclaimed hero's is.
  ok(release(s, "wizard", DM));
  assert.equal(s.entities.wizard.owner, null);
  assert.equal(s.pending.n > 0, true, "its number is kept: an answer names the number it was asked under");
  assert.equal(viewPrompt(s, DM).reactor, "wizard");
  assert.equal(viewPrompt(s, { userId: "pat", role: "player" })?.n, undefined, "Pat is no longer asked (at most told that the table waits)");
  no(answer(s, "shield", PAT, 1), /isn't yours to control/);
  const was = s.entities.wizard.slots[1];
  // The DM answers; the action runs again as Kim, who still controls the fighter, and finishes.
  const a = ok(answer(s, "shield", DM, 1));
  assert.equal(s.pending, undefined);
  assert.equal(a.events.find((e) => e.type === "reactionAnswered").by, "dm");
  assert.ok(a.events.some((e) => e.type === "attack" && e.actor === "fighter"), "Kim's attack was made");
  assert.ok(a.events.some((e) => e.type === "cast" && e.spell === "shield"));
  assert.equal(s.entities.wizard.slots[1], was - 1, "the slot is spent");
});

test("the player whose action waits may not give up its hero, nor may the DM, while the question is another's", () => {
  const s = shieldField();
  ok(swing(s));
  const kept = JSON.stringify(s);
  no(release(s, "fighter", KIM), /Answer the waiting question first/);
  no(release(s, "fighter", DM), /Answer the waiting question first/);
  assert.equal(JSON.stringify(s), kept);
  // Pat answers; Kim's action finishes; the release is then fine.
  ok(answer(s, null, PAT));
  assert.equal(s.pending, undefined);
  ok(release(s, "fighter", KIM));
});

test("an action the DM sent, whose hero is released: nothing in the way, since the re-run is the DM's either way", () => {
  const s = smiteField();
  ok(strike(s, DM));
  assert.equal(s.pending.ctx.role, "dm");
  no(release(s, "hero", PAT), /Answer the waiting question first/);       // a player's own release is refused whoever sent the action
  ok(release(s, "hero", DM));
  assert.equal(s.entities.hero.owner, null);
  const a = ok(answer(s, "divine-smite", DM, 1));
  assert.equal(s.pending, undefined);
  assert.equal(smites(a.events), 1);
});

test("a companion and a mount lean on their master and rider: the question about them is the master's or rider's too", () => {
  const s = smiteField();
  ok(strike(s, PAT));
  const { hero, m1 } = s.entities;
  // The waiting action is the hero's; make the goblin the hero's companion in the record only, to read `questionOn` (a pending state is data).
  m1.bond = { to: "hero" };
  assert.deepEqual(questionOn(s, m1), { sent: false, asked: false }, "the hero is not the goblin's companion");
  s.pending.action.actor = "m1";
  assert.equal(questionOn(s, hero).sent, true, "a companion's action waits on its master");
  assert.equal(questionOn(s, m1).sent, true);
  assert.equal(questionOn(s, s.entities.rogue).sent, false);
  s.pending.action.actor = "hero"; delete m1.bond;
  m1.riding = { on: "rogue", controlled: true, size: "Medium" }; s.entities.rogue.rider = "m1";
  s.pending.action.actor = "rogue";
  assert.equal(questionOn(s, m1).sent, true, "a controlled mount's action is sent by its rider's player");
  s.pending.ask.reactor = "nobody";
  assert.deepEqual(questionOn(s, hero), { sent: false, asked: false }, "an id that is nothing leans on nobody");
  assert.deepEqual(questionOn({ entities: {} }, hero), { sent: false, asked: false }, "nothing waits");
});

test("claimed while the DM's question waits: the question is the new player's, who answers it, and so may the DM", () => {
  const s = smiteField({ owner: null });
  ok(strike(s, DM));
  const p = s.pending;
  assert.ok(p.n < 0, "numbered from the DM's own counter");
  assert.equal(p.ctx.role, "dm");
  assert.equal(viewPrompt(s, DM).n, p.n);
  const kim = { userId: "kim", role: "player" }, pat = { userId: "pat", role: "player" };
  assert.equal(viewPrompt(s, pat)?.n, undefined, "Pat is told at most that the table waits");
  // Pat has no hero yet and claims Ka while it waits.
  ok(apply(s, { type: "claim", entity: "hero", user: "pat", userName: "Pat" }, PAT));
  assert.equal(s.pending.n, p.n);
  const q = viewPrompt(s, pat);
  assert.equal(q.n, p.n, "the question now reaches Pat");
  assert.equal(q.reactor, "hero");
  assert.equal(viewPrompt(s, kim)?.n, undefined, "and not Kim");
  no(answer(s, null, KIM), /isn't yours to control/);
  // Pat answers it: the action, sent by the DM, runs again as the DM and finishes.
  const a = ok(answer(s, "divine-smite", PAT, 1));
  assert.equal(s.pending, undefined);
  assert.equal(a.events.find((e) => e.type === "reactionAnswered").by, "player");
  assert.equal(smites(a.events), 1);
  assert.equal(s.entities.hero.slots[1], s.entities.hero.slotsMax[1] - 1);

  // The DM's own answer still works after the claim.
  const t = smiteField({ owner: null });
  ok(strike(t, DM));
  ok(apply(t, { type: "claim", entity: "hero", user: "pat", userName: "Pat" }, PAT));
  const b = ok(answer(t, null, DM));
  assert.equal(t.pending, undefined);
  assert.ok(b.events.some((e) => e.type === "damage" && e.target === "m1"));
});

test("claimed while the question waits, and the claimer is then released by the DM: the DM answers", () => {
  const s = smiteField({ owner: null });
  ok(strike(s, DM));
  ok(apply(s, { type: "claim", entity: "hero", user: "pat", userName: "Pat" }, PAT));
  no(release(s, "hero", PAT), /Answer the waiting question first/);                 // the question is now the player's, and is covered as any other
  ok(release(s, "hero", DM));                                                       // the action was the DM's: the re-run is the DM's, so nothing is lost
  ok(answer(s, null, DM));
  assert.equal(s.pending, undefined);
});

test("why the DM may not give up a hero whose action a player sent: run again as the DM, the same action takes the DM's branches", () => {
  // A player's action is run again as its sender on every answer. Run as the DM it would take each `ctx.role === 'dm'` branch of its handler. Here a rider at 0 Hit Points: the player's
  // dismount is refused, the DM's takes it down (movement.js `lifted`). The premise of the refusal, pinned so that it is read again if the handlers change.
  const s = smiteField({ owner: null });
  const { rogue, m1 } = s.entities;
  m1.rider = "rogue"; m1.pos = { ...rogue.pos };
  rogue.riding = { on: "m1", controlled: false, size: m1.size ?? "Medium" };
  rogue.hp = 0;
  const dismount = { type: "dismount", actor: "rogue" };
  no(apply(structuredClone(s), dismount, KIM), /can't move/);
  ok(apply(structuredClone(s), dismount, DM));
});

test("the DM's claim of an owned hero for another player, or for nobody, is a release: refused while a player's action waits on it", () => {
  const s = smiteField();
  ok(strike(s, PAT));
  const kept = JSON.stringify(s);
  no(apply(s, { type: "claim", entity: "hero", user: "kim", userName: "Kim" }, DM), /Answer the waiting question first, or undo/);
  no(apply(s, { type: "claim", entity: "hero" }, DM), /Answer the waiting question first, or undo/);
  assert.equal(JSON.stringify(s), kept, "a refusal changes nothing");
  ok(apply(s, { type: "claim", entity: "hero", user: "pat", userName: "Pat" }, DM));      // the same player: nothing changes hands
  const a = ok(answer(s, null, PAT));
  assert.equal(s.pending, undefined);
  assert.ok(a.events.some((e) => e.type === "damage" && e.target === "m1"));
  ok(apply(s, { type: "claim", entity: "hero", user: "kim", userName: "Kim" }, DM));      // nothing waits now

  // A hero that is only asked may be given to another by the DM: its question follows it, and the sender's action is unchanged.
  const t = shieldField();
  ok(swing(t));
  ok(apply(t, { type: "claim", entity: "wizard", user: "kim", userName: "Kim" }, DM));
  assert.equal(viewPrompt(t, { userId: "kim", role: "player" }).n, t.pending.n);
  ok(answer(t, null, KIM));
  assert.equal(t.pending, undefined);
  // The words name no creature.
  const u = shieldField();
  ok(swing(u));
  assert.doesNotMatch(release(u, "fighter", DM).error, /Fighter|Wizard/i);
  assert.doesNotMatch(release(u, "wizard", PAT).error, /Fighter|Wizard/i);
});

// DEBT T330 (#1600). A release is never undone (history.js), so an undo of the answer can bring a question back whose sender no longer has the hero. The DM stands in then.
test("the sender's hero is nobody's when the question comes back: the DM's answer is taken and the action finishes; a player's is refused", () => {
  const s = smiteField();
  ok(strike(s, PAT));
  s.entities.hero.owner = null; s.entities.hero.ownerName = null;       // what the server's release left, and an undo of the answer does not take back
  const held = JSON.stringify(s);
  no(answer(s, "divine-smite", PAT, 1), /isn't yours to control/);       // Pat is gone, or no longer has it
  no(answer(s, "divine-smite", KIM, 1), /isn't yours to control/);
  assert.equal(JSON.stringify(s), held, "a refusal changes nothing");
  const a = ok(answer(s, "divine-smite", DM, 1));
  assert.equal(s.pending, undefined, "the table is not left waiting");
  assert.equal(a.events.find((e) => e.type === "reactionAnswered").by, "dm");
  assert.equal(smites(a.events), 1, "the action finished with the answer");
  assert.equal(s.entities.hero.owner, null);
});

test("the stood-in re-run is the sender's own, not the DM's: the branches that tell a player from the DM go the player's way", () => {
  // Pat's strike at the goblin asks about Divine Smite. The goblin is then out of the party's knowledge (merged with stone): a player's strike at it is "No such creature",
  // the DM's is not. A re-run as the DM would finish Pat's strike; the stood-in one is Pat's, so it is refused the way Pat's would be, and nothing changes.
  const s = smiteField();
  ok(strike(s, PAT));
  s.entities.hero.owner = null; s.entities.hero.ownerName = null;
  s.entities.m1.melded = { in: "stone" };
  const kept = JSON.stringify(s);
  no(answer(s, "divine-smite", DM, 1), /No such creature/);
  assert.equal(JSON.stringify(s), kept, "the refusal changes nothing; the question still waits");
  // The same question, with the goblin known: the DM's answer is taken, and the question stays the sender's until it is answered.
  delete s.entities.m1.melded;
  ok(answer(s, "divine-smite", DM, 1));
  assert.equal(s.pending, undefined);
  // The run keeps the sender's ctx on the question if it asks again, and the standing-in is never sent in: a ctx with `standIn` from outside is as without it.
  const t = smiteField();
  ok(strike(t, PAT));
  t.entities.hero.owner = null;
  no(apply(t, { type: "react", prompt: t.pending.n, take: null }, { role: "player", userId: "pat", standIn: "hero" }), /isn't yours to control/);
  assert.deepEqual(t.pending.ctx, { role: "player", userId: "pat" });
});

test("a `standIn` sent in a ctx from outside lets nothing by: Pat's own action on Kim's hero is refused and changes nothing", () => {
  const s = smiteField();
  s.entities.hero.owner = "kim"; s.entities.hero.ownerName = "Kim";
  const kept = JSON.stringify(s);
  no(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, { role: "player", userId: "pat", standIn: "hero" }), /isn't yours to control/);
  assert.equal(JSON.stringify(s), kept);
  no(apply(s, { type: "attack", actor: "hero", target: "m1", attack: "longsword" }, PAT), /isn't yours to control/);
});

test("the DM's answer stands in for a sender who lost the hero to another player, and a sender who still has it is run as before", () => {
  const s = smiteField();
  ok(strike(s, PAT));
  s.entities.hero.owner = "kim";                                         // claimed by someone else after Pat's seat went
  no(answer(s, null, PAT), /isn't yours to control/);
  ok(answer(s, null, DM));
  assert.equal(s.pending, undefined);
  // Still Pat's: the action runs again as Pat, who is recorded as its sender when it asks again.
  const t = smiteField();
  ok(strike(t, PAT));
  const was = t.pending.ctx;
  ok(answer(t, null, DM));
  assert.equal(t.pending, undefined);
  assert.deepEqual(was, { role: "player", userId: "pat" });
});

test("the table server's release of a seat's hero (gone: true) while that seat's action waits: the DM gets a note and the hero stays", () => {
  const s = smiteField();
  ok(strike(s, PAT));
  const r = ok(apply(s, { type: "release", entity: "hero", gone: true }, DM));
  assert.equal(s.entities.hero.owner, "pat", "still Pat's");
  assert.deepEqual(r.events.map((e) => e.type), ["manual"]);
  assert.equal(r.events[0].partial, true);
  assert.match(r.events[0].text, /^Pat left the table, but Ka is still theirs/);
  const card = s.todo.cards.find((c) => c.name === "A seat that left");
  assert.ok(card, "a card in the DM's tray");
  assert.equal(card.actor, "hero");
  assert.ok(s.timeline.some((e) => e.type === "manual" && e.name === "A seat that left"));
  assert.ok(s.pending, "the question still waits");
  // The same words again count on the one card.
  ok(apply(s, { type: "release", entity: "hero", gone: true }, DM));
  assert.equal(s.todo.cards.filter((c) => c.name === "A seat that left").length, 1);
  // A player cannot ask for it: `gone` is the DM's, and a player's release is refused as before.
  const kept = JSON.stringify(s);
  no(apply(s, { type: "release", entity: "hero", gone: true }, PAT), /Answer the waiting question first/);
  assert.equal(JSON.stringify(s), kept);
  // The DM's note is not a way round the refusal for a plain release.
  no(release(s, "hero", DM), /Answer the waiting question first/);
  // Nothing waits (answered): the same action is a plain release.
  ok(answer(s, null, DM));
  const rel = ok(apply(s, { type: "release", entity: "hero", gone: true }, DM));
  assert.deepEqual(rel.events.map((e) => e.type), ["released"]);
  assert.equal(s.entities.hero.owner, null);
});

test("`gone` where the hero is only asked, or its action is the DM's, is a plain release", () => {
  const s = shieldField();
  ok(swing(s));
  const r = ok(apply(s, { type: "release", entity: "wizard", gone: true }, DM));
  assert.deepEqual(r.events.map((e) => e.type), ["released"]);
  assert.equal(s.todo?.cards?.some((c) => c.name === "A seat that left") ?? false, false);
  const t = smiteField();
  ok(strike(t, DM));
  assert.deepEqual(ok(apply(t, { type: "release", entity: "hero", gone: true }, DM)).events.map((e) => e.type), ["released"]);
});

// DEBT T340 (#1606). A release is never undone (history.js, LOBBY), so its note is in no undo step. An undo of an older step that changed the tray put the tray back
// whole, as it was before that step, and the note went with it. The tray is now put back by card (history.js, `k`): the cards the step knows are turned back, a card made since stays.
const manual = (s, name) => noteManual(s, { type: "manual", actor: "hero", name, text: `${name}: the DM runs it.` });
const names = (s) => (s.todo?.cards ?? []).map((c) => c.name);
// A step as the server records it: the change, then the step in the history.
function step(s, h, label, change) {
  const before = mark(s);
  change();
  h.record(before, s, label);
}

test("T340: a leave note made after an older step survives the undo of that step, and the redo", () => {
  const s = smiteField(), h = createHistory();
  manual(s, "Old note");                                  // already in the tray, from before the history
  step(s, h, "settled", () => { assert.equal(apply(s, { type: "todoDone", n: s.todo.cards[0].n }, DM).ok, true); });
  assert.deepEqual(names(s), []);
  step(s, h, "made", () => manual(s, "Newer note"));
  const n0 = s.todo.n;
  ok(strike(s, PAT));                                     // the hit's question waits (not a step: the test only needs the question)
  ok(apply(s, { type: "release", entity: "hero", gone: true }, DM));
  assert.deepEqual(names(s), ["Newer note", "A seat that left"]);
  const noteN = s.todo.cards.at(-1).n;
  assert.ok(noteN > n0);
  // Undo the step that made "Newer note", then the one that settled "Old note": the leave note stays through both, and the tray's counter is not put back under it.
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["A seat that left"]);
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["Old note", "A seat that left"]);
  assert.ok(s.todo.n >= noteN, "a number given is never given again");
  assert.ok(s.pending, "the question still waits");
  assert.equal(s.entities.hero.owner, "pat");
  // Redo brings the steps' own changes back and keeps the note, too.
  assert.ok(h.redo(s));
  assert.deepEqual(names(s), ["A seat that left"]);
  assert.ok(h.redo(s));
  assert.deepEqual(names(s), ["Newer note", "A seat that left"]);
  // A card made later takes a number no card has.
  manual(s, "Last");
  assert.equal(new Set(s.todo.cards.map((c) => c.n)).size, s.todo.cards.length);
});

test("T340: a note made while no tray existed before the step survives the undo of that step", () => {
  const s = smiteField(), h = createHistory();
  delete s.todo;
  step(s, h, "made", () => manual(s, "First note"));
  ok(strike(s, PAT));
  ok(apply(s, { type: "release", entity: "hero", gone: true }, DM));
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["A seat that left"]);
  assert.ok(h.redo(s));
  assert.deepEqual(names(s), ["First note", "A seat that left"]);
  // And with no note outside the history, an undo takes the tray away as it always did.
  const t = smiteField(), g = createHistory();
  delete t.todo;
  const was = JSON.stringify(t);
  step(t, g, "made", () => manual(t, "First note"));
  assert.ok(g.undo(t));
  assert.equal(JSON.stringify(t), was, "byte for byte");
});

test("T340: an ordinary undo of a step that made a card still takes that card away", () => {
  const s = smiteField(), h = createHistory();
  manual(s, "Old note");
  const was = JSON.stringify(s);
  step(s, h, "made", () => manual(s, "New note"));
  step(s, h, "made again", () => manual(s, "New note"));            // counts on the same card, and comes up as new
  assert.equal(s.todo.cards.find((c) => c.name === "New note").count, 2);
  assert.ok(h.undo(s));
  assert.equal(s.todo.cards.find((c) => c.name === "New note").count, undefined);
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["Old note"]);
  assert.equal(JSON.stringify(s), was, "byte for byte, the counter too");
});

test("T340: undo, a note made outside history, then redo: every card number is its own", () => {
  const s = smiteField(), h = createHistory();
  step(s, h, "made", () => manual(s, "Step note"));
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), []);
  ok(strike(s, PAT));
  ok(apply(s, { type: "release", entity: "hero", gone: true }, DM));          // the note takes the number the step's card had
  assert.deepEqual(names(s), ["A seat that left"]);
  assert.ok(h.redo(s));
  assert.deepEqual(names(s).sort(), ["A seat that left", "Step note"]);
  const ns = s.todo.cards.map((c) => c.n);
  assert.equal(new Set(ns).size, ns.length, "no two cards share a number");
  assert.ok(s.todo.n >= Math.max(...ns, ...s.todo.cards.map((c) => c.up)), "the counter is above every number");
  // Done names one card only (the question is answered first: Done waits for it).
  ok(answer(s, null, DM));
  ok(apply(s, { type: "todoDone", n: s.todo.cards.find((c) => c.name === "Step note").n }, DM));
  assert.deepEqual(names(s), ["A seat that left"]);
  // And the undo of the step again still keeps the note.
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["A seat that left"]);
});

test("T340: applying a step does not change the tray a pin holds, and an `o` op keeps no other key", () => {
  const s = smiteField(), h = createHistory();
  manual(s, "Old note");
  const before = mark(s);
  s.todo.cards = [];
  h.record(before, s, "settled");
  const pinned = JSON.stringify(before.tree.todo);
  assert.ok(h.undo(s));
  s.todo.cards[0].count = 9;                                 // the state's own tray, changed in place after the undo
  assert.equal(JSON.stringify(before.tree.todo), pinned, "the tray in the mark is not shared with the state");
  // An `o` op (a step that only moved a key) puts the keys as they were and keeps no other, as before: only the tray is kept.
  const t = smiteField(), g = createHistory();
  const was = mark(t), hero = t.entities.hero, owner = hero.owner;
  delete hero.owner; hero.owner = owner;
  g.record(was, t, "owner moved");
  hero.stranger = 1;
  assert.ok(g.undo(t));
  assert.equal(t.entities.hero.stranger, undefined);
});

// DEBT T346 (#1607). A rewind to a pin puts the whole state back; the tray is carried by card as an undo does it: a card the history made since the pin goes, a card made outside it stays.
// A pin as the server takes it when a fight begins: the state as it is, kept with `track`.
const pin = (s, h) => h.track({ type: "startEncounter" }, [{ type: "encounterStart" }], mark(s), s);
const leaveNote = (s) => { ok(strike(s, PAT)); ok(apply(s, { type: "release", entity: "hero", gone: true }, DM)); ok(answer(s, null, DM)); };
const numbersOk = (s) => {
  const ns = s.todo.cards.map((c) => c.n);
  assert.equal(new Set(ns).size, ns.length, "no two cards share a number");
  assert.ok(s.todo.n >= Math.max(0, ...ns, ...s.todo.cards.map((c) => c.up)), "the counter is above every number");
};

test("T346: a note made after the fight's pin survives a rewind to the fight, its undo and redo; a card the history made does not", () => {
  const s = smiteField(), h = createHistory();
  step(s, h, "made", () => manual(s, "Before the fight"));
  pin(s, h);
  step(s, h, "made", () => manual(s, "History card"));
  leaveNote(s);                                                    // the note made outside history
  step(s, h, "made", () => manual(s, "Later history card"));
  assert.deepEqual(names(s), ["Before the fight", "History card", "A seat that left", "Later history card"]);
  const outsideN = s.todo.cards[2].n;
  const was = JSON.stringify(s);
  assert.ok(h.rewind(s, "fight"));
  assert.deepEqual(names(s), ["Before the fight", "A seat that left"], "the history's cards went, the note stayed");
  assert.equal(s.todo.cards[1].n, outsideN, "under its own number");
  numbersOk(s);
  const rewound = JSON.stringify(s);
  // The undo of the rewind brings back all of it, the note once.
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s), was, "byte for byte");
  assert.ok(h.redo(s));
  assert.equal(JSON.stringify(s), rewound, "byte for byte");
  // A note made after the rewind is kept by its undo, and by the redo after that.
  manual(s, "After the rewind");
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["Before the fight", "History card", "A seat that left", "Later history card", "After the rewind"]);
  assert.ok(h.redo(s));
  assert.deepEqual(names(s), ["Before the fight", "A seat that left", "After the rewind"]);
  numbersOk(s);
  // The note is still not the history's: a second rewind to the same pin, and one after an undo and redo of the first, carry it.
  assert.ok(h.undo(s));
  assert.ok(h.rewind(s, "fight"));
  assert.deepEqual(names(s), ["Before the fight", "A seat that left", "After the rewind"]);
  numbersOk(s);
});

test("T346: a rewind where no card was made outside history is the same as it was, with the tray or without one", () => {
  const s = smiteField(), h = createHistory();
  delete s.todo;
  pin(s, h);
  step(s, h, "made", () => manual(s, "History card"));
  const was = JSON.stringify(s);
  assert.ok(h.rewind(s, "fight"));
  assert.equal(s.todo, undefined, "no tray, as at the pin");
  assert.ok(h.undo(s));
  assert.equal(JSON.stringify(s), was, "byte for byte");
  assert.ok(h.redo(s));
  assert.equal(s.todo, undefined);
  // And with a tray at the pin and a card the history made after it.
  const t = smiteField(), g = createHistory();
  manual(t, "Old");
  pin(t, g);
  const pinned = JSON.stringify(t.todo);
  step(t, g, "made", () => manual(t, "New"));
  assert.ok(g.rewind(t, "fight"));
  assert.equal(JSON.stringify(t.todo), pinned);
});

test("T346: a note made while the pin held no tray survives the rewind, and an undo of the rewind keeps a note made after it", () => {
  const s = smiteField(), h = createHistory();
  delete s.todo;
  step(s, h, "other", () => { s.clock = (s.clock ?? 0) + 1; });
  pin(s, h);
  step(s, h, "made", () => manual(s, "History card"));
  leaveNote(s);
  assert.ok(h.rewind(s, "fight"));
  assert.deepEqual(names(s), ["A seat that left"]);
  numbersOk(s);
  manual(s, "After");
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["History card", "A seat that left", "After"]);
  numbersOk(s);
  assert.ok(h.redo(s));
  assert.deepEqual(names(s), ["A seat that left", "After"]);
});

test("T346: a carried note whose number a pinned card has is renumbered, above every number", () => {
  const s = smiteField(), h = createHistory();
  step(s, h, "made", () => manual(s, "Pinned card"));              // number 1
  step(s, h, "other", () => { s.clock = (s.clock ?? 0) + 1; });
  pin(s, h);
  assert.ok(h.undo(s)); assert.ok(h.undo(s));                       // back before the card: the counter is back at 0 and number 1 is free
  assert.deepEqual(names(s), []);
  leaveNote(s);                                                    // takes number 1 again
  assert.equal(s.todo.cards[0].n, 1);
  assert.ok(h.rewind(s, "fight"));
  assert.deepEqual(names(s), ["Pinned card", "A seat that left"]);
  numbersOk(s);
  assert.notEqual(s.todo.cards[1].n, 1, "renumbered");
  assert.equal(s.todo.cards[0].n, 1, "the pinned card keeps its own");
  // Done names one card.
  step(s, h, "settled", () => ok(apply(s, { type: "todoDone", n: s.todo.cards[1].n }, DM)));
  assert.deepEqual(names(s), ["Pinned card"]);
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["Pinned card", "A seat that left"]);
  assert.ok(h.undo(s));
  assert.deepEqual(names(s), ["A seat that left"]);
});

test("T346: a history dumped and restored still finds the note; a dump from before this reads no note and replaces the tray as it did", () => {
  const s = smiteField(), h = createHistory();
  step(s, h, "made", () => manual(s, "Before the fight"));
  pin(s, h);
  leaveNote(s);
  step(s, h, "made", () => manual(s, "Later history card"));
  const d = JSON.parse(JSON.stringify(h.dump()));
  const a = structuredClone(s), b = structuredClone(s);
  const back = createHistory(), old = createHistory();
  assert.equal(back.restore(d), true);
  assert.ok(back.rewind(a, "fight"));
  assert.deepEqual(names(a), ["Before the fight", "A seat that left"]);
  delete d.todo;
  assert.equal(old.restore(d), true);
  assert.ok(old.rewind(b, "fight"));
  assert.deepEqual(names(b), ["Before the fight"], "a history that never read the tray finds no card made outside it");
  // A damaged reading is not kept either, and refuses nothing else.
  for (const bad of [{ tray: "1", outside: [] }, { tray: [1], outside: ["1"] }, [], null, 3]) {
    const x = JSON.parse(JSON.stringify(h.dump()));
    x.todo = bad;
    const g = createHistory();
    assert.equal(g.restore(x), true, JSON.stringify(bad));
    const c = structuredClone(s);
    assert.ok(g.rewind(c, "fight"));
    assert.deepEqual(names(c), ["Before the fight"]);
  }
});

test("T346: a note made before the pin is not carried twice by a rewind, with a recorded step after it or none", () => {
  for (const recorded of [true, false]) {
    const s = smiteField(), h = createHistory();
    step(s, h, "first", () => { s.clock = (s.clock ?? 0) + 1; });  // the history has read the tray (empty)
    manual(s, "H0");
    leaveNote(s);                                                  // outside history, before the pin
    if (recorded) step(s, h, "other", () => { s.clock = (s.clock ?? 0) + 1; });
    pin(s, h);
    step(s, h, "made", () => manual(s, "History card"));
    const was = JSON.stringify(s);
    assert.ok(h.rewind(s, "fight"));
    assert.deepEqual(names(s), ["H0", "A seat that left"], `recorded: ${recorded}`);
    numbersOk(s);
    assert.ok(h.undo(s));
    assert.equal(JSON.stringify(s), was);
    assert.ok(h.redo(s));
    assert.deepEqual(names(s), ["H0", "A seat that left"]);
    // It is still outside the history: a second rewind keeps it once.
    assert.ok(h.undo(s));
    assert.ok(h.rewind(s, "fight"));
    assert.deepEqual(names(s), ["H0", "A seat that left"]);
    numbersOk(s);
  }
});
