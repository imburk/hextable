#!/usr/bin/env node
// The checker and builder for model packs (docs/specs/model-packs.md, stage M1). It runs the very checks the game runs, on your own files,
// so you can try them before anything is loaded into a game.
//
//   node scripts/modelpack.mjs check <folder | zip> [--draft <file>]
//   node scripts/modelpack.mjs build <folder | zip> [-o <file.zip>] [--draft <file>]
//
// check   prints each model file's size, triangles, joints, pictures and the memory it is estimated to need, whether the game would
//         take it or refuse it (and why, in words), and a total at the end. Nothing is written.
// build   does the same and writes a zip the game's loader takes: models.json first, then each model that passes. A model that is
//         refused is left out and named. A folder with no models.json gets a draft one (ids from the file names); `--draft <file>`
//         also saves that draft, so you can edit it (which creature gets which model) and put it back in the folder.
//
// A folder is read for its .glb files, and for models.json at its top. With no models.json the folder and its subfolders are searched, and
// each file's id is made from its name (capitals, spaces and other marks become hyphens). With a models.json only the folder's top is read,
// because a pack is flat: its names are the file names.
// Exit 0 when everything passes (check) or a zip was written (build); 1 when a file or the manifest is refused (check), or nothing
// could be written (build); 2 when the command line is wrong. Node's standard library, the rules package and the game's own zip reader.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { MODEL_LIMITS, actionWarnings, lintGlb, lintManifest, moveFor, packHash, packReport, withHashes } from '../packages/rules/src/modelpack.js';
import { MODEL_ZIP_LIMITS, readModuleZip, writeModelZip } from '../packages/client/modulezip.js';

const MB = 1024 * 1024, KB = 1024;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const num = (n) => n.toLocaleString('en-GB');
const mb = (n) => `${Math.round((n / MB) * 10) / 10} MB`;
const kb = (n) => (n >= MB ? mb(n) : `${Math.max(1, Math.round(n / KB))} KB`);
const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const idOf = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '') || 'model';
// The game's phone and desktop shares of graphics memory for models (spec, Decision 5).
const SHARE = { phone: 48 * MB, desktop: 192 * MB };
const DRAFT_CLIPS = { idle: 'Idle', walk: 'Walk', run: 'Run', attack: 'Attack', cast: 'Cast', hit: 'Hit', die: 'Die' };

function usage(code = 2) {
  (code ? process.stderr : process.stdout).write(`usage:
  node scripts/modelpack.mjs check <folder | zip> [--draft <file>]
  node scripts/modelpack.mjs build <folder | zip> [-o <file.zip>] [--draft <file>]
`);
  process.exit(code);
}

// ---------- reading what was given ----------

const SKIP = (name) => name.startsWith('.') || name === '__MACOSX';
function walkFolder(dir, rel, deep, out) {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (SKIP(e.name)) continue;
    if (e.isDirectory() && deep) walkFolder(join(dir, e.name), rel ? `${rel}/${e.name}` : e.name, deep, out);
    else if (e.isDirectory()) out.subfolders++;
    else if (e.isFile() && extname(e.name).toLowerCase() === '.glb') out.glbs.push({ shown: rel ? `${rel}/${e.name}` : e.name, path: join(dir, e.name), base: e.name });
    else if (e.isFile() && !(e.name === 'models.json' && !rel)) out.other++;
  }
}

/** { label, manifest: parsed models.json or null, drafted: true when the manifest is one made here, files: [{ shown, name (the zip name), size, read() }], notes, problems } */
async function load(input) {
  const st = statSync(input);
  const res = { label: input, manifest: null, drafted: false, files: [], notes: [], problems: [] };
  if (st.isDirectory()) {
    const hasManifest = existsSync(join(input, 'models.json'));
    const found = { glbs: [], other: 0, subfolders: 0 };
    walkFolder(input, '', !hasManifest, found);
    if (hasManifest) {
      try { res.manifest = JSON.parse(readFileSync(join(input, 'models.json'), 'utf8')); }
      catch (e) { res.problems.push(`models.json is not valid JSON (${String(e.message).slice(0, 80)}).`); }
      if (found.subfolders) res.notes.push(`${plural(found.subfolders, 'subfolder')} of the folder ${found.subfolders === 1 ? 'is' : 'are'} not read: a pack is flat, with every .glb beside models.json.`);
    }
    if (found.other) res.notes.push(`${plural(found.other, 'other file')} (not .glb) ${found.other === 1 ? 'is' : 'are'} ignored.`);
    const taken = new Set();
    for (const g of found.glbs) {
      let name = g.base;
      if (!hasManifest) {      // a draft: each file's id from its name, the zip name from the id
        const stem = idOf(g.base.replace(/\.glb$/i, ''));
        let id = stem, n = 2;
        while (taken.has(id)) id = `${stem.slice(0, 66)}-${n++}`;
        taken.add(id);
        name = `${id}.glb`;
      }
      res.files.push({ shown: g.shown, name, size: statSync(g.path).size, read: () => new Uint8Array(readFileSync(g.path)) });
    }
    if (!hasManifest) {
      const id = idOf(basename(resolve(input)));
      res.drafted = true;
      res.manifest = {
        format: 'hextable-models', v: 1, id, name: basename(resolve(input)).slice(0, 80) || 'My models', version: 1,
        defaults: { clips: { ...DRAFT_CLIPS } },
        models: Object.fromEntries(res.files.map((f) => [f.name.slice(0, -4), { file: f.name }])),
      };
    }
  } else {
    if (st.size > MODEL_ZIP_LIMITS.fileBytes) { res.problems.push(`The zip is ${mb(st.size)}; a pack may be at most ${mb(MODEL_ZIP_LIMITS.fileBytes)}.`); return res; }
    const held = new Map();
    const r = await readModuleZip(new Uint8Array(readFileSync(input)), { kind: 'models', onFile: (name, bytes) => { held.set(name, bytes); } });
    if (!r.ok) { res.problems.push(...r.problems); return res; }
    res.manifest = r.manifest;
    for (const [name, bytes] of held) res.files.push({ shown: name, name, size: bytes.length, read: () => bytes });
    for (const f of r.missing) res.notes.push(`models.json names ${f}, which the zip does not hold.`);
    if (r.skipped.length) res.notes.push(`${plural(r.skipped.length, 'desktop file')} (like .DS_Store) skipped.`);
    res.unnamedInZip = r.unnamed;
  }
  return res;
}

// ---------- the report ----------

function line(f, r) {
  const s = r.stats;
  const pics = s.textures.length ? s.textures.map((t) => `${t.width} x ${t.height}`).join(', ') : s.images ? `${plural(s.images, 'picture')} not inside` : 'no pictures';
  const bits = [kb(f.size), plural(s.triangles, 'triangle'), plural(s.joints, 'joint'), pics, `about ${mb(s.gpuBytes)} of memory`];
  return { bits, verdict: r.ok ? (r.heavy.length ? 'heavy' : 'ok') : 'REFUSED' };
}
function table(rows) {
  const w = rows[0].cells.map((_, i) => Math.max(...rows.map((r) => r.cells[i].length)));
  return rows.map((r) => `  ${r.cells.map((c, i) => c.padEnd(w[i])).join('  ')}  ${r.verdict}`).join('\n') + '\n';
}

// What a figure's hands have (docs/specs/model-packs.md, Decision 6), in words, or null for a file with no hand bones and no hand shapes (a wolf, a sword).
function handsLine(names) {
  if (!names.length) return null;
  const has = (n) => names.includes(n), side = (s) => {
    const o = has(`hand_open.${s}`), c = has(`hand_closed.${s}`);
    return `${o && c ? 'open and closed' : o || c ? `only hand_${o ? 'open' : 'closed'}.${s}, used for both` : 'one shape'}${has(`handslot.${s}`) ? '' : `, no bone handslot.${s} (it holds nothing)`}`;
  };
  const known = /^(hand_(open|closed)|handslot)\.[lr]$/, odd = [...new Set(names.filter((n) => !known.test(n)))], twice = [...new Set(names.filter((n, i) => known.test(n) && names.indexOf(n) !== i))];
  return `left ${side('l')}; right ${side('r')}${odd.length ? `; not read: ${odd.slice(0, 4).join(', ')} (the names are hand_open.l, hand_closed.l, hand_open.r and hand_closed.r)` : ''}${twice.length ? `; more than once: ${twice.join(', ')}` : ''}`;
}

// Weapon attacks (docs/specs/model-packs.md, "Weapon attacks"): for each figure, the moves its `attacks` lines ask for that it lacks, and what the game plays instead; and a phone's clip
// that is not in its main file. A figure is a model that has clips, in a pack that has lines for it (the pack's or its own) or that names `moves` or `phone`.
function attackLines(m, reports) {
  const out = [], clips = (f) => reports.get(f)?.stats.clipNames ?? [];
  for (const [id, e] of Object.entries(m.models)) {
    const table = { ...(m.attacks ?? {}), ...(e.attacks ?? {}) };
    const main = new Set([...clips(e.file), ...(e.rig ? clips(m.rigs[e.rig]) : [])]);
    if (!main.size || !(Object.keys(table).length || e.moves || e.phone)) continue;
    const all = new Set([...main, ...(e.moves ? clips(m.rigs[e.moves]) : [])]);
    const attack = e.clips?.attack ?? m.defaults?.clips?.attack ?? 'its attack clip';
    const wanted = new Set(Object.values(table).flatMap((line) => (typeof line === 'string' ? [line] : Object.values(line))));
    const lacking = [...wanted].filter((w) => !all.has(w)).map((w) => `${w} (plays ${moveFor(w, (c) => all.has(c)) ?? attack})`);
    if (lacking.length) out.push(`note: ${id} lacks ${plural(lacking.length, 'attack')}: ${lacking.join(', ')}.`);
    else if (wanted.size) out.push(`${id}: has every attack its lines ask for (${num(wanted.size)}).`);
    if (e.phone && !main.has(e.phone.attack)) out.push(`note: ${id} names the phone clip ${e.phone.attack}, which its main file does not hold, so a phone plays ${attack} for a near attack.`);
  }
  return out;
}

// Named actions (docs/specs/model-packs.md, "Named actions"): for each figure, the moves its `actions` lines ask for that its files lack, and the warnings about an id its creature does not have.
function actionLines(m, reports) {
  const out = [], clips = (f) => reports.get(f)?.stats.clipNames ?? [];
  for (const [id, e] of Object.entries(m.models)) {
    if (!e.actions) continue;
    const all = new Set([...clips(e.file), ...(e.rig ? clips(m.rigs[e.rig]) : []), ...(e.moves ? clips(m.rigs[e.moves]) : [])]);
    const wanted = [...new Set(Object.values(e.actions))], lacking = wanted.filter((w) => !all.has(w)).map((w) => `${w} (${moveFor(w, (c) => all.has(c)) ? `plays ${moveFor(w, (c) => all.has(c))}` : 'its line is passed over'})`);
    if (lacking.length) out.push(`note: ${id} lacks ${plural(lacking.length, 'action move')}: ${lacking.join(', ')}.`);
    else if (wanted.length) out.push(`${id}: has every move its actions ask for (${num(wanted.length)}).`);
  }
  return [...out, ...actionWarnings(m).map((w) => `warning: ${w}`)];
}

// Hit and release times ("Weapon attacks", point 5): a clip name in a `times` table that no file of the pack holds (a time nobody will ever use, often a misspelt name).
function timeLines(m, reports) {
  const held = new Set([...reports.values()].flatMap((r) => r?.stats.clipNames ?? []));
  const named = new Set([...Object.keys(m.times ?? {}), ...Object.values(m.models).flatMap((e) => Object.keys(e.times ?? {}))]);
  const lost = [...named].filter((n) => !held.has(n));
  if (lost.length) return [`note: "times" names ${plural(lost.length, 'clip')} that no file of the pack holds: ${lost.join(', ')}.`];
  return named.size ? [`hit and release times for ${plural(named.size, 'clip')}.`] : [];
}

// Stances (docs/specs/model-packs.md, "Stances and hands"): for each figure, the clips its `stances` lines name that neither of its files holds; the ordinary clip plays instead.
function stanceLines(m, reports) {
  const out = [], clips = (f) => reports.get(f)?.stats.clipNames ?? [];
  for (const [id, e] of Object.entries(m.models)) {
    if (!e.stances) continue;
    const all = new Set([...clips(e.file), ...(e.rig ? clips(m.rigs[e.rig]) : []), ...(e.moves ? clips(m.rigs[e.moves]) : [])]);
    const usual = (beat) => e.clips?.[beat] ?? m.defaults?.clips?.[beat] ?? `its ${beat} clip`;
    const lines = Object.values(e.stances).flatMap((line) => Object.entries(line).filter(([beat]) => beat !== 'except'));
    const lacking = [...new Map(lines.filter(([, c]) => !all.has(c)).map(([beat, c]) => [c, `${c} (plays ${usual(beat)})`])).values()];
    if (lacking.length) out.push(`note: ${id} lacks ${plural(lacking.length, 'stance clip')}: ${lacking.join(', ')}.`);
    else if (lines.length) out.push(`${id}: has every clip its stances name (${num(new Set(lines.map(([, c]) => c)).size)}).`);
  }
  return out;
}

async function run(cmd, input, opts) {
  if (!existsSync(input)) { process.stderr.write(`${input}: no such file or folder.\n`); return 1; }
  const pack = await load(input);
  const say = (s) => process.stdout.write(s);
  say(`${cmd === 'build' ? 'Building' : 'Checking'} ${pack.label}\n\n`);
  if (pack.problems.length) { for (const p of pack.problems) say(`  PROBLEM: ${p}\n`); say('\nNothing could be read, so nothing more can be said.\n'); return 1; }

  // Every file through the game's own GLB check.
  const reports = new Map(), bytesOf = new Map(), rows = [], detail = [], hands = [];
  let total = 0, refusedCount = 0, heavyCount = 0, okCount = 0, okMemory = 0;
  for (const f of pack.files) {
    total += f.size;
    let r;
    if (f.size > MODEL_LIMITS.glbBytes) r = { ok: false, problems: [`The file is ${num(f.size)} bytes; a model may be at most ${num(MODEL_LIMITS.glbBytes)}.`], heavy: [], stats: { bytes: f.size, triangles: 0, joints: 0, images: 0, textures: [], clipNames: [], gpuBytes: 0 } };
    else { const b = f.read(); r = lintGlb(b); if (r.ok) bytesOf.set(f.name, b); }
    reports.set(f.name, r);
    const { bits, verdict } = line(f, r);
    rows.push({ cells: [f.shown, ...bits], verdict });
    for (const p of r.problems) detail.push(`  ${f.shown}: ${p}`);
    for (const h of r.heavy) detail.push(`  ${f.shown} (heavy, but it loads): ${h}`);
    const h = handsLine(r.stats.hands ?? []);
    if (r.ok && h) hands.push(`  ${f.shown}: ${h}`);
    if (r.ok) { okCount++; okMemory += r.stats.gpuBytes; if (r.heavy.length) heavyCount++; } else refusedCount++;
  }
  if (rows.length) say(table(rows));
  else say('  No .glb files were found.\n');
  if (detail.length) say(`\nWhat the game would say:\n${detail.join('\n')}\n`);

  if (hands.length) say(`\nHands:\n${hands.join('\n')}\n`);

  // The manifest, and what it makes of the files.
  const m = pack.manifest;
  const manifestProblems = m ? lintManifest(m).problems : [];
  say('\n');
  if (pack.drafted) say(`models.json: none in the folder, so a draft was made (ids from the file names; the clip names are the usual ones: ${Object.values(DRAFT_CLIPS).join(', ')}).\n`);
  else if (m) say(manifestProblems.length ? 'models.json has problems:\n' : 'models.json: ok.\n');
  for (const p of manifestProblems) say(`  - ${p}\n`);
  for (const n of pack.notes) say(`  note: ${n}\n`);
  let report = null;
  if (m && !manifestProblems.length) {
    report = packReport(m, reports, pack.files.map((f) => f.name));
    if (!pack.drafted) {
      for (const f of report.unnamed) say(`  note: ${f} is in the pack but models.json names no model for it; it is not loaded.\n`);
    }
    for (const x of report.leftOut) say(`  left out: ${x.id} (${x.file}): ${x.why[0]}\n`);
    // Clips a model asks for that its file (or its rig) does not hold; the first five are shown, the rest counted.
    let clipNotes = 0;
    for (const id of report.kept) {
      const e = report.manifest.models[id];
      const have = new Set([...(reports.get(e.file)?.stats.clipNames ?? []), ...(e.rig ? reports.get(report.manifest.rigs[e.rig])?.stats.clipNames ?? [] : [])]);
      const want = Object.values({ ...(report.manifest.defaults?.clips ?? {}), ...(e.clips ?? {}) });
      const lacking = [...new Set(want)].filter((c) => !have.has(c));
      if (lacking.length && ++clipNotes > 5) continue;
      if (lacking.length && have.size) say(`  note: ${id} asks for the clip${lacking.length === 1 ? '' : 's'} ${lacking.join(', ')}; ${e.file}${e.rig ? ' and its rig have' : ' has'} ${[...have].slice(0, 12).join(', ')}${have.size > 12 ? ', ...' : ''}.\n`);
      else if (lacking.length && !have.size) say(`  note: ${id} asks for clips (${lacking.join(', ')}) but ${e.file}${e.rig ? ' and its rig hold' : ' holds'} none, so it will stand still.\n`);
    }
    if (clipNotes > 5) say(`  note: ${plural(clipNotes - 5, 'more model')} ${clipNotes - 5 === 1 ? 'asks' : 'ask'} for clips ${clipNotes - 5 === 1 ? 'its file does' : 'their files do'} not hold.\n`);
    for (const x of report.noMoves ?? []) say(`  note: ${x.id} loads without its moves file ${x.file}: ${x.why[0]}\n`);
    for (const x of report.noUse ?? []) say(`  note: ${x.id} loads without its shape in use ${x.shape}: ${x.why[0]}\n`);
    const shapes = report.kept.filter((id) => report.manifest.models[id].inUse !== undefined).length;
    if (shapes) say(`  ${plural(shapes, 'item')} ${shapes === 1 ? 'has' : 'have'} a shape in use.\n`);
    for (const l of [...attackLines(report.manifest, reports), ...actionLines(report.manifest, reports), ...stanceLines(report.manifest, reports), ...timeLines(report.manifest, reports)]) say(`  ${l}\n`);
    const hashes = new Map([...bytesOf].map(([n, b]) => [n, sha256(b)]));
    const edition = packHash(withHashes(report.manifest, (f) => hashes.get(f) ?? null));
    if (edition) say(`  edition: ${edition.slice(0, 12)} (changes when any model or the manifest changes)\n`);
  }

  // The total.
  say(`\nTotal: ${plural(pack.files.length, 'file')}, ${mb(total)}.\n`);
  say(`  ${num(okCount)} would load${heavyCount ? `, ${num(heavyCount)} of them heavy (they load, but a phone may struggle)` : ''}.\n`);
  if (refusedCount) say(`  ${num(refusedCount)} would be refused and left out (the reasons are above).\n`);
  if (report && report.leftOut.length > refusedCount) say(`  ${num(report.leftOut.length)} models of models.json would be left out in all (a missing file, or a shared rig that was refused).\n`);
  if (okCount) {
    const avg = okMemory / okCount;
    say(`  A model that loads needs about ${mb(avg)} of graphics memory on average; a phone has room for about ${num(Math.max(1, Math.floor(SHARE.phone / avg)))} on screen at once and a computer for about ${num(Math.floor(SHARE.desktop / avg))} (estimates, not measured on a device).\n`);
  }

  if (opts.draft) {
    if (!pack.drafted) say(`\n--draft: ${input} has a models.json already; no draft was written.\n`);
    else { writeFileSync(opts.draft, JSON.stringify(m, null, 2) + '\n'); say(`\nDraft models.json saved to ${opts.draft}. Edit it and put it in the folder.\n`); }
  }
  const clean = refusedCount === 0 && manifestProblems.length === 0 && pack.files.length > 0 && (!report || report.leftOut.length === 0);
  if (cmd === 'check') return clean ? 0 : 1;

  // build
  if (manifestProblems.length) { say('\nNo zip was written: models.json has problems (above).\n'); return 1; }
  if (!report.kept.length) { say('\nNo zip was written: no model passes.\n'); return 1; }
  if (report.kept.length > MODEL_LIMITS.models) { say(`\nNo zip was written: ${num(report.kept.length)} models is more than a pack may hold (${MODEL_LIMITS.models}); split it by art style.\n`); return 1; }
  const files = new Map();
  for (const id of report.kept) files.set(report.manifest.models[id].file, bytesOf.get(report.manifest.models[id].file));
  for (const r of Object.values(report.manifest.rigs ?? {})) if (bytesOf.has(r)) files.set(r, bytesOf.get(r));
  const out = opts.out ?? `${report.manifest.id}.models.zip`;
  if (!opts.out && existsSync(out)) { say(`\nNo zip was written: ${out} already exists. Give another name with -o.\n`); return 1; }
  const zip = await writeModelZip({ manifest: report.manifest, files });
  if (zip.length > MODEL_ZIP_LIMITS.fileBytes) { say(`\nNo zip was written: it would be ${mb(zip.length)}; the most is ${mb(MODEL_ZIP_LIMITS.fileBytes)}.\n`); return 1; }
  writeFileSync(out, zip);
  const back = await readModuleZip(zip, { kind: 'models', checkManifest: (x) => lintManifest(x).problems });
  say(`\nWrote ${out}: ${plural(report.kept.length, 'model')}${report.leftOut.length ? `, ${num(report.leftOut.length)} left out` : ''}, ${mb(zip.length)}. ${back.ok ? 'The game\'s loader reads it back without a problem.' : `The loader refused it when read back: ${back.problems[0]}`}\n`);
  return back.ok ? 0 : 1;
}

const args = process.argv.slice(2);
const cmd = args.shift();
if (cmd !== 'check' && cmd !== 'build') usage();
const opts = {}, positional = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '-o' || args[i] === '--draft') { const v = args[++i]; if (!v) usage(); opts[args[i - 1] === '-o' ? 'out' : 'draft'] = v; }
  else if (args[i].startsWith('-')) usage();
  else positional.push(args[i]);
}
if (positional.length !== 1 || (cmd === 'check' && opts.out)) usage();
run(cmd, positional[0], opts).then((code) => { process.exitCode = code; }, (e) => { process.stderr.write(`modelpack: ${String(e?.message ?? e).slice(0, 300)}\n`); process.exitCode = 1; });
