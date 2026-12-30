// The import dialog and the report of an adventure module (docs/specs/adventure-module.md, Decision 6; build row A5).
//
// One dialog for the four places a module comes in: the lobby's Start from a module (a new solo game), the solo DM's Add a module, the DM's Add a module at a table
// (the zip is sent to `POST /adventure/<code>`, the table server's A3), and Host's "A module" (#2019: the same check and report, then the zip is held and goes to the new table the
// moment it opens, by the same route, before the DM sees the valley; the dialog sends nothing itself). The zip is read on this device (modulezip.js), the linter runs, and the dialog shows what the module
// is and what the game finds wanting, BEFORE anything is kept, written or sent. Cancel changes nothing. The one button that changes anything says what it does.
//
// The top half is pure (no page, no storage) so a test can run it: the summary, the report's findings, the table's pass 5 as the client can foresee it, the module's
// settings as `setting` actions, matching a lean copy's pictures by SHA-256, the plan for shrinking pictures a device has no room for, and the zip rebuilt with pictures
// added. The bottom half draws. It decides no rule: the engine and the table server refuse what is theirs to refuse, and the dialog shows their sentences.
// This file is also the Worker that unpacks a big module off the page's thread (see `readOffThread`): a Worker has no use for the rules, the content or the page, so it loads none of them.
// Everything below that the page needs is loaded here, once, by the page only (a Worker never calls the functions that use it).
const inWorker = typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope;
// As a Worker this file does only this, and sets its handler before anything is awaited (a message that came before it was set would be lost).
if (inWorker) {
  const wrapper = import('./modulezip.js');
  self.onmessage = async (ev) => {
    let r;
    try { r = await (await wrapper).readModuleZip(ev.data.file); } catch (err) { r = { ok: false, problems: [`It could not be read: ${String(err?.message ?? err).slice(0, 160)}`] }; }
    const bufs = r.ok ? [...Object.values(r.pictures), r.dataBytes].map((b) => b.buffer) : [];
    self.postMessage(r, [...new Set(bufs)]);
  };
}
// The wrapper is loaded here, by a dynamic import, as everything else of it is (nothing on the default page load names it); this file is itself loaded only when a module is opened.
const { ZIP_LIMITS, loadZipLibrary, readModuleZip, sniff } = inWorker ? {} : await import('./modulezip.js');
const heavy = inWorker ? [] : await Promise.all([import('./shared/adventure.js'), import('./shared/engine.js'), import('./shared/derive.js'), import('./shared/content/index.js'), import('./startflow.js')]);
const { canonical, fileCode, libraryProblems, lintAdventure, refusal } = heavy[0] ?? {};
const { SETTINGS } = heavy[1] ?? {};
const { levelOf } = heavy[2] ?? {};
const { startBar } = heavy[4] ?? {};

const STARTERS = ['fighter', 'rogue', 'cleric', 'wizard'];       // a new table's usual four (scenario.js), whose levels the report weighs when the module's own heroes are not used
const isRec = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MB = 1024 * 1024;
export const MODULE_ROOM = { file: 5 * MB, table: 400 * MB, files: 1200 };       // assets.js's modules' room on a device (kept here so the pure half needs no storage)
export const mb = (n) => (n >= MB ? `${Math.round((n / MB) * 10) / 10} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------- pure: the hash, and pass 5 as the client can foresee it ----------

/** The module's hash, as the table and the device name it: `sha256:` and the SHA-256 of `canonical` (the manifest and data, never the pictures' bytes). */
export async function hashOf(unpacked, subtle = globalThis.crypto?.subtle) {
  if (!subtle) throw new Error('This page cannot compute a SHA-256 (it needs https or localhost).');
  const d = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(canonical(unpacked))));
  return `sha256:${Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** An alias nothing in the campaign has: `flooded-mill-2`, `flooded-mill-3`... */
export function freeAlias(modules, id) {
  let a = id;
  for (let n = 2; Object.hasOwn(modules ?? {}, a); n++) a = `${id}-${n}`;
  return a;
}

/** Why an alias may not be used ('' if it may). */
export function aliasProblem(alias, modules) {
  if (typeof alias !== 'string' || !alias) return 'An alias is needed.';
  if (alias.length > 40 || !KEBAB.test(alias)) return 'An alias is lower-case letters and digits joined by single hyphens, at most 40 letters.';
  if (Object.hasOwn(modules ?? {}, alias)) return `The alias "${alias}" is ${modules[alias]?.title ?? 'a module'}'s in this campaign.`;
  return '';
}

/**
 * Pass 5 (Decision 11's table), the table server's own, as far as the campaign record shows it: what adding `mod` ({ id, version }, hash) under `asked` (or its id) would do.
 * -> { op: 'added' | 'updated', alias, here? } or { refuse: sentence, alias?: a free one to offer }. The table (the server, or the solo transport's `addModule`) is the one
 * that decides; the dialog uses this to ask the DM the right question first.
 */
export function passFive(campaign, mod, hash, asked) {
  const mods = isRec(campaign?.modules) ? campaign.modules : {};
  const alias = asked ?? mod.id, here = Object.hasOwn(mods, alias) ? mods[alias] : null, free = freeAlias(mods, mod.id);
  if (here) {
    const other = `Give it another alias to add it beside it, such as "${free}".`;
    if (here.id !== mod.id) return { refuse: `The alias "${alias}" is ${here.title}'s in this campaign. Choose another, such as "${free}".`, alias: free };
    if (here.hash === hash) return { refuse: `${here.title}, edition ${here.version}, is already in this campaign.` };
    if (mod.version > here.version) return { op: 'updated', alias, here };
    if (mod.version === here.version) return { refuse: `This is not the edition this campaign holds (${here.title}, edition ${here.version}). ${other}`, alias: free };
    return { refuse: `This campaign holds edition ${here.version} of ${here.title}; an older edition cannot replace it. ${other}`, alias: free };
  }
  const same = Object.entries(mods).find(([, r]) => r?.id === mod.id && r.hash === hash);
  if (same) return { refuse: `${same[1].title}, edition ${same[1].version}, is already in this campaign (as "${same[0]}").` };
  return { op: 'added', alias };
}

/** What the DM is asked when the module's id is already in the campaign: { here, alias (a free one), newer } or null. */
export function clashOf(campaign, mod, hash) {
  const mods = isRec(campaign?.modules) ? campaign.modules : {};
  const same = Object.entries(mods).filter(([, r]) => r?.id === mod.id);
  if (!same.length) return null;
  const [alias, here] = same.find(([, r]) => r.hash === hash) ?? same[0];
  return { alias, here, same: here.hash === hash, newer: mod.version > here.version, free: freeAlias(mods, mod.id), ...(here.missing && { missing: true }) };
}

/** What the report says of a module the table was played with and lacks the file of (a saved table opened elsewhere): { tone, text }. */
export function restoreNote(clash, edition) {
  const played = `This table was played with edition ${clash.here.version} (file ${fileCode(clash.here.hash)})`;
  if (clash.same) return { tone: 'ok', text: 'This is the file the table was played with. It gives back the module\'s notes, scenes and encounters; nothing in play changes.' };
  if (clash.newer) return { tone: 'warn', text: `${played}; this is edition ${edition}. Edition ${clash.here.version} gives everything back as it was.` };
  return { tone: 'bad', text: `${played}, and this zip is not that file. Add the zip you used before.` };
}

// ---------- pure: the summary ----------

const KINDS = { 'one-shot': 'One-shot', campaign: 'Campaign' };
const GRIDS = { hex: 'hexes', square: 'squares', both: 'hexes and squares' };
const levelWords = (l) => {
  if (!isRec(l)) return null;
  const lo = l.min ?? l.start, hi = l.max ?? l.start;
  if (!Number.isInteger(lo)) return null;
  return !Number.isInteger(hi) || hi === lo ? `level ${lo}` : `level ${lo} to ${hi}`;
};

/** The facts of a module as lines for the top of the dialog: { title, edition, by, blurb, facts: [line], counts: line, licence: line }. Reads only what the manifest and data hold. */
export function summaryOf(manifest, data) {
  const m = manifest?.module ?? {}, p = m.party, len = (x) => (Array.isArray(x) ? x.length : isRec(x) ? Object.keys(x).length : 0);
  const facts = [KINDS[m.kind], levelWords(m.level), isRec(p) && Number.isInteger(p.min) ? `${p.min === p.max || !Number.isInteger(p.max) ? p.min : `${p.min} to ${p.max}`} characters` : null].filter(Boolean);
  const grid = GRIDS[manifest?.needs?.grid];
  const parts = [[len(data?.maps), 'map', grid ? ` (${grid})` : ''], [len(data?.encounters), 'encounter'], [len(data?.shops), 'store'], [len(data?.scenes), 'scene'], [len(data?.handouts), 'handout'],
    [len(data?.notes), 'note'], [len(data?.npcs), 'NPC'], [len(data?.pregens), 'ready-made hero', '', 'ready-made heroes'], [len(data?.homebrew), 'homebrew pack'], [len(manifest?.pictures), 'picture']];
  const counts = parts.filter(([n]) => n).map(([n, w, x = '', many]) => `${plural(n, w, many)}${x}`).join(' · ');
  const l = m.licence ?? {}, licence = l.name === 'all-rights-reserved' ? 'All rights reserved' : l.name;
  return { title: String(m.title ?? 'A module'), edition: Number.isInteger(m.version) ? m.version : 1, by: String(m.by ?? ''), blurb: String(m.blurb ?? ''), facts,
    counts: counts || 'Nothing but a start', licence: [licence, m.content === 'srd-only' ? 'uses SRD 5.2.1 content' : null].filter(Boolean).join(' · ') };
}

/** Whether the module could be shared in a library (Decision 9; `libraryProblems`): { line, reasons }, `reasons` empty when it could. A verdict only: it refuses and sends nothing. */
export function sharingOf(manifest, data) {
  const reasons = libraryProblems({ manifest, data });
  return { line: reasons.length ? 'Could not be shared as it is' : 'This module could be shared.', reasons };
}

// ---------- pure: the report's findings ----------

/** The party's levels as the dialog warns about them: { text } when some character is outside what the module expects, else null. Never blocks. */
export function levelWarning(levels, expected) {
  const list = (levels ?? []).filter(Number.isInteger);
  const lo = expected?.min ?? expected?.start, hi = expected?.max ?? expected?.start;
  if (!list.length || !Number.isInteger(lo)) return null;
  const top = Number.isInteger(hi) ? hi : lo;
  if (list.every((x) => x >= lo && x <= top)) return null;
  const a = Math.min(...list), b = Math.max(...list);
  return `The party is ${a === b ? `level ${a}` : `levels ${a} to ${b}`}; this module expects ${top === lo ? `level ${lo}` : `${lo} to ${top}`}.`;
}

/** The levels of a party as the lobby builds it for a new game: each entry is `{ sheet }` or `{ pregen: id }` (a starter). A character whose level cannot be told is left out. */
export function partyLevels(party, pregens = heavy[3].PREGENS) {
  return (party ?? []).map((x) => { try { return x?.sheet ? levelOf(x.sheet) : pregens[x?.pregen]?.level; } catch { return NaN; } }).filter(Number.isInteger);
}

/** Monsters the module uses that the game does not apply by itself: ['Goblin Boss: some of its actions are applied by the DM (assist)']. */
export function tierFindings(data, monsters = heavy[3].CONTENT.monsters) {
  const ids = new Set();
  for (const e of Array.isArray(data?.encounters) ? data.encounters : []) for (const c of Array.isArray(e?.creatures) ? e.creatures : []) if (typeof c?.monster === 'string') ids.add(c.monster);
  for (const n of Array.isArray(data?.npcs) ? data.npcs : []) if (typeof n?.monster === 'string') ids.add(n.monster);
  const out = [];
  for (const id of ids) {
    const mon = Object.hasOwn(monsters, id) ? monsters[id] : null;
    if (mon?.tier === 'assist') out.push(`${mon.name ?? id}: some of its actions are applied by the DM (assist).`);
    else if (mon?.tier === 'manual') out.push(`${mon.name ?? id}: its actions are done by the DM (manual).`);
  }
  return out;
}

/** The module's own heroes as one line for the report: ['Brings 2 ready-made heroes: Brannoch, Isolt. ...'], or [] when it brings none. */
export function heroFindings(data, how) {
  const heroes = (Array.isArray(data?.pregens) ? data.pregens : []).filter(isRec);
  if (!heroes.length) return [];
  const name = (h) => String(h.sheet?.name ?? h.id);
  const use = how === 'start' ? 'Choose them under Who plays.' : how === 'host' ? 'The table can open with them instead of the usual four.' : `Begin can play with them when the party is only the ready-made heroes nobody has touched. You can ${how === 'add' ? 'add' : 'offer or give'} one at any time, under Creatures or Adventure.`;       // 'add' is the solo game: nobody to offer or give to
  return [`Brings ${plural(heroes.length, 'ready-made hero', 'ready-made heroes')}: ${heroes.map(name).join(', ')}. ${use}`];
}

/**
 * The module's homebrew packs for the report: those it carries (they become the table's own rules when it is added), and those it wants and the table must already have.
 * `packs`: the table's own list ({ id, version, hash }). -> [{ tone, text }]
 */
export function packFindings(data, lint, how, packs) {
  const out = [], carried = Array.isArray(lint?.packs?.carried) ? lint.packs.carried : [], wanted = Array.isArray(lint?.packs?.wanted) ? lint.packs.wanted : [];
  const docs = Array.isArray(data?.homebrew) ? data.homebrew : [];
  const nameOf = (id) => String(docs.find((d) => d?.pack?.id === id)?.pack?.name ?? id).slice(0, 60);
  const whose = how === 'start' ? "this game's own" : "this table's own", where = how === 'start' ? "this game's" : "this table's";   // a table to be hosted is "this table" too
  if (carried.length) out.push({ tone: 'info', text: `Carries ${plural(carried.length, 'homebrew pack')}: ${carried.map((c) => `${nameOf(c.id)} (${c.id}, version ${c.version})`).join(', ')}. Adding the module makes ${carried.length === 1 ? 'it' : 'them'} ${whose} rules.` });
  const have = new Set((Array.isArray(packs) ? packs : []).map((p) => p?.id));
  const missing = wanted.filter((w) => !have.has(w.id));
  if (missing.length) out.push({ tone: 'warn', text: `Wants ${plural(missing.length, 'pack')} not in ${where} rules: ${missing.map((w) => w.id).join(', ')}. What names ${missing.length === 1 ? 'it' : 'them'} cannot be played until ${missing.length === 1 ? 'it is' : 'they are'} added.` });
  else if (wanted.length) out.push({ tone: 'ok', text: `The ${plural(wanted.length, 'pack')} it wants ${wanted.length === 1 ? 'is' : 'are'} in ${where} rules.` });
  return out;
}

const showValue = (v) => (isRec(v) ? `${v.min ?? ''} to ${v.max ?? ''}` : String(v));
const RULE_WORDS = { new: 'players do not bring characters', own: 'players may bring their own', 'own-trusted': 'players may bring their own, and you tick those nobody vouches for' };
/** What the module's `level` and `characters` settings do to admission (A13), said beside the tick: they count for characters who come later, and nobody seated changes. Null when it has neither. */
export function admissionNote(data, box = false) {
  const { level, characters } = isRec(data?.settings) ? data.settings : {};
  const lo = isRec(level) ? level.min : level, hi = isRec(level) ? level.max : level, said = [];
  if (Number.isInteger(lo)) said.push(`Characters who come later are admitted for ${!Number.isInteger(hi) || hi === lo ? `level ${lo}` : `levels ${lo} to ${hi}`}: one above is not let in as it is.`);
  if (RULE_WORDS[characters]) said.push(`For those who come later, ${RULE_WORDS[characters]}.`);
  if (!said.length) return null;
  if (box) said[0] = `With this ticked, ${said[0][0].toLowerCase()}${said[0].slice(1)}`;       // beside an unticked box it must not read as already true
  return `${said.join(' ')} Nobody already in the party is changed, rebuilt or removed.`;
}
// #2316: each table setting a module may carry, in the words DM tools uses: [name, { value: words }]. One with no words here is shown as it is written.
const ON_OFF = { on: 'on', off: 'off', true: 'yes', false: 'no' };
const SAYS = {
  sight: ['What players are sent', { rooms: 'everything in a revealed room', los: 'only what the party can see', light: 'line of sight, light and senses' }],
  unseenTurns: ['An unseen creature\'s turn', { say: 'say something moves unseen', quiet: 'say nothing' }],
  foeHealth: ['Foes\' health bars, for players', { rough: 'rough', hidden: 'hidden' }],
  night: ['Night outdoors', { dark: 'dark', moon: 'moonlit' }],
  diceThrow: ['Dice', { auto: 'rolled as soon as someone acts', throw: 'thrown by whoever acts' }],
  conclusion: ['Rewards after a won fight', { dm: 'you settle them first', auto: 'published at once', off: 'none' }],
  xpShare: ['How XP is shared', { split: 'divided equally', full: 'each gets the whole amount' }],
  autoEngage: ['Start a fight when the party comes near enemies', ON_OFF],
  engageRange: ['How near the party comes before the fight starts', { 10: '10 ft', 30: '30 ft', 60: '60 ft' }],
  passiveFind: ['Noticing hidden things in passing', { off: 'off, only a Search finds them', traps: 'traps only', all: 'everything' }],
  vertical: ['Distance when one creature is higher than another', { max: 'the longer of across and up', sum: 'across plus up', true: 'a straight line' }],
  cover: ['Cover from walls and objects', ON_OFF],
  creatureCover: ['Creatures give cover', ON_OFF],
  climbing: ['Climbing faces too high to step up', { on: 'allowed', off: 'only with a Climb Speed' }],
  legendaryWindows: ['Pause after a turn for legendary actions', ON_OFF],
  legendaryResistance: ['Legendary Resistance spent or asked', ON_OFF],
  pace: ['How fast the table plays out what happens', { wait: 'wait for each beat', flow: 'act while it plays', instant: 'no animation' }],
  takeaway: ['A character who leaves takes', { everything: 'everything it has', 'level-only': 'its levels, not what it gained', nothing: 'only what it arrived with' }],
  characters: ['Characters people bring', { new: 'none', own: 'their own', 'own-trusted': 'their own, you tick those nobody vouches for' }],
  strikeFirst: ['Strike first', { off: 'off', casts: 'hostile casts', all: 'attacks and casts' }],
  hpMethod: ['Hit Points', { fixed: 'fixed', rolled: 'rolled' }],
  weaponsInHand: ['Weapons in hand', { off: 'any weapon carried', on: 'draw it first' }],
  moreHeroes: ['More than one hero to a player', { off: 'not allowed', on: 'allowed' }],
  level: ['Party level', {}],
};
const settingName = (key) => SAYS[key]?.[0] ?? key;
const settingValue = (key, v) => { const words = SAYS[key]?.[1]; return words && !isRec(v) && Object.hasOwn(words, String(v)) ? words[String(v)] : showValue(v); };
/** The module's settings as the engine would take them, in the order startAdventure applies them: { actions: [{ type: 'setting', key, value }], lines, left: [key] }. `now` is the game's own. */
export function settingsOf(data, now = {}) {
  const out = { actions: [], lines: [], left: [] };
  if (!isRec(data?.settings)) return out;
  for (const [key, value] of Object.entries(data.settings)) {
    if (key !== 'level' && !Object.hasOwn(SETTINGS, key)) { out.left.push(key); continue; }
    const same = JSON.stringify(now?.[key]) === JSON.stringify(value);
    out.actions.push({ type: 'setting', key, value });
    out.lines.push(`${settingName(key)}: ${settingValue(key, value)}${same ? ' (as it is now)' : now?.[key] !== undefined ? ` (now ${settingValue(key, now[key])})` : ''}`);
  }
  return out;
}

/**
 * The report (Decision 6's table) as a list of findings { tone: 'ok' | 'warn' | 'info' | 'bad', text }.
 *   input: { manifest, data, lint, how: 'start' | 'add' | 'table' | 'host', campaign, levels, settings (the game's now), clash: clashOf(..) }
 */
export function reportOf({ manifest, data, lint, how, campaign, levels, clash, packs }) {
  const out = [];
  const say = (tone, text) => out.push({ tone, text });
  if (!lint.ok) { for (const p of refusal(lint, 5)) say('bad', p); return out; }
  say('ok', 'Every monster and item it names is in this game.');
  const warn = levelWarning(levels, manifest?.module?.level);
  if (warn) say('warn', warn);
  for (const t of tierFindings(data)) say('warn', t);
  for (const u of lint.unsupported ?? []) say('warn', u.sentence ?? String(u));
  if (lint.unused?.length) say('info', `${plural(lint.unused.length, 'picture')} in the zip no section uses (${lint.unused.length === 1 ? 'it is' : 'they are'} not kept).`);
  for (const t of heroFindings(data, how)) say('info', t);
  for (const f of packFindings(data, lint, how, packs)) say(f.tone, f.text);
  const mods = Object.values(campaign?.modules ?? {}).filter(Boolean);
  if (clash?.missing) say(...Object.values(restoreNote(clash, manifest?.module?.version)));
  else if (how === 'host') say('info', 'A new table: it opens on the module\'s map and party, never on the starter valley, and the module\'s settings are used. The players are told only its title, author and licence.');
  else if (how !== 'start') {
    if (clash?.same) say('bad', `${clash.here.title}, edition ${clash.here.version}, is already in this campaign.`);
    else if (clash) say('info', `${clash.here.title} is already here, as edition ${clash.here.version}.`);
    else say('info', mods.length ? `Added beside ${plural(mods.length, 'module')}; nothing of theirs changes.` : 'Added beside what is here.');
    say('info', 'Characters, the party, the map in play, progress and the undo history stay. Adding a module cannot be undone; it can be retired.');
  } else say('info', 'A new game: the party goes to the module\'s start, and the module\'s settings are used.');
  return out;
}

// ---------- pure: pictures (a lean copy's, and those a device has no room for) ----------

/**
 * A lean copy's missing pictures, matched by SHA-256. `files`: [{ name, bytes: Uint8Array }]. -> { matched: { id: bytes }, extra: [names that are no picture of this module],
 * bad: [names that are not PNG, JPEG or WebP, or are over the size of one] }. A file whose bytes are two missing pictures' (the same picture twice) gives both.
 */
export async function matchPictures(manifest, missing, files, sha256 = sha256Hex, limit = ZIP_LIMITS.pictureBytes) {
  const want = new Map();
  for (const id of missing) { const sha = manifest?.pictures?.[id]?.sha256; if (sha) (want.get(sha) ?? want.set(sha, []).get(sha)).push(id); }
  const out = { matched: {}, extra: [], bad: [] };
  for (const f of files) {
    if (f.bytes.length > limit || !sniff(f.bytes)) { out.bad.push(f.name); continue; }
    const ids = want.get(await sha256(f.bytes));
    if (!ids) { out.extra.push(f.name); continue; }
    for (const id of ids) out.matched[id] = f.bytes;
  }
  return out;
}
async function sha256Hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A read module with pictures added to it (a lean copy's, as `matchPictures` found them): the same read with those pictures found, not missing. Returns a new object. */
export function withPictures(read, matched) {
  const ids = Object.keys(matched ?? {});
  return { ...read, pictures: { ...read.pictures, ...matched }, found: [...new Set([...(read.found ?? []), ...ids])], missing: (read.missing ?? []).filter((id) => !ids.includes(id)) };
}

/**
 * Which pictures to make smaller so a module fits a device's room (the modules' room: assets.js). `items`: [{ id, bytes, held }] where `held` is a picture the device has already
 * (the same SHA-256: it costs nothing). `room`: bytes left; `files`: how many more files the device will keep.
 * -> { fits, shrink: [{ id, from, to }], need } or { refuse: sentence }. Nothing is shrunk that need not be; the biggest go first, to at most 40% of their size and never below 50 KB.
 */
export function planShrink(items, room, files = MODULE_ROOM.files) {
  const fresh = items.filter((x) => !x.held);
  if (fresh.length > files) return { refuse: `This module has ${plural(fresh.length, 'picture')} this device does not hold yet; it has room for ${plural(Math.max(0, files), 'more file')}.` };
  let need = fresh.reduce((n, x) => n + x.bytes, 0);
  if (need <= room) return { fits: true, shrink: [], need };
  const shrink = [], floor = 50 * 1024, size = new Map(fresh.map((x) => [x.id, x.bytes]));
  while (need > room) {
    const [id, from] = [...size.entries()].filter(([, b]) => b > floor).sort((a, b) => b[1] - a[1])[0] ?? [];
    if (!id) return { refuse: `This module's new pictures are ${mb(need)} even when made smaller; this device has ${mb(Math.max(0, room))} left for adventure modules' pictures.` };
    const to = Math.max(floor, Math.floor(from * 0.4));
    size.set(id, to); need -= from - to;
    const own = shrink.find((x) => x.id === id);
    if (own) own.to = to; else shrink.push({ id, from, to });
  }
  return { fits: true, shrink, need };
}

/** The module's zip written again with pictures added: module.json, the adventure.json bytes exactly as read (the manifest names their SHA-256), then the pictures stored. */
export async function rebuildZip(read, matched) {
  const full = withPictures(read, matched), zip = await loadZipLibrary();
  const writer = new zip.ZipWriter(new zip.Uint8ArrayWriter(), { useWebWorkers: false, zip64: false, dataDescriptor: false, extendedTimestamp: false, lastModDate: new Date(2026, 0, 1), keepOrder: true });
  await writer.add('module.json', new zip.TextReader(`${JSON.stringify(read.manifest, null, 2)}\n`), { level: 9 });
  await writer.add('adventure.json', new zip.Uint8ArrayReader(read.dataBytes), { level: 9 });
  for (const [id, line] of Object.entries(read.manifest.pictures ?? {})) if (full.pictures[id]) await writer.add(line.file, new zip.Uint8ArrayReader(full.pictures[id]), { level: 0 });
  return writer.close();
}

/** The table server's answer to the upload as the dialog's next step: { done, notes } | { alias, text } | { conflicts, gone, text } | { refused: [sentence] }. */
export function answerOf(status, body) {
  const b = isRec(body) ? body : {};
  if (status === 200 || status === 201) {
    const notes = [];
    if (b.missing?.length) notes.push(`Left without their picture: ${b.missing.join(', ')}.`);
    for (const u of b.unsupported ?? []) notes.push(u.sentence ?? String(u));
    if (b.dropped?.length) notes.push(`${plural(b.dropped.length, 'change')} of yours to the old edition ${b.dropped.length === 1 ? 'was' : 'were'} dropped.`);
    for (const g of b.gone ?? []) notes.push(g);
    return { done: true, op: b.module?.op ?? 'added', title: b.module?.title, alias: b.module?.alias, notes, settings: isRec(b.settings) ? b.settings : null };
  }
  if (status === 409 && Array.isArray(b.conflicts)) return { conflicts: b.conflicts, gone: b.gone ?? [], text: String(b.error ?? ''), ...(Number.isInteger(b.without) && { without: b.without }) };
  if (status === 409 && typeof b.alias === 'string') return { alias: b.alias, text: String(b.error ?? '') };
  if (status === 422 && Array.isArray(b.problems)) return { refused: b.problems.slice(0, 10).map(String) };
  return { refused: [String(b.error ?? `The table answered ${status}.`)] };
}

// ---------- reading the zip off the page's thread ----------
// Measured (docs/specs/adventure-module.md, build notes A5): an 85 MB module of 300 stored pictures holds the page's thread for about 3 seconds on a desktop core and 11 seconds at a 4 times
// slower processor, though every step awaits (the library's streams run on microtasks, so the page never gets a turn). So the unpack is done in a Worker: this same file, started as a module.
// A browser with no module Workers, or a Worker that cannot start, reads on the page as before.
/** `readModuleZip(file)` in a Worker. -> the read, as `readModuleZip` gives it. `stop()` ends it (a Cancel). Falls back to the page when no Worker can be had. */
export function readOffThread(file, onWorker = () => {}) {
  return new Promise((resolve) => {
    let w;
    const here = () => readModuleZip(file).then(resolve, (err) => resolve({ ok: false, problems: [`It could not be read: ${String(err?.message ?? err).slice(0, 160)}`] }));
    try { w = new Worker(new URL(import.meta.url), { type: 'module' }); } catch { return here(); }
    onWorker(w);
    w.onmessage = (ev) => { w.terminate(); resolve(ev.data); };
    w.onerror = () => { w.terminate(); here(); };
    w.postMessage({ file });
  });
}

// ---------- the dialog ----------
const $ = (id) => document.getElementById(id);
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false || v === null) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.filter((x) => x != null && x !== false));
  return e;
}
const MARK = { ok: ['✓', 'Fine'], warn: ['!', 'Note'], info: ['·', 'For information'], bad: ['✕', 'Refused'] };

let single = null;
/** The one dialog of the page, made on first use. `importer().open(ctx, file)` goes on from the zip the DM chose (the entry points ask for it with a file chooser opened inside the tap, before this file is loaded). */
export function importer() {
  if (single) return single;
  const panel = el('aside', { id: 'modimport', class: 'panel mc mi', hidden: true, 'aria-label': 'Adventure module' });
  const pics = el('input', { type: 'file', id: 'mi-pics', accept: 'image/png,image/jpeg,image/webp', multiple: true, hidden: true });
  document.body.append(panel, pics);
  let ctx = null, M = null, run = 0, busy = false, stopRead = null;
  const heading = () => (ctx.how === 'start' ? 'Start from a module' : ctx.how === 'host' ? 'Host a module' : 'Add a module');
  const fresh = () => ctx.how === 'start' || ctx.how === 'host';       // a game or table that does not exist yet: no campaign to clash with, the module's settings are used
  const tabled = () => ctx.how === 'table' || ctx.how === 'host';      // the zip goes to a table server (a host's, once the table is open)
  const close = () => { run++; stopRead?.(); stopRead = null; panel.hidden = true; M = null; busy = false; ctx?.back?.(); };
  const bar = (title) => { const b = startBar(el, { backId: 'mi-close', titleId: 'mi-title', onBack: () => { if (!busy) close(); } }); b.show([title]); return b.bar; };
  const transport = async () => { const t = await import('./transport.js'); return ctx.how === 'table' ? t.currentTable() : t.currentSolo(); };
  panel.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !busy && !panel.hidden) { ev.stopPropagation(); close(); } });

  function show(...kids) { panel.replaceChildren(...kids.filter(Boolean)); panel.hidden = false; panel.scrollTop = 0; }
  // A file that is refused says why, in its first sentences, and nothing is changed.
  function refused(name, problems, title = 'That module was refused') {
    ctx.last = { refused: problems };
    show(bar(title), el('p', { class: 'note', id: 'mi-nothing', text: `${name} was not used. Nothing was changed.` }),
      el('ul', { id: 'mi-problems', class: 'mi-problems' }, ...problems.slice(0, 5).map((x) => el('li', { text: x }))),
      problems.length > 5 ? el('p', { class: 'note', text: `and ${problems.length - 5} more.` }) : null,
      el('div', { class: 'row mi-actions' }, el('button', { type: 'button', id: 'mi-ok', text: 'Close', onclick: close })));
    panel.querySelector('#mi-ok').focus({ preventScroll: true });
  }
  function working(text) {
    show(bar(heading()), el('p', { id: 'mi-working', class: 'note', role: 'status', text }), el('div', { class: 'row mi-actions' }, el('button', { type: 'button', id: 'mi-cancel', class: 'quiet', text: 'Cancel', onclick: close })));
  }

  async function onFile(f) {
    const mine = ++run;
    working(`Reading ${f.name}…`);
    const started = performance.now();
    let read;
    try { read = await readOffThread(f, (w) => { stopRead = () => w.terminate(); }); } catch (err) { if (mine === run) refused(f.name, [`It could not be read: ${String(err?.message ?? err).slice(0, 160)}`]); return; }
    if (mine !== run) return;
    panel.dataset.readMs = String(Math.round(performance.now() - started));
    if (!read.ok) return refused(f.name, read.problems);
    const unpacked = { manifest: read.manifest, data: read.data, found: read.found };
    const lint = lintAdventure(unpacked, { found: read.found });
    if (!lint.ok) return refused(f.name, refusal(lint));
    let hash;
    try { hash = await hashOf(unpacked); } catch (err) { return refused(f.name, [String(err.message)]); }
    if (mine !== run) return;
    const game = fresh() ? null : ctx.getState?.() ?? null;
    if (ctx.how === 'start') { try { const t = await import('./transport.js'); ctx.hasSoloGame = t.hasSoloGame(t.windowSoloKey()); } catch { ctx.hasSoloGame = false; } }
    if (mine !== run) return;
    M = { f, read, lint, hash, game, extra: {}, extraMsg: '', shareOpen: false, who: 'mine', ticked: fresh(), heroes: true, alias: null, mode: null, accept: false, msg: [], free: [], held: new Set() };
    const clash = clashOf(game?.campaign, read.manifest.module, hash);
    if (clash) { M.mode = clash.same ? (clash.missing ? 'restore' : 'none') : clash.newer ? 'edition' : clash.missing ? 'none' : 'alias'; M.alias = clash.free; }
    if (!tabled()) { try { const { localAssets } = await import('./assets.js'); for (const a of (await localAssets().list({ room: 'module' })).assets) if (a.sha256) M.held.add(a.sha256); } catch { /* none kept yet */ } }
    if (mine !== run) return;
    draw();
  }

  const levelsOf = () => {
    if (ctx.how === 'host') return partyLevels(M.heroes && heroesOf().party ? heroesOf().party : STARTERS.map((pregen) => ({ pregen })));
    if (ctx.how === 'start') {
      const p = M.who === 'module' ? ctx.heroes?.(M.read.data)?.party : ctx.mine?.()?.party;
      return partyLevels(p);
    }
    return Object.values(M.game?.entities ?? {}).filter((e) => e.kind === 'pc' && e.side === 'party').map((e) => e.level);
  };
  const shownRead = () => withPictures(M.read, M.extra);
  const lintNow = () => { const r = shownRead(); return lintAdventure({ manifest: r.manifest, data: r.data, found: r.found }, { found: r.found }); };

  function draw(focus) {
    const { read, game } = M, lint = lintNow(), sum = summaryOf(read.manifest, read.data), mod = read.manifest.module;
    const clash = clashOf(game?.campaign, mod, M.hash);
    const items = reportOf({ manifest: read.manifest, data: read.data, lint, how: ctx.how, campaign: game?.campaign, levels: levelsOf(), clash, packs: game?.packs });
    const settings = settingsOf(read.data, fresh() ? {} : game?.settings);
    const edition = M.mode === 'edition', needAlias = M.mode === 'alias';
    const restore = M.mode === 'restore';
    const aliasBad = needAlias ? aliasProblem(M.alias, game?.campaign?.modules) : '';
    const blocked = !lint.ok || (!!clash && M.mode === 'none') || (ctx.how === 'start' && !who().party) || !!aliasBad;
    const list = el('ul', { id: 'mi-report', class: 'mi-report' }, ...items.map((x) => el('li', { class: `mi-${x.tone}` }, el('span', { class: 'mi-mark', 'aria-hidden': 'true', text: MARK[x.tone][0] }), el('span', { class: 'mi-sr', text: `${MARK[x.tone][1]}: ` }), x.text)));
    const parts = [bar(heading()),
      el('h3', { id: 'mi-name', text: `${sum.title}${sum.edition > 1 ? ` · edition ${sum.edition}` : ''}` }),
      sum.by ? el('p', { class: 'note', id: 'mi-by', text: sum.by }) : null,
      sum.blurb ? el('p', { class: 'mi-blurb', text: sum.blurb }) : null,
      sum.facts.length ? el('p', { class: 'note', id: 'mi-facts', text: sum.facts.join(' · ') }) : null,
      sum.licence ? el('p', { class: 'note', id: 'mi-licence', text: sum.licence }) : null,
      el('p', { class: 'mi-counts', id: 'mi-counts', text: sum.counts }),
      shareBox(),
      el('h4', { text: ctx.how === 'start' ? 'This module and a new game' : ctx.how === 'host' ? 'This module and a new table' : 'This module and this campaign' }),
      list];
    if (ctx.how === 'start') parts.push(whoBox());
    if (ctx.how === 'host') { const h = heroBox(); if (h) parts.push(h); }
    if (clash && !clash.same) parts.push(clashBox(clash, aliasBad));
    if (!restore && (settings.lines.length || settings.left.length)) parts.push(settingsBox(settings));       // a restored table has its settings already
    if (lint.missing?.length || Object.keys(M.extra).length) parts.push(picturesBox(lint));
    const dev = deviceNote(lint);
    if (dev) parts.push(el('p', { class: 'note', id: 'mi-device', text: dev }));
    if (ctx.how === 'start' && ctx.hasSoloGame) parts.push(el('p', { class: 'note', id: 'mi-erase', text: 'This replaces the saved solo game on this device.' }));
    parts.push(el('div', { id: 'mi-msg', role: 'status', 'aria-live': 'polite', tabindex: -1 }, ...M.msg.map((x) => el('p', { text: x }))));
    const go = el('button', { type: 'button', id: 'mi-go', text: goText(clash, edition), disabled: blocked || busy });
    go.onclick = ctx.how === 'start' && ctx.hasSoloGame && ctx.twoTap ? () => ctx.twoTap(go, 'Tap again to replace the saved game', '', () => confirm(settings)) : () => confirm(settings);
    parts.push(el('div', { class: 'row mi-actions' }, el('button', { type: 'button', id: 'mi-cancel', class: 'quiet', text: 'Cancel', onclick: () => { if (!busy) close(); }, disabled: busy }), go));
    show(...parts);
    panel.scrollTop = 0;
    (focus ? panel.querySelector(`#${focus}`) : go)?.focus?.({ preventScroll: true });
  }
  // Sharing is nothing the DM has to act on: one quiet line, and the reasons folded away (they stay as the DM left them when the dialog is drawn again).
  function shareBox() {
    const s = sharingOf(M.read.manifest, M.read.data);
    if (!s.reasons.length) return el('p', { class: 'note', id: 'mi-share', text: s.line });
    return el('details', { class: 'note', id: 'mi-share', open: M.shareOpen, ontoggle: (ev) => { if (M) M.shareOpen = ev.target.open; } },
      el('summary', { text: s.line, style: 'cursor:pointer;min-height:44px;align-content:center' }),
      el('ul', { class: 'mi-settings' }, ...s.reasons.map((r) => el('li', { text: r }))));
  }
  const goText = (clash, edition) => (ctx.how === 'start' ? 'Start this module' : ctx.how === 'host' ? 'Host this module' : M.mode === 'restore' ? 'Give the table its module back' : edition ? (clash.missing ? `Use edition ${M.read.manifest.module.version}…` : `Replace edition ${clash.here.version} with edition ${M.read.manifest.module.version}`) : 'Add this module');
  const who = () => (M.who === 'module' ? ctx.heroes?.(M.read.data) : ctx.mine?.()) ?? { party: null, problems: [] };

  const heroesOf = () => ctx.heroes?.(M.read.data) ?? { names: [], party: null, problems: [] };
  // Host: the module's own heroes in place of the usual four, when it brings some the game can use (the table is sent `party: 'pregens'` with Begin, as the panel's "Play with the module's heroes" does).
  function heroBox() {
    const h = heroesOf();
    if (!h.names.length) return null;
    if (!h.party) return el('p', { class: 'note mi-bad', id: 'mi-heroes-why', text: `The module's own heroes cannot be used (${h.problems[0] ?? 'they are not ready'}); the table opens with the usual four.` });
    return el('label', { class: 'check', id: 'mi-heroes' }, el('input', { type: 'checkbox', id: 'mi-heroes-use', checked: M.heroes, onchange: (ev) => { M.heroes = ev.target.checked; draw('mi-heroes-use'); } }), ` Play with the module's own heroes: ${h.names.join(', ')}`);
  }
  function whoBox() {
    const mine = ctx.mine?.() ?? { party: null, problems: [] }, heroes = ctx.heroes?.(M.read.data) ?? { names: [], party: null, problems: [] };
    const radio = (value, text, off) => el('label', { class: 'check' }, el('input', { type: 'radio', name: 'mi-who', value, checked: M.who === value, disabled: off, onchange: () => { M.who = value; draw('mi-who-' + value); } }), text);
    const choose = el('fieldset', { id: 'mi-who' }, el('legend', { text: 'Who plays' }),
      radio('mine', ` The party chosen in Solo party (${mine.party ? ctx.count?.() ?? mine.party.length : 'not ready'})`, false),
      ...(heroes.names.length ? [radio('module', ` The module's own heroes: ${heroes.names.join(', ')}${heroes.party ? '' : ` (cannot be used: ${heroes.problems[0]})`}`, !heroes.party)] : []));
    for (const r of choose.querySelectorAll('input')) r.id = `mi-who-${r.value}`;
    const bad = who();
    return el('div', {}, choose, !bad.party ? el('p', { class: 'note mi-bad', id: 'mi-party-why', text: `The party is not ready. ${bad.problems?.[0] ?? ''}` }) : null);
  }
  function clashBox(clash, aliasBad) {
    const radio = (value, text, off) => el('label', { class: 'check' }, el('input', { type: 'radio', name: 'mi-clash', value, id: `mi-clash-${value}`, checked: M.mode === value, disabled: off, onchange: () => { M.mode = value; draw(`mi-clash-${value}`); } }), text);
    const mods = M.game?.campaign?.modules;
    const input = el('input', { type: 'text', id: 'mi-alias', value: M.alias ?? '', maxLength: 40, autocomplete: 'off', autocapitalize: 'none', spellcheck: false, 'aria-label': 'The new module\'s alias', 'aria-describedby': 'mi-alias-why' });
    input.oninput = () => { M.alias = input.value.trim(); const why = aliasProblem(M.alias, mods); $('mi-alias-why').textContent = why; $('mi-go').disabled = !!why || busy; };
    return el('fieldset', { id: 'mi-clash' }, el('legend', { text: `${clash.here.title} is already here` }),
      clash.missing && !clash.newer ? null : radio('edition', ` A new edition of it: replaces edition ${clash.here.version} with edition ${M.read.manifest.module.version}. What the table changed in it is kept where it still fits.`, !clash.newer),
      radio('alias', ' Another module, beside it, under an alias', false),
      M.mode === 'alias' ? el('div', { class: 'mi-alias' }, el('label', { for: 'mi-alias', text: 'Alias' }), input, el('p', { class: 'note mi-bad', id: 'mi-alias-why', text: aliasBad })) : null,
      !clash.newer ? el('p', { class: 'note', text: clash.missing ? 'Add it under an alias only if you want it beside the one the table was played with.' : `This is edition ${M.read.manifest.module.version}; the campaign holds edition ${clash.here.version}, so it can only be added as another module.` }) : null);
  }
  function settingsBox(s) {
    const line = (t) => el('li', { text: t });
    const tick = fresh() ? null : el('label', { class: 'check' }, el('input', { type: 'checkbox', id: 'mi-settings', checked: M.ticked, onchange: (ev) => { M.ticked = ev.target.checked; } }), ' Use this module\'s settings');
    const admit = admissionNote(M.read.data, !!tick);
    return el('div', { id: 'mi-settings-box' }, el('h4', { text: ctx.how === 'start' ? 'Its settings, used in a new game' : ctx.how === 'host' ? 'Its settings, used at the new table' : 'Its settings' }),
      s.lines.length ? el('ul', { class: 'mi-settings' }, ...s.lines.map(line)) : null, tick,
      admit ? el('p', { class: 'note', id: 'mi-admit', text: admit }) : null,
      tick ? el('p', { class: 'note', text: 'Each one is an ordinary table setting, sent as you would set it, and can be undone.' }) : null,
      s.left.length ? el('p', { class: 'note', text: `Not table settings in this game, so left out: ${s.left.join(', ')}.` }) : null);
  }
  function picturesBox(lint) {
    const lines = M.read.manifest.pictures ?? {}, still = lint.missing ?? [];
    const named = (id) => String(lines[id]?.file ?? id).split('/').pop();
    const have = still.filter((id) => M.held.has(lines[id]?.sha256));
    const ask = still.filter((id) => !have.includes(id));
    const add = el('button', { type: 'button', id: 'mi-addpics', class: 'quiet', text: 'Choose the picture files…', onclick: () => pics.click() });
    return el('div', { id: 'mi-pictures' }, el('h4', { text: 'Pictures' }),
      Object.keys(M.extra).length ? el('p', { class: 'note', id: 'mi-pics-found', text: `Found ${plural(Object.keys(M.extra).length, 'picture')} by their fingerprints: ${Object.keys(M.extra).map(named).join(', ')}.` }) : null,
      have.length ? el('p', { class: 'note', text: `${plural(have.length, 'picture')} not in this copy ${have.length === 1 ? 'is' : 'are'} already on this device: ${have.map(named).join(', ')}.` }) : null,
      ask.length ? el('p', { class: 'note', id: 'mi-pics-missing', text: `This is a copy without ${plural(ask.length, 'picture')}: ${ask.map(named).join(', ')}. Choose the files if you have them; each is matched by its fingerprint, so any name will do. Without them the module is added and those pictures are left out.${ctx.how === 'table' ? ' A picture this table already holds from an earlier copy is matched by the table.' : ''}` }) : null,
      M.extraMsg ? el('p', { class: 'note', id: 'mi-pics-note', text: M.extraMsg }) : null,
      ask.length ? el('div', { class: 'row' }, add) : null);
  }
  const deviceNote = (lint) => {
    if (ctx.how === 'table') return `Sent to the table as a zip of ${mb(M.f.size)}; the table unpacks and checks it again.`;
    if (ctx.how === 'host') return `Kept in this window and sent to the new table as a zip of ${mb(M.f.size)} the moment it opens; the table unpacks and checks it again.`;
    const lines = M.read.manifest.pictures ?? {}, fresh = Object.entries(shownRead().pictures).filter(([id]) => !M.held.has(lines[id]?.sha256));
    const bytes = fresh.reduce((n, [, b]) => n + b.length, 0);
    return fresh.length ? `This device keeps ${plural(fresh.length, 'new picture')}, ${mb(bytes)}, for it (it has room for ${mb(MODULE_ROOM.table)} of module pictures).` : null;
  };

  pics.onchange = async () => {
    const list = [...(pics.files ?? [])].slice(0, 400); pics.value = '';
    if (!list.length || !M) return;
    const mine = run;
    const files = [];
    for (const f of list) { try { files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }); } catch { files.push({ name: f.name, bytes: new Uint8Array(0) }); } }
    if (mine !== run || !M) return;
    const r = await matchPictures(M.read.manifest, lintNow().missing, files);
    Object.assign(M.extra, r.matched);
    const said = [Object.keys(r.matched).length ? `${plural(Object.keys(r.matched).length, 'picture')} matched.` : 'None of those files is a picture this module names.',
      r.extra.length ? `Not this module's pictures: ${r.extra.slice(0, 5).join(', ')}${r.extra.length > 5 ? ` and ${r.extra.length - 5} more` : ''}.` : '',
      r.bad.length ? `Not a PNG, JPEG or WebP picture of at most ${mb(ZIP_LIMITS.pictureBytes)}: ${r.bad.slice(0, 5).join(', ')}.` : ''].filter(Boolean);
    M.extraMsg = said.join(' ');
    draw('mi-addpics');
  };

  // The one button that changes anything.
  async function confirm(settings) {
    if (busy || !M) return;
    busy = true; M.msg = ['Working…']; draw('mi-msg');
    const mine = run;
    const say = (...m) => { M.msg = m.flat().filter(Boolean); busy = false; if (mine === run) draw('mi-msg'); };
    const progress = (n, of) => { const m = $('mi-msg'); if (m && of > 20 && mine === run) m.replaceChildren(el('p', { text: `Keeping the pictures on this device: ${n} of ${of}…` })); };
    try {
      const read = shownRead();
      if (ctx.how === 'host') {
        // Nothing is sent from here. The zip (with any picture the DM added) is handed to the lobby, which hosts the table and sends it as the first thing the table does.
        const body = Object.keys(M.extra).length ? new Blob([await rebuildZip(M.read, M.extra)], { type: 'application/zip' }) : M.f;
        const title = M.read.manifest.module.title, heroes = !!(M.heroes && heroesOf().party);
        busy = false; run++; panel.hidden = true; M = null;
        ctx.chosen?.({ body, title, heroes, settings: (served) => settingsOf({ settings: served ?? read.data?.settings }, {}).actions, alias: read.manifest.module.id });
        return;
      }
      const tr = ctx.how === 'start' ? await import('./transport.js') : await transport();
      if (ctx.how === 'start') {
        const sized = await fitToDevice(read, M.held);
        if (sized.refuse) return say(sized.refuse);
        const party = who().party;
        if (!party) return say('The party is not ready.');
        const r = await tr.startFromModule(read, { party, progress });
        if (!r.ok) return say('The module was not started.', r.problems.slice(0, 4));
        busy = false; run++; panel.hidden = true; M = null;
        ctx.started?.(r);
        return;
      }
      if (!tr) return say(ctx.how === 'table' ? 'This window is not seated at a table.' : 'There is no solo game in this window to add it to.');
      const alias = clashAlias(), accept = M.accept;
      if (ctx.how === 'table') {
        working(`Sending ${mb(M.f.size)} to the table…`); panel.querySelector('#mi-cancel').disabled = true;
        const body = Object.keys(M.extra).length ? new Blob([await rebuildZip(M.read, M.extra)], { type: 'application/zip' }) : M.f;
        const got = await tr.addModule(body, { alias, accept });
        return after(answerOf(got.status, got.body), tr, settings);
      }
      const sized = await fitToDevice(read, M.held);
      if (sized.refuse) return say(sized.refuse);
      const r = await tr.addModule(read, { alias, accept, progress });
      if (r.ok) return after({ done: true, op: r.op, title: r.title, alias: r.alias, notes: [r.missing?.length ? `Left without their picture: ${r.missing.join(', ')}.` : '', ...(sized.notes ?? []), r.dropped?.length ? `${plural(r.dropped.length, 'change')} of yours to the old edition ${r.dropped.length === 1 ? 'was' : 'were'} dropped.` : '', ...(r.gone ?? []), ...(lintNow().unsupported ?? []).map((u) => u.sentence)].filter(Boolean), settings: null }, tr, settings);
      if (r.conflicts) return after({ conflicts: r.conflicts, gone: r.gone ?? [], text: r.problems?.[0] ?? '' }, tr, settings);
      if (r.alias) return after({ alias: r.alias, text: r.problems?.[0] ?? '' }, tr, settings);
      return say('The module was not added.', (r.problems ?? []).slice(0, 4));
    } catch (err) { say(`That did not work: ${String(err?.message ?? err).slice(0, 200)}`); }
  }
  const clashAlias = () => (M.mode === 'alias' ? M.alias : M.mode === 'edition' || M.mode === 'restore' ? clashOf(M.game?.campaign, M.read.manifest.module, M.hash)?.alias : undefined);

  // What the table answered, as the next screen.
  function after(a, tr, settings) {
    busy = false;
    if (a.done) {
      if (M.ticked) for (const act of (a.settings ? settingsOf({ settings: a.settings }, M.game?.settings) : settings).actions) tr.send?.(act);
      ctx.last = { done: a };
      const back = a.op === 'found', title = a.title ?? M.read.manifest.module.title;
      show(bar(heading()), el('h3', { id: 'mi-added', text: back ? `${title} is back on this table.` : `${title} was ${a.op === 'updated' ? 'updated' : 'added'}.` }),
        el('p', { class: 'note', text: back ? 'The game is as it was. Its notes, scenes and encounters are under Scenes and handouts again.' : ctx.how === 'table' ? 'The players are told only its title, author and licence. Begin it from Scenes and handouts.' : 'You can begin it from Scenes and handouts.' }),
        a.notes.length ? el('ul', { id: 'mi-notes' }, ...a.notes.map((n) => el('li', { text: n }))) : null,
        M.ticked && settings.actions.length ? el('p', { class: 'note', text: `${plural(settings.actions.length, 'setting')} of the module ${settings.actions.length === 1 ? 'was' : 'were'} sent.` }) : null,
        el('div', { class: 'row mi-actions' }, el('button', { type: 'button', id: 'mi-done', text: 'Done', onclick: close })));
      panel.querySelector('#mi-done').focus({ preventScroll: true });
      ctx.added?.(a);
      return;
    }
    if (a.conflicts && a.without !== undefined) return withoutEdition(a, settings);
    if (a.conflicts) {
      M.accept = false;
      show(bar(heading()), el('h3', { id: 'mi-conflicts-title', text: `Edition ${M.read.manifest.module.version} changes what you changed` }), el('p', { class: 'note', text: a.text }),
        el('ul', { id: 'mi-conflicts' }, ...a.conflicts.map((c) => el('li', { text: c.sentence ?? String(c) }))),
        a.gone.length ? el('ul', { id: 'mi-gone' }, ...a.gone.map((g) => el('li', { text: g }))) : null,
        el('p', { class: 'note', text: 'Nothing has changed yet. Cancel leaves the old edition as it is.' }),
        el('div', { class: 'row mi-actions' }, el('button', { type: 'button', id: 'mi-cancel', class: 'quiet', text: 'Cancel', onclick: close }),
          el('button', { type: 'button', id: 'mi-drop', text: `Update, and drop ${plural(a.conflicts.length, 'change')}`, onclick: () => { M.accept = true; confirm(settings); } })));
      panel.querySelector('#mi-cancel').focus({ preventScroll: true });
      return;
    }
    if (a.alias) { M.mode = 'alias'; M.alias = a.alias; M.msg = [a.text]; draw('mi-alias'); return; }
    refused(M.f.name, a.refused ?? ['The module was not added.'], 'The module was not added');
  }

  // A newer edition of a module the table has lost the file of (Decision 11, "Restoring an export"): taken only on the DM's tick, with what it drops listed first.
  function withoutEdition(a, settings) {
    const version = M.read.manifest.module.version, n = a.conflicts.length;
    M.accept = false;
    const go = el('button', { type: 'button', id: 'mi-drop', disabled: true, text: n ? `Use edition ${version}, and drop ${plural(n, 'change')}` : `Use edition ${version}`, onclick: () => { M.accept = true; confirm(settings); } });
    show(bar(heading()), el('h3', { id: 'mi-conflicts-title', text: `This table was played with edition ${a.without}` }), el('p', { class: 'note', text: a.text }),
      n ? el('ul', { id: 'mi-conflicts' }, ...a.conflicts.map((c) => el('li', { text: c.sentence ?? String(c) }))) : null,
      a.gone.length ? el('ul', { id: 'mi-gone' }, ...a.gone.map((g) => el('li', { text: g }))) : null,
      el('label', { class: 'check' }, el('input', { type: 'checkbox', id: 'mi-rebase', onchange: (ev) => { go.disabled = !ev.target.checked; } }), ` Rebase onto edition ${version} without edition ${a.without}`),
      el('p', { class: 'note', text: 'Nothing has changed yet.' }),
      el('div', { class: 'row mi-actions' }, el('button', { type: 'button', id: 'mi-cancel', class: 'quiet', text: 'Cancel', onclick: close }), go));
    panel.querySelector('#mi-cancel').focus({ preventScroll: true });
  }

  // A device keeps a module's pictures in a room of its own; what does not fit is made smaller (the way the UVTT import does it: WebP, a smaller size), and named.
  async function fitToDevice(read, held) {
    const lines = read.manifest.pictures ?? {}, items = Object.entries(read.pictures).map(([id, b]) => ({ id, bytes: b.length, held: held.has(lines[id]?.sha256) }));
    if (!items.some((x) => !x.held)) return {};
    const { localAssets } = await import('./assets.js');
    let used = 0, count = 0;
    try { const l = await localAssets().list({ room: 'module' }); used = l.usage.bytes; count = l.usage.files; } catch { /* nothing kept yet */ }
    let room = MODULE_ROOM.table - used;
    try { const e = await navigator.storage?.estimate?.(); if (e?.quota) room = Math.min(room, Math.floor((e.quota - (e.usage ?? 0)) * 0.6)); } catch { /* the browser does not say */ }
    const plan = planShrink(items, room, MODULE_ROOM.files - count);
    if (plan.refuse) return { refuse: plan.refuse };
    const notes = [];
    for (const s of plan.shrink) {
      const small = await shrinkPicture(read.pictures[s.id], lines[s.id]?.mime, s.to);
      if (small) { notes.push(`${String(lines[s.id]?.file ?? s.id).split('/').pop()} was made smaller (${mb(s.from)} to ${mb(small.length)}).`); read.pictures[s.id] = small; }
    }
    const total = Object.entries(read.pictures).filter(([id]) => !held.has(lines[id]?.sha256)).reduce((n, [, b]) => n + b.length, 0);
    if (total > room) return { refuse: `This module's new pictures are ${mb(total)}; this device has ${mb(Math.max(0, room))} left for adventure modules' pictures.` };
    return { notes };
  }

  single = {
    panel,
    /** The dialog on the zip the DM chose; `c`: { how: 'start' | 'add' | 'table', getState, back, ...what that entry point brings }. */
    open(c, f) { ctx = { getState: () => globalThis.hextable?.state ?? null, ...c }; busy = false; return onFile(f); },
    get last() { return ctx?.last ?? null; },
    close,
  };
  return single;
}

/** A picture made smaller: drawn on a canvas at a size that gives about `target` bytes, saved as WebP. Null if the browser cannot. */
export async function shrinkPicture(bytes, mime, target) {
  try {
    const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
    let k = Math.sqrt(target / bytes.length) * 1.2;
    for (let i = 0; i < 6; i++, k *= 0.8) {
      const cv = document.createElement('canvas'), top = Math.min(1, 4096 / Math.max(bmp.width, bmp.height), Math.max(0.05, k));
      cv.width = Math.max(1, Math.round(bmp.width * top)); cv.height = Math.max(1, Math.round(bmp.height * top));
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      const blob = await new Promise((res) => cv.toBlob(res, 'image/webp', 0.85));
      if (blob?.type === 'image/webp' && blob.size <= target * 1.05) return new Uint8Array(await blob.arrayBuffer());
    }
  } catch { /* the picture cannot be drawn here */ }
  return null;
}

