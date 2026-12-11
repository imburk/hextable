// #1635 (DEBT T278 (2)): a party character nobody has claimed is asked its Reaction through the DM (Shield set to `ask`), and the question stops the action as a claimed hero's does. The question is the DM's
// alone: what it says (the attacker's roll `total`, the Armor Class, the slots offered, who attacked and with what) is not for players, who are sent only that the table waits, as a claimed hero's bystanders are.
//
// The twin: a fight is on, it is the turn of a goblin the party sees, and it attacks Ka, a wizard nobody has claimed, whose Shield is set to ask. The hidden thing is what only the DM's question holds: the goblin's
// attack bonus, which makes the roll's total the question quotes. In the hidden world it is one higher than in the plain one, so the DM's questions differ in `total` and nothing else. Pat is sent the same bytes in both, up to
// the question and while it waits, full views included. (The claimed hero is the control: its own player is sent the total, so the same two worlds are NOT twins for that player: `viewPrompt` for the asked player.)
// With the guard out (a player sent the question's total) it fails: Pat sees the total in one world and another in the other.
import assert from "node:assert/strict";
import { test } from "node:test";
import { current, makeEntity } from "../../rules/src/engine.js";
import { derive } from "../../rules/src/derive.js";
import { twin, twinRun } from "./twin.js";

const byName = (w, name) => Object.values(w.state.entities).find((e) => e.name === name);
const KA = { name: "Ka", class: "wizard", level: 3, abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 10, cha: 10 }, skills: ["arcana", "history"], spells: ["shield", "magic-missile"] };
const turnOf = (w, id) => { for (let i = 0; i < 30 && current(w.state) !== id; i++) w.must({ type: "endTurn", actor: current(w.state) }); assert.equal(current(w.state), id, "the turn"); };
const swing = (w) => { const g = byName(w, "Seen"); w.state.encounter.budget.action = 1; return { type: "act", actor: g.id, action: "scimitar", target: "ka" }; };

function scenario(claimed) {
  return {
    players: ["Pat"],
    setup(w) {
      const s = w.state;
      for (const id of Object.keys(s.entities)) if (s.entities[id].side !== "party") delete s.entities[id];
      w.must({ type: "setting", key: "autoEngage", value: false });
      ["wizard", "fighter", "rogue", "cleric"].forEach((id, i) => { w.must({ type: "place", actor: id, to: { q: -4, r: i } }); });
      Object.assign(s.entities.cleric, { owner: w.ids.Pat, ownerName: "Pat" });
      s.entities.ka = makeEntity(derive(KA).record, { id: "ka", kind: "pc", side: "party", pos: { q: 0, r: 0, z: 0 } });
      if (claimed) Object.assign(s.entities.ka, { owner: w.ids.Pat, ownerName: "Pat" });
      s.entities.ka.reactions = { shield: "ask" };
      assert.ok(s.entities.ka.spells.includes("shield"));
      w.must({ type: "spawn", monster: "goblin-warrior", at: { q: 1, r: 0 }, name: "Seen" });
      const g = byName(w, "Seen");
      g.actions.find((a) => a.id === "scimitar").effects[0].bonus = 40;
      Object.assign(s.entities.ka, { hp: 500, maxHp: 500 });
      w.must({ type: "startEncounter", center: { q: 0, r: 0 }, radius: 8 });
      turnOf(w, g.id);
    },
    steps: [{ by: "dm", act: swing }],
  };
}
const harder = (w) => { byName(w, "Seen").actions.find((a) => a.id === "scimitar").effects[0].bonus = 41; };

test("the DM's question at an unclaimed hero's Shield tells no player of what it says: two worlds that differ only in the roll it quotes are twins for Pat", () => {
  const { plain, hidden } = twin(scenario(false), harder);
  const [a, b] = [plain.w.state.pending, hidden.w.state.pending];
  assert.ok(a && b, "the DM is asked in both worlds");
  assert.ok(a.n < 0 && a.ask.reactor === "ka" && a.ask.trigger === "hit");
  assert.equal(b.ask.total, a.ask.total + 1, "the DM's questions differ in the total");
  const said = JSON.stringify(hidden.raw.Pat);
  for (const bad of ["reactionAsked", `"total":${b.ask.total}`, `"total":${a.ask.total}`, "\"trigger\":\"hit\""]) assert.ok(!said.includes(bad), `Pat was sent ${bad}`);
  assert.ok(said.includes("\"waiting\":true"), "the table waiting is told, as for a claimed hero's bystander");
});

test("control: the same two worlds with the hero claimed by Pat are not twins for Pat, who is sent the roll the question quotes", () => {
  const { diffs } = twinRun(scenario(true), harder);
  assert.ok(diffs.some((d) => d.who === "Pat"), "Pat's own question carries the total, so the worlds differ for Pat");
});
