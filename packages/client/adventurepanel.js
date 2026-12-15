// The DM's module panel (docs/specs/adventure-module.md, Decision 8, build row A6): a part of DM tools' "Scenes and handouts" screen, headed "Adventure", built from the DM's own copies of the campaign's
// modules, each shown as the module with the DM's edits over it (`itemOf`). It sends only actions that exist: `stage` (Begin, Stage, Go there), `prep` (an edit and
// Undo my edit), `retire`, and the ordinary `say`, `scene`, `sceneNpc`, `endScene`, `handout`, `showHandout` and `time`. A module never reaches the engine by any other way,
// and players are sent nothing of it: this panel is drawn for the DM alone and no frame of a module is ever sent to a player.
//
//   const AP = initAdventurePanel({ mount, state, isDM, act, busy, toast, transport, monsters, focus });
//   AP.sync(S)       after every update       AP.describe(ev)   a log line for the events of a module, or null       AP.feed(msg)   a {t:'modules'} or {t:'module'} frame
//
// Where the module's text comes from: solo, the device's own store (IndexedDB `hextable-modules`, read by the hash the campaign record names); at a table, the frames
// the server sends the DM ({t:"modules"} on sitting down, {t:"module"} on a change), which the transport hands on (`t.on.modules`, `t.on.module`) and app.js gives to `feed`.
//
// The helpers above `initAdventurePanel` are pure (adventurepanel.test.js).
import { itemOf } from './shared/adventure.js';
import { untouchedStarters } from './shared/engine/dm.js';
import { ARENA_RADIUS } from './shared/engine/shared.js';
import { gridOf } from './shared/grid.js';
import { under, regionAt } from './shared/space.js';
import { esc } from './esc.js';

export const SAY_MAX = 500;
// What `prep` may change of an item (the engine's PREP_FIELDS, engine/dm.js; the test holds the two equal): a text of at most so many letters, or one of a few values.
export const EDITABLE = {
  scenes: { title: 80, notes: 2000, readAloud: 2000 },
  npcs: { name: 60, roleplay: 2000 },
  handouts: { title: 80, text: 2000 },
  notes: { title: 80, readAloud: 2000, dm: 2000 },
  encounters: { name: 60, tactics: 2000, stage: ['start', 'dm'] },
};
const FIELD_WORDS = { title: 'Title', name: 'Name', notes: 'Notes for you', readAloud: 'Read aloud', roleplay: 'Roleplay note', text: 'Text', dm: 'Note for you', tactics: 'Tactics', stage: 'Staged' };
const STAGE_WORDS = { start: 'when the party arrives', dm: 'when you stage it' };
const isRec = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v : []);

// ---------- pure helpers ----------

// A text as the DM's lines (a line is at most 500 letters, `say`'s limit), split at the ends of sentences, then at a space, then anywhere.
export function aloudLines(text, max = SAY_MAX) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return [];
  const out = [];
  let line = '';
  const push = (s) => { if (s) out.push(s); };
  for (const sentence of t.match(/[^.!?…]+[.!?…]+["'”’)]*\s*|[^.!?…]+$/g) ?? [t]) {
    const s = sentence.trim();
    if (!s) continue;
    if (line && `${line} ${s}`.length <= max) { line = `${line} ${s}`; continue; }
    push(line); line = '';
    if (s.length <= max) { line = s; continue; }
    let rest = s;                                                   // a sentence longer than a line: cut at a space
    while (rest.length > max) { const at = rest.lastIndexOf(' ', max); const cut = at > max / 2 ? at : max; push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trim(); }
    line = rest;
  }
  push(line);
  return out;
}
export const sayActions = (text) => aloudLines(text).map((t) => ({ type: 'say', as: null, text: t }));

// "The party is level 4; this module expects 1 to 2." or null.
export function levelNote(levels, expected) {
  const have = list(levels).filter(Number.isInteger);
  const lo = expected?.min ?? expected?.start, hi = expected?.max ?? expected?.start;
  if (!have.length || !Number.isInteger(lo)) return null;
  const top = Number.isInteger(hi) ? hi : lo;
  if (have.every((x) => x >= lo && x <= top)) return null;
  const a = Math.min(...have), b = Math.max(...have);
  return `The party is ${a === b ? `level ${a}` : `levels ${a} to ${b}`}; this module expects ${top === lo ? `level ${lo}` : `${lo} to ${top}`}.`;
}
export const partyLevels = (s) => Object.values(s?.entities ?? {}).filter((e) => e?.kind === 'pc' && e.side === 'party' && Number.isInteger(e.level)).map((e) => e.level);

// A module's status as the panel says it: missing (the table lacks its file), retired, begun, or only added.
export const statusOf = (rec) => (rec?.missing ? 'missing' : rec?.status === 'retired' ? 'retired' : rec?.begun !== null && rec?.begun !== undefined ? 'begun' : 'added');
// Begin with the module's own heroes (#1728): offered when the module brings some and the party is only the ready-made heroes nobody has touched (what the engine
// takes for `party: 'pregens'`, so a refusal is not for the DM to find); on by default when there is a starter party to replace. -> null, or { n, names, byDefault }.
export function heroesOffer(s, mod) {
  const heroes = list(mod?.data?.pregens).filter((h) => isRec(h) && isRec(h.sheet));
  if (!heroes.length || !s?.entities) return null;
  const starters = new Set(untouchedStarters(s));
  const others = Object.values(s.entities).filter((e) => e?.side === 'party' && !starters.has(e.id));
  if (others.length) return null;
  return { n: heroes.length, names: heroes.map((h) => String(h.sheet.name ?? h.id)), byDefault: starters.size > 0 };
}
// What Begin sends: `stage { begin }`, with `party: 'pregens'` when the DM plays the module's heroes (the table fills in the sheets from its own copy).
export const beginStep = (alias, withHeroes) => ({ type: 'stage', begin: alias, ...(withHeroes ? { party: 'pregens' } : {}) });
// The campaign's modules in the order added.
export function moduleRows(s) {
  const c = s?.campaign;
  return list(c?.order).filter((a) => isRec(c.modules?.[a])).map((alias) => {
    const rec = c.modules[alias];
    return { alias, rec, title: String(rec.title ?? alias), version: rec.version, status: statusOf(rec), current: c.current === alias, level: levelNote(partyLevels(s), rec.level) };
  });
}
// The module the panel shows: the one the DM picked, else the one in play, else the last added.
export function shownAlias(s, picked) {
  const c = s?.campaign, order = list(c?.order).filter((a) => isRec(c.modules?.[a]));
  return order.includes(picked) ? picked : order.includes(c?.current) ? c.current : order[order.length - 1] ?? null;
}

// Every item of one section as this table has it (the module's own with the DM's edits over it), with the fields the DM changed. An item the DM took out is left out.
export function itemsOf(mod, rec, section) {
  return list(mod?.data?.[section]).filter((x) => isRec(x) && typeof x.id === 'string').map((x) => {
    const it = itemOf(mod, rec, section, x.id);
    return it ? { ...it, edited: Object.keys(rec?.delta?.prep?.[`${section}/${x.id}`]?.set ?? {}) } : null;
  }).filter(Boolean);
}
export const baseOf = (mod, section, id) => list(mod?.data?.[section]).find((x) => x?.id === id) ?? null;

// An encounter's standing: not yet staged, staged (some still alive), or done (staged, and none of them left standing).
export function encounterState(s, alias, id) {
  const rec = s?.campaign?.modules?.[alias], key = `${alias}/${id}`;
  const times = Number.isInteger(rec?.staged?.[id]) ? rec.staged[id] : 0;
  const mine = Object.values(s?.entities ?? {}).filter((e) => e?.enc === key);
  const alive = mine.filter((e) => !e.dead && !(Number.isFinite(e.hp) && e.hp <= 0));
  return { times, alive: alive.length, ids: alive.map((e) => e.id), status: !times ? 'not yet' : alive.length ? 'staged' : 'done' };
}
// The XP of an encounter: each creature's XP (the pack's) times its count.
export const encounterXp = (enc, monsters) => list(enc?.creatures).reduce((sum, c) => sum + (Number.isFinite(monsters?.[c?.monster]?.xp) ? monsters[c.monster].xp : 0) * (Number.isInteger(c?.count) ? c.count : 1), 0);
export const creatureWords = (enc, monsters) => list(enc?.creatures).map((c) => `${Number.isInteger(c?.count) && c.count > 1 ? `${c.count} ` : ''}${monsters?.[c?.monster]?.name ?? c?.monster}${c?.hidden ? ' (hidden)' : ''}`).join(', ');

// The notes for where the party is: those of the map in play, the ones whose region holds someone of the party first; the rest of the module's notes apart.
export function hereNotes(s, alias, notes) {
  const inMap = (at) => typeof at?.map === 'string' && s?.map?.from === `${alias}/${at.map}`;
  const pcs = Object.values(s?.entities ?? {}).filter((e) => e?.kind === 'pc' && e.side === 'party' && e.pos);
  const stands = (at) => {
    const r = list(s?.map?.regions).find((x) => x?.id === at?.region);
    return !!r && pcs.some((e) => list(r.hexes).includes(`${e.pos.q},${e.pos.r}`));
  };
  const here = [], map = [], elsewhere = [];
  for (const n of notes) (inMap(n.at) ? (stands(n.at) ? here : map) : elsewhere).push(n);
  return { here, map, elsewhere };
}

export const npcStep = (n) => ({ type: 'sceneNpc', npc: { name: n.name, ...(typeof n.portrait === 'string' ? { portrait: n.portrait } : {}), ...(typeof n.roleplay === 'string' && n.roleplay.trim() ? { notes: n.roleplay } : {}) } });
const sceneRecord = (alias, sc, open) => ({ type: 'scene', scene: { title: sc.title, ...(typeof sc.image === 'string' ? { image: sc.image } : {}), open, from: `${alias}/${sc.id}` } });
const presentOf = (sc, npcs) => list(sc.present).map((id) => npcs.find((n) => n.id === id)).filter(Boolean);
// The actions that open a scene of the module and bring its NPCs into it. `now`: the table's scene ({ from, open }) or null. The scene going now is ended first.
export function sceneSteps(alias, sc, npcs, now) {
  if (now?.from === `${alias}/${sc.id}`) return now.open ? [] : [{ type: 'scene', scene: { open: true } }];
  return [...(now ? [{ type: 'endScene' }] : []), sceneRecord(alias, sc, true), ...presentOf(sc, npcs).map(npcStep)];
}
// The same, prepared for later: not open, so players are sent nothing of it.
export const prepareSteps = (alias, sc, npcs, now) => (now ? [] : [sceneRecord(alias, sc, false), ...presentOf(sc, npcs).map(npcStep)]);
// The handout of the module made (once) as the table's, and shown: `to` is 'all', a list of player ids, or null to only make it. `make` is null when the table has it already.
export function handoutSteps(alias, h, handouts, to) {
  const from = `${alias}/${h.id}`, had = list(handouts).find((x) => x?.from === from);
  const rec = { title: h.title, ...(typeof h.text === 'string' && h.text ? { text: h.text } : {}), ...(typeof h.asset === 'string' ? { asset: h.asset } : {}), from };
  const same = had && had.title === rec.title && (had.text ?? undefined) === (rec.text ?? undefined) && (had.asset ?? undefined) === (rec.asset ?? undefined);
  return { id: had?.id ?? null, make: same ? null : { type: 'handout', handout: { ...(had ? { id: had.id } : {}), ...rec } }, show: to ? { type: 'showHandout', to } : null };
}
// `prep` for the fields of an item the DM changed: a field back to the module's own is `null`. `values`: { field: text }. Null when nothing changes.
export function prepSet(mod, rec, section, id, values) {
  const base = baseOf(mod, section, id) ?? {}, now = itemOf(mod, rec, section, id) ?? {}, had = rec?.delta?.prep?.[`${section}/${id}`]?.set ?? {}, set = {};
  for (const [f, v] of Object.entries(values)) {
    if (!Object.hasOwn(EDITABLE[section] ?? {}, f)) continue;
    const text = String(v ?? '').trim();
    if (text === '' || text === (base[f] ?? '')) { if (Object.hasOwn(had, f)) set[f] = null; continue; }
    if (text !== (now[f] ?? '')) set[f] = text;
  }
  return Object.keys(set).length ? { type: 'prep', module: rec.alias, item: `${section}/${id}`, set } : null;
}
export const prepUndo = (rec, section, id) => { const f = Object.keys(rec?.delta?.prep?.[`${section}/${id}`]?.set ?? {}); return f.length ? { type: 'prep', module: rec.alias, item: `${section}/${id}`, set: Object.fromEntries(f.map((k) => [k, null])) } : null; };
// The module's links: "Go on" when the linked module is in the campaign (and not retired), else the author's words.
export function linkRows(s, mod) {
  const c = s?.campaign;
  return list(mod?.data?.links).filter(isRec).map((l) => {
    const alias = list(c?.order).find((a) => c.modules?.[a]?.id === l.to && c.modules[a].status !== 'retired' && !c.modules[a].missing) ?? null;
    return { to: l.to, text: String(l.text ?? ''), alias };
  });
}
// The module's start time as advice: the minutes to let pass to reach it (the next time the clock reads so), or null.
export function clockAdvice(s, mod) {
  const t = mod?.data?.start?.clock;
  if (!Number.isInteger(t) || !Number.isFinite(s?.clock)) return null;
  return { at: ((t % 1440) + 1440) % 1440, minutes: (((t - s.clock) % 1440) + 1440) % 1440 };
}
export const clockText = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// ---------- starting a staged fight (#1810) ----------
// The party members (alive, on the map) within so many cells of a staged creature are taken into the fight the Adventure box starts.
export const NEAR = 10;
const partyOf = (s) => Object.values(s?.entities ?? {}).filter((e) => e?.side === 'party' && !e.dead && !e.melded && e.pos);
// The centre and radius of `startEncounter` for an encounter staged at the table: the middle of the box that holds its living creatures and the party members near them (`include`: ids that are
// taken whatever their distance), the radius the farthest of them from it, at least the arena's own. -> { center, radius, party, foes } or null when there is nothing to fight, no party member
// near, the table is on a map nobody fights on, a fight is on, or the radius the engine takes (1 to 100) is passed.
export function fightPlan(s, ids, include = []) {
  if (!s?.map || s.map.holding || s.encounter) return null;
  const G = gridOf(s.map), foes = list(ids).map((id) => s.entities?.[id]).filter((e) => e && !e.dead && e.pos);
  if (!foes.length) return null;
  const party = partyOf(s).filter((e) => include.includes(e.id) || foes.some((f) => G.dist(e.pos, f.pos) <= NEAR));
  if (!party.length) return null;
  const all = [...foes, ...party], w = all.map((e) => G.toWorld(e.pos));
  const mid = (k) => (Math.min(...w.map((p) => p[k])) + Math.max(...w.map((p) => p[k]))) / 2;
  const c = G.fromWorld(mid('x'), mid('z')), center = { q: c.q, r: c.r };
  const radius = Math.max(ARENA_RADIUS, ...all.map((e) => G.dist(center, e.pos)));
  if (!Number.isInteger(radius) || radius > 100) return null;
  return { center, radius, party: party.map((e) => e.id), foes: foes.map((e) => e.id) };
}
export const fightStep = (plan) => (plan ? { type: 'startEncounter', center: plan.center, radius: plan.radius } : null);

// The staged encounters of the map in play that a party member stands in the region of (the encounter's `region`, or one its creatures stand in).
// `mods`: [{ alias, mod, rec }] (the module's own copy and the table's record). -> [{ key, alias, id, name, place, ids, who }], `place` the name of the region stood in.
export function entering(s, mods) {
  const out = [], map = s?.map;
  if (!map || !Array.isArray(map.regions)) return out;
  const pcs = partyOf(s).map((e) => { const sf = under(map, e.pos); return { id: e.id, region: sf ? regionAt(map, sf.level.id, e.pos) : null }; }).filter((x) => x.region);
  for (const { alias, mod, rec } of mods) {
    for (const e of itemsOf(mod, rec, 'encounters')) {
      if (map.from !== `${alias}/${e.map}`) continue;
      const st = encounterState(s, alias, e.id);
      if (st.status !== 'staged') continue;
      const regions = new Set([e.region, ...list(e.creatures).map((c) => c?.at?.region)].filter((x) => typeof x === 'string'));
      const here = pcs.filter((x) => regions.has(x.region.id));
      if (here.length) out.push({ key: `${alias}/${e.id}`, alias, id: e.id, name: String(e.name ?? e.id), place: String(here[0].region.name || here[0].region.id), ids: st.ids, who: here.map((x) => x.id) });
    }
  }
  return out;
}
// What a step of the watch does. `asked`: the keys already put to the DM for the entry they are in (a key whose party left is forgotten, so the next entry asks again). `silent`: take
// the entries as asked without showing them (a fight is on; the page has just been opened with the party already there). -> { asked, show }.
export function askStep(asked, here, { silent = false, fight = false } = {}) {
  const now = new Set(here.map((x) => x.key)), next = new Set([...asked].filter((k) => now.has(k)));
  const show = here.filter((x) => !next.has(x.key));
  for (const x of show) next.add(x.key);
  return { asked: next, show: silent || fight ? [] : show };
}

// ---------- the panel ----------
// The editor and section state is kept per module: two modules may share an item id.
export const stateKey = (alias, k) => `${alias}/${k}`;

export function initAdventurePanel({ mount, state, isDM, act, busy = () => false, toast = () => {}, transport = () => null, monsters = () => ({}), focus = () => {} }) {
  const copies = new Map();            // alias -> { hash, manifest, data }
  const ui = { picked: null, editing: new Set(), closed: new Set() };
  const loading = new Set();
  let last = '', queue = [], pump = null, S = null, dirty = false, pendingShow = null;
  const watch = { asked: new Set(), asks: [], based: null };       // the entry prompt (#1810): what was asked, what waits on the DM, whether the page's first look is taken
  const T = () => transport();

  // ---- the module copies ----
  const key = (h) => (String(h).startsWith('sha256:') ? String(h) : `sha256:${h}`);
  function readStore(hash) {
    return new Promise((resolve) => {
      let rq;
      try { rq = indexedDB.open(alias, 'hextable-modules'); } catch { return resolve(null); }
      rq.onerror = () => resolve(null);
      rq.onupgradeneeded = () => { try { rq.result.createObjectStore('modules'); } catch { /* exists */ } };
      rq.onsuccess = () => {
        const d = rq.result;
        try {
          if (!d.objectStoreNames.contains('modules')) { d.close(); return resolve(null); }
          const g = d.transaction('modules').objectStore('modules').get(key(hash));
          g.onsuccess = () => { d.close(); resolve(isRec(g.result?.manifest) && isRec(g.result?.data) ? g.result : null); };
          g.onerror = () => { d.close(); resolve(null); };
        } catch { d.close(); resolve(null); }
      };
    });
  }
  function load(s) {
    if (!T()?.solo) return;
    for (const [alias, rec] of Object.entries(s.campaign?.modules ?? {})) {
      const have = copies.get(alias), k = `${alias}|${rec?.hash}`;
      if (!rec?.hash || (have && key(have.hash) === key(rec.hash)) || loading.has(k)) continue;
      loading.add(k);
      readStore(rec.hash).then((r) => {
        loading.delete(k);
        if (r && state()?.campaign?.modules?.[alias]?.hash === rec.hash) { copies.set(alias, { hash: rec.hash, manifest: r.manifest, data: r.data }); render(true); look(); }
      });
    }
  }
  function feed(msg) {
    if (!isDM()) return;
    if (msg?.t === 'modules' && Array.isArray(msg.modules)) {
      copies.clear();
      for (const m of msg.modules) if (typeof m?.alias === 'string' && isRec(m.data)) copies.set(m.alias, { hash: m.hash, manifest: m.manifest, data: m.data });
    } else if (msg?.t === 'module' && typeof msg.alias === 'string' && isRec(msg.module?.data)) copies.set(msg.alias, { hash: msg.module.hash, manifest: msg.module.manifest, data: msg.module.data });
    else return;
    render(true);
    look();
  }
  // ---- sending: one action at a time, each after the beats of the one before have played ----
  function go(actions) {
    const todo = actions.filter(Boolean);
    if (!todo.length) return;
    if (queue.length || busy()) return void toast('One moment, the last step is still playing.', true);   // the tap is not lost silently
    queue = todo;
    next();
  }
  function next() {
    clearTimeout(pump);
    if (!queue.length) return;
    if (busy()) { pump = setTimeout(next, 60); return; }
    act(queue.shift());
    if (queue.length) pump = setTimeout(next, 80);
  }

  // ---- drawing ----
  const rec = (alias) => S?.campaign?.modules?.[alias];
  const chip = (text, cls = '') => `<span class="ap-chip ${cls}">${esc(text)}</span>`;
  const btn = (label, attrs, cls = '') => `<button type="button" class="${cls}" ${attrs}>${esc(label)}</button>`;
  const open = (alias, k, title, inner, count) => `<details class="ap-sec" data-k="${esc(k)}" data-alias="${esc(alias)}" ${ui.closed.has(stateKey(alias, k)) ? '' : 'open'}><summary>${esc(title)}${count === undefined ? '' : ` <small>${count}</small>`}</summary>${inner}</details>`;

  function editor(alias, sec, it) {
    const k = `${sec}/${it.id}`;
    const rows = Object.entries(EDITABLE[sec]).map(([f, rule]) => {
      const v = it[f] ?? '', id = `ap-f-${sec}-${it.id}-${f}`, label = `<label for="${esc(id)}">${esc(FIELD_WORDS[f] ?? f)}</label>`;
      if (Array.isArray(rule)) return `<div class="ap-field">${label}<select id="${esc(id)}" data-f="${f}">${rule.map((o) => `<option value="${o}" ${v === o ? 'selected' : ''}>${esc(STAGE_WORDS[o] ?? o)}</option>`).join('')}</select></div>`;
      return `<div class="ap-field">${label}${rule > 120 ? `<textarea id="${esc(id)}" data-f="${f}" rows="3" maxlength="${rule}">${esc(v)}</textarea>` : `<input id="${esc(id)}" data-f="${f}" maxlength="${rule}" value="${esc(v)}">`}</div>`;
    }).join('');
    return `<form class="ap-edit" data-k="${esc(k)}" data-alias="${esc(alias)}">${rows}<div class="row">${btn('Save my edit', 'data-do="save"')}${btn('Cancel', 'data-do="cancel"', 'quiet')}</div></form>`;
  }
  const item = (alias, sec, it, { title, meta = '', inner = '', buttons = '' }) => {
    const k = `${sec}/${it.id}`, editing = ui.editing.has(stateKey(alias, k));
    return `<li class="ap-item" data-k="${esc(k)}" data-alias="${esc(alias)}"><div class="ap-head"><b>${esc(title)}</b>${it.edited.length ? chip('edited', 'ap-edited') : ''} ${meta}</div>${inner}
      <div class="row ap-btns">${buttons}${btn(editing ? 'Close editor' : 'Edit', `data-do="${editing ? 'cancel' : 'edit'}"`, 'quiet')}${it.edited.length ? btn('Undo my edit', 'data-do="undo"', 'quiet') : ''}</div>${editing ? editor(alias, sec, it) : ''}</li>`;
  };
  const aloudBox = (t) => (t ? `<p class="ap-aloud"><small>Read aloud</small> ${esc(t)}</p>` : '');
  const dmNote = (t) => (t ? `<p class="note">${esc(t)}</p>` : '');
  const none = '<li class="note">None.</li>';

  function body(alias) {
    const r = rec(alias), m = copies.get(alias);
    if (!r) return '';
    if (r.missing || !m) return `<p class="note">${esc(r.title)} is not on this ${T()?.solo ? 'device' : 'table'}${r.missing ? '; add it again' : ' yet; it is being read'}. Its notes, scenes and encounters come back with it.</p>`;
    const d = m.data, scenes = itemsOf(m, r, 'scenes'), npcs = itemsOf(m, r, 'npcs'), handouts = itemsOf(m, r, 'handouts'), notes = itemsOf(m, r, 'notes'), encs = itemsOf(m, r, 'encounters');
    const inPlay = S.map?.from?.split('/')[0] === alias, out = [];
    const mod = m.manifest?.module ?? {}, start = d.start ?? {}, adv = clockAdvice(S, m);
    out.push(`<div class="ap-start">${mod.blurb ? `<p>${esc(mod.blurb)}</p>` : ''}${start.weather ? `<p class="note">Weather: ${esc(start.weather)}</p>` : ''}${adv && adv.minutes ? `<p class="note">It starts at ${clockText(adv.at)}. ${btn(`Set the clock to ${clockText(adv.at)}`, `data-do="clock" data-minutes="${adv.minutes}"`, 'quiet')}</p>` : ''}</div>`);
    const g = hereNotes(S, alias, notes);
    const noteLi = (n) => item(alias, 'notes', n, { title: n.title ?? n.id, inner: `${aloudBox(n.readAloud)}${dmNote(n.dm)}`, buttons: n.readAloud ? `${btn('Read aloud', `data-do="aloud"`)}${btn('Show as handout', `data-do="notehandout"`, 'quiet')}` : '' });
    out.push(open(alias, 'here', 'Here', `${inPlay ? '' : `<p class="note">The party is not on a map of ${esc(r.title)}.</p>`}<ol class="ap-list">${[...g.here, ...g.map].map(noteLi).join('') || '<li class="note">No notes for the map in play.</li>'}</ol>${g.elsewhere.length ? `<details class="ap-more"><summary>Notes for other places</summary><ol class="ap-list">${g.elsewhere.map(noteLi).join('')}</ol></details>` : ''}`, g.here.length || undefined));
    out.push(open(alias, 'encounters', 'Encounters', `<ol class="ap-list">${encs.map((e) => {
      const st = encounterState(S, alias, e.id), xp = encounterXp(e, monsters());
      return item(alias, 'encounters', e, { title: e.name ?? e.id, meta: chip(st.status, `ap-${st.status.replace(' ', '-')}`), inner: `<p class="note">${esc(creatureWords(e, monsters()))}${xp ? ` · ${xp} XP` : ''} · staged ${esc(STAGE_WORDS[e.stage] ?? 'when you stage it')}</p>${dmNote(e.tactics)}`,
        buttons: `${btn(st.times ? 'Stage again' : 'Stage', `data-do="stage" data-again="${st.times ? 1 : 0}"`)}${st.alive ? btn('Go to', `data-do="goto" data-id="${esc(st.ids[0])}"`, 'quiet') : ''}${st.alive && fightPlan(S, st.ids) ? btn('Start the fight', 'data-do="fight"', 'quiet') : ''}` });
    }).join('') || none}</ol>`, encs.length));
    out.push(open(alias, 'scenes', 'Scenes', `<ol class="ap-list">${scenes.map((sc) => {
      const here = S.scene?.from === `${alias}/${sc.id}`, on = here && S.scene.open;
      return item(alias, 'scenes', sc, { title: sc.title ?? sc.id, meta: here ? chip(on ? 'open' : 'prepared') : '', inner: `${aloudBox(sc.readAloud)}${dmNote(sc.notes)}<p class="note">${presentOf(sc, npcs).map((n) => esc(n.name)).join(', ')}</p>`,
        buttons: `${on ? '' : btn('Open', 'data-do="sceneopen"')}${here || S.scene ? '' : btn('Prepare', 'data-do="sceneprep"', 'quiet')}${sc.readAloud ? btn('Read aloud', 'data-do="aloud"', 'quiet') : ''}` });
    }).join('') || none}</ol>${S.scene && !String(S.scene.from ?? '').startsWith(`${alias}/`) ? '<p class="note">Opening one of these ends the scene going now.</p>' : ''}`, scenes.length));
    const players = (T()?.lobby?.members ?? []).filter((x) => x.role === 'player' && x.approved !== false);
    out.push(open(alias, 'handouts', 'Handouts', `<ol class="ap-list">${handouts.map((h) => {
      const made = list(S.handouts).find((x) => x?.from === `${alias}/${h.id}`);
      const pick = T()?.solo ? btn('Make handout', 'data-do="handout"') : `<select class="ap-to" aria-label="Show ${esc(h.title)} to"><option value="">Show to…</option><option value="all">Everyone</option>${players.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>`;
      return item(alias, 'handouts', h, { title: h.title ?? h.id, meta: made ? chip(made.shown === 'all' ? 'shown to everyone' : made.shown?.length ? `shown to ${made.shown.length}` : 'made, not shown') : '', inner: `${h.text ? `<p>${esc(h.text)}</p>` : ''}${h.asset ? '<p class="note">With a picture.</p>' : ''}`, buttons: pick });
    }).join('') || none}</ol>`, handouts.length));
    out.push(open(alias, 'npcs', 'People', `<ol class="ap-list">${npcs.map((n) => item(alias, 'npcs', n, { title: n.name ?? n.id, inner: dmNote(n.roleplay), buttons: S.scene ? btn('Add to scene', 'data-do="npc"') : '' })).join('') || none}</ol>`, npcs.length));
    const maps = Object.keys(d.maps ?? {});
    if (maps.length > 1 || (maps.length === 1 && !inPlay)) out.push(open(alias, 'maps', 'Maps', `<ol class="ap-list">${maps.map((id) => `<li class="ap-item"><div class="ap-head"><b>${esc(id)}</b></div><div class="row">${S.map?.from === `${alias}/${id}` ? chip('the party is here') : btn('Go there', `data-do="goto-map" data-alias="${esc(alias)}" data-map="${esc(id)}"`)}</div></li>`).join('')}</ol>`, maps.length));
    const links = linkRows(S, m);
    if (links.length) out.push(open(alias, 'next', 'Next', `<ol class="ap-list">${links.map((l) => `<li class="ap-item"><p>${esc(l.text)}</p>${l.alias ? `<div class="row">${btn(`Go on to ${rec(l.alias).title}`, `data-do="begin" data-alias="${esc(l.alias)}"`)}</div>` : `<p class="note">${esc(l.to)} is not in this campaign.</p>`}</li>`).join('')}</ol>`, links.length));
    return out.join('');
  }

  // Begin, and for a module that brings heroes while the party is only the untouched starters, a second way to begin: "Play with the module's N heroes" and "Begin with this party",
  // the one the default first (so a DM who only taps the first button has the module's heroes when the party is the four starters, and the party kept otherwise).
  const beginButtons = (x) => {
    if (x.status === 'begun') return btn('Go to its start', 'data-do="begin"');
    const o = x.offer;
    if (!o) return btn('Begin', 'data-do="begin"');
    const heroes = (cls) => btn(`Play with the module's ${o.n === 1 ? 'hero' : `${o.n} heroes`}`, 'data-do="begin" data-heroes="1"', cls);
    return o.byDefault ? `${heroes('')}${btn('Begin with this party', 'data-do="begin"', 'quiet')}` : `${btn('Begin', 'data-do="begin"')}${heroes('quiet')}`;
  };

  function render(force = false) {
    if (!S || !isDM()) return;
    const rows = moduleRows(S).map((x) => ({ ...x, offer: x.status === 'added' ? heroesOffer(S, copies.get(x.alias)) : null }));
    mount.hidden = !rows.length;
    if (!rows.length) { if (mount.innerHTML) mount.innerHTML = ''; last = ''; return; }
    const shown = shownAlias(S, ui.picked);
    const sig = JSON.stringify([S.campaign, S.scene, S.handouts, S.map?.from, S.clock, Object.values(S.entities).filter((e) => e.enc).map((e) => [e.id, e.enc, e.dead, e.hp]), [...ui.editing], [...ui.closed], shown, [...copies].map(([a, c]) => [a, c.hash]), (T()?.lobby?.members ?? []).map((x) => [x.id, x.name, x.role]), Object.values(S.entities).filter((e) => e.kind === 'pc').map((e) => [e.level, e.pos]), rows.map((x) => x.offer), !!S.encounter, !!S.map?.holding]);
    if (!force && sig === last) return;
    if (mount.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { dirty = true; return; }     // never take the text from under a typing hand
    last = sig; dirty = false;
    const mods = rows.map((x) => `<li class="ap-mod${x.alias === shown ? ' shown' : ''}" data-alias="${esc(x.alias)}">
      <div class="ap-head"><b>${esc(x.title)}</b> <small>edition ${esc(x.version)}</small> ${chip(x.status, `ap-${x.status}`)}${x.current ? chip('in play', 'ap-play') : ''}</div>
      ${x.level ? `<p class="note ap-warn">${esc(x.level)}</p>` : ''}
      ${x.status === 'added' && x.offer ? `<p class="note ap-heroes">The module's ${x.offer.n === 1 ? 'hero' : 'heroes'}: ${esc(x.offer.names.join(', '))}.</p>` : ''}
      <div class="row ap-btns">${x.status === 'missing' ? '' : x.status === 'retired' ? btn('Bring back', 'data-do="back"') : `${beginButtons(x)}${btn('Retire', 'data-do="retire"', 'quiet')}`}${x.alias === shown ? '' : btn('Show this one', 'data-do="pick"', 'quiet')}</div></li>`).join('');
    mount.innerHTML = `<h3>Adventure</h3><p class="note">What the modules of this game prepared. Players are sent none of it until you show it.</p>
      <ol class="ap-mods" id="ap-mods">${mods}</ol><div class="row">${btn('Add a module…', 'data-do="add"', 'quiet')}</div>
      <div id="ap-shown" data-alias="${esc(shown ?? '')}"><h4>${esc(rec(shown)?.title ?? '')}</h4>${body(shown)}</div>`;
  }

  // ---- the prompt when the party walks into a staged encounter's room (#1810): a card for the DM alone, kept out of the panel and clear of the middle of the map ----
  const card = document.createElement('div');
  card.id = 'ap-ask'; card.className = 'ap-ask'; card.hidden = true; card.setAttribute('role', 'group'); card.setAttribute('aria-label', 'A staged fight');
  (mount.ownerDocument?.body ?? document.body).appendChild(card);
  function drawAsk() {
    const a = isDM() ? watch.asks[0] : null;
    if (!a) { if (!card.hidden) { card.hidden = true; card.innerHTML = ''; } return; }
    const html = `<p>The party is in ${esc(a.place)}. ${esc(a.name)} is staged here.</p><div class="row">${btn('Start the fight', 'data-do="ask-fight"')}${btn('Not yet', 'data-do="ask-no"', 'quiet')}</div>`;
    if (card.dataset.key !== a.key || card.hidden) { card.innerHTML = html; card.dataset.key = a.key; }
    card.hidden = false;
  }
  card.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-do]'), a = watch.asks[0];
    if (!b || !a || !isDM() || !S) return;
    if (b.dataset.do === 'ask-no') { watch.asks.shift(); return drawAsk(); }
    const plan = fightPlan(S, encounterState(S, a.alias, a.id).ids, a.who);
    if (!plan) return void toast('The fight is too spread out to start from here. Use Call for initiative.', true);
    go([fightStep(plan)]);                    // the card goes when the fight is on (`look`), so a tap that was refused leaves it standing
  });
  // The modules as `entering` reads them. Until the copies of every module of a table that was already running are in, nothing is asked: the party standing in a room when the page opens is not walking in.
  function look() {
    if (!S || !isDM()) return drawAsk();
    const mods = [], rows = Object.entries(S.campaign?.modules ?? {}).filter(([, r]) => isRec(r) && !r.missing);
    for (const [alias, rec] of rows) { const m = copies.get(alias); if (m) mods.push({ alias, mod: m, rec }); }
    if (watch.based === null) watch.based = rows.length ? false : true;
    const loaded = mods.length === rows.length;
    if (!watch.based && !loaded) return drawAsk();
    const here = entering(S, mods), step = askStep(watch.asked, here, { silent: !watch.based, fight: !!S.encounter });
    watch.asked = step.asked; watch.based = true;
    const keep = watch.asks.filter((a) => !S.encounter && here.some((x) => x.key === a.key));
    watch.asks = [...keep, ...step.show.filter((x) => !keep.some((a) => a.key === x.key))];
    drawAsk();
  }

  // ---- doing ----
  const find = (alias, k) => {
    const [sec, id] = String(k).split('/'), m = copies.get(alias);
    return { sec, id, m, it: m ? itemsOf(m, rec(alias), sec).find((x) => x.id === id) : undefined };
  };
  mount.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-do]');
    if (!b || !isDM() || !S) return;
    const alias = b.dataset.alias ?? b.closest('[data-alias]')?.dataset.alias ?? shownAlias(S, ui.picked), k = b.closest('[data-k]')?.dataset.k;
    const { sec, id, m, it } = k ? find(alias, k) : {};
    const r = rec(alias);
    switch (b.dataset.do) {
      case 'begin': return go([beginStep(alias, b.dataset.heroes === '1')]);
      case 'goto-map': return go([{ type: 'stage', begin: alias, map: b.dataset.map }]);
      case 'retire': return go([{ type: 'retire', module: alias }]);
      case 'back': return go([{ type: 'retire', module: alias, back: true }]);
      case 'pick': ui.picked = alias; return render(true);
      case 'add': return void document.getElementById(T()?.solo ? 'dm-add-module' : 'dm-table-module')?.click();
      case 'clock': return go([{ type: 'time', minutes: Number(b.dataset.minutes) }]);
      case 'stage': return go([{ type: 'stage', encounter: `${alias}/${id}`, ...(b.dataset.again === '1' ? { again: true } : {}) }]);
      case 'goto': return focus(b.dataset.id);
      case 'fight': return go([fightStep(fightPlan(S, encounterState(S, alias, id).ids))]);
      case 'aloud': return go(sayActions(it?.readAloud));
      case 'notehandout': return go([{ type: 'handout', handout: { title: String(it?.title ?? 'A note').slice(0, 80), text: String(it?.readAloud ?? '').slice(0, 2000) } }]);
      case 'sceneopen': return go(sceneSteps(alias, it, itemsOf(m, r, 'npcs'), S.scene));
      case 'sceneprep': return go(prepareSteps(alias, it, itemsOf(m, r, 'npcs'), S.scene));
      case 'npc': return go([npcStep(it)]);
      case 'handout': return go([handoutSteps(alias, it, S.handouts, null).make]);
      case 'edit': ui.editing.add(stateKey(alias, k)); return render(true);
      case 'cancel': ui.editing.delete(stateKey(alias, k)); return render(true);
      case 'undo': return go([prepUndo(r, sec, id)]);
      case 'save': {
        const values = {};
        for (const f of b.closest('form').querySelectorAll('[data-f]')) values[f.dataset.f] = f.value;
        const a = prepSet(m, r, sec, id, values);
        ui.editing.delete(stateKey(alias, k));
        render(true);
        if (!a) return toast('That changes nothing.', true);
        return go([a]);
      }
    }
  });
  mount.addEventListener('change', (ev) => {
    const sel = ev.target.closest('select.ap-to');
    if (!sel || !sel.value || !isDM() || !S) return;
    const alias = shownAlias(S, ui.picked), { it } = find(alias, sel.closest('[data-k]').dataset.k);
    if (!it) return;
    const st = handoutSteps(alias, it, S.handouts, sel.value === 'all' ? 'all' : [sel.value]);
    sel.value = '';
    if (st.id) return go([st.make, { ...st.show, handout: st.id }]);
    pendingShow = { from: `${alias}/${it.id}`, show: st.show };       // the table's id for it is known once the first is made
    go([st.make]);
  });
  mount.addEventListener('toggle', (ev) => { const d = ev.target; if (d.matches?.('details.ap-sec')) { const sk = stateKey(d.dataset.alias, d.dataset.k); if (d.open) ui.closed.delete(sk); else ui.closed.add(sk); } }, true);
  mount.addEventListener('focusout', () => setTimeout(() => { if (dirty && !mount.contains(document.activeElement)) render(true); }, 0));

  function sync(s) {
    S = s;
    if (!s || !isDM()) return void drawAsk();
    if (pendingShow) {
      const h = list(s.handouts).find((x) => x?.from === pendingShow.from);
      if (h) { const a = { ...pendingShow.show, handout: h.id }; pendingShow = null; setTimeout(() => go([a]), 0); }
    }
    load(s);
    render();
    look();
  }
  // The log's lines for what a module did (only the DM is ever sent these).
  function describe(ev) {
    const n = list(ev?.ids).length;
    switch (ev?.type) {
      case 'staged': return [`${ev.name ?? 'An encounter'} is staged: ${n} ${n === 1 ? 'creature' : 'creatures'}.`];
      case 'begun': return [`The party goes on to ${ev.title ?? ev.module}.`, 'head'];
      case 'prepped': return [`You edited ${String(ev.item ?? '').replace('/', ' ')} of ${ev.module}.`];
      case 'retired': return [`${ev.title ?? ev.module} is ${ev.back ? 'back in the campaign' : 'retired'}.`];
      case 'forgot': return [`How ${ev.map} was left is forgotten.`];
      case 'campaign': return ev.text ? [String(ev.text)] : null;
      default: return null;
    }
  }
  return { sync, describe, feed, copies };
}
