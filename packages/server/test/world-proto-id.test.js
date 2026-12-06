// A world whose id is a name every object has (#1401, DEBT T176): the `worldIndex` event carries the id, and the engine looks an event's `id`
// up among the creatures, where `s.entities.constructor` is the Object function. The load threw out of the world handler. It is refused in
// words, before anything is stored, and the table is as it was.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { riverPack } from "../../rules/test/fixtures/world-pack.js";
import { createAssets } from "../src/assets.js";
import { createTables, worldAssets } from "../src/tables.js";

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function table() {
  const dir = mkdtempSync(join(tmpdir(), "hextable-worldid-"));
  dirs.push(dir);
  const tables = createTables({ seed: () => 5, ...worldAssets(() => createAssets({ dir })) });
  const got = [];
  const dm = tables.connect({ send(m) { got.push(m); } });
  dm.receive({ t: "host", name: "Dana" });
  return { tables, dm, got, code: got.find((m) => m.t === "welcome").code };
}
const worldAs = (id) => { const pack = riverPack(); pack.world.id = id; return pack; };

test("a world whose id is a name every object has is refused in words, and the table is as it was", () => {
  const { tables, dm, got, code } = table();
  const before = JSON.stringify({ state: tables.get(code).state, world: tables.get(code).world ?? null, seq: tables.get(code).seq });
  for (const id of ["constructor"]) {
    got.length = 0;
    assert.doesNotThrow(() => dm.receive({ t: "world", pack: worldAs(id) }), id);
    const e = got.find((m) => m.t === "error" && m.world === true);
    assert.ok(e, `${id}: refused`);
    assert.match(e.error, /^The world pack was refused\. The world's id "constructor" is a name every object has/);
    assert.equal(got.some((m) => m.t === "world"), false);
    assert.equal(JSON.stringify({ state: tables.get(code).state, world: tables.get(code).world ?? null, seq: tables.get(code).seq }), before, "nothing changed");
  }
  // The linter already refuses the others (a lower-case id of hyphens only): they come back in its words, not as a throw.
  for (const id of ["__proto__", "toString", "hasOwnProperty"]) {
    got.length = 0;
    assert.doesNotThrow(() => dm.receive({ t: "world", pack: worldAs(id) }), id);
    assert.ok(got.some((m) => m.t === "error" && m.world === true), `${id}: refused`);
  }
  assert.equal(JSON.stringify({ state: tables.get(code).state, world: tables.get(code).world ?? null, seq: tables.get(code).seq }), before);
});

test("a world with an ordinary id still loads", () => {
  const { tables, dm, got, code } = table();
  dm.receive({ t: "world", pack: worldAs("river-country") });
  assert.equal(got.findLast((m) => m.t === "world")?.world?.id, "river-country");
  assert.equal(tables.get(code).world.id, "river-country");
});
