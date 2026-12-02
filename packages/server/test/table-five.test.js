// Online checklist, server lane (#1160): the DM hands a character to a player from the DM panel, and five players and a
// DM play a fight together. Through the table server, with fake connections like tables.test.js.
// The DM panel (packages/client/app.js, the "Who plays whom" select, line ~1555) sends
// { type: 'claim', entity, user, userName } to hand a character to a player and { type: 'release', entity } for "Nobody".
import assert from "node:assert/strict";
import { test } from "node:test";
import { current, moveOptions } from "../../rules/src/engine.js";
import { derive } from "../../rules/src/derive.js";
import * as H from "../../rules/src/hex.js";
import { createReceiver } from "../../rules/src/patch.js";
import { createTables } from "../src/tables.js";

function client(tables) {
  const got = [], raw = [];
  const c = { got, raw };
  const receiver = createReceiver(() => c.session.receive({ t: "sync" }));
  c.receiver = receiver;
  c.session = tables.connect({
    send(m) {
      const msg = JSON.parse(JSON.stringify(m));
      raw.push(msg);
      if (msg.t !== "update") return got.push(msg);
      const u = receiver.receive(msg);
      if (u) got.push({ t: "update", seq: msg.seq, events: u.events, state: structuredClone(u.state) });
    },
  });
  return Object.assign(c, {
    say: (m) => c.session.receive(m),
    last: (t) => got.findLast((m) => m.t === t),
    count: (t) => got.filter((m) => m.t === t).length,
  });
}
// A DM and `names.length` approved players.
function seat(tables, names) {
  const dm = client(tables);
  dm.say({ t: "host", name: "Dana" });
  const code = dm.last("welcome").code;
  const players = names.map((name) => {
    const p = client(tables);
    p.say({ t: "join", code, name });
    p.id = p.last("welcome").userId; p.name = name;
    dm.say({ t: "approve", userId: p.id, ok: true });
    return p;
  });
  return { dm, players, code };
}
const freeHex = (state, id) => H.parse([...moveOptions(state, state.entities[id])].find(([, v]) => v.canStop)[0]);
const hand = (dm, entity, p) => dm.say({ t: "act", action: { type: "claim", entity, user: p.id, userName: p.name } });

test("the DM hands a character to a player", () => {
  const tables = createTables({ seed: () => 5 });
  const { dm, players: [pat, kim], code } = seat(tables, ["Pat", "Kim"]);
  const state = () => tables.get(code).state;

  // Hand the rogue to Pat: the action the DM panel sends.
  hand(dm, "rogue", pat);
  assert.equal(dm.count("error"), 0);
  assert.equal(state().entities.rogue.owner, pat.id);
  assert.equal(pat.last("update").events.at(-1).type, "claimed");
  // Pat's next view shows it as theirs; Kim's shows it taken by Pat.
  pat.say({ t: "sync" }); kim.say({ t: "sync" });
  assert.equal(pat.receiver.state.entities.rogue.owner, pat.id);
  assert.equal(pat.receiver.state.entities.rogue.ownerName, "Pat");
  assert.equal(kim.receiver.state.entities.rogue.owner, pat.id);

  // Pat can act with it; Kim cannot.
  pat.say({ t: "act", action: { type: "check", actor: "rogue", skill: "stealth" } });
  assert.equal(pat.count("error"), 0);
  assert.equal(pat.last("update").events.some((e) => e.type === "check" && e.id === "rogue"), true);
  const to = freeHex(state(), "rogue");
  kim.say({ t: "act", action: { type: "move", actor: "rogue", to } });
  assert.match(kim.last("error").error, /isn't yours/);
  pat.say({ t: "act", action: { type: "move", actor: "rogue", to } });
  assert.equal(pat.count("error"), 0);
  assert.deepEqual({ q: state().entities.rogue.pos.q, r: state().entities.rogue.pos.r }, { q: to.q, r: to.r });

  // Handing it on moves control to Kim.
  hand(dm, "rogue", kim);
  assert.equal(state().entities.rogue.owner, kim.id);
  const errors = pat.count("error");
  pat.say({ t: "act", action: { type: "check", actor: "rogue", skill: "stealth" } });
  assert.equal(pat.count("error"), errors + 1);
  assert.match(pat.last("error").error, /isn't yours/);
  const kimErrors = kim.count("error");
  kim.say({ t: "act", action: { type: "check", actor: "rogue", skill: "stealth" } });
  assert.equal(kim.count("error"), kimErrors);
  kim.say({ t: "sync" });
  assert.equal(kim.receiver.state.entities.rogue.owner, kim.id);

  // A player cannot hand a character over, to themself or to another, nor take one from the DM's list for someone else.
  const before = JSON.stringify(state());
  pat.say({ t: "act", action: { type: "release", entity: "rogue" } });
  assert.match(pat.last("error").error, /isn't yours to give up/);
  pat.say({ t: "act", action: { type: "claim", entity: "rogue", user: pat.id, userName: "Pat" } });
  assert.match(pat.last("error").error, /already taken/);
  assert.equal(JSON.stringify(state()), before, "nothing changed");
  assert.equal(state().entities.rogue.owner, kim.id);
  // Even Kim, who holds it, cannot hand it to Pat: a claim from a player is only ever for themself, and it is taken.
  kim.say({ t: "act", action: { type: "claim", entity: "rogue", user: pat.id, userName: "Pat" } });
  assert.match(kim.last("error").error, /already taken/);
  assert.equal(state().entities.rogue.owner, kim.id);
});

test("five players and a DM play a fight together", () => {
  const tables = createTables({ seed: () => 5 });
  const { dm, players, code } = seat(tables, ["Ana", "Ben", "Cy", "Di", "Eli"]);
  const state = () => tables.get(code).state;
  const act = (who, action) => who.say({ t: "act", action });

  // The starter party has four heroes: the DM adds a fifth, then hands one hero to each player.
  const sheet = { name: "Brenna", class: "fighter", level: 1, abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 10 }, skills: ["athletics", "perception"], choices: { "fighting-style": "defense" }, armour: "chain-mail", weapons: ["longsword"] };
  act(dm, { type: "addCharacter", record: derive(sheet).record });
  assert.equal(dm.count("error"), 0, dm.last("error")?.error);
  const heroes = Object.values(state().entities).filter((e) => e.kind === "pc").map((e) => e.id);
  assert.equal(heroes.length, 5);
  heroes.forEach((id, i) => hand(dm, id, players[i]));
  const mine = new Map(players.map((p, i) => [heroes[i], p]));
  for (const p of players) assert.equal(Object.values(state().entities).filter((e) => e.owner === p.id).length, 1);

  // One monster beside the party; the other foes go.
  for (const id of Object.keys(state().entities)) if (state().entities[id].side !== "party") act(dm, { type: "remove", actor: id });
  const at = state().entities[heroes[0]].pos;
  act(dm, { type: "setting", key: "autoEngage", value: false });
  act(dm, { type: "spawn", monster: "goblin-warrior", at: { q: at.q + 3, r: at.r } });
  assert.ok(Object.values(state().entities).some((e) => e.side !== "party"), "a monster is on the table");
  act(dm, { type: "startEncounter", center: { q: at.q, r: at.r }, radius: 8 });
  assert.ok(state().encounter, "the fight has begun");
  const order = state().encounter.order.map((o) => o.id);
  for (const id of heroes) assert.ok(order.includes(id), `${id} is in the initiative order`);

  // Sockets carry the turns: remember where each one stands, then play a round.
  const everyone = [dm, ...players];
  const mark = new Map(everyone.map((c) => [c, c.raw.length]));
  const total = (c) => c.raw.length;
  const round = state().encounter.round;
  const took = [];
  for (let guard = 0; guard < 40 && state().encounter && state().encounter.round === round; guard++) {
    const id = current(state()), p = mine.get(id);
    if (!p) { act(dm, { type: "endTurn", actor: id }); continue; }
    // A player who is not up is refused, and nothing changes.
    const other = players.find((x) => x !== p);
    const snap = JSON.stringify(state()), errs = other.count("error"), counts = everyone.map(total);
    act(other, { type: "move", actor: id, to: freeHex(state(), id) });
    assert.equal(other.count("error"), errs + 1);
    act(other, { type: "endTurn", actor: id });
    assert.equal(other.count("error"), errs + 2);
    assert.equal(JSON.stringify(state()), snap, "a refused action changes nothing");
    assert.deepEqual(everyone.map(total).map((n, i) => n - counts[i]), [0, 0, 0, 0, 0, 0].map((_, i) => (everyone[i] === other ? 2 : 0)), "only the one who erred hears of it");
    const pErrs = p.count("error");
    // Its own player moves and ends the turn.
    act(p, { type: "move", actor: id, to: freeHex(state(), id) });
    assert.equal(p.count("error"), pErrs, p.last("error")?.error);
    act(p, { type: "endTurn", actor: id });
    assert.equal(p.count("error"), pErrs, p.last("error")?.error);
    took.push(id);
  }
  assert.deepEqual([...took].sort(), [...heroes].sort(), "every player took a turn in the round");
  assert.deepEqual(took, order.filter((id) => heroes.includes(id)), "in initiative order");

  // Every socket was sent the same turns, in step: the same updates, the same sequence numbers, the same events.
  const updates = (c) => c.raw.slice(mark.get(c)).filter((m) => m.t === "update");
  const want = updates(dm);
  assert.ok(want.length >= heroes.length * 2);
  for (const p of players) {
    const u = updates(p);
    assert.equal(u.length, want.length, `${p.name} got every update`);
    assert.deepEqual(u.map((m) => m.seq), want.map((m) => m.seq));
    for (let i = 1; i < u.length; i++) assert.equal(u[i].seq, u[i - 1].seq + 1, "sequence numbers run on without a gap");
    const ends = p.got.filter((m) => m.t === "update").flatMap((m) => m.events).filter((e) => e.type === "turnEnd" || e.type === "turn" || e.type === "endTurn");
    assert.ok(ends.length >= heroes.length, `${p.name} was told of the turns as they happened`);
    p.say({ t: "sync" });
    assert.equal(current(p.receiver.state), current(state()), `${p.name} sees whose turn it is`);
  }
});
