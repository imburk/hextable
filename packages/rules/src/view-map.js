// The map as players are sent it: the hexes, walls and objects of revealed regions, and what the party remembers under the los and
// light rules. Part of view.js; it imports only view-seen.js among the view modules.
import { gridOf, col, parse } from './grid.js';
import { memoryOf, nameSent, partyView, rememberedAs, sightRule, tileSent } from './vision.js';
import { lightAt, lightSources } from './sight.js';
import { barriers, clipWall, objectDef, objectHexes, objectSegment, reachOf, SQUARE_CLIP, WALL_KINDS } from './walls.js';
import { isPile, openContents, pileOpen } from './engine.js';
import { pick } from './view-seen.js';

export { shownMap, shellOf };
// ---------- the map ----------
// Players are sent the hexes of revealed regions and of no region, the stretches of wall beside
// those hexes, the objects that touch them, and the regions already revealed. Nothing else: an
// unrevealed room is simply absent. Built once and kept until the map or what is revealed changes.
const stateDef = (o, st) => objectDef(o)?.states[st];

const mapCache = new WeakMap();

// ---------- the shell of a building (#2034) ----------
// A building is a run of hex columns that have a roof over a floor: a surface more than ROOF_CLEAR above another of the same column (client floors.js `buildings` reads the
// same thing off the map a viewer is sent). A player is sent no tile of a region that is not revealed, so a keep whose rooms are unexplored would reach them as walls beside
// what they were sent, and the seat could not draw it closed. The shell is what anyone standing outside sees of it, and nothing of what is inside:
//   tiles  one record for each column of the footprint: { k, base, top, b }, `top` the height of its highest surface (the roof) and `base` of its lowest, `b` the building.
//   walls  the outer walls: pieces of a wall (or of a door that is not sent as an object, never another kind of object) with the footprint on one side only and none of it on the other,
//          { a, b: ends in feet, z0, z1: from the floor it stands on to the roof (a wall of a floor above another's on the same stretch is that wall), kind: wall | window | curtain, bld }.
// Nothing else. Not the tile's type, its region or its name, no wall inside the footprint, no object, no creature, no level, and a door in an outer wall is a piece
// of wall (its state is not told) until it is sent as an object, as a door is once a tile beside it is sent. It is built from the shape of the map alone, so what is in the
// building (its rooms' names, what stands in them) does not change a byte of it, and neither does a level of the map the party has no tile of that lies under the ground it knows (a cellar, a pit), or between the roof and the floor
// (an attic): only surfaces at or above the ground of the nearest tiles that are sent count, and a wall stands to the roof, not to the next floor; it is sent for a building once a tile in it, or beside it, is sent. A wall that does not
// run along the footprint's edge (through the middle of a hex) is not an outer wall by this test and is left out. view-fields.js `SHELL_FIELDS` says it field by field.
export const ROOF_CLEAR = 5;
const WALL_FEET = 10, STEP = 2.5, SIDE = 1.5;
const r2 = (v) => Math.round(v * 100) / 100;
function shellOf(map, G, sentLevels, objectIds) {
  // What the party has been sent is the only ground the shell may stand on: a level of the map nobody has a tile of (a cellar, a vault, an attic's floor under the roof) is not a surface of a
  // building until it is sent, and one below the ground the party knows is no lower than that ground (a cellar, or a pit, adds nothing, and a column with one is the column without it). The ground of a column is the lowest surface sent of the nearest columns
  // that have one (`groundNear`: looking outward ring by ring, never at the column itself), so it depends on what was sent and on the grid alone.
  const sent = new Set(), sentLo = new Map();
  for (const l of sentLevels) for (const k in l.tiles) { const z = l.z + (l.tiles[k].h ?? 0); sent.add(k); sentLo.set(k, Math.min(sentLo.get(k) ?? z, z)); }
  if (!sent.size) return null;
  const globalLo = Math.min(...sentLo.values()), near = new Map();
  const groundNear = (k) => {
    if (near.has(k)) return near.get(k);
    let seen = new Set([k]), ring = [k], z = globalLo;
    for (let i = 0; i < 40 && ring.length; i++) {
      const next = [];
      for (const c of ring) for (const n of G.neighbors(parse(c))) { const nk = col(n); if (!seen.has(nk)) { seen.add(nk); next.push(nk); } }
      const hit = next.filter((c) => sentLo.has(c));
      if (hit.length) { z = Math.min(...hit.map((c) => sentLo.get(c))); break; }
      ring = next;
    }
    near.set(k, z);
    return z;
  };
  // The column's own ground, and the span of its surfaces, none lower than that ground.
  const floorOf = new Map(), span = new Map(), raw = new Set();
  for (const l of map.levels) for (const k in l.tiles) { const z = l.z + (l.tiles[k].h ?? 0), r = span.get(k); if (!r) span.set(k, { lo: z, hi: z }); else { r.lo = Math.min(r.lo, z); r.hi = Math.max(r.hi, z); } }
  for (const [k, r] of span) if (r.hi - r.lo > ROOF_CLEAR) raw.add(k);      // only a column that might be roofed needs its ground looked up
  for (const k of raw) {
    const floor = groundNear(k);
    let lo = Infinity, hi = -Infinity;
    for (const l of map.levels) { const t = l.tiles[k]; if (!t) continue; const z = Math.max(floor, l.z + (t.h ?? 0)); lo = Math.min(lo, z); hi = Math.max(hi, z); }      // a surface under the ground is at the ground: how deep is not told
    floorOf.set(k, floor);
    span.set(k, { lo, hi });
  }
  const roofed = new Set([...raw].filter((k) => span.get(k).hi - span.get(k).lo > ROOF_CLEAR));
  if (!roofed.size) return null;
  const of = new Map(), tiles = [];
  let count = 0;
  for (const k of [...roofed].sort()) {
    if (of.has(k)) continue;
    const members = [k], todo = [k];
    of.set(k, -1);
    while (todo.length) for (const n of G.neighbors(parse(todo.pop()))) { const nk = col(n); if (roofed.has(nk) && !of.has(nk)) { of.set(nk, -1); members.push(nk); todo.push(nk); } }
    // Told of: a tile of it, or beside it, is sent; and a column of it nothing is sent of, else all of it is seen and a floor above it that is not sent is no building the party can be outside of (a balcony over open ground).
    if (members.every((m) => sent.has(m))) { for (const m of members) of.set(m, null); continue; }
    if (!members.some((m) => sent.has(m) || G.neighbors(parse(m)).some((n) => sent.has(col(n))))) { for (const m of members) of.set(m, null); continue; }
    const id = count++;
    for (const m of members) { of.set(m, id); tiles.push({ k: m, base: span.get(m).lo, top: span.get(m).hi, b: id }); }
  }
  if (!count) return null;
  tiles.sort((p, q) => (p.k < q.k ? -1 : p.k > q.k ? 1 : 0));
  const inB = (x, y) => of.get(col(G.cell(x, y))) ?? null;
  const pieces = [];
  const consider = (level, a, b, kind) => {
    const lv = map.levels.find((l) => l.id === level), dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    if (!lv || !len) return;
    const n = Math.max(1, Math.ceil(len / STEP)), nx = -dy / len, ny = dx / len;
    let run = null;
    const close = () => { if (run) pieces.push(run); run = null; };
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, mx = a[0] + dx * t, my = a[1] + dy * t, b1 = inB(mx + nx * SIDE, my + ny * SIDE), b2 = inB(mx - nx * SIDE, my - ny * SIDE);
      let hit = null;
      if (b1 !== b2 && (b1 !== null || b2 !== null)) {
        const bld = b1 ?? b2, at = G.cell(mx + (b1 !== null ? nx : -nx) * SIDE, my + (b1 !== null ? ny : -ny) * SIDE), tile = lv.tiles[col(at)];
        const gz = tile ? floorOf.get(col(at)) : 0;
        if (tile && lv.z >= gz - 0.01) {      // a wall of a level under the ground the party knows (a cellar's) is not the building's; a pit in the ground is no lower than the ground
          const z0 = Math.max(gz, lv.z + (tile.h ?? 0));
          const roof = span.get(col(at)).hi;      // to the roof of the column, not to the next floor: how many floors a building has, and where, is inside it
          hit = { bld, z0, z1: roof > z0 ? roof : z0 + WALL_FEET };
        }
      }
      if (hit && run && run.bld === hit.bld && run.z0 === hit.z0 && run.z1 === hit.z1 && run.kind === kind) run.b = [r2(a[0] + dx * ((i + 1) / n)), r2(a[1] + dy * ((i + 1) / n))];
      else { close(); if (hit) run = { a: [r2(a[0] + dx * (i / n)), r2(a[1] + dy * (i / n))], b: [r2(a[0] + dx * ((i + 1) / n)), r2(a[1] + dy * ((i + 1) / n))], z0: hit.z0, z1: hit.z1, kind, bld: hit.bld }; }
    }
    close();
  };
  for (const w of map.walls) if (WALL_KINDS[w.kind] && w.kind !== 'rail') consider(w.level, w.a, w.b, w.kind);
  // A door not sent as an object is a piece of wall, as the doorway of a keep seen from outside (its state is not told). Nothing else is: a lever or a chest on an edge is no part of the outside.
  for (const o of map.objects) { const seg = !objectIds.has(o.id) && objectDef(o)?.kind === 'door' && objectSegment(o, G); if (seg) consider(o.level, seg[0], seg[1], 'wall'); }
  // A piece that stands inside another of the same stretch (the wall of the floor above, on that of the one below) is the same wall.
  const same = (p, q) => p.bld === q.bld && p.kind === q.kind && p.a[0] === q.a[0] && p.a[1] === q.a[1] && p.b[0] === q.b[0] && p.b[1] === q.b[1];
  const ordered = pieces.map((w) => (w.a[0] > w.b[0] || (w.a[0] === w.b[0] && w.a[1] > w.b[1]) ? { ...w, a: w.b, b: w.a } : w));
  const walls = ordered.filter((p, i) => !ordered.some((q, j) => j !== i && same(p, q) && q.z0 <= p.z0 && q.z1 >= p.z1 && (q.z0 < p.z0 || q.z1 > p.z1 || j < i)))
    .sort((p, q) => p.a[0] - q.a[0] || p.a[1] - q.a[1] || p.b[0] - q.b[0] || p.b[1] - q.b[1] || p.z0 - q.z0 || (p.kind < q.kind ? -1 : p.kind > q.kind ? 1 : 0));
  return { tiles, walls };
}

// Under the los and light rules (vision.js) a thing is sent as it is while the party sees it, and
// as it was when last seen otherwise; one never seen is not sent (a door: once a tile beside it is).
// Tiles under the light rule are only those the party has made out (map.seen). `live` is the things
// in view now, for events; `sight` is what the party sees now, for the renderer.
// The colour of an outline as a player is sent it (#1285): the caster's own only when every effect that holds the outline was cast by one of the party (the colour is the caster's `look.color`, which would tell
// a hidden caster apart); any other caster's is the default blue. The DM keeps the real colour on the record.
const outlineColour = (state, o) => (o.outlined.fx ?? []).every((id) => { const fx = (state.effects ?? []).find((x) => x.id === id); return fx && state.entities[fx.source]?.side === 'party'; }) ? o.outlined.colour : 'blue';

function shownMap(state) {
  const map = state.map, rule = sightRule(state), pv = partyView(state), mem = rule === 'rooms' ? null : memoryOf(map);
  const sig = `${rule}|${pv.n}|${barriers(map).sig}|${map.regions.map((r) => `${r.id}:${r.revealed ? 1 : 0}:${r.hexes.length}`).join()}|${map.levels.map((l) => `${Object.keys(l.tiles).length}:${l.name}:${l.z}:${l.image ? JSON.stringify(l.image) : ''}`).join()}` +
    (mem ? `|${[...mem.tiles.values()].reduce((a, x) => a + x.size, 0)}|${JSON.stringify(mem.objects)}|${JSON.stringify(mem.at)}` : '') +
    `|${map.objects.filter(isPile).map((o) => `${o.id}:${JSON.stringify(o.contents ?? null)}`).join()}` +      // what lies on a pile (E17)
    `|${map.objects.filter((o) => o.outlined).map((o) => `${o.id}:${outlineColour(state, o)}`).join()}`;      // an outline (Faerie Fire) comes and goes without the party's sight changing
  const had = mapCache.get(map);
  if (had?.sig === sig) return had;
  const stateOf = (o) => (rule === 'rooms' || pv.objects.has(o.id) ? o.state : mem.objects[o.id]);       // undefined: not known
  const shownAs = (o) => (rule === 'rooms' || pv.objects.has(o.id) ? o : rememberedAs(map, o));                // where it is sent: as it is in view, else where it was last seen (#1291)
  const G = gridOf(map), cols = new Set(), levels = [], centres = new Map();
  for (const l of map.levels) {
    const tiles = {}, cs = [];
    for (const k in l.tiles) { const h = parse(k); if (tileSent(state, l.id, h, rule)) { { const { dry, ...shown } = l.tiles[k]; tiles[k] = shown; } cols.add(k); cs.push(G.center(h)); } }
    // A level with nothing shown is not mentioned, and neither is its background picture.
    if (cs.length) { levels.push({ id: l.id, name: l.name, z: l.z, tiles, ...(l.image && { image: { asset: l.image.asset, feet: [...l.image.feet], origin: [...l.image.origin] } }) }); centres.set(l.id, cs); }
  }
  const has = (levelId, h) => !!levels.find((l) => l.id === levelId)?.tiles[col(h)];
  const hiddenNow = (o) => { const st = stateOf(o) ?? o.state; return !!stateDef(o, st)?.hidden && ['move', 'sight'].every((w) => stateDef(o, st).blocks.includes(w)); };
  const doc = {
    format: map.format, id: map.id, name: map.name, grid: map.grid, cellFeet: map.cellFeet, levels,
    // An undiscovered door is sent as the wall it passes for. Walls are sorted and renumbered so
    // that nothing about a wall's name or place in the list says which one is not a wall.
    walls: [...map.walls, ...map.objects.filter((o) => objectSegment(o, G) && hiddenNow(o))
      .map((o) => ({ id: o.id, level: o.level, kind: 'wall', a: objectSegment(o, G)[0], b: objectSegment(o, G)[1] }))]
      .flatMap((w) => (centres.has(w.level) ? clipWall(w, centres.get(w.level), reachOf(G), G.kind === 'square' ? SQUARE_CLIP : 0) : []))
      // Every piece runs from its lower end to its higher one (x, then y), so its direction says
      // nothing of how it was drawn: a secret door's piece is the grid's, a wall's its drawer's
      // (review of #262, M2).
      .map((w) => (w.a[0] > w.b[0] || (w.a[0] === w.b[0] && w.a[1] > w.b[1]) ? { ...w, a: w.b, b: w.a } : w))
      .sort((p, q) => p.a[0] - q.a[0] || p.a[1] - q.a[1] || p.b[0] - q.b[0] || p.b[1] - q.b[1] || (p.kind < q.kind ? -1 : p.kind > q.kind ? 1 : 0))
      .map((w, i) => ({ ...w, id: `w${i}` })),
    // Objects in a hidden state are not sent at all. Of the rest, only the fields named here (an
    // allow list, so a field added later is not sent until someone decides it may be): never a DC,
    // never what an object is wired to, and where a ladder or stairs lead only once that place is.
    // A pile with nothing on it but what was dropped by a creature the party does not know of is not sent (E17,
    // review of #291): it would show where that creature is and what it carried.
    objects: map.objects.filter((o) => { const st = stateOf(o); return st !== undefined && !stateDef(o, st)?.hidden && objectHexes(shownAs(o), G).some((h) => has(o.level, h)) && pileOpen(o); })
      .map((o) => {
        const out = { id: o.id, def: o.def, level: o.level, at: structuredClone(shownAs(o).at), state: stateOf(o) };
        // The name it was given only once every cell it touches is shown (#1749, vision.js `nameSent`): a door between the room they stand in and one not revealed is sent, and told by its kind's name.
        for (const k of ['edge', 'seg', 'name', 'key']) if (o[k] !== undefined && (k !== 'name' || nameSent(map, o))) out[k] = structuredClone(o[k]);
        if (o.to && levels.some((l) => l.tiles[col(o.to)] && (o.to.z === undefined || l.z === o.to.z))) out.to = structuredClone(o.to);
        // An outline (Faerie Fire) is light everyone can see, so its colour is sent, only while the party is sent this object in view now (a remembered one may have lost it unseen), never `dim` or the spell (#1285).
        if (o.outlined && (rule === 'rooms' || pv.objects.has(o.id))) out.outlined = { colour: outlineColour(state, o) };
        // What lies on a pile (E17), only while it is in view: what each thing is, never its charges, and never
        // what was dropped unseen. A pile remembered (under los and light) is sent without it, since what is
        // there may have changed unseen.
        if (isPile(o) && (rule === 'rooms' || pv.objects.has(o.id))) out.contents = openContents(o).map((x) => pick(x, ['id', 'name', 'item', 'base', 'type', 'spell']));
        return out;
      }),
    regions: map.regions.filter((r) => r.revealed).map((r) => ({ id: r.id, name: r.name, level: r.level, hexes: rule === 'light' ? r.hexes.filter((k) => has(r.level, parse(k))) : [...r.hexes], revealed: true })),
    starts: [],
  };
  // The outside of a building the party can be outside of (#2034): its roof and its outer walls, none of what is in it.
  const shell = shellOf(map, G, levels, new Set(doc.objects.map((o) => o.id)));
  if (shell) doc.shell = shell;
  // What the party sees now: under los the tiles in someone's line of sight, under light those made
  // out, with the light of each that is not bright. Only tiles that are sent.
  let sight;
  if (rule !== 'rooms') {
    const now = {}, light = {}, sources = rule === 'light' ? lightSources(state, { party: true }) : null;
    for (const t of pv.seen.values()) {
      if (!has(t.level, t)) continue;
      (now[t.level] ??= []).push(col(t));
      if (sources) { const l = lightAt(state, t, sources); if (l !== 'bright') (light[t.level] ??= {})[col(t)] = l; }
    }
    for (const l of Object.values(now)) l.sort();
    sight = { rule, now, ...(sources ? { light } : {}) };
  }
  const nowCols = new Set(rule === 'rooms' ? [] : [...pv.seen.values()].filter((t) => has(t.level, t)).map((t) => col(t)));
  // The same cells keyed by level (#1302): `has` of a cell on its own level, which a column alone cannot say where levels stack.
  const nowAt = new Map();
  if (rule !== 'rooms') for (const t of pv.seen.values()) if (has(t.level, t)) { if (!nowAt.has(t.level)) nowAt.set(t.level, new Set()); nowAt.get(t.level).add(col(t)); }
  const out = { sig, doc, cols, live: rule === 'rooms' ? null : pv.objects, sight, nowCols, nowAt };
  mapCache.set(map, out);
  return out;
}
