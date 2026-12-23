#!/usr/bin/env node
// The assemble script for adventure modules (docs/specs/adventure-module.md, Decision 10 route 2; build row A7).
//
//   npm run adventure -- build <folder> [--lean] [--json] [-o <file>]
//   npm run adventure -- lint  <folder | zip | json file>
//   npm run adventure -- read  <folder | zip | json file>
//   npm run adventure -- unpack <zip | json file> <folder>   (the folder must not exist or be empty)
//   npm run adventure -- straighten <folder | zip | json file> [-o <file>]   (docs/specs/buildings-look.md, B2: a folder's maps/*.json are rewritten; a zip or JSON form is written to -o;
//                                                                             a backdrop with land or a drop gets its land outline, from the ground level and above)
//
// Node's standard library, the rules package and the wrapper the game itself reads zips with (packages/client/modulezip.js, over
// the vendored zip.js). The folder is the unpacked form of the spec ("Build notes: A7"): `adventure.json`, `maps/*.json`,
// `text/*.txt` and `pictures/*`. Problems go to stderr, one sentence a line; results go to stdout. Exit 0 when clean, 1 on a
// problem, 2 when the command line is wrong.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COVER_REACH, landOutline, straightenMap } from '../packages/rules/src/map.js';
import {
  ADVENTURE_FORMAT, ADVENTURE_V, SRD_ATTRIBUTION, canonical, lintAdventure, pictureType, readAdventureJson, refusal,
} from '../packages/rules/src/adventure.js';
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

// The handouts and scenes the author has not placed (the linter's `unplaced`): advice, printed wherever the folder is assembled, never a problem.
const unplaced = (lint) => (lint.unplaced ?? []).map((u) => `${u.section}/${u.id}: no place given.`);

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
  if (lint.unplaced?.length) out.push('', ...unplaced(lint));
  return out;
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

const USAGE = 'Usage: npm run adventure -- build <folder> [--lean] [--json] [-o <file>]\n       npm run adventure -- lint <folder|zip|json>\n       npm run adventure -- read <folder|zip|json>\n       npm run adventure -- unpack <zip|json> <folder>\n       npm run adventure -- straighten <folder|zip|json> [-o <file>]';

// B2 (docs/specs/buildings-look.md, Decision 1): what straightening one map did, in a sentence. Barriers never change (straightenMap checks every step);
// cover may, and the number is said.
export function straightenLine(where, r) {
  if (!r.merged.length) return `${where}: no zigzag run of walls along a hex axis; nothing changed.`;
  return `${where}: ${r.before} walls are ${r.after} now (${r.merged.length} went into straight runs). Every step between neighbouring cells is blocked as before. `
    + `Cover: ${r.changed} of ${r.pairs} pairs of cells within ${COVER_REACH} of a changed wall have other cover now.`;
}

// Straightens every map of a read module, and works out the land outline of each map whose backdrop has land or a drop (map.js `landOutline`, lead ruling V133 on
// #2068: from the whole map, so the coast a player is drawn does not follow the tiles revealed to him). Returns { maps: { id: result }, lines, problems }; a result
// is straightenMap's, with `map` carrying the outline and `outlined` whether that changed the map.
function straightenAll(m) {
  const out = { maps: {}, lines: [], problems: [] };
  for (const [id, map] of Object.entries(isRec(m.data.maps) ? m.data.maps : {})) {
    const r = straightenMap(map);
    if (!r.same) { out.problems.push(`maps/${id}: Straightening would change which steps are blocked, so the map is left as it was.`); continue; }
    let doc = r.map, outlined = false;
    const bd = doc.backdrop;
    if (isRec(bd) && (bd.land || bd.drop)) {
      const outline = landOutline(doc);
      if (JSON.stringify(outline) !== JSON.stringify(bd.outline)) { doc = { ...doc, backdrop: { ...bd, outline } }; outlined = true; }
    }
    out.maps[id] = { ...r, map: doc, outlined }; out.lines.push(straightenLine(`maps/${id}`, r));
    if (outlined) out.lines.push(`maps/${id}: the backdrop's land outline is worked out from the ground level and the levels above it (${doc.backdrop.outline.reach.length} spokes).`);
  }
  return out;
}

/** Runs one command. Returns { code, stdout: [lines], stderr: [lines] }. */
export async function run(argv) {
  const res = { code: 0, stdout: [], stderr: [] };
  const fail = (lines, code = 1) => { res.code = code; res.stderr.push(...lines); return res; };
  const { cmd, opts, files, error } = parseArgs(argv);
  if (error) return fail([error, USAGE], 2);
  if (!['build', 'lint', 'read', 'unpack', 'straighten'].includes(cmd) || files.length !== (cmd === 'unpack' ? 2 : 1)) return fail([USAGE], 2);
  if (cmd !== 'build' && (opts.lean || opts.json || (opts.out && cmd !== 'straighten'))) return fail(['Only build takes --lean, --json and -o (and straighten takes -o).', USAGE], 2);
  if (cmd === 'straighten') return straighten(files[0], opts, res, fail);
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
    res.stdout.push(...unplaced(lint));
    return res;
  }
  if (cmd === 'unpack') {
    const p = unpackTo(m, resolve(files[1]));
    if (p.length) return fail(p);
    res.stdout.push(`Unpacked to ${resolve(files[1])}`, `Hash: ${hashOf(m)}`);
    return res;
  }
  if (cmd === 'read') { res.stdout.push(...summary(m, lint)); return res; }

  const pictures = opts.lean ? {} : m.pictures;
  const ext = opts.json ? 'json' : 'zip';
  const out = resolve(opts.out ?? `${m.manifest.module.id}.hextable-adventure.${ext}`);
  try {
    if (opts.json) writeFileSync(out, JSON.stringify(toJsonForm({ manifest: m.manifest, data: m.data, pictures }), null, 2) + '\n');
    else writeFileSync(out, await writeModuleZip({ manifest: m.manifest, data: m.data, pictures }));
  } catch (e) { return fail([`${basename(out)}: ${String(e.message).replace(/^modulezip: /, '')}`]); }
  res.stdout.push(`Wrote ${out}`, `Hash: ${hashOf(m)}`);
  if (opts.lean && Object.keys(m.pictures).length) res.stdout.push(`Lean: ${Object.keys(m.pictures).length} picture(s) left out.`);
  res.stdout.push(...unplaced(lint));
  return res;
}

// `straighten`: a folder's map files are rewritten in place (only those that changed; a map written inside adventure.json is said and left), and the folder must
// still lint. A zip or the JSON form is written, straightened, to -o (it is never written over).
async function straighten(path, opts, res, fail) {
  const isDir = existsSync(path) && statSync(path).isDirectory();
  if (!isDir && !opts.out) return fail([`${path}: A zip or JSON form is not written over; say where the straightened module goes with -o <file>.`], 2);
  if (isDir && opts.out) return fail([`${path}: A folder's map files are straightened where they are; -o is for a zip or JSON form.`], 2);
  const m = await load(path);
  if (m.problems.length) return fail(refusal({ problems: m.problems }));
  const before = check(m);
  if (!before.ok) return fail(refusal(before));
  const done = straightenAll(m);
  if (done.problems.length) return fail(done.problems);
  const changed = Object.entries(done.maps).filter(([, r]) => r.merged.length || r.outlined);
  for (const [id, r] of changed) m.data.maps[id] = r.map;
  const after = check(m);
  if (!after.ok) return fail(['The straightened module would not lint, so nothing was written.', ...refusal(after)]);
  res.stdout.push(...done.lines);
  if (!changed.length) return res;
  if (isDir) {
    for (const [id, r] of changed) {
      const file = join(path, 'maps', `${id}.json`);
      if (!existsSync(file)) { res.stdout.push(`maps/${id}: written inside adventure.json, so it is left as it was; move it to maps/${id}.json to straighten it here.`); continue; }
      const indent = /^\{\r?\n( +|\t)"/.exec(readFileSync(file, 'utf8'))?.[1] ?? 2;
      writeFileSync(file, JSON.stringify(r.map, null, indent) + '\n');
      res.stdout.push(`Wrote ${file}`);
    }
    return res;
  }
  const out = resolve(opts.out);
  if (existsSync(out)) return fail([`${opts.out}: The file exists; straighten writes a new one.`]);
  const lean = m.found ? Object.fromEntries(Object.entries(m.pictures ?? {}).filter(([id]) => m.found.includes(id))) : m.pictures;
  if (/\.json$/i.test(out)) writeFileSync(out, JSON.stringify(toJsonForm({ manifest: m.manifest, data: m.data, pictures: lean }), null, 2) + '\n');
  else writeFileSync(out, await writeModuleZip({ manifest: m.manifest, data: m.data, pictures: lean }));
  res.stdout.push(`Wrote ${out}`, `Hash: ${hashOf(m)}`);
  return res;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await run(process.argv.slice(2));
  if (r.stdout.length) console.log(r.stdout.join('\n'));
  if (r.stderr.length) console.error(r.stderr.join('\n'));
  process.exitCode = r.code;
}
