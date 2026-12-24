// The counts README.md, ROADMAP.md and PATH-TO-0.2.md quote are the content's counts (#2113). The markers are guides.test.js's
// (<!-- count:KIND -->N<!-- /count -->), with a dotted KIND for a tier: `spells.auto`. `npm run content` prints the same numbers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PACKS } from "../src/content/index.js";
import { coverage, featureCoverage } from "../src/content/schema.js";
import { STOCK_MAPS } from "../src/content/maps/index.js";

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");
const MARK = /<!-- count:([\w.]+) -->(\d+)<!-- \/count -->/g;

function counts() {
  const p = PACKS[0], out = { maps: STOCK_MAPS.length };
  for (const k of ["spells", "monsters", "objects", "feats", "items", "species", "classes", "pregens"]) out[k] = p[k].length;
  const tiers = coverage({ spells: p.spells, monsters: p.monsters, feats: p.feats, items: p.items, species: p.species });
  for (const [k, row] of Object.entries(tiers)) {
    for (const t of ["auto", "assist", "manual"]) out[`${k}.${t}`] = row[t];
    out[`${k}.notAuto`] = row.assist + row.manual;
  }
  const rows = Object.values(featureCoverage(p.classes)), sum = (t) => rows.reduce((n, r) => n + r[t], 0);
  out.features = sum("total");
  for (const t of ["auto", "assist", "manual"]) out[`features.${t}`] = sum(t);
  return out;
}

test("counts quoted in README.md, ROADMAP.md and PATH-TO-0.2.md are the content's counts", () => {
  const want = counts();
  for (const doc of ["README.md", "docs/ROADMAP.md", "docs/PATH-TO-0.2.md"]) {
    const marks = [...read(doc).matchAll(MARK)];
    assert.ok(marks.length > 0, `${doc} quotes no marked counts`);
    for (const [, kind, n] of marks) {
      assert.ok(Object.hasOwn(want, kind), `${doc}: unknown count "${kind}"`);
      assert.equal(Number(n), want[kind], `${doc} says ${n} for ${kind}; the content has ${want[kind]}. Update it (npm run content).`);
    }
  }
});

test("README.md quotes no content count outside a marker", () => {
  const bare = read("README.md").replace(MARK, "#")
    .match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?:[ -](?:SRD|ready-made|magic))*[ -](spells|monsters|feats|items|species|classes|class features|maps|heroes)\b/gi);
  assert.deepEqual(bare, null, `mark these counts with <!-- count:KIND -->N<!-- /count -->: ${bare?.join("; ")}`);
});
