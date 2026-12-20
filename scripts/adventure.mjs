#!/usr/bin/env node
// The assemble script for adventure modules (docs/specs/adventure-module.md, Decision 10 route 2; build row A7).
//
//   npm run adventure -- build <folder> [--lean] [--json] [-o <file>]
//   npm run adventure -- lint  <folder | zip | json file>
//   npm run adventure -- read  <folder | zip | json file>
//   npm run adventure -- unpack <zip | json file> <folder>   (the folder must not exist or be empty)
//   npm run adventure -- guide <folder | zip | json file>   (replays the guide's scripted rounds on the module's seed: docs/specs/guided-scenario.md, G6)
//
// Node's standard library, the rules package and the wrapper the game itself reads zips with (packages/client/modulezip.js, over
// the vendored zip.js). The folder is the unpacked form of the spec ("Build notes: A7"): `adventure.json`, `maps/*.json`,
// `text/*.txt` and `pictures/*`. Problems go to stderr, one sentence a line; results go to stdout. Exit 0 when clean, 1 on a
// problem, 2 when the command line is wrong.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ADVENTURE_FORMAT, ADVENTURE_V, SRD_ATTRIBUTION, canonical, lintAdventure, modulePacks, pictureType, readAdventureJson, refusal, startAdventure,
} from '../packages/rules/src/adventure.js';
import { apply } from '../packages/rules/src/engine.js';
import { overlayOf, using } from '../packages/rules/src/content/registry.js';
import { readModuleZip, toJsonForm, writeModuleZip } from '../packages/client/modulezip.js';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const isRec = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const TEXT_REF = /^@text\/([A-Za-z0-9][A-Za-z0-9._-]*\.txt)$/;
const MAP_FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/;
const MANIFEST_KEYS = ['format', 'v', 'module', 'needs'];

/** The folder, read and put together: { manifest, data, pictures: { id: bytes } } or { problems }. */
export function assemble(folder) {
  const problems = [];
  const say = (m) => problems.push(m);
  const readJson = (file, label) => {
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { say(`${label}: It is not JSON (${String(e.message).slice(0, 100)}).`); return null; }
  };
  const main = join(folder, 'adventure.json');
  if (!existsSync(main)) return { problems: ['adventure.json: The folder has no adventure.json.'] };
  const doc = readJson(main, 'adventure.json');
  if (doc === null) return { problems };
  if (!isRec(doc)) return { problems: ['adventure.json: It must be a JSON object.'] };
  for (const k of ['manifest', 'data', 'pictures']) if (k in doc) say(`adventure.json: "${k}" is written by the script; the folder's adventure.json holds module, needs and the sections.`);
  if (problems.length) return { problems };

  // Text: a string that is exactly "@text/<name>.txt" becomes that file's text (one trailing line break dropped; CRLF made LF).
  const inline = (v, path) => {
    if (typeof v === 'string') {
      const m = TEXT_REF.exec(v);
      if (!m) return v;
      const file = join(folder, 'text', m[1]);
      if (!existsSync(file)) { say(`${path}: The text file text/${m[1]} is not in the folder.`); return v; }
      return readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(/\n$/, '');
    }
    if (Array.isArray(v)) return v.map((x, i) => inline(x, `${path}/${i}`));
    if (isRec(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, inline(x, `${path}/${k}`)]));
    return v;
  };
  const body = inline(doc, 'adventure.json');

  const manifest = { format: body.format ?? ADVENTURE_FORMAT, v: body.v ?? ADVENTURE_V };
  for (const k of MANIFEST_KEYS.slice(2)) if (k in body) manifest[k] = body[k];
  const data = {};
  for (const [k, v] of Object.entries(body)) if (!MANIFEST_KEYS.includes(k)) data[k] = v;
  if (isRec(manifest.module?.licence)) manifest.module = { ...manifest.module, licence: { ...manifest.module.licence, srd: SRD_ATTRIBUTION } };

  // Maps: maps/<id>.json is data.maps[<id>].
  const mapsDir = join(folder, 'maps');
  if (existsSync(mapsDir)) {
    const maps = isRec(data.maps) ? { ...data.maps } : {};
    for (const f of readdirSync(mapsDir).filter((n) => !n.startsWith('.')).sort()) {
      const m = MAP_FILE.exec(f);
      if (!m) { say(`maps/${f}: A map file is named for its id: lower-case letters, digits and hyphens, then .json.`); continue; }
      if (Object.hasOwn(maps, m[1])) { say(`maps/${f}: The map "${m[1]}" is in adventure.json too; it goes in one place.`); continue; }
      const map = readJson(join(mapsDir, f), `maps/${f}`);
      if (map !== null) maps[m[1]] = map;
    }
    if (Object.keys(maps).length) data.maps = maps;
  }

  // Pictures: pictures/<name>.<ext> is the asset "a-<name>"; the manifest line is written from the bytes.
  const pictures = {}, lines = {};
  const picDir = join(folder, 'pictures');
  if (existsSync(picDir)) {
    for (const f of readdirSync(picDir).filter((n) => !n.startsWith('.')).sort()) {
      const file = join(picDir, f);
      if (!statSync(file).isFile()) continue;
      const bytes = new Uint8Array(readFileSync(file));
      const mime = pictureType(bytes);
      if (!mime) { say(`pictures/${f}: The file is not a PNG, JPEG or WebP picture.`); continue; }
      const id = 'a-' + f.replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      if (Object.hasOwn(lines, id)) { say(`pictures/${f}: It makes the picture id "${id}", which another file made already.`); continue; }
      lines[id] = { file: `pictures/${f}`, mime, bytes: bytes.length, sha256: sha256(bytes) };
      pictures[id] = bytes;
    }
  }
  if (problems.length) return { problems };

  // The data file's own size and fingerprint, over the bytes writeModuleZip writes.
  const dataBytes = Buffer.from(JSON.stringify(data, null, 2) + '\n', 'utf8');
  manifest.data = { file: 'adventure.json', bytes: dataBytes.length, sha256: sha256(dataBytes) };
  manifest.pictures = lines;     // always, if empty: the linter asks for the list (#1333, DEBT T174 (1))
  return { manifest, data, pictures, problems: [] };
}

/** The manifest's own size and fingerprint of adventure.json against the bytes in the zip: a sentence, or null when they agree. */
function dataMismatch(manifest, bytes) {
  const ref = manifest?.data;
  if (!isRec(ref) || !bytes) return null;                  // a manifest without them is the linter's to refuse
  if (Number.isInteger(ref.bytes) && ref.bytes !== bytes.length) return `adventure.json: The file in the zip is ${bytes.length} bytes, not the ${ref.bytes} that module.json names; the zip was changed or is damaged.`;
  if (typeof ref.sha256 === 'string' && ref.sha256 !== sha256(bytes)) return 'adventure.json: The file in the zip is not the one module.json names (its fingerprint differs); the zip was changed or is damaged.';
  return null;
}

/** Writes a read module as the folder `build` takes. Returns a list of problems (empty when written). */
export function unpackTo(m, folder) {
  const problems = [];
  const lines = m.manifest.pictures ?? {};
  const idOf = (f) => 'a-' + f.replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  for (const [id, line] of Object.entries(lines)) {
    if (!m.pictures?.[id]) problems.push(`pictures/${id}: The picture is left out of this copy, so the folder would not build the same module; unpack a full copy.`);
    else if (!/^pictures\/[^/]+$/.test(line.file) || idOf(line.file.slice(9)) !== id) problems.push(`pictures/${id}: The file ${line.file} would build the picture id "${idOf(String(line.file).replace(/^pictures\//, ''))}"; build names a picture's id from its file name, so this module cannot be unpacked.`);
  }
  if (problems.length) return problems;
  const maps = isRec(m.data.maps) ? m.data.maps : null;
  const ids = maps ? Object.keys(maps) : [];
  // Maps go to maps/<id>.json only when build puts them back in the same order (it reads the folder sorted).
  const split = ids.length > 0 && ids.every((i) => MAP_FILE.test(i + '.json')) && ids.every((id, i) => i === 0 || ids[i - 1] < id);
  const doc = { module: m.manifest.module, ...(m.manifest.needs !== undefined ? { needs: m.manifest.needs } : {}) };
  for (const [k, v] of Object.entries(m.data)) doc[k] = k === 'maps' && split ? {} : v;
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'adventure.json'), JSON.stringify(doc, null, 2) + '\n');
  if (split) {
    mkdirSync(join(folder, 'maps'));
    for (const id of ids) writeFileSync(join(folder, 'maps', `${id}.json`), JSON.stringify(maps[id], null, 2) + '\n');
  }
  if (Object.keys(lines).length) {
    mkdirSync(join(folder, 'pictures'));
    for (const [id, line] of Object.entries(lines)) writeFileSync(join(folder, line.file), m.pictures[id]);
  }
  return [];
}

/** Anything a command takes: a folder, a zip or the JSON form. Returns { manifest, data, pictures, found, problems }. */
export async function load(path) {
  if (!existsSync(path)) return { problems: [`${path}: There is no such file or folder.`] };
  if (statSync(path).isDirectory()) {
    const a = assemble(path);
    return a.problems.length ? a : { ...a, found: Object.keys(a.pictures) };
  }
  const bytes = new Uint8Array(readFileSync(path));
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const r = await readModuleZip(bytes);
    if (!r.ok) return { problems: r.problems };
    const bad = dataMismatch(r.manifest, r.dataBytes);
    return bad ? { problems: [bad] } : { manifest: r.manifest, data: r.data, pictures: r.pictures, found: r.found, problems: [] };
  }
  const r = readAdventureJson(Buffer.from(bytes).toString('utf8'), { sha256 });
  return r.ok ? { ...r.unpacked, problems: [] } : { problems: r.problems };
}

const check = (m) => lintAdventure({ manifest: m.manifest, data: m.data }, { found: m.found ?? Object.keys(m.pictures ?? {}) });
const hashOf = (m) => 'sha256:' + sha256(canonical({ manifest: m.manifest, data: m.data }));

/** The plain-words summary `read` prints. */
export function summary(m, lint) {
  const mod = m.manifest.module ?? {};
  const count = (k) => (Array.isArray(m.data[k]) ? m.data[k].length : isRec(m.data[k]) ? Object.keys(m.data[k]).length : 0);
  const listed = Object.keys(m.manifest.pictures ?? {}).length;
  const here = (m.found ?? Object.keys(m.pictures ?? {})).length;
  const out = [
    `${mod.title} (${mod.id}), edition ${mod.version}`,
    `By: ${mod.by}`,
    `Licence: ${mod.licence?.name}`,
    `Maps: ${count('maps')}`,
    `Encounters: ${count('encounters')}`,
    `NPCs: ${count('npcs')}`,
    `Scenes: ${count('scenes')}`,
    `Handouts: ${count('handouts')}`,
    `Pictures: ${listed}${listed ? ` (${here} in the file${listed > here ? `, ${listed - here} left out` : ''})` : ''}`,
    `Hash: ${hashOf(m)}`,
  ];
  const encs = Object.entries(lint.encounters ?? {});
  if (encs.length) {
    out.push('', 'Encounters:');
    for (const [id, e] of encs) {
      const name = (m.data.encounters ?? []).find((x) => x.id === id)?.name ?? id;
      out.push(`  ${id}: ${name}, ${e.creatures} creature${e.creatures === 1 ? '' : 's'}, ${e.xp} XP${e.standIns?.length ? `, stand-ins: ${e.standIns.join(', ')}` : ''}`);
    }
  }
  for (const u of lint.unsupported ?? []) out.push('', `${u.section}: ${u.sentence}`);
  return out;
}

// The dice a list of events rolled, in order: every `dice` list of faces anywhere in them, as "d20 12".
function diceOf(events) {
  const out = [];
  const walk = (v) => {
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (!isRec(v)) return;
    if (Array.isArray(v.dice) && v.dice.every((d) => isRec(d) && Number.isInteger(d.sides) && Number.isInteger(d.value))) { for (const d of v.dice) out.push(`d${d.sides} ${d.value}`); }
    for (const [k, x] of Object.entries(v)) if (k !== 'dice') walk(x);
  };
  walk(events);
  return out;
}

/**
 * Replays a module's guide (docs/specs/guided-scenario.md, G6): starts it on its `start.seed` with its pregens, sends the guide's
 * opening, then for each scripted round sends each turn's `expect` actions when its hero's turn comes up (a DM cue's, on the turn of
 * the creature each names), and ends every turn. Returns { lines, problems, turns: [{ id, dice, by }] }. A problem: no guide or no seed, an action the
 * engine refuses, a scripted turn whose creature never came up in its round, or a fight that ends early. Nothing here picks a die:
 * the engine rolls from the seed, and this only reports what it rolled.
 */
export function replayGuide(m) {
  const lines = [], problems = [], turns = [];
  const done = () => ({ lines, problems, turns });
  const g = m.data.guide;
  if (!isRec(g)) { problems.push('This module has no guide.'); return done(); }
  const seed = m.data.start?.seed;
  if (!Number.isInteger(seed)) { problems.push('start/seed: the module names no seed, so its scripted dice cannot be replayed.'); return done(); }
  const unpacked = { manifest: m.manifest, data: m.data }, alias = m.manifest.module.id;
  const packs = modulePacks(unpacked), overlay = packs.length ? overlayOf(packs.map((p) => p.data)) : null;
  const DM = { role: 'dm', userId: 'guide' };
  const go = () => {
    const s = startAdventure(unpacked, seed, { party: 'pregens', hash: hashOf(m), alias, guided: true });
    const hero = Object.fromEntries((m.data.pregens ?? []).map((p, i) => [p.id, `pc${i + 1}`]));
    const heroOf = Object.fromEntries(Object.entries(hero).map(([k, v]) => [v, k]));
    const send = (act, what) => {
      const r = apply(s, act, DM);
      if (!r.ok) { problems.push(`${what}: the engine refused ${JSON.stringify(act)}: ${r.error}`); return null; }
      return r.events;
    };
    lines.push(`Seed ${seed}.`);
    for (const [i, a] of (g.opening ?? []).entries()) {
      const ev = send(a, `guide/opening/${i}`);
      if (!ev) return;
      const start = ev.find((e) => e.type === 'encounterStart');
      if (start && Array.isArray(start.order)) lines.push(`Initiative: ${start.order.map((o) => `${heroOf[o.id] ?? s.entities[o.id]?.name ?? o.id} ${o.init}`).join(', ')}.`);
    }
    if (!s.encounter) { problems.push('guide/opening: no fight is running after the opening, so there are no turns to replay.'); return; }
    const creaturesOf = (enc) => Object.values(s.entities).filter((e) => e.enc === `${alias}/${enc}`).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))).map((e) => e.id);
    for (let round = 1; round <= g.scripted; round++) {
      const left = new Map((g.turns ?? []).filter((t) => t.round === round).map((t) => [t.id, t]));
      const cueSent = new Map();
      lines.push(`Round ${round}:`);
      for (let guard = 0; s.encounter && s.encounter.round === round && guard < 100; guard++) {
        const cur = s.encounter.order[s.encounter.turn]?.id, e = s.entities[cur];
        const t = [...left.values()].find((x) => (x.dm ? e?.enc === `${alias}/${x.encounter}` : hero[x.actor] === cur));
        const rolled = [];
        if (t) {
          // A DM cue's actions go on the turns of the creatures they name: an encounter's creatures can act on different counts.
          // The cue is done once each of its actions has been sent; an action with no creature goes on the first of its turns.
          const first = !cueSent.has(t.id), sent = t.dm ? (cueSent.get(t.id) ?? new Set()) : null;
          const mine = (t.expect ?? []).map((a, j) => [a, j]).filter(([a, j]) => {
            if (!t.dm) return true;
            if (sent.has(j)) return false;
            if (a.creature === undefined) return first;
            const id = creaturesOf(t.encounter)[a.creature - 1];
            if (!id) { problems.push(`guide/turns/${t.id}/expect/${j}: the encounter "${t.encounter}" has no creature ${a.creature}.`); return false; }
            return id === cur;
          });
          if (problems.length) return;
          if (t.dm) { for (const [, j] of mine) sent.add(j); cueSent.set(t.id, sent); if (sent.size === (t.expect ?? []).length) left.delete(t.id); }
          else left.delete(t.id);
          for (const [a, j] of mine) {
            let act = { ...a };
            if (t.dm) { const { creature = null, ...rest } = act; act = rest; act.actor = creature !== null ? creaturesOf(t.encounter)[creature - 1] : cur; }
            else act.actor = cur;
            const aim = (v, k) => {
              if (!isRec(v)) return v;
              if (v.hero !== undefined) return hero[v.hero];
              if (v.encounter === undefined) return v;
              const id = creaturesOf(v.encounter)[v.creature - 1];
              if (!id) problems.push(`guide/turns/${t.id}/expect/${j}/${k}: the encounter "${v.encounter}" has no creature ${v.creature}.`);
              return id;
            };
            if (act.target !== undefined) act.target = aim(act.target, 'target');
            if (Array.isArray(act.targets)) act.targets = act.targets.map((x, n) => aim(x, `targets/${n}`));
            if (problems.length) return;
            const ev = send(act, `guide/turns/${t.id}/expect/${j}`);
            if (!ev) return;
            rolled.push(...diceOf(ev));
          }
          const name = heroOf[cur] ?? e?.name ?? cur, prev = turns.find((x) => x.id === t.id);
          if (prev) { prev.dice.push(...rolled); prev.by.push(name); } else turns.push({ id: t.id, dice: rolled, by: [name] });
          lines.push(`  ${t.id} (${name}): ${rolled.length ? rolled.join(', ') : 'no dice'}`);
        }
        if (!s.encounter || s.encounter.round !== round || s.encounter.order[s.encounter.turn]?.id !== cur) continue;   // the action ended the turn or the fight
        if (!send({ type: 'endTurn', actor: cur }, `round ${round}: ending the turn of ${cur}`)) return;
      }
      for (const t of left.values()) if (cueSent.has(t.id)) {
        const n = (t.expect ?? []).map((a, j) => [a, j]).filter(([, j]) => !cueSent.get(t.id).has(j)).map(([a]) => a.creature);
        problems.push(`guide/turns/${t.id}: creature ${[...new Set(n)].join(', ')} of the encounter "${t.encounter}" had no turn in round ${round}.`);
      } else problems.push(`guide/turns/${t.id}: ${t.dm ? `no creature of the encounter "${t.encounter}" had a turn` : `the hero "${t.actor}" had no turn`} in round ${round}.`);
      if (problems.length) return;
      if (!s.encounter && round < g.scripted) { problems.push(`The fight ended in round ${round}, before the scripted rounds were over.`); return; }
    }
  };
  if (overlay) using(overlay, go); else go();
  return done();
}

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const opts = { lean: false, json: false, out: null }, files = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--lean') opts.lean = true;
    else if (a === '--json') opts.json = true;
    else if (a === '-o' || a === '--out') opts.out = rest[++i] ?? null;
    else if (a.startsWith('-')) return { error: `${a}: There is no such option.` };
    else files.push(a);
  }
  return { cmd, opts, files };
}

const USAGE = 'Usage: npm run adventure -- build <folder> [--lean] [--json] [-o <file>]\n       npm run adventure -- lint <folder|zip|json>\n       npm run adventure -- read <folder|zip|json>\n       npm run adventure -- unpack <zip|json> <folder>\n       npm run adventure -- guide <folder|zip|json>';

/** Runs one command. Returns { code, stdout: [lines], stderr: [lines] }. */
export async function run(argv) {
  const res = { code: 0, stdout: [], stderr: [] };
  const fail = (lines, code = 1) => { res.code = code; res.stderr.push(...lines); return res; };
  const { cmd, opts, files, error } = parseArgs(argv);
  if (error) return fail([error, USAGE], 2);
  if (!['build', 'lint', 'read', 'unpack', 'guide'].includes(cmd) || files.length !== (cmd === 'unpack' ? 2 : 1)) return fail([USAGE], 2);
  if (cmd !== 'build' && (opts.lean || opts.json || opts.out)) return fail(['Only build takes --lean, --json and -o.', USAGE], 2);
  if (cmd === 'unpack') {
    const dest = resolve(files[1]);
    if (existsSync(dest) && (!statSync(dest).isDirectory() || readdirSync(dest).length)) return fail([`${files[1]}: The folder exists and is not empty; unpack into a new or empty folder.`]);
    if (existsSync(files[0]) && statSync(files[0]).isDirectory()) return fail([`${files[0]}: This is a folder already; unpack takes a zip or the JSON form.`]);
  }
  const m = await load(files[0]);
  if (m.problems.length) return fail(refusal({ problems: m.problems }));
  const lint = check(m);
  if (!lint.ok) return fail(refusal(lint));
  if (cmd === 'lint') {
    res.stdout.push(`${files[0]}: clean.`);
    for (const id of lint.missing) res.stdout.push(`pictures/${id}: left out of this copy.`);
    for (const id of lint.unused) res.stdout.push(`pictures/${id}: no section uses this picture.`);
    for (const u of lint.unsupported) res.stdout.push(`${u.section}: ${u.sentence}`);
    return res;
  }
  if (cmd === 'unpack') {
    const p = unpackTo(m, resolve(files[1]));
    if (p.length) return fail(p);
    res.stdout.push(`Unpacked to ${resolve(files[1])}`, `Hash: ${hashOf(m)}`);
    return res;
  }
  if (cmd === 'read') { res.stdout.push(...summary(m, lint)); return res; }
  if (cmd === 'guide') {
    const r = replayGuide(m);
    if (r.problems.length) { res.stdout.push(...r.lines); return fail(r.problems); }
    res.stdout.push(...r.lines);
    return res;
  }

  const pictures = opts.lean ? {} : m.pictures;
  const ext = opts.json ? 'json' : 'zip';
  const out = resolve(opts.out ?? `${m.manifest.module.id}.hextable-adventure.${ext}`);
  try {
    if (opts.json) writeFileSync(out, JSON.stringify(toJsonForm({ manifest: m.manifest, data: m.data, pictures }), null, 2) + '\n');
    else writeFileSync(out, await writeModuleZip({ manifest: m.manifest, data: m.data, pictures }));
  } catch (e) { return fail([`${basename(out)}: ${String(e.message).replace(/^modulezip: /, '')}`]); }
  res.stdout.push(`Wrote ${out}`, `Hash: ${hashOf(m)}`);
  if (opts.lean && Object.keys(m.pictures).length) res.stdout.push(`Lean: ${Object.keys(m.pictures).length} picture(s) left out.`);
  return res;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await run(process.argv.slice(2));
  if (r.stdout.length) console.log(r.stdout.join('\n'));
  if (r.stderr.length) console.error(r.stderr.join('\n'));
  process.exitCode = r.code;
}
