// The shops and shop areas shown to a viewer (docs/specs/shops.md, Decision 3). Part of view.js; it imports view-seen.js and view-map.js
// among the view modules.
import { inArea } from './space.js';
import { shownTo } from './handouts.js';
import { playerShop } from './shopids.js';
import { lineName, marketEnv, marketOfShop, ownerOf } from './engine.js';
import { buysOf, kindOf, listPrice, offersTo } from './market.js';
import { classify, isDM } from './view-seen.js';
import { shownMap } from './view-map.js';

// ---------- shops ----------
// The shops shown to this viewer (docs/specs/shops.md, Decision 3), shaped from an allow list: for each, its id, kind, name, blurb and art;
// the lines on its shelf (lines of its lists not taken off, its own lines not hidden) with the price after markup and overrides and how
// many are left of a limited one; a loot package's coins; what a store pays when the party sells; the standing offers and the purchases
// being paid together that concern the party; the cells of its shop area that this player is sent (`viewShopArea`) and which of the party
// stand in it now; what a store would pay for what the viewer's own characters carry (`offers`, from shown goods only); and which of those characters
// must still wait before haggling again over a shown line, with the minute the wait ends (`mustWait`, left out when there is none; never the shop's own `waits`). Never a shop not shown to them, a hidden line (its id, name, price or how many there are), `haggle`, `notes`, `from`,
// another's wait or one over a line not shown, `keeper`, `at`, a quote's steps or roleplaying bonus, or anything of `state.markets`. The DM is sent the state itself.
// A part of `view()`, and of the view the table server builds for each player itself (packages/server/src/tables.js, stateFor).
export function viewShops(state, viewer) {
  if (isDM(viewer)) return structuredClone(Array.isArray(state.shops) ? state.shops : []);
  const env = marketEnv(), open = (id) => typeof id === 'string' && classify(state, id) === 'open', out = [];
  for (const shop of Array.isArray(state.shops) ? state.shops : []) {
    const alias = playerShop(state, shop.id);       // the id a player is given (shopids.js), never the shop's own; a shop with none was shown to nobody
    if (!shownTo(shop, viewer?.userId) || alias === null) continue;
    const market = marketOfShop(state, shop), store = shop.kind === 'store', ids = new Set(), lines = [];
    const all = [...(shop.lines ?? []), ...(shop.lists ?? []).flatMap((lid) => (market?.lists ?? []).find((x) => x?.id === lid)?.lines ?? [])];
    for (const l of all) {
      if (!l || ids.has(l.id) || l.hidden === true || shop.overrides?.[l.id]?.gone) continue;
      ids.add(l.id);
      const price = store ? listPrice(l, shop, market, env) : null;
      if (store && price === null) continue;
      const left = shop.overrides?.[l.id]?.qty !== undefined ? shop.overrides[l.id].qty : l.qty;
      if (!store && left !== undefined && left <= 0) continue;                    // a loot line with none left is gone (Decision 7)
      lines.push({ id: l.id, name: lineName(l), ...(l.item !== undefined ? { item: l.item } : {}), ...(l.base !== undefined ? { base: l.base } : {}), ...(l.spell !== undefined ? { spell: l.spell } : {}),
        kind: kindOf(l, env), ...(l.art !== undefined ? { art: l.art } : {}), ...(l.note !== undefined ? { note: l.note } : {}), ...(price !== null ? { price } : {}), ...(left !== undefined ? { qty: left } : {}) });
    }
    const rec = { id: alias, kind: shop.kind, name: shop.name, ...(shop.blurb !== undefined ? { blurb: shop.blurb } : {}), ...(shop.art !== undefined ? { art: shop.art } : {}), lines };
    if (!store) { rec.coins = { ...(shop.coins ?? {}) }; out.push(rec); continue; }
    rec.buys = buysOf(shop.buys);
    // What the store would pay for what each of the viewer's own characters carries: the markup is not sent, so a player cannot work it out.
    const mine = Object.values(state.entities).filter((e) => e.side === 'party' && !e.object && !e.dead && viewer?.userId && ownerOf(state, e) === viewer.userId);
    rec.offers = Object.fromEntries(mine.map((e) => [e.id, offersTo(e, shop, market, env)]));
    // The wait after a failed haggle (Decision 6): looked up by the viewer's own characters and the shown lines, never read through `shop.waits`.
    const waits = mine.flatMap((e) => lines.map((l) => ({ for: e.id, line: l.id, until: shop.waits?.[`${e.id}:${l.id}`] }))).filter((w) => w.until > state.clock);
    if (waits.length) rec.mustWait = waits;
    rec.quotes = (shop.quotes ?? []).filter((q) => open(q.for) && (q.line === undefined || ids.has(q.line)))
      .map((q) => ({ id: q.id, ...(q.line !== undefined ? { line: q.line } : {}), ...(q.item !== undefined ? { item: q.item } : {}), for: q.for, price: q.price, ...(q.sell ? { sell: true } : {}) }));
    rec.joint = (shop.joint ?? []).filter((j) => open(j.buyer) && ids.has(j.line)).map((j) => ({ id: j.id, line: j.line, name: lineName(lines.find((l) => l.id === j.line)),
      qty: j.qty, price: j.price, buyer: j.buyer, pledges: Object.fromEntries(Object.entries(j.pledges ?? {}).filter(([k]) => open(k))) }));
    const area = viewShopArea(state, shop, viewer);
    if (area) {
      rec.area = area;
      const a = (state.map.areas ?? []).find((x) => x?.id === shop.at.area);
      if (!state.scene?.open) rec.here = Object.values(state.entities).filter((e) => e.side === 'party' && !e.dead && open(e.id) && inArea(state.map, a, e)).map((e) => e.id);
    }
    out.push(rec);
  }
  return out;
}

// ---------- shop areas ----------
// What a player is sent of a store's shop area (docs/specs/shops.md, Decision 3 and Decision 4; review point 9):
// nothing unless the shop is a store shown to this viewer and points at an area on the map in play, and then only
// `{ level, hexes }`, the area's cells that lie in tiles this player is sent; none of them sent, nothing. Never the
// area's id or name (the outline carries the store's). The map document sent to players never carries `areas`
// (shownMap builds it from an allow list), so this is the only way an area reaches a player; P3's `viewShops` puts
// its answer in the shop's `area`. Until shops exist (P3) nothing calls it and players are sent no areas at all.
export function viewShopArea(state, shop, viewer) {
  if (!shop || shop.kind !== 'store' || !shownTo(shop, viewer?.userId)) return undefined;
  const id = shop.at?.area, area = typeof id === 'string' ? (state.map?.areas ?? []).find((a) => a?.id === id) : undefined;
  if (!area || state.map.holding) return undefined;
  const tiles = shownMap(state).doc.levels.find((l) => l.id === area.level)?.tiles;
  const hexes = tiles ? area.hexes.filter((k) => Object.hasOwn(tiles, k)) : [];
  return hexes.length ? { level: area.level, hexes } : undefined;
}
