// #2353: the log's line for an assist spell the engine resolved says what is left for the DM, not the whole spell (logview.js `manualLine`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'assist-line-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { manualLine } = await imp('logview.js');
const { SPELLS, CONTENT } = await imp('shared/content/index.js');
const { apply } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');

const standing = (id) => ({ type: 'manual', actor: 'wizard', name: SPELLS[id].name, text: SPELLS[id].def.text, partial: true, standing: SPELLS[id].def.tier, spell: id });

test('Thunderwave cast: the line names the loose objects and the boom, not the saves, damage and pushes the engine made', () => {
  const s = newGame(5);
  s.entities.wizard.spells.push('thunderwave');
  s.entities.wizard.prepared?.push('thunderwave');
  const r = apply(s, { type: 'cast', actor: 'wizard', spell: 'thunderwave', slot: 1, hex: { q: s.entities.wizard.pos.q + 2, r: s.entities.wizard.pos.r } }, { role: 'dm' });
  assert.equal(r.ok, true, r.error);
  const ev = r.events.find((e) => e.type === 'manual' && e.spell === 'thunderwave');
  assert.equal(ev.text, SPELLS.thunderwave.def.text, 'the record keeps the spell whole');
  const line = manualLine(ev);
  assert.match(line, /^Thunderwave: .*the DM judges any other loose object and who hears the boom, 300 feet away\.$/);
  assert.doesNotMatch(line, /saving throw|Constitution|thunder damage/);
});

test('every SRD assist spell keeps each sentence that names the DM, and no line is left empty', () => {
  for (const sp of Object.values(CONTENT.spells).filter((x) => x.tier === 'assist' && !x.id.startsWith('hb-'))) {
    const line = manualLine(standing(sp.id));
    const own = sp.text.split(/(?<=[.!?])\s+(?=[A-Z])/).filter((t) => /\bDM\b/.test(t));
    // Conjure Celestial leaves nothing by hand (its light falls by side on its own), so its text names no DM.
    assert.equal(own.length === 0, sp.id === 'conjure-celestial', `${sp.id} says what the DM does`);
    for (const t of own) assert.ok(line.includes(t), `${sp.id}: ${t}`);
  }
  assert.equal(manualLine(standing('spirit-guardians')), 'Spirit Guardians: The engine runs the zone; the DM halves the Speed of creatures in the emanation that the caster did not spare.');
});

test('a manual spell, a homebrew one and a note that is not a standing one are said whole', () => {
  const whole = 'The first thing. The DM does the second.';
  assert.equal(manualLine({ name: 'X', text: whole, standing: 'manual', spell: 'x' }), `X: ${whole}`);
  assert.equal(manualLine({ name: 'X', text: whole, standing: 'assist', spell: 'hb-x' }), `X: ${whole}`);
  assert.equal(manualLine({ name: 'X', text: whole }), `X: ${whole}`);
  assert.equal(manualLine({ name: 'X', text: 'Nobody is named here.', standing: 'assist', spell: 'x' }), 'X: Nobody is named here.');
});
