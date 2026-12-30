// Save as module (docs/specs/adventure-module.md, Decision 10 route 1; build row A9): the DM's own game written as a module zip.
//
//   moduleFromTable(state, meta, opts)  the module of a table: { manifest, data, assets: [{ id, asset }], left: [sentence...] }.
//                                       Pure: no page, no files. The pictures' lines are filled in by `buildModule`.
//   buildModule(state, meta, opts)      the whole file: the pictures read, the hashes written, the module checked as any module is
//                                       and begun once in a game that is thrown away: { ok, bytes, filename, ... } | { ok: false, problems }
//   formFrom(state, copy, kept)         what the form is filled with on opening: the last save of this table, else the module it started from
//   openSaveModule(ctx)                 the form on the DM's screen (what goes in and stays out, the fields), and the download. A player is never offered it.
//
// What goes in: the map in play (its edits, without `seen` or any other record of play), every handout (not shown to anybody), the
// scene there is with its people, the living foes as encounters by the region they stand in (hidden ones always, the others when
// `opts.bring` is not false), the markets, stores and loot packages of the table, the table's settings, the clock (the light is the
// map's own) and the DM's read-aloud and notes. Nothing else: no characters, no parked places, no atlas, no history.
// What the module cannot hold is said in `left`, never dropped quietly.
import { ADVENTURE_FORMAT, ADVENTURE_V, itemOf, lintAdventure, pictureType, refusal, startAdventure } from './shared/adventure.js';
import { CONTENT } from './shared/content/index.js';
import { SETTINGS, apply, marketEnv } from './shared/engine.js';
import { col, gridOf } from './shared/grid.js';
import { MARKET_FORMAT, MARKET_LIMITS, MARKET_V, lintMarket } from './shared/market.js';
import { overlapAt, under } from './shared/space.js';

// The fields a module's map may have, level by level: adventure.js `mapShape` refuses any other (a test builds a module from a
// played map and lints it). Play records (`seen`, `by`, `left`, `fired`, `hp`, `outlined`, `from`, `holding`) are not among them.
const KEEP = {
  map: ['format', 'id', 'name', 'grid', 'cellFeet', 'levels', 'walls', 'objects', 'regions', 'starts', 'entries', 'areas', 'backdrop'],
  level: ['id', 'name', 'z', 'tiles', 'image', 'light', 'daylight'], tile: ['t', 'h', 'lift', 'depth'],
  wall: ['id', 'level', 'a', 'b', 'kind'],
  object: ['id', 'def', 'level', 'at', 'state', 'edge', 'seg', 'key', 'name', 'links', 'to', 'dc', 'contents', 'aim', 'fall', 'size'], link: ['object', 'when', 'sets', 'fires', 'uses'],
  region: ['id', 'name', 'level', 'hexes', 'revealed', 'light', 'daylight'], start: ['level', 'q', 'r', 'z', 'entry'],
  entry: ['id', 'name', 'kind', 'object'], area: ['id', 'name', 'level', 'hexes'],
  pile: ['id', 'name', 'item', 'base', 'type', 'spell', 'charges'],
};
const CREATURES_PER_ENCOUNTER = 40;
const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

const isRec = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
export const moduleId = (title, fallback = 'my-module') => String(title ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || fallback;
// Text as a module takes it: no control characters or direction overrides; a long text keeps its line breaks and tabs.
const oneLine = (v) => String(v ?? '').replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim();
const longText = (v) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]|[\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, '').trim();
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

// The map in play as a module's map document. A kind that is found (a trap, a secret door) goes back to how its kind starts: what
// the party spotted or set off is progress. Revealed rooms stay as the DM has them; both are said in `left`.
function mapOf(map, id, left) {
  let reset = 0;
  const out = structuredClone(pick(map, KEEP.map));
  out.id = id;
  out.levels = (out.levels ?? []).map((l) => ({ ...pick(l, KEEP.level), tiles: Object.fromEntries(Object.entries(l.tiles ?? {}).map(([k, t]) => [k, pick(t, KEEP.tile)])) }));
  if (out.walls) out.walls = out.walls.map((w) => pick(w, KEEP.wall));
  // A glyph or a portal a spell made is that spell's, not the map's.
  if (out.objects) out.objects = out.objects.filter((o) => !o.glyph && !o.portal).map((o) => {
    const x = pick(o, KEEP.object), kind = Object.hasOwn(CONTENT.objects, x.def) ? CONTENT.objects[x.def] : null;
    if (kind?.find && x.state !== undefined && x.state !== kind.initial) { x.state = kind.initial; reset++; }
    if (x.links) x.links = x.links.map((l) => pick(l, KEEP.link));
    if (x.contents !== undefined) { if (x.def === 'pile') x.contents = x.contents.map((c) => pick(c, KEEP.pile)); else delete x.contents; }
    return x;
  });
  if (out.regions) out.regions = out.regions.map((r) => pick(r, KEEP.region));
  if (out.starts) out.starts = out.starts.map((s) => pick(s, KEEP.start));
  if (out.entries) out.entries = out.entries.map((e) => pick(e, KEEP.entry));
  if (out.areas) out.areas = out.areas.map((a) => pick(a, KEEP.area));
  if (reset) left.push(`${many(reset, 'trap or secret door', 'traps or secret doors')} found or set off in this game ${reset === 1 ? 'was' : 'were'} reset to unfound.`);
  const revealed = (out.regions ?? []).filter((r) => r.revealed).length;
  if (revealed) left.push(`${many(revealed, 'room')} already revealed to players ${revealed === 1 ? 'stays' : 'stay'} revealed in the module.`);
  return out;
}

// The living foes as encounters, one for each region they stand in (and one for those in none), each on its own cell, hidden or
// not as it stands. `bring` false leaves those that are not hidden; one of them in a running fight stays out either way.
function encountersOf(state, map, mapId, bring, left) {
  const groups = new Map(), fighting = new Set((state.encounter?.order ?? []).map((o) => o.id)), who = new Map();       // who: each entry's creature on the table
  let stay = 0, busy = 0, homemade = 0;
  for (const e of Object.values(state.entities ?? {})) {
    if (e.side !== 'foe' || e.dead || e.bond || !e.pos) continue;
    if (!e.hidden && fighting.has(e.id)) { busy++; continue; }
    if (!e.hidden && !bring) { stay++; continue; }
    const tpl = typeof e.tpl === 'string' && Object.hasOwn(CONTENT.monsters, e.tpl) ? CONTENT.monsters[e.tpl] : null;
    const level = under(map, e.pos)?.level;
    if (!tpl || !level) { homemade++; continue; }
    const region = (map.regions ?? []).find((r) => r.level === level.id && r.hexes.includes(col(e.pos)));
    const key = region?.id ?? '';
    if (!groups.has(key)) groups.set(key, { region, creatures: [] });
    const name = oneLine(e.name);
    // A name the game gave it ("Goblin Warrior 2") is left out: the game numbers them again. One the DM typed is kept.
    const given = name === tpl.name || (name.startsWith(`${tpl.name} `) && /^\d+$/.test(name.slice(tpl.name.length + 1)));
    const entry = { monster: e.tpl, at: { level: level.id, q: e.pos.q, r: e.pos.r }, hidden: !!e.hidden, ...(given ? {} : { name }) };
    groups.get(key).creatures.push(entry);
    who.set(entry, { name, hurt: e.hp < e.maxHp });
  }
  if (stay) left.push(`${many(stay, 'creature')} the players can see ${stay === 1 ? 'is' : 'are'} not in the module: you left the foes the players can see out.`);
  if (busy) left.push(`${many(busy, 'foe')} in the fight now running ${busy === 1 ? 'is' : 'are'} not in the module.`);
  if (homemade) left.push(`${many(homemade, 'creature')} with no stat block in the SRD (homebrew, summoned or typed by hand) ${homemade === 1 ? 'is' : 'are'} not in the module.`);
  const out = [], taken = new Set();
  for (const { region, creatures } of groups.values()) {
    for (let i = 0; i * CREATURES_PER_ENCOUNTER < creatures.length; i++) {
      const base = moduleId(region?.id, 'elsewhere').slice(0, 36);
      let id = base;
      for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
      taken.add(id);
      out.push({ id, name: (oneLine(region?.name) || 'Elsewhere').slice(0, 60), map: mapId, ...(region ? { region: region.id } : {}), creatures: creatures.slice(i * CREATURES_PER_ENCOUNTER, (i + 1) * CREATURES_PER_ENCOUNTER), stage: 'start' });
    }
  }
  return { encounters: out, who };
}

// Only what a Begin can set down is saved, so that what the dialog says is what the file holds. The map is begun in a game thrown away, with no
// encounters; each foe is then set down as a Begin sets it, after the party. One that is refused (it stands where the party starts) stays out, by name.
function placeable({ manifest, mapId, map, settings }, { encounters, who }, left) {
  let game = null;
  if (encounters.length) {
    const doc = structuredClone(map);
    for (const level of doc.levels) delete level.image;       // no picture is read for this
    const trial = { manifest: { ...manifest, module: { ...manifest.module, id: 'trial', title: 'Trial' }, pictures: {}, data: { file: 'adventure.json', bytes: 1, sha256: '0'.repeat(64) } }, data: { settings, start: { map: mapId }, maps: { [mapId]: doc } } };
    try { game = startAdventure(JSON.parse(JSON.stringify(trial)), 1, { hash: '0'.repeat(64) }); } catch { /* the map itself cannot be begun: saving says why */ }
  }
  let hurt = 0;
  const out = encounters.flatMap((enc) => {
    const creatures = enc.creatures.filter((c) => {
      const { name, hurt: wounded } = who.get(c);
      if (game) {
        const level = map.levels.find((l) => l.id === c.at.level), at = { q: c.at.q, r: c.at.r, z: level.z + (level.tiles[col(c.at)]?.h ?? 0) };
        const r = apply(game, { type: 'spawn', monster: c.monster, at, hidden: c.hidden }, { role: 'dm' });
        if (!r.ok) {
          const body = { id: 'new', size: CONTENT.monsters[c.monster].size ?? 'medium' };
          const onStart = Object.values(game.entities).some((o) => o.side === 'party' && overlapAt(o, o.pos, body, at, gridOf(map)));
          left.push(onStart ? `${name} stands where the party starts, so it is not in the module.` : `${name} cannot be set down again where it stands (${r.error.replace(/\.$/, '')}), so it is not in the module.`);
          return false;
        }
      }
      if (wounded) hurt++;
      return true;
    });
    return creatures.length ? [{ ...enc, creatures }] : [];
  });
  if (hurt) left.push(`${many(hurt, 'hurt creature')} ${hurt === 1 ? 'is' : 'are'} saved at full Hit Points.`);
  return out;
}

// ---------- shops and loot packages (A10's `markets` and `shops`) ----------
const unique = (base, taken) => { let id = base; for (let n = 2; taken.has(id); n++) id = `${base}-${n}`; taken.add(id); return id; };
const blankMarket = (id, name, version = 1) => ({ format: MARKET_FORMAT, v: MARKET_V, id, name, version, lists: [], stores: [], loot: [] });
const priceText = (p) => (typeof p === 'string' ? p : p % 100 === 0 ? `${p / 100} GP` : `${p} CP`);
// One line, checked as the market linter checks it, in a market of its own.
function lineFits(line, kind, env) {
  const doc = blankMarket('one', 'One'), part = { id: 'one', name: 'One' };
  if (kind === 'list') doc.lists = [{ ...part, lines: [line] }]; else if (kind === 'special') doc.stores = [{ ...part, special: [line] }]; else doc.loot = [{ ...part, lines: [line] }];
  return lintMarket(doc, env).length === 0;
}

// The table's markets, each as a module's market, with every open store and loot package written back into it as it stands now:
// over the template it was opened from, or as a new one. A store is also named in `shops`, so that it is open again; a loot package
// waits in its market, because a module has no way to open one. What was shown, quoted or pledged is play and is not copied.
function goodsOf(state, mapId, left) {
  const shops = state.shops ?? [], tables = state.markets ?? [];
  if (!shops.length && !tables.length) return { markets: [], shops: [] };
  const env = marketEnv(), lost = { art: 0, lines: 0, soldOut: 0, stock: 0, changes: 0, keeper: 0, notes: 0, elsewhere: 0 };
  // A picture of the table is not a market's to carry; an icon is.
  const artOnly = (x) => { if (x.art !== undefined && !String(x.art).startsWith('icon:')) { delete x.art; lost.art++; } return x; };
  const clean = (lines, kind) => (lines ?? []).flatMap((l) => {
    const x = artOnly(structuredClone(l));
    if (lineFits(x, kind, env)) return [x];
    lost.lines++;
    return [];
  });
  const marketIds = new Set(), docs = new Map();
  for (const m of tables) {
    const doc = blankMarket(unique(moduleId(String(m.id).split('/').pop(), 'market'), marketIds), m.name, m.version);
    if (m.notes !== undefined) doc.notes = m.notes;
    doc.lists = (m.lists ?? []).map((l) => ({ ...l, lines: clean(l.lines, 'list') }));
    doc.stores = (m.stores ?? []).map((t) => ({ ...artOnly(structuredClone(t)), ...(t.special ? { special: clean(t.special, 'special') } : {}) }));
    doc.loot = (m.loot ?? []).map((t) => ({ ...artOnly(structuredClone(t)), ...(t.lines ? { lines: clean(t.lines, 'loot') } : {}) }));
    docs.set(m.id, doc);
  }
  let own = null, packages = 0;
  const claimed = new Set(), entries = [], shopIds = new Set();
  for (const shop of shops) {
    const store = shop.kind === 'store', part = store ? 'stores' : 'loot';
    const doc = docs.get(shop.from?.market) ?? (own ??= blankMarket(unique('goods', marketIds), 'Shops of this module'));
    // A line as this shop has it now, or null when it is off the shelf or sold out.
    const now = (l) => {
      const o = shop.overrides?.[l.id];
      if (o?.gone) return null;
      const x = { ...l, ...(o?.qty !== undefined ? { qty: o.qty } : {}), ...(o?.price !== undefined && store ? { price: priceText(o.price) } : {}) };
      if (x.qty === 0) { lost.soldOut++; return null; }
      return x;
    };
    const special = clean((shop.lines ?? []).map(now).filter(Boolean), store ? 'special' : 'loot'), lists = [];
    for (const lid of store ? shop.lists ?? [] : []) {
      const at = doc.lists.find((l) => l.id === lid);
      if (!at) continue;
      const changed = at.lines.some((l) => shop.overrides?.[l.id]);
      if (!changed || doc.lists.length >= MARKET_LIMITS.lists) { lists.push(lid); if (changed) lost.changes++; continue; }
      // The store's own prices and stock on listed goods: a list of its own, and a counted line among its specials.
      const copy = { id: unique(lid, new Set(doc.lists.map((l) => l.id))), name: at.name, lines: [] };
      for (const line of at.lines) {
        const x = now(line);
        if (!x) continue;
        if (x.qty !== undefined && special.length < MARKET_LIMITS.specials) { special.push(x); continue; }
        if (x.qty !== undefined) { delete x.qty; lost.stock++; }
        copy.lines.push(x);
      }
      doc.lists.push(copy);
      lists.push(copy.id);
    }
    const from = shop.from?.template, over = from && !claimed.has(`${doc.id}/${part}/${from}`) ? doc[part].findIndex((t) => t.id === from) : -1;
    const id = over >= 0 ? from : unique(moduleId(shop.name, store ? 'store' : 'loot'), new Set(doc[part].map((t) => t.id)));
    claimed.add(`${doc.id}/${part}/${id}`);
    const coins = Object.keys(shop.coins ?? {}).length ? { coins: { ...shop.coins } } : {};
    const t = artOnly({ id, name: shop.name, ...(shop.blurb ? { blurb: shop.blurb } : {}), ...(shop.art ? { art: shop.art } : {}),
      ...(store ? { lists, markup: shop.markup, buys: { ...shop.buys }, haggle: { ...shop.haggle }, special } : { lines: special, ...coins }) });
    if (over >= 0) doc[part][over] = t; else doc[part].push(t);
    if (store) {
      const area = shop.at?.area, here = !!area && (state.map.areas ?? []).some((a) => a.id === area);
      if (area && !here) lost.elsewhere++;
      entries.push({ id: unique(id, shopIds), market: doc.id, template: id, name: shop.name, ...(here ? { at: { map: mapId, area } } : {}) });
    } else packages++;
    if (shop.keeper) lost.keeper++;
    if (shop.notes) lost.notes++;
  }
  const markets = [];
  for (const doc of [...docs.values(), ...(own ? [own] : [])]) {
    // Line ids are one set across a market's lists and specials.
    const seen = new Set();
    for (const p of [...doc.lists, ...doc.stores]) { const k = p.lines ? 'lines' : 'special'; if (p[k]) p[k] = p[k].map((l) => ({ ...l, id: unique(l.id, seen) })); }
    if (!doc.lists.length && !doc.stores.length && !doc.loot.length) continue;
    const bad = lintMarket(doc, env);
    if (bad.length) left.push(`The goods of "${doc.name}" are not in the module. ${bad[0]}`); else markets.push(doc);
  }
  if (packages) left.push(`${many(packages, 'loot package')} ${packages === 1 ? 'goes' : 'go'} into the module's market, not onto the map: at a table started from the file, open ${packages === 1 ? 'it' : 'them'} again under Shops.`);
  if (shops.length && (state.shopAlias?.length || shops.some((x) => Array.isArray(x.shown) || x.shown === 'all'))) left.push('Stock and coins are saved as they are now: what was bought or taken at this table is not put back.');
  if (lost.soldOut) left.push(`${many(lost.soldOut, 'sold-out line')} of goods ${lost.soldOut === 1 ? 'is' : 'are'} not in the module.`);
  if (lost.lines) left.push(`${many(lost.lines, 'line')} of goods a module cannot hold (homebrew, or made by a spell) ${lost.lines === 1 ? 'is' : 'are'} not in the module.`);
  if (lost.stock) left.push(`How many there are of ${many(lost.stock, 'listed line')} of goods is not in the module.`);
  if (lost.changes) left.push('Some changes to listed goods are not in the module: the market has no room for another list.');
  if (lost.art) left.push('Pictures of goods and shops are not in the module.');
  if (lost.keeper) left.push('Who keeps a shop is not in the module.');
  if (lost.notes) left.push('Your notes on a shop are not in the module.');
  if (lost.elsewhere) left.push(`${many(lost.elsewhere, 'store')} in a shop area that is not on this map ${lost.elsewhere === 1 ? 'is' : 'are'} saved with no place.`);
  return { markets, shops: entries.filter((e) => markets.some((m) => m.id === e.market)) };
}

// What a module holds, in one line.
function holdsOf(data) {
  const cs = (data.encounters ?? []).flatMap((e) => e.creatures), seen = cs.filter((c) => !c.hidden).length;
  const packages = (data.markets ?? []).reduce((n, m) => n + m.loot.length, 0), stores = (data.shops ?? []).length;
  return `${['1 map', many(cs.length - seen, 'hidden creature'), seen ? `${many(seen, 'foe')} the players can see` : '', many((data.handouts ?? []).length, 'handout'),
    data.scenes ? '1 scene' : '', stores ? many(stores, 'store') : '', packages ? many(packages, 'loot package') : '', data.markets ? many(data.markets.length, 'market') : ''].filter(Boolean).join(', ')}.`;
}

function settingsOf(settings) {
  const out = {};
  for (const [k, v] of Object.entries(settings ?? {})) if (Object.hasOwn(SETTINGS, k) && SETTINGS[k].includes(v)) out[k] = v;
  const level = settings?.level;
  if (Number.isInteger(level) || isRec(level)) out.level = structuredClone(level);
  return out;
}

// `meta`: { title, by, blurb, readAloud, notes }. `opts.date`: the day it is made (year-month-day). `opts.without`: table asset
// ids whose pictures could not be read; what named them goes without. `opts.bring` false: the foes that are not hidden stay out.
export function moduleFromTable(state, meta = {}, opts = {}) {
  if (!state?.map || state.map.holding) throw new Error('There is no map in play to save. Load or paint a map first.');
  const left = [], without = new Set(opts.without ?? []), assets = new Map();
  // The module's id for a picture of the table, or undefined when there is none or it could not be read.
  const picture = (asset) => {
    if (typeof asset !== 'string' || without.has(asset)) return undefined;
    if (!assets.has(asset)) assets.set(asset, `a-${assets.size + 1}`);
    return assets.get(asset);
  };
  const title = oneLine(meta.title), by = oneLine(meta.by) || 'The DM', blurb = oneLine(meta.blurb);
  const mapId = moduleId(state.map.id === 'new-map' ? state.map.name : state.map.id, 'map');
  const map = mapOf(state.map, mapId, left);
  for (const level of map.levels) {
    if (!level.image) continue;
    const id = picture(level.image.asset);
    if (id) level.image = { ...level.image, asset: id }; else delete level.image;
  }

  const handouts = [];
  for (const h of state.handouts ?? []) {
    const asset = picture(h.asset), text = longText(h.text);
    if (!text && !asset) { left.push(`The handout "${oneLine(h.title)}" is only a picture that could not be read, so it is not in the module.`); continue; }
    handouts.push({ id: `handout-${handouts.length + 1}`, title: oneLine(h.title), ...(text ? { text } : {}), ...(asset ? { asset } : {}) });
  }

  const scenes = [], npcs = [];
  const sc = state.scene;
  if (sc) {
    const present = [];
    for (const p of sc.present ?? []) {
      const id = `npc-${npcs.length + 1}`, portrait = picture(p.portrait), roleplay = longText(p.notes);
      npcs.push({ id, name: oneLine(p.name), ...(portrait ? { portrait } : {}), ...(roleplay ? { roleplay } : {}), scenes: ['scene'] });
      present.push(id);
    }
    const image = picture(sc.image);
    scenes.push({ id: 'scene', title: oneLine(sc.title), ...(image ? { image } : {}), ...(present.length ? { present } : {}) });
  }

  const notes = [];
  const readAloud = longText(meta.readAloud), dm = longText(meta.notes);
  const first = map.starts?.[0], ground = first ? under(map, { q: first.q, r: first.r, z: first.z ?? 0 })?.level : null;
  if (readAloud || dm) {
    if (ground) notes.push({ id: 'opening', at: { map: mapId, level: ground.id, q: first.q, r: first.r }, title: 'Opening', ...(readAloud ? { readAloud } : {}), ...(dm ? { dm } : {}) });
    else left.push('The read-aloud and notes are not in the module: they are kept at the party\'s start, and this map has none.');
  }

  const foes = encountersOf(state, state.map, mapId, opts.bring !== false, left);
  const goods = goodsOf(state, mapId, left);
  const others = Object.values(state.entities ?? {}).filter((e) => e.side !== 'foe' && e.kind !== 'pc' && !e.dead && !e.bond && e.pos).length;
  if (others) left.push(`${many(others, 'creature')} that ${others === 1 ? 'is' : 'are'} not a foe ${others === 1 ? 'is' : 'are'} not in the module.`);
  if (Object.values(state.entities ?? {}).some((e) => e.kind === 'pc')) left.push('Your players\' characters are not in the module.');
  if (Object.keys(state.world?.nodes ?? {}).length) left.push('The atlas (places, pins and routes) is not in the module; only the map in play is saved.');
  else if (Object.keys(state.parked ?? {}).length) left.push('Only the map in play is saved; the other places of this game are not in the module.');
  if (state.packs?.length) left.push('Your homebrew packs are not in the module.');
  // A module keeps what it has not yet brought into the game: none of that is the game's, so none of it is written.
  if (Object.keys(state.campaign?.modules ?? {}).length) left.push('Only what is in the game now is saved. What an added module still holds back (handouts not given out, scenes not opened, encounters not placed, its notes on places) is not in the module.');
  const manifest = {
    format: ADVENTURE_FORMAT, v: ADVENTURE_V,
    module: { id: moduleId(title), title, version: 1, by, ...(blurb ? { blurb } : {}), kind: 'one-shot', content: 'private', licence: { name: 'all-rights-reserved', attribution: by }, made: opts.date ?? new Date().toISOString().slice(0, 10) },
    needs: { rules: 'srd-5.2.1', grid: state.map.grid === 'square' ? 'square' : 'hex' },
  };
  const settings = settingsOf(state.settings);
  const encounters = placeable({ manifest, mapId, map, settings }, foes, left);
  const data = {
    settings,
    start: { map: mapId, ...(Number.isInteger(state.clock) ? { clock: Math.min(Math.max(state.clock, 0), 1000000) } : {}), ...(sc?.open ? { scene: 'scene' } : {}) },
    maps: { [mapId]: map },
    ...(encounters.length ? { encounters } : {}),
    ...(goods.markets.length ? { markets: goods.markets } : {}),
    ...(goods.shops.length ? { shops: goods.shops } : {}),
    ...(npcs.length ? { npcs } : {}),
    ...(scenes.length ? { scenes } : {}),
    ...(handouts.length ? { handouts } : {}),
    ...(notes.length ? { notes } : {}),
  };
  // As JSON holds it: what is checked is what is written.
  return JSON.parse(JSON.stringify({ manifest, data, assets: [...assets].map(([asset, id]) => ({ asset, id })), left }));
}

async function subtleSha256(bytes) {
  if (!globalThis.crypto?.subtle) throw new Error('This page cannot make a module: open the game by https, or on this computer as localhost.');
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

// `opts.picture(asset)` gives a table picture's bytes (or throws); `opts.sha256`, `opts.date` as above.
export async function buildModule(state, meta, opts = {}) {
  const sha256 = opts.sha256 ?? subtleSha256;
  const fail = (...problems) => ({ ok: false, problems });
  if (!oneLine(meta?.title)) return fail('Give the module a name.');
  try {
    let made = moduleFromTable(state, meta, opts);
    const bytesOf = new Map(), without = [];
    for (const { asset } of made.assets) {
      try {
        const bytes = await opts.picture(asset);
        if (!pictureType(bytes)) throw new Error('not a picture');
        bytesOf.set(asset, bytes);
      } catch { without.push(asset); }
    }
    if (without.length) {
      made = moduleFromTable(state, meta, { ...opts, without });
      made.left.push(`${many(without.length, 'picture')} could not be read and ${without.length === 1 ? 'is' : 'are'} not in the module.`);
    }
    const { manifest, data, left } = made, pictures = {};
    manifest.pictures = {};
    for (const { asset, id } of made.assets) {
      const bytes = bytesOf.get(asset), mime = pictureType(bytes);
      manifest.pictures[id] = { file: `pictures/${id}.${EXTENSIONS[mime]}`, mime, bytes: bytes.length, sha256: await sha256(bytes) };
      pictures[id] = bytes;
    }
    const raw = new TextEncoder().encode(`${JSON.stringify(data, null, 2)}\n`);           // the bytes writeModuleZip writes
    manifest.data = { file: 'adventure.json', bytes: raw.length, sha256: await sha256(raw) };

    const unpacked = { manifest, data }, lint = lintAdventure(unpacked, { found: Object.keys(pictures) });
    if (!lint.ok) return fail(...refusal(lint));
    // And begun once, in a game thrown away: a creature standing where the party starts is found here, not at the next table.
    try { startAdventure(unpacked, 1, { hash: await sha256(raw) }); } catch (err) { return fail(`The module could not be begun: ${err.message}`); }

    const { writeModuleZip } = await import('./modulezip.js');
    const bytes = await writeModuleZip({ manifest, data, pictures });
    return { ok: true, bytes, filename: `${manifest.module.id}.hextable-adventure.zip`, manifest, data, left, holds: holdsOf(data) };
  } catch (err) {
    return fail(err.message);
  }
}

// ---------- what the form is filled with ----------
const FIELDS = ['title', 'by', 'blurb', 'readAloud', 'notes'];
// The modules a game holds: what a kept form must still match, so that a new game from another module is not given its words.
const modulesOf = (state) => Object.values(state?.campaign?.modules ?? {}).map((m) => m.id).sort().join(',');
// A module a DM could have written for themselves, as Save as module writes one. Another author's published words are not copied in.
const ownModule = (m) => m?.content === 'private' && m?.licence?.name === 'all-rights-reserved';
export const playedModule = (state) => String(state?.map?.from ?? '').split('/')[0] || state?.campaign?.current || null;

// `copy`: the DM's copy of the module in play ({ manifest, data }), if there is one. `kept`: what was kept at the last save of this
// table on this device. -> { values, from: the sentence saying where they came from } or null.
export function formFrom(state, copy, kept) {
  if (kept && kept.modules === modulesOf(state)) {
    const values = Object.fromEntries(FIELDS.map((k) => [k, typeof kept[k] === 'string' ? kept[k] : '']));
    return { values, from: `Filled in from your last save of this table on this device${/^\d{4}-\d\d-\d\d$/.test(kept.date) ? `, ${kept.date}` : ''}.` };
  }
  const mod = copy?.manifest?.module, rec = state?.campaign?.modules?.[playedModule(state)];
  if (!ownModule(mod) || !rec) return null;
  const note = itemOf(copy, rec, 'notes', 'opening');
  const values = { title: mod.title ?? '', by: mod.by === 'The DM' ? '' : mod.by ?? '', blurb: mod.blurb ?? '', readAloud: note?.readAloud ?? '', notes: note?.dm ?? '' };
  return { values, from: `Filled in from the module this table started from, ${mod.title} (edition ${mod.version}).` };
}

// The private notes field starts from the DM's own notes ("My notes", state.notebook) when it would otherwise be blank: each note's
// title and words, cut at what the field holds. -> { text, cut } or null where there are none.
export function notesFromNotebook(state, max = 2000) {
  const all = longText((state?.notebook ?? []).map((n) => [n.title, n.text].filter(Boolean).join('\n')).join('\n\n'));
  return all ? { text: all.slice(0, max), cut: all.length > max } : null;
}

// ---------- the page ----------
// A table picture's bytes. The page's rules (connect-src) let no script fetch a blob: address, so the picture is drawn and saved
// again in its own kind (WebP when that would be over a module's 5 MB for a picture).
function pictureReader(assets) {
  let kinds = null;
  const kindOf = async (id) => {
    kinds ??= new Map([...(await assets.list()).assets, ...(await assets.list({ room: 'module' })).assets].map((r) => [r.id, r.mime]));
    return kinds.get(id) ?? 'image/png';
  };
  return async (id) => {
    const img = new Image();
    img.src = await assets.url(id);
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    const save = (mime) => new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('not saved'))), mime, 0.92));
    let blob = await save(await kindOf(id));
    if (blob.size > 5 * 1024 * 1024) blob = await save('image/webp');
    return new Uint8Array(await blob.arrayBuffer());
  };
}

function download(bytes, filename) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' })), a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const FIELD = 'display:grid;gap:4px;margin:0 0 8px';
const INPUT = 'box-sizing:border-box;width:100%;min-height:44px;padding:8px;font:inherit;color:inherit;background:var(--panel-2);border:1px solid var(--line);border-radius:var(--radius)';
const FORM = `
  <form style="box-sizing:border-box;width:100%;max-width:460px;max-height:100%;overflow-y:auto;padding:14px;background:var(--panel);border:1px solid var(--line);border-radius:var(--radius)">
    <h2 id="savemod-title" style="margin:0 0 8px">Save as module</h2>
    <p class="note">This table as it is now, as a file you can add to another game.</p>
    <label id="savemod-bringrow" style="display:flex;gap:10px;align-items:center;min-height:44px" hidden><input type="checkbox" name="bring" checked style="width:22px;height:22px;flex:none"> <span></span></label>
    <div id="savemod-will" class="note"></div>
    <p id="savemod-from" class="note" hidden></p>
    <label style="${FIELD}">Name <input name="title" maxlength="80" required autocomplete="off" style="${INPUT}"></label>
    <label style="${FIELD}">Written by <input name="by" maxlength="60" autocomplete="off" style="${INPUT}"></label>
    <label style="${FIELD}">What it is about <input name="blurb" maxlength="500" autocomplete="off" style="${INPUT}"></label>
    <label style="${FIELD}">To read aloud at the start <textarea name="readAloud" maxlength="2000" rows="3" style="${INPUT}"></textarea></label>
    <p id="savemod-notesfrom" class="note" hidden></p>
    <label style="${FIELD}">Your notes (only the DM sees them) <textarea name="notes" maxlength="2000" rows="3" style="${INPUT}"></textarea></label>
    <div id="savemod-said" role="status"></div>
    <div class="row"><button type="button" id="savemod-close" class="quiet" style="min-height:44px">Cancel</button><button type="submit" id="savemod-go" class="go" style="min-height:44px">Save the file</button></div>
  </form>`;

const KEPT = 'hextable.savemodule:';                 // + `table:<code>` or `solo:<save key>`; transport.js drops it when its table is left for good or its solo game is erased or replaced
const readKept = (seat) => { try { const k = JSON.parse(localStorage.getItem(KEPT + seat)); return isRec(k) ? k : null; } catch { return null; } };
const keepForm = (seat, state, meta) => {
  try { localStorage.setItem(KEPT + seat, JSON.stringify({ ...pick(meta, FIELDS), modules: modulesOf(state), date: new Date().toISOString().slice(0, 10) })); } catch { /* storage off: the form opens blank next time */ }
};

// ctx: { state(), isDM(), assets, back() }. Only a DM's screen opens it, and only a DM's state is read.
export async function openSaveModule(ctx) {
  if (!ctx.isDM() || !ctx.state()) return;
  const [{ currentTable, currentSolo }, { moduleCopy }] = await Promise.all([import('./transport.js'), import('./adventurepanel.js')]);
  if (!ctx.isDM() || !ctx.state()) return;
  // Which table this is: the form kept is this table's alone.
  const code = currentTable()?.you?.code, save = currentSolo()?.saveKey;
  const seat = code ? `table:${code}` : currentTable() || !save ? null : `solo:${save}`;
  document.getElementById('savemod')?.remove();
  const box = document.createElement('div');
  box.id = 'savemod';
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'savemod-title');
  box.style.cssText = 'position:fixed;inset:0;z-index:41;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;background:#0009';
  box.innerHTML = FORM;
  document.body.append(box);
  const form = box.querySelector('form'), said = box.querySelector('#savemod-said'), go = box.querySelector('#savemod-go'), close = box.querySelector('#savemod-close');
  const will = box.querySelector('#savemod-will'), bringRow = box.querySelector('#savemod-bringrow');
  const shut = () => { box.remove(); ctx.back?.(); };
  close.onclick = shut;
  box.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Escape') shut(); });
  const el = (tag, text) => { const e = document.createElement(tag); e.textContent = text; return e; };
  const say = (lines) => {
    said.replaceChildren(...lines.map((line) => { const p = el('p', line); p.className = 'note'; return p; }));
    said.scrollIntoView({ block: 'nearest' });
  };

  const before = formFrom(ctx.state(), moduleCopy(playedModule(ctx.state())), seat ? readKept(seat) : null);
  if (before) {
    for (const k of FIELDS) form.elements[k].value = before.values[k];
    const from = box.querySelector('#savemod-from');
    from.textContent = before.from;
    from.hidden = false;
  }
  const mine = form.elements.notes.value.trim() ? null : notesFromNotebook(ctx.state());
  if (mine) {
    form.elements.notes.value = mine.text;
    const line = box.querySelector('#savemod-notesfrom');
    line.textContent = mine.cut ? 'Your notes below start from My notes, cut off where the field is full. Anyone you give the file to can read them.' : 'Your notes below start from My notes. Anyone you give the file to can read them.';
    line.hidden = false;
  }
  const meta = () => Object.fromEntries(FIELDS.map((k) => [k, form.elements[k].value]));
  // What goes in and what stays out, of this table as it stands: said before anything is saved. Pictures are only read at the save.
  const preview = () => {
    will.hidden = false;
    try {
      const all = moduleFromTable(ctx.state(), meta());
      const seen = (all.data.encounters ?? []).flatMap((e) => e.creatures).filter((c) => !c.hidden).length;
      bringRow.hidden = !seen;
      bringRow.querySelector('span').textContent = `Bring the ${many(seen, 'foe')} the players can see`;
      const { data, left } = form.elements.bring.checked ? all : moduleFromTable(ctx.state(), meta(), { bring: false });
      const parts = [el('p', `Goes in: ${holdsOf(data)}`)];
      if (left.length) {
        const list = document.createElement('ul');
        list.style.cssText = 'margin:4px 0 8px;padding-left:18px';
        list.append(...left.map((line) => el('li', line)));
        parts.push(el('p', 'Stays out, or changes:'), list);
      }
      will.replaceChildren(...parts);
    } catch (err) { will.replaceChildren(el('p', err.message)); }
  };
  preview();
  // Only the tick changes what is said here. Redrawing when a field is left would move the button under the tap that left it.
  form.elements.bring.onchange = () => { said.replaceChildren(); preview(); };

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (go.disabled || !ctx.isDM()) return;
    go.disabled = true;
    say(['Making the file…']);
    const written = meta(), state = ctx.state();
    const made = await buildModule(state, written, { picture: pictureReader(ctx.assets), bring: form.elements.bring.checked });
    go.disabled = false;
    if (!box.isConnected) return;                  // closed while it was being made: nothing is saved
    if (!made.ok) return say(['Not saved.', ...made.problems]);
    download(made.bytes, made.filename);
    if (seat) keepForm(seat, state, written);
    close.textContent = 'Close';
    will.hidden = true;                            // what follows says the same, of the file itself
    say([`Saved as ${made.filename}: ${made.holds}`, ...made.left]);
  };
  form.elements.title.focus({ preventScroll: true });
}
