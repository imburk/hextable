// #1591 (DEBT T278 (1)) over the wire: a hero released while a question about it waits. The rules are in packages/rules/test/release-waiting.test.js; this is the table server's
// part: who is told what, and what `leave` (the server releases a leaving player's heroes with the DM's role, tables.js) does while the question waits.
//   - a player's own release of the hero whose action waits is refused, to that player alone, and nothing is sent to anyone else;
//   - the DM's release of a hero that is only asked is allowed: the player is no longer sent the question, and the DM's answer finishes the other player's action;
//   - a player who leaves while a question about their hero waits (the server releases the leaving player's heroes with the DM's role): a hero that is only asked is released
//     and the DM answers; a hero whose action is the leaver's is refused the release, so the hero stays theirs until the DM has answered and frees it by hand (DEBT T329).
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
  const tables = createTables({ seed: () => 5 });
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
  return { tables, t, s, dm, pat, kim, who, act, must };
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

test("Kim leaves while her own attack waits: the server's release is refused, so the action can still be answered; the DM then frees the fighter by hand (DEBT T329)", () => {
  const { s, dm, kim, who, must } = table();
  kim.say({ t: "leave" });
  assert.equal(s.entities.fighter.owner, who.Kim, "still Kim's: the action waiting is hers, run again as her seat");
  must(dm, { type: "react", prompt: s.pending.n, take: null });
  assert.equal(s.pending, undefined, "the table is not left waiting");
  must(dm, { type: "release", entity: "fighter" });
  assert.equal(s.entities.fighter.owner, null);
});
