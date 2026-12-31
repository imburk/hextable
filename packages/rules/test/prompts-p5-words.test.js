// The roll card's words for another creature's roll (docs/specs/prompts.md, stage P5; #2363): client/reactionprompt.js `triggerText` names what was rolled.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), "rolledwords-"));
cpSync(join(here, "../src"), join(tmp, "shared"), { recursive: true });
cpSync(join(here, "../../client"), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { triggerText } = await import(pathToFileURL(join(tmp, "reactionprompt.js")));

test("another creature's roll is named by what was rolled", () => {
  const nameOf = (id) => (id === "m1" ? "Goblin" : id === "f" ? "Kim" : "Zaa");
  const say = (q) => triggerText({ trigger: "rolled", reactor: "zaa", by: "m1", options: [{ reaction: "x", name: "x" }], ...q }, undefined, nameOf);
  assert.equal(say({ roll: "check" }), "Goblin makes an ability check.");
  assert.equal(say({ roll: "save" }), "Goblin makes a saving throw.");
  assert.equal(say({ roll: "damage", target: "f" }), "Goblin rolls damage against Kim.");
  assert.equal(say({ roll: "damage" }), "Goblin rolls damage.");
  assert.equal(say({ roll: "attack", target: "f" }), "Goblin hits Kim.");
  assert.equal(say({ roll: "attack", target: "f", options: [{ reaction: "x", name: "x", modes: [] }] }), "Goblin attacks Kim.");
  assert.equal(say({ roll: "check", by: "zaa", total: 12 }), "You make an ability check: 12.");
});
