// The map as players are sent it: the hexes, walls and objects of revealed regions, and what the party remembers under the los and
// light rules. Part of view.js; it imports only view-seen.js among the view modules.
import { gridOf, col, parse } from './grid.js';
import { memoryOf, nameSent, partyView, rememberedAs, sightRule, tileSent } from './vision.js';
import { lightAt, lightSources } from './sight.js';
import { barriers, clipWall, objectDef, objectHexes, objectSegment, reachOf, SQUARE_CLIP } from './walls.js';
import { isPile, openContents, pileOpen } from './engine.js';
import { pick } from './view-seen.js';

export { shownMap };
// ---------- the map ----------
// Players are sent the hexes of revealed regions and of no region, the stretches of wall beside
// those hexes, the objects that touch them, and the regions already revealed. Nothing else: an
// unrevealed room is simply absent. Built once and kept until the map or what is revealed changes.
const stateDef = (o, st) => objectDef(o)?.states[st];

const mapCache = new WeakMap();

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
