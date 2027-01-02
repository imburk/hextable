// The rewards of a fight: XP and loot (docs/specs/table-ui.md, Decision 4, E4 to E9).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, PACKS } from "../src/content/index.js";
import { lintPack } from "../src/content/schema.js";
import { apply, up } from "../src/engine.js";
import { createHistory, describeStep, mark } from "../src/history.js";
import { migrate, VERSION } from "../src/migrate.js";
import { parseCoins } from "../src/market.js";
import { foeCarry, levelForXp, lootPlan, nothingToGive, readLoot, specName, xpFor } from "../src/rewards.js";
import { newGame } from "../src/scenario.js";
import { diff, snapshot } from "../src/patch.js";
import { playerView, view, viewEvents } from "../src/view.js";

const DM = { role: "dm", userId: "dm" };
const PAT = { role: "player", userId: "pat" };
const ok = (res) => { assert.ok(res.ok, res.error); return res; };
const no = (res, re) => { assert.equal(res.ok, false); assert.match(res.error, re); return res; };
const pcs = (s) => Object.values(s.entities).filter((e) => e.kind === "pc");
const foesIn = (s) => s.encounter.order.map((o) => s.entities[o.id]).filter((e) => e.side === "foe");

// Win a fight by the DM's hand: every foe in it takes as much damage as it has Hit Points.
function win(s, { hide } = {}) {
  ok(apply(s, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 }, DM));
  const foes = foesIn(s), events = [];
  if (hide) s.entities[hide].hiding = { dc: 30 };               // one foe hides by Stealth (set directly for the test)
  for (const f of foes) if (s.encounter) events.push(...ok(apply(s, { type: "harm", actor: f.id, amount: f.hp }, DM)).events);
  assert.equal(s.encounter, null, "the fight is won");
  return { foes, events };
}
const sum = (foes) => foes.reduce((n, f) => n + CONTENT.monsters[f.tpl].xp, 0);

test("the Character Advancement table is pack data, linted; a monster must carry its XP", () => {
  assert.deepEqual(CONTENT.advancement.levels.map((r) => r.xp), [0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000]);
  assert.deepEqual(CONTENT.advancement.levels.map((r) => r.prof), [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6]);
  assert.deepEqual([xpFor(1), xpFor(4), xpFor(20), levelForXp(0), levelForXp(899), levelForXp(900), levelForXp(400000)], [0, 2700, 355000, 1, 2, 3, 20]);
  assert.deepEqual(lintPack(PACKS[0]), []);
  const bad = structuredClone(CONTENT.advancement); bad.levels[3].xp = 100;
  assert.ok(lintPack({ ...PACKS[0], advancement: bad }).some((p) => p.startsWith("advancement:")));
  const { xp, ...noXp } = CONTENT.monsters.wolf; void xp;
  assert.ok(lintPack({ pack: PACKS[0].pack, monsters: [noXp] }).some((p) => /xp must be/.test(p)));
});

test("a party character carries XP: its level's threshold at the start, kept across a new sheet", () => {
  const s = newGame(5);
  for (const e of pcs(s)) assert.equal(e.xp, xpFor(e.level));
  assert.deepEqual([s.conclusion, s.settings.conclusion, s.settings.xpShare], [null, "dm", "split"]);
  assert.equal(s.entities.m1.xp, undefined, "a monster's XP is the pack's, not carried");
});

test("a won fight makes a conclusion from the pack's XP, for the DM only, and players see that one waits", () => {
  const s = newGame(5);
  const { foes, events } = win(s);
  const c = s.conclusion;
  assert.ok(c && !c.published);
  assert.deepEqual(events.filter((e) => e.type === "conclusionReady"), [{ type: "conclusionReady", fight: c.fight }]);
  assert.equal(c.result, "victory");
  assert.equal(c.where, "The valley");
  assert.deepEqual(c.foes.map((f) => f.id).sort(), foes.map((f) => f.id).sort());
  assert.ok(c.foes.every((f) => f.counts), "the defeated count");
  assert.equal(c.xp.base, sum(foes));
  const alive = pcs(s).filter((e) => !e.dead);
  for (const e of alive) assert.equal(c.xp.per[e.id], Math.floor(sum(foes) / alive.length));
  // Players: a marker, nothing more; the event that made it is not theirs.
  assert.deepEqual(playerView(s).conclusion, { id: c.id, fight: c.fight, pending: true });
  assert.deepEqual(viewEvents(events, s, PAT).filter((e) => /conclusion/.test(e.type)), []);
  assert.deepEqual(view(s, DM).conclusion, c);
});

test("conclusion edits: foes counted, bonus lines with reasons, shares, loot; each is checked, a refused one changes nothing", () => {
  const s = newGame(5);
  const { foes } = win(s);
  const party = s.conclusion.party, [a, b] = party;
  const edit = (e, ctx = DM) => apply(s, { type: "conclusion", edit: e }, ctx);
  ok(edit({ foes: { [foes[0].id]: false } }));
  assert.equal(s.conclusion.xp.base, sum(foes) - CONTENT.monsters[foes[0].tpl].xp);
  const r = ok(edit({ bonus: [{ amount: 50, reason: "Freed the prisoner" }] }));
  assert.deepEqual(r.events, [{ type: "conclusionEdited", fight: s.conclusion.fight }]);
  assert.deepEqual(s.conclusion.xp.bonus.map((x) => [x.amount, x.reason]), [[50, "Freed the prisoner"]]);
  const each = Math.floor((s.conclusion.xp.base + 50) / party.length);
  assert.equal(s.conclusion.xp.per[a], each);
  ok(edit({ per: { [b]: 7 } }));
  ok(edit({ foes: { [foes[0].id]: true } }));
  assert.equal(s.conclusion.xp.per[b], 7, "a share set by hand stays as set");
  assert.equal(s.conclusion.xp.per[a], Math.floor((sum(foes) + 50) / party.length));
  ok(edit({ per: { [b]: null } }));
  assert.equal(s.conclusion.xp.per[b], s.conclusion.xp.per[a], "null gives it back to the engine");
  ok(edit({ loot: { add: [{ name: "Shortbow", to: a }, { name: "gp", qty: 35, from: "Goblin Warrior 1" }, { name: "Rope" }] } }));
  const [bow, gold, rope] = s.conclusion.loot;
  assert.deepEqual([bow.name, bow.qty, bow.to, gold.qty, gold.from, gold.to], ["Shortbow", 1, a, 35, "Goblin Warrior 1", null]);
  ok(edit({ loot: { remove: [rope.id], assign: { [gold.id]: b } } }));
  assert.deepEqual(s.conclusion.loot.map((l) => [l.name, l.to]), [["Shortbow", a], ["gp", b]]);

  const whole = JSON.stringify(s);
  for (const [bad, re] of [
    [{ foes: { nobody: true } }, /not in the fight/],
    [{ foes: { [foes[0].id]: "yes" } }, /true or false/],
    [{ bonus: [{ amount: 10 }] }, /reason/],
    [{ bonus: [{ amount: -5, reason: "x" }] }, /whole number/],
    [{ bonus: Array.from({ length: 21 }, () => ({ amount: 1, reason: "r" })) }, /at most 20/],
    [{ per: { m1: 5 } }, /not in the fight/],
    [{ per: { [a]: 1.5 } }, /whole number/],
    [{ loot: { add: [{ name: "x".repeat(61) }] } }, /at most 60/],
    [{ loot: { add: [{ name: "Rope", qty: 0 }] } }, /quantity/],
    [{ loot: { add: [{ name: "Rope", to: "m1" }] } }, /character who was in the fight/],
    [{ loot: { remove: ["l999"] } }, /No such loot/],
    [{ loot: { add: Array.from({ length: 39 }, () => ({ name: "Coin" })) } }, /At most 40/],
    [{ loot: { add: [{ name: "Rope" }], assign: { l999: a } } }, /No such loot/],
    [{ xp: 5 }, /no "xp"/],
  ]) { no(edit(bad), re); assert.equal(JSON.stringify(s), whole, JSON.stringify(bad)); }
  no(edit({ bonus: [] }, PAT), /Only the DM can settle the rewards/);
  no(apply(s, { type: "conclusion", publish: true, skip: true }, DM), /one of them/);
  assert.equal(JSON.stringify(s), whole);
});

test("publish: XP into each character's total, loot into gear, the record and a public chronicle; levelReady at a threshold", () => {
  const s = newGame(5);
  win(s);
  const [a, b] = s.conclusion.party;
  s.entities[a].xp = 290;                                       // 10 short of level 2
  ok(apply(s, { type: "conclusion", edit: { bonus: [{ amount: 100, reason: "Freed the prisoner" }], loot: { add: [{ name: "Shortbow", to: a }, { name: "Arrow", qty: 20, to: b }, { name: "gp", qty: 35 }] } } }, DM));
  const per = { ...s.conclusion.xp.per }, beforeB = s.entities[b].xp;
  const r = ok(apply(s, { type: "conclusion", publish: true }, DM));
  assert.equal(s.entities[a].xp, 290 + per[a]);
  assert.equal(s.entities[b].xp, beforeB + per[b]);
  assert.ok(r.events.some((e) => e.type === "xp" && e.id === a && e.amount === per[a] && e.total === 290 + per[a]));
  assert.deepEqual(r.events.filter((e) => e.type === "levelReady"), [{ type: "levelReady", id: a, level: levelForXp(290 + per[a]) }]);
  assert.equal(s.entities[a].level, 1, "levelling up stays the DM's action");
  assert.ok(s.entities[a].gear.includes("Shortbow"));
  assert.ok(s.entities[b].gear.includes("Arrow x20"));
  assert.deepEqual(r.events.filter((e) => e.type === "gear").map((e) => [e.id, e.item, e.why]), [[a, "Shortbow", "loot"], [b, "Arrow x20", "loot"]]);
  const rec = r.events.find((e) => e.type === "conclusion");
  assert.equal(rec.fight, s.conclusion.fight);
  const chron = r.events.find((e) => e.type === "chronicle");
  assert.deepEqual([chron.public, chron.tags, chron.title], [true, ["fight"], "A fight at The valley: won"]);
  assert.match(chron.text, /Found: Shortbow, Arrow x20, gp x35/);
  assert.ok(s.timeline.some((e) => e.type === "conclusion") && s.timeline.some((e) => e.type === "chronicle" && e.tags.includes("fight")));
  assert.equal(s.conclusion.published, true);
  no(apply(s, { type: "conclusion", publish: true }, DM), /no rewards waiting/);
  // What players see now: the published shape.
  const pv = playerView(s).conclusion;
  assert.equal(pv.published, true);
  assert.deepEqual(pv.xp, { bonus: [{ amount: 100, reason: "Freed the prisoner" }], per });
  assert.equal(pv.loot.length, 3);
  assert.equal(pv.xp.base, undefined);
  assert.ok(pv.foes.every((f) => f.xp === undefined && f.tpl === undefined));
  const seen = viewEvents(r.events, s, PAT);
  assert.equal(seen.find((e) => e.type === "chronicle").fight, chron.fight, "a player's chronicle of the fight keeps `fight` (the log reads it)");
  assert.notEqual(chron.fight, undefined);
  assert.deepEqual(seen.map((e) => e.type).sort(), ["chronicle", "conclusion", "gear", "gear", "levelReady", ...seen.filter((e) => e.type === "xp").map(() => "xp")].sort());
});

test("skip clears the conclusion; under the settings it is published at once, or none is made; defeat and stalemate make none", () => {
  let s = newGame(5);
  win(s);
  const r = ok(apply(s, { type: "conclusion", skip: true }, DM));
  assert.equal(s.conclusion, null);
  assert.deepEqual(viewEvents(r.events, s, PAT), [{ type: "conclusionSkipped", fight: r.events[0].fight }]);
  no(apply(s, { type: "conclusion", skip: true }, DM), /no rewards waiting/);

  s = newGame(5);
  ok(apply(s, { type: "setting", key: "conclusion", value: "auto" }, DM));
  ok(apply(s, { type: "setting", key: "xpShare", value: "full" }, DM));
  const xp0 = s.entities.fighter.xp, { foes } = win(s);
  assert.equal(s.conclusion.published, true);
  assert.equal(s.entities.fighter.xp, xp0 + sum(foes), "full: each gets the whole amount");

  s = newGame(5);
  ok(apply(s, { type: "setting", key: "conclusion", value: "off" }, DM));
  win(s);
  assert.equal(s.conclusion, null);
  no(apply(s, { type: "setting", key: "conclusion", value: "maybe" }, DM), /can be/);

  s = newGame(5);
  ok(apply(s, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 }, DM));
  for (const e of pcs(s)) { if (!s.encounter) break; e.hp = 0; e.cond.stable = {}; }
  ok(apply(s, { type: "harm", actor: "fighter", amount: 999 }, DM));
  assert.equal(s.encounter, null);
  assert.equal(s.timeline.findLast((e) => e.type === "encounterEnd").result, "defeat");
  assert.equal(s.conclusion, null, "defeat makes no conclusion");
});

test("a dead character's share starts at 0, and the living divide it", () => {
  const s = newGame(5);
  ok(apply(s, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 }, DM));
  ok(apply(s, { type: "setHp", actor: "rogue", hp: 0 }, DM));
  ok(apply(s, { type: "harm", actor: "rogue", amount: 999 }, DM));
  assert.ok(s.entities.rogue.dead);
  const foes = foesIn(s);
  for (const f of foes) if (s.encounter) ok(apply(s, { type: "harm", actor: f.id, amount: f.hp }, DM));
  const alive = s.conclusion.party.filter((id) => !s.entities[id].dead);
  assert.equal(s.conclusion.xp.per.rogue, 0);
  for (const id of alive) assert.equal(s.conclusion.xp.per[id], Math.floor(sum(foes) / alive.length));
});

test("a hero who is only down gets a share, as the rest do (#1824)", () => {
  const s = newGame(5);
  ok(apply(s, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 }, DM));
  ok(apply(s, { type: "setHp", actor: "rogue", hp: 0 }, DM));
  assert.ok(!s.entities.rogue.dead);
  const foes = foesIn(s);
  for (const f of foes) if (s.encounter) ok(apply(s, { type: "harm", actor: f.id, amount: f.hp }, DM));
  assert.ok(s.conclusion, "the fight is won");
  assert.ok(!s.entities.rogue.dead && s.entities.rogue.hp === 0);
  assert.equal(s.conclusion.xp.per.rogue, Math.floor(sum(foes) / s.conclusion.party.filter((id) => !s.entities[id].dead).length));
  assert.ok(s.conclusion.xp.per.rogue > 0);
});

test("every conclusion action is undoable exactly", () => {
  const s = newGame(5), h = createHistory();
  win(s);
  for (const action of [
    { type: "conclusion", edit: { bonus: [{ amount: 10, reason: "Clever" }], loot: { add: [{ name: "Rope", to: "fighter" }] } } },
    { type: "conclusion", publish: true },
  ]) {
    const before = mark(s), was = JSON.stringify(s);
    const res = ok(apply(s, action, DM));
    h.record(before, s, describeStep(action, res.events, before, s));
    const after = JSON.stringify(s);
    h.undo(s);
    assert.equal(JSON.stringify(s), was);
    h.redo(s);
    assert.equal(JSON.stringify(s), after);
  }
  assert.deepEqual(h.list(), ["The rewards were given out", "The rewards were changed"]);
});

test("leaks: before publishing players learn no XP figure, no loot and no count of hidden foes; after it, no hidden foe", () => {
  const s = newGame(5);
  const hidden = "m4";
  const before = snapshot(playerView(s));
  const { events } = win(s, { hide: hidden });
  assert.ok(s.conclusion.foes.some((f) => f.id === hidden && f.counts));
  const name = s.entities[hidden].name;
  const edits = ok(apply(s, { type: "conclusion", edit: { bonus: [{ amount: 75, reason: "Secret bonus" }], loot: { add: [{ name: "Cursed amulet", to: "fighter" }] } } }, DM)).events;
  // The view, the patch from before the fight, and the events.
  const pv = playerView(s), patch = diff(before, snapshot(pv), pv);
  const told = JSON.stringify({ c: pv.conclusion, patch: patch.top?.conclusion ?? null, ev: viewEvents([...events, ...edits], s, PAT) });
  for (const secret of ["Secret bonus", "Cursed amulet", "\"xp\"", "\"per\"", "\"base\"", "\"foes\"", "\"loot\""]) assert.ok(!told.includes(secret), `leaked before publishing: ${secret}`);
  assert.deepEqual(pv.conclusion, { id: s.conclusion.id, fight: s.conclusion.fight, pending: true });
  // Publish: the hidden wolf is neither listed nor named, live or in the record.
  const pub = ok(apply(s, { type: "conclusion", publish: true }, DM)).events;
  const after = JSON.stringify({ c: playerView(s).conclusion, ev: viewEvents(pub, s, PAT), tl: viewEvents(s.timeline, s, PAT) });
  assert.ok(!after.includes(`"${hidden}"`), "no id of the hidden foe");
  assert.ok(!after.includes(name), "no name of the hidden foe");
  assert.equal(playerView(s).conclusion.foes.length, s.conclusion.foes.length - 1);
  assert.ok(after.includes("Secret bonus"), "the bonus the DM published is theirs now");
});

test("gear events reach players for their own creatures, with why; another creature's never", () => {
  const s = newGame(5);
  ok(apply(s, { type: "claim", entity: "rogue", user: "pat", userName: "Pat" }, PAT));
  const mine = ok(apply(s, { type: "give", actor: "rogue", item: "Rope" }, DM)).events;
  assert.deepEqual(viewEvents(mine, s, PAT), [{ type: "gear", id: "rogue", item: "Rope", why: "dm" }]);
  ok(apply(s, { type: "reveal", actor: "m1", hidden: true }, DM));
  const theirs = ok(apply(s, { type: "give", actor: "m1", item: "Key" }, DM)).events;
  assert.deepEqual(viewEvents(theirs, s, PAT), []);
});

test("migration 18 to 19: XP from each character's level, no conclusion, the two settings; a damaged conclusion is dropped", () => {
  const s = newGame(5);
  s.version = 18;
  for (const e of pcs(s)) delete e.xp;
  s.entities.fighter.level = 5;
  delete s.conclusion; delete s.settings.conclusion; delete s.settings.xpShare;
  migrate(s);
  assert.equal(s.version, VERSION);
  assert.ok(VERSION >= 19);                   // 20 since magic items (#189)
  assert.equal(s.entities.fighter.xp, 6500);
  assert.equal(s.entities.rogue.xp, xpFor(s.entities.rogue.level));
  assert.equal(s.entities.m1.xp, undefined);
  assert.deepEqual([s.conclusion, s.settings.conclusion, s.settings.xpShare], [null, "dm", "split"]);
  const again = JSON.stringify(s);
  migrate(s);
  assert.equal(JSON.stringify(s), again, "safe to run twice");
  const t = newGame(5);
  win(t);
  const good = structuredClone(t.conclusion);
  migrate(t);
  assert.deepEqual(t.conclusion, good, "a whole conclusion is kept");
  t.conclusion.loot = "lots";
  migrate(t);
  assert.equal(t.conclusion, null);
  assert.ok(pcs(t).every((e) => up(e) || e.dead || e.hp === 0));
});

test("foeCarry lists what the defeated foes had on them; a tap's loot line marks it added; publishing takes nothing off the foe, and players are sent none of it (#1914)", () => {
  const carried = (hide) => {
    const s = newGame(5);
    ok(apply(s, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 }, DM));
    const ids = foesIn(s).map((f) => f.id);
    if (hide) {
      ok(apply(s, { type: "give", actor: ids[0], item: "Rusty key" }, DM));
      ok(apply(s, { type: "give", actor: ids[0], item: "Defender" }, DM));
      ok(apply(s, { type: "give", actor: ids[1], item: "Rusty key" }, DM));
      ok(apply(s, { type: "give", actor: ids[1], item: "Rusty key" }, DM));
      ok(apply(s, { type: "give", actor: ids[1], coins: { gp: 35, sp: 5 } }, DM));
    }
    for (const id of ids) ok(apply(s, { type: "harm", actor: id, amount: s.entities[id].hp }, DM));
    return { s, ids };
  };
  const { s, ids } = carried(true);
  assert.equal(s.encounter, null);
  let list = foeCarry(s, s.conclusion);
  assert.deepEqual(list.map((f) => f.id), [ids[0], ids[1]], "only foes that carry something");
  assert.deepEqual(list[0].lines, [{ name: "Rusty key", qty: 1, added: 0 }, { name: "Defender", qty: 1, item: "defender", added: 0 }]);
  assert.deepEqual(list[1].lines, [{ name: "Rusty key", qty: 2, added: 0 }, { name: "5 sp, 35 gp", qty: 1, coins: true, added: 0 }], "coins from the smallest kind up");
  // One tap: a line by name, a pack item as that item. It then shows as added; the other foe's key is still to add.
  ok(apply(s, { type: "conclusion", edit: { loot: { add: [{ name: "Defender", qty: 1, item: "defender" }, { name: "Rusty key", qty: 1 }] } } }, DM));
  list = foeCarry(s, s.conclusion);
  assert.equal(s.conclusion.loot[0].item, "defender");
  assert.deepEqual(list[0].lines.map((l) => l.added), [1, 1], "the first foe's key and its Defender are the ones added");
  assert.deepEqual(list[1].lines.map((l) => l.added), [0, 0], "the second foe's two keys are still to add");
  // Publishing takes nothing off a foe, and the foe is no longer named by a loot line.
  const before = structuredClone([s.entities[ids[0]].gear, s.entities[ids[1]].gear, s.entities[ids[1]].coins]);
  ok(apply(s, { type: "conclusion", publish: true }, DM));
  assert.deepEqual([s.entities[ids[0]].gear, s.entities[ids[1]].gear, s.entities[ids[1]].coins], before);
  // What players are sent of the record is the same whether the foes carried anything or not.
  const plain = carried(false).s, line = (st) => JSON.stringify(playerView(st).conclusion.loot.map(({ name, qty }) => [name, qty]));
  ok(apply(plain, { type: "conclusion", edit: { loot: { add: [{ name: "Defender", qty: 1, item: "defender" }, { name: "Rusty key", qty: 1 }] } } }, DM));
  ok(apply(plain, { type: "conclusion", publish: true }, DM));
  assert.equal(line(s), line(plain));
  const shape = (st) => JSON.stringify(playerView(st).conclusion, (k, v) => (k === "id" || k === "fight" || k === "rounds" ? undefined : v));
  assert.equal(shape(s).replace(/"(name|id|from)":"[^"]*"/g, ""), shape(plain).replace(/"(name|id|from)":"[^"]*"/g, ""), "same record to a player, foe gear or none");
  assert.ok(!JSON.stringify(playerView(s).conclusion).includes("35 gp"), "the foe's coins are not in the players' record");
});

test("a quantity written in a loot name is the line's quantity, and a pack item's name is that item (#2087)", () => {
  const potion = (qty) => ({ name: "Potion of Healing", qty, item: "potion-of-healing" });
  for (const name of ["Potion of Healing x2", "potion of healing ×2", "2x Potion of Healing", "2 potions of healing", "Potions of Healing (x2)"]) assert.deepEqual(readLoot(name), potion(2), name);
  assert.deepEqual(readLoot("2 potions of healing", 3), potion(6));
  assert.deepEqual(readLoot("Silver plate x6"), { name: "Silver plate", qty: 6 });
  for (const name of ["35 gp", "10 foot pole", "Net 10 x 10", "Rope x0", "2 potions of mead"]) assert.deepEqual(readLoot(name), { name, qty: 1 }, name);
});

test("looted potions are items on the holder's sheet, and drinking one takes one; a waiting line saved with x2 in its name is read so (#2087)", () => {
  const s = newGame(5);
  const id = ok(apply(s, { type: "setSheet", sheet: { name: "Vee", class: "fighter", level: 1, abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, weapons: ["longbow"] } }, DM)).events.find((e) => e.type === "spawned").id;
  win(s);
  if (!s.conclusion.party.includes(id)) s.conclusion.party.push(id);
  ok(apply(s, { type: "conclusion", edit: { loot: { add: [{ name: "Potion of Healing x2", to: id }, { name: "Silver plate", qty: 6, to: id }] } } }, DM));
  assert.deepEqual(s.conclusion.loot.map((l) => [l.name, l.qty, l.item]), [["Potion of Healing", 2, "potion-of-healing"], ["Silver plate", 6, undefined]]);
  s.conclusion.loot.push({ id: "l99", name: "Potion of Healing (greater) x2", qty: 1, to: id });      // as a save before #2087 held it
  ok(apply(s, { type: "conclusion", publish: true }, DM));
  const held = (item) => s.entities[id].sheet.items.filter((x) => x.item === item);
  assert.deepEqual([held("potion-of-healing").length, held("potion-of-healing-greater").length], [2, 2]);
  assert.ok(s.entities[id].gear.includes("Silver plate x6") && !s.entities[id].gear.some((g) => /Potion/.test(g)));
  ok(apply(s, { type: "use", actor: id, item: held("potion-of-healing")[0].id, which: 0 }, DM));
  assert.equal(held("potion-of-healing").length, 1);
});

test("foeCarry reads a quantity in a foe's gear, and the loot line it sends marks it added (#2087)", () => {
  const s = newGame(5);
  ok(apply(s, { type: "give", actor: "m1", item: "Dagger x2" }, DM));
  win(s);
  const lines = () => foeCarry(s, s.conclusion).find((f) => f.id === "m1").lines.filter((l) => l.name === "Dagger");
  assert.deepEqual(lines(), [{ name: "Dagger", qty: 2, added: 0 }]);
  ok(apply(s, { type: "conclusion", edit: { loot: { add: [{ name: "Dagger", qty: 2 }] } } }, DM));
  assert.equal(lines()[0].added, 2);
});

// #2305 (play test 29 Dec, finding 2): "20 gp" and "Spell Scroll of Shield" typed as found became two lines of text on a sheet.
const held = () => {
  const s = newGame(5);
  win(s);
  const [a, b] = s.conclusion.party;
  const edit = (loot) => apply(s, { type: "conclusion", edit: { loot } }, DM);
  const publish = () => apply(s, { type: "conclusion", publish: true }, DM);
  return { s, a, b, edit, publish, plan: (i) => lootPlan(s, s.conclusion, s.conclusion.loot[i]) };
};

test("a line that is only coins is read as coins, and nothing else is (#2305)", () => {
  for (const [words, purse] of [["20 gp", { gp: 20 }], ["20 GP and 5 sp", { gp: 20, sp: 5 }], ["5 sp, 35 gp", { sp: 5, gp: 35 }], ["1,500 gp.", { gp: 1500 }], ["3 gold pieces & 2 cp", { gp: 3, cp: 2 }], ["2 gp + 3 gp", { gp: 5 }], ["1 pp, and 1 ep", { pp: 1, ep: 1 }]]) assert.deepEqual(parseCoins(words), purse, words);
  for (const words of ["gp", "35", "20 gp each", "a bag with 20 gp", "gem worth 50 gp", "20 gpand 5 sp", "20 gp and", "0 gp", "-5 gp", "1.5 gp", "20 gems", "", undefined]) assert.equal(parseCoins(words), null, String(words));
});

test("a name the game knows is that thing; where several fit, they are choices and none is picked (#2305)", () => {
  const one = (words, spec, name) => assert.deepEqual(readLoot(words), { name, qty: 1, ...spec }, words);
  for (const words of ["Spell Scroll of Shield", "scroll of shield", "Spell Scroll (Shield)", "spell scroll: Shield"]) one(words, { item: "spell-scroll", spell: "shield" }, "Spell Scroll (Shield)");
  for (const words of ["+1 longsword", "Longsword +1", "Longsword, +1", "+1 Longswords"]) one(words, { item: "weapon-plus-1", base: "longsword" }, "Longsword +1");
  one("+2 chain mail", { item: "armor-plus-2", base: "chain-mail" }, "Chain Mail +2");
  one("+1 leather", { item: "armor-plus-1", base: "leather-armor" }, "Leather Armor +1");
  one("+1 shield", { item: "shield-plus-1" }, "Shield +1");
  one("Potion of Fire Resistance", { item: "potion-of-resistance", type: "fire" }, "Potion of Resistance (Fire)");
  assert.deepEqual(readLoot("2 spell scrolls of shield"), { name: "Spell Scroll (Shield)", qty: 2, item: "spell-scroll", spell: "shield" });
  const crossbow = readLoot("+1 crossbow");
  assert.equal(crossbow.item, undefined, "no guess");
  assert.deepEqual(crossbow.choices.map(specName).sort(), ["Hand Crossbow +1", "Heavy Crossbow +1", "Light Crossbow +1"]);
  assert.equal(readLoot("+1 pick").item, undefined, "a part of one name is still for the DM to pick");
  assert.equal(readLoot("+1 pick").choices.length, 1);
  assert.ok(readLoot("Potion of Resistance").choices.length > 5);
  const defender = readLoot("Defender");
  assert.equal(defender.item, "defender", "a named item without its base is that item still");
  assert.ok(defender.choices.some((c) => specName(c) === "Defender (Longsword)"));
  for (const words of ["Scroll of Protection", "Spell Scroll of Nothing", "+4 longsword", "+1 spoon", "Shortbow", "old map"]) assert.deepEqual(readLoot(words), { name: words, qty: 1 }, words);
});

test("publishing puts typed coins in the holder's purse, shares them among the living where nobody is named, and a typed scroll is a scroll (#2305)", () => {
  const { s, a, b, edit, publish, plan } = held();
  s.entities[a].coins = { gp: 200 };
  ok(edit({ add: [{ name: "20 gp", to: a }, { name: "Spell Scroll of Shield", to: a }, { name: "5 gp and 3 sp" }] }));
  assert.deepEqual(plan(0), { as: "coins", shares: [{ id: a, coins: { gp: 20 } }], qty: 1 });
  assert.equal(plan(1).as, "item");
  const living = s.conclusion.party.filter((id) => !s.entities[id].dead);
  assert.deepEqual(plan(2).shares.map((x) => x.id), living);
  assert.equal(plan(2).shares.reduce((n, x) => n + (x.coins.gp ?? 0), 0), 5);
  assert.equal(plan(2).shares.reduce((n, x) => n + (x.coins.sp ?? 0), 0), 3);
  const before = structuredClone(living.map((id) => s.entities[id].coins ?? {})), gear = structuredClone(s.entities[a].gear);
  const said = plan(2).shares;
  const r = ok(publish());
  assert.equal(s.entities[a].coins.gp, 220 + said[0].coins.gp);
  living.slice(1).forEach((id, i) => assert.equal(s.entities[id].coins?.gp ?? 0, (before[i + 1].gp ?? 0) + (said[i + 1]?.coins.gp ?? 0)));
  assert.deepEqual(s.entities[a].gear, gear, "no line of text for either");
  assert.deepEqual(s.entities[a].sheet.items.at(-1), { id: s.entities[a].sheet.items.at(-1).id, item: "spell-scroll", spell: "shield" });
  const coins = r.events.filter((e) => e.type === "coins");
  assert.ok(coins.every((e) => e.why === "loot"));
  assert.equal(coins.find((e) => e.id === a).given.gp, 20 + said[0].coins.gp);
  assert.deepEqual(viewEvents(r.events, s, PAT).filter((e) => e.type === "coins"), coins);
  assert.deepEqual(playerView(s).conclusion.loot.map((l) => l.name), ["20 gp", "Spell Scroll (Shield)", "5 gp and 3 sp"]);
  void b;
});

test("a line kept as words stays words through publishing; it can be read again, and a pick is checked (#2305)", () => {
  const { s, a, edit, publish, plan } = held();
  ok(edit({ add: [{ name: "20 gp", to: a }, { name: "Potion of Healing", to: a }, { name: "+1 crossbow", to: a }] }));
  const [coins, potion, bow] = s.conclusion.loot.map((l) => l.id);
  ok(edit({ set: { [coins]: { words: true }, [potion]: { words: true } } }));
  assert.deepEqual(plan(0), { as: "words", kept: true, could: true });
  assert.equal(s.conclusion.loot[1].item, undefined);
  ok(edit({ set: { [potion]: { words: false } } }));
  assert.equal(s.conclusion.loot[1].item, "potion-of-healing");
  ok(edit({ set: { [potion]: { words: true } } }));
  assert.equal(plan(2).as, "choose");
  for (const how of [{ item: "weapon-plus-1" }, { item: "weapon-plus-1", base: "nothing" }, { item: "spell-scroll", spell: "nothing" }, { item: "nothing" }, { words: "yes" }, { words: true, item: "defender" }, {}, null]) no(edit({ set: { [bow]: how } }), /Keep the line as words/);
  no(edit({ set: { l999: { words: true } } }), /No such loot/);
  no(apply(s, { type: "conclusion", edit: { loot: { set: { [bow]: { words: true } } } } }, PAT), /Only the DM/);
  ok(edit({ set: { [bow]: plan(2).choices.find((c) => c.base === "heavy-crossbow") } }));
  assert.equal(s.conclusion.loot[2].name, "Heavy Crossbow +1");
  const purse = structuredClone(s.entities[a].coins);
  ok(publish());
  assert.deepEqual(s.entities[a].coins, purse);
  assert.ok(s.entities[a].gear.includes("20 gp") && s.entities[a].gear.includes("Potion of Healing"));
  assert.equal(s.entities[a].sheet.items.at(-1).base, "heavy-crossbow");
});

test("several matches that the DM never picked are kept as the words typed (#2305)", () => {
  const { s, a, edit, publish } = held();
  ok(edit({ add: [{ name: "+1 crossbow", to: a }] }));
  ok(publish());
  assert.ok(s.entities[a].gear.includes("+1 crossbow"));
});

test("a full purse says so and is left as it is while the others are paid; more than any purse holds is words (#2305)", () => {
  const { s, a, b, edit, publish, plan } = held();
  s.entities[a].coins = { gp: 9_999_990 };
  delete s.entities[b].coins;
  ok(edit({ add: [{ name: "5 gp", to: a }, { name: "20 gp", to: a }, { name: "4 gp" }, { name: "20,000,000 gp", to: a }] }));
  assert.ok(!plan(0).shares[0].full, "the first fits");
  assert.equal(plan(1).shares[0].full, true, "with the first, the second does not");
  assert.deepEqual(plan(3), { as: "words", over: true });
  const mine = plan(2).shares.find((x) => x.id === a), theirs = plan(2).shares.find((x) => x.id === b);
  const r = ok(publish());
  assert.equal(s.entities[a].coins.gp, 9_999_995 + (mine.full ? 0 : mine.coins.gp));
  assert.equal(s.entities[b].coins.gp, theirs.coins.gp, "the others are paid");
  assert.ok(s.entities[a].gear.includes("20 GP (the purse is full)"));
  assert.ok(r.events.some((e) => e.type === "gear" && e.id === a && e.item === "20 GP (the purse is full)"));
  assert.ok(s.entities[a].gear.includes("20,000,000 gp"));
});

test("rewards with coins pay once: a second publish is refused, and undoing the publish takes the coins back (#2305)", () => {
  const { s, a, edit, publish } = held(), h = createHistory();
  s.entities[a].coins = { gp: 200 };
  ok(edit({ add: [{ name: "20 gp", to: a }, { name: "7 sp" }] }));
  const purses = () => JSON.stringify(s.conclusion.party.map((id) => s.entities[id].coins ?? null));
  const was = purses(), before = mark(s), res = ok(publish());
  h.record(before, s, describeStep({ type: "conclusion", publish: true }, res.events, before, s));
  const paid = purses();
  assert.equal(s.entities[a].coins.gp, 220);
  no(publish(), /no rewards waiting/);
  assert.equal(purses(), paid);
  h.undo(s);
  assert.equal(purses(), was);
  assert.equal(s.conclusion.published, false);
  h.redo(s);
  assert.equal(purses(), paid, "once, not twice");
  h.undo(s);
  ok(publish());
  assert.equal(purses(), paid);
});

test("keep as words keeps the words as typed, not the game's name for the thing (#2305)", () => {
  const { s, a, edit, publish, plan } = held();
  ok(edit({ add: [{ name: "spell scroll of shield", to: a }, { name: "2 potions of healing", to: a }, { name: "+1 crossbow", to: a }] }));
  const [scroll, potions, bow] = s.conclusion.loot.map((l) => l.id);
  assert.deepEqual(s.conclusion.loot.map((l) => [l.name, l.qty]), [["Spell Scroll (Shield)", 1], ["Potion of Healing", 2], ["+1 crossbow", 1]]);
  ok(edit({ set: { [bow]: plan(2).choices[0] } }));
  ok(edit({ set: { [scroll]: { words: true }, [potions]: { words: true }, [bow]: { words: true } } }));
  assert.deepEqual(s.conclusion.loot.map((l) => [l.name, l.qty]), [["spell scroll of shield", 1], ["2 potions of healing", 1], ["+1 crossbow", 1]]);
  ok(edit({ set: { [potions]: { words: false } } }));
  assert.deepEqual([s.conclusion.loot[1].name, s.conclusion.loot[1].qty], ["Potion of Healing", 2]);
  ok(edit({ set: { [potions]: { words: true } } }));
  const t = migrate(JSON.parse(JSON.stringify(s)));
  assert.equal(t.version, VERSION);
  assert.deepEqual(t.conclusion, s.conclusion, "the flag and the words come through a save");
  ok(publish());
  for (const words of ["spell scroll of shield", "2 potions of healing", "+1 crossbow"]) assert.ok(s.entities[a].gear.includes(words), words);
});

test("rewards saved before coins were read still settle, and an old line that is coins pays (#2305)", () => {
  const { s, a } = held();
  s.conclusion.loot.push({ id: "l90", name: "35 gp", qty: 2, to: a }, { id: "l91", name: "Spell Scroll of Shield", qty: 1, to: a }, { id: "l92", name: "Rope", qty: 1, to: a });
  const t = migrate(JSON.parse(JSON.stringify(s)));
  ok(apply(t, { type: "conclusion", publish: true }, DM));
  assert.equal(t.entities[a].coins.gp, (s.entities[a].coins?.gp ?? 0) + 70);
  assert.equal(t.entities[a].sheet.items.at(-1).spell, "shield");
  assert.ok(t.entities[a].gear.includes("Rope"));
});

test("a pick made of anything but words is refused and changes nothing (#2305, review)", () => {
  const { s, a, edit, publish } = held();
  ok(edit({ add: [{ name: "+1 crossbow", to: a }, { name: "Rope", to: a }] }));
  const [bow, rope] = s.conclusion.loot.map((l) => l.id), before = structuredClone(s);
  for (const how of [{ item: "weapon-plus-1", base: ["longsword"] }, { item: ["defender"], base: "longsword" }, { item: "spell-scroll", spell: ["shield"] }, { item: "potion-of-resistance", type: ["fire"] }, { item: "defender", base: { toString: null } }]) {
    no(edit({ set: { [bow]: how } }), /Keep the line as words/);
    no(edit({ set: { [rope]: { words: true }, [bow]: how } }), /Keep the line as words/);      // the good half of a refused edit is not kept
  }
  assert.deepEqual(s, before);
  ok(publish());
  assert.ok(s.entities[a].gear.includes("+1 crossbow"));
});

test("coins held by a hero since removed are shared among the living who took part, and the plan says so (#2305, review)", () => {
  const { s, a, edit, publish, plan } = held();
  ok(edit({ add: [{ name: "8 gp", to: a }, { name: "Potion of Healing", to: a }] }));
  delete s.entities[a];
  const living = s.conclusion.party.filter((id) => s.entities[id] && !s.entities[id].dead);
  assert.deepEqual(plan(0).shares.map((x) => x.id), living);
  const gp = () => living.reduce((n, id) => n + (s.entities[id].coins?.gp ?? 0), 0), was = gp();
  ok(publish());
  assert.equal(gp(), was + 8);
  assert.deepEqual(s.conclusion.loot.map((l) => l.to), [null, null], "the record names no holder who is gone");
});

test("a line whose name says another thing than its item is shown as what will land (#2305, review)", () => {
  const { s, a, edit, publish, plan } = held();
  ok(edit({ add: [{ name: "Spell Scroll of Shield", item: "spell-scroll", spell: "fireball", to: a }, { name: "+1 longsword", item: "defender", base: "greatsword", to: a },
    { name: "20 gp", item: "potion-of-healing", to: a }, { name: "The old king's blade", item: "defender", base: "longsword", to: a }] }));
  assert.deepEqual(s.conclusion.loot.map((l) => l.name), ["Spell Scroll (Fireball)", "Defender", "Potion of Healing", "The old king's blade"]);
  assert.equal(plan(0).spec.spell, "fireball");
  assert.equal(plan(3).spec.item, "defender");
  const r = ok(publish());
  assert.deepEqual(s.entities[a].sheet.items.slice(-4).map((x) => [x.item, x.spell ?? x.base]), [["spell-scroll", "fireball"], ["defender", "greatsword"], ["potion-of-healing", undefined], ["defender", "longsword"]]);
  assert.deepEqual(r.events.filter((e) => e.type === "gear").map((e) => e.item), ["Spell Scroll (Fireball)", "Defender", "Potion of Healing", "The old king's blade"]);
});

test("an empty loot line is told what is missing, and nothing changes (#2389)", () => {
  const s = newGame(5);
  win(s);
  for (const name of ["", "   ", undefined]) {
    const before = JSON.stringify(s.conclusion);
    const r = no(apply(s, { type: "conclusion", edit: { loot: { add: [{ name, qty: 1 }] } } }, DM), /./);
    assert.equal(r.error, "Type what was found first.", JSON.stringify(name));
    assert.equal(JSON.stringify(s.conclusion), before);
  }
});

test("rewards with nothing in them are marked empty for players, until the DM adds something (#2443)", () => {
  const s = newGame(5);
  ok(apply(s, { type: "startEncounter", center: s.entities.m1.pos, radius: 30 }, DM));
  ok(apply(s, { type: "endEncounter" }, DM));
  assert.equal(nothingToGive(s.conclusion), true);
  assert.equal(playerView(s).conclusion.empty, true);
  ok(apply(s, { type: "conclusion", edit: { bonus: [{ amount: 50, reason: "Talked them down" }] } }, DM));
  assert.equal(nothingToGive(s.conclusion), false);
  assert.equal(playerView(s).conclusion.empty, undefined);
  // A foe down that the party never knew of does not show the line: players are told what they would be without it.
  const f = s.conclusion.foes[0];
  ok(apply(s, { type: "conclusion", edit: { bonus: [], foes: { [f.id]: true } } }, DM));
  s.conclusion.foes[0].seen = false;
  assert.equal(playerView(s).conclusion.empty, true);
});

// A fight over the foes still standing: those of `kill` die (by id), then the DM ends it unless that won it.
function skirmish(s, kill = [], { hide = [] } = {}) {
  ok(apply(s, { type: "startEncounter", center: s.entities.m1.dead ? s.entities.fighter.pos : s.entities.m1.pos, radius: 30 }, DM));
  for (const id of hide) s.entities[id].hidden = true;        // set directly: the party knows nothing of it as it dies
  for (const id of kill) if (s.encounter) ok(apply(s, { type: "harm", actor: id, amount: s.entities[id].hp }, DM));
  if (s.encounter) ok(apply(s, { type: "endEncounter" }, DM));
}
const foeIds = (s) => Object.values(s.entities).filter((e) => e.side === "foe").map((e) => e.id);

test("unsettled rewards outlast the next fight: kept when it gives nothing, carried on when it gives something (#2459)", () => {
  const s = newGame(5);
  const [x, y, ...rest] = foeIds(s);
  skirmish(s, [x]);
  const first = s.conclusion.fight, [a] = s.conclusion.party;
  ok(apply(s, { type: "conclusion", edit: { bonus: [{ amount: 50, reason: "Freed the prisoner" }], per: { [a]: 7 }, loot: { add: [{ name: "Shortbow", to: a }] }, foes: { [y]: true } } }, DM));
  const held = structuredClone(s.conclusion), seen = playerView(s).conclusion;

  skirmish(s);
  assert.deepEqual(s.conclusion, held, "nothing to give: as it was, the DM's edits with it");
  assert.deepEqual(playerView(s).conclusion, seen);

  skirmish(s, [y, rest[0]]);
  const c = s.conclusion, xpOf = (id) => CONTENT.monsters[s.entities[id].tpl].xp;
  assert.ok(c.fight > first && !c.published);
  assert.equal(new Set(c.foes.map((f) => f.id)).size, c.foes.length, "a foe is listed once");
  assert.deepEqual(c.foes.filter((f) => f.counts).map((f) => f.id).sort(), [x, y, rest[0]].sort());
  assert.equal(c.xp.base, xpOf(x) + xpOf(y) + xpOf(rest[0]), "the foe the DM had ticked is not counted twice");
  assert.deepEqual([c.xp.bonus, c.loot], [held.xp.bonus, held.loot]);
  const n = c.party.length;
  assert.equal(c.xp.per[c.party[1]], Math.floor((c.xp.base + 50) / n));
  assert.equal(c.xp.per[a], 7 + Math.floor(xpOf(rest[0]) / n), "a share set by hand takes the new fight's share on top");
});

test("a death the party knows nothing of is carried into waiting rewards without showing to players (#2459)", () => {
  const after = (kill) => {
    const s = newGame(5), [x, y] = foeIds(s);
    skirmish(s, [x]);
    skirmish(s, kill ? [y] : [], { hide: [y] });
    return { s, y };
  };
  const { s, y } = after(true), without = after(false).s;
  assert.ok(s.conclusion.foes.some((f) => f.id === y && f.counts && f.seen === false), "the unseen death is on the DM's card");
  assert.deepEqual(playerView(s).conclusion, playerView(without).conclusion);
});
