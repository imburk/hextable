// The storefront: the screen a player buys from (docs/specs/shops.md, Decisions 3, 4, 8 and 9; #2120, look and buy, sell, take, buy together, haggle, the DM's side).
// The first half is pure (rows, words, which buttons), read from the shops a player is sent (`state.shops`, rules view-shops.js) and tested in
// Node; `initShop` at the foot draws it. Every price, coin and refusal is the engine's: prices come with the view, sums are written by its own
// `formatCp` and `formatCoins`, and whether Buy goes through is asked of `apply()` itself on a copy (`buyWhy`).
// Opening, showing and closing shops, and the markets, are the DM's tools of stage P6, not here.
import { escStrict as esc } from './esc.js';
import { changeAction, changeForm, changeHtml, fewestAction, paintChange } from './changecoins.js';
import { apply, clockText, marketEnv, ownerOf, placeProblem } from './shared/engine.js';
import { viewShops } from './shared/view.js';
import { COINS, formatCoins, formatCp, gearThing, haggleDc, parsePrice, purseCp, settle } from './shared/market.js';
import { gearWeapon, readiedRefusal, weaponChange } from './shared/weapons.js';
import { col } from './shared/grid.js';
import { under } from './shared/space.js';
import { itemName } from './shared/derive.js';
import { CONTENT } from './shared/content/index.js';

// ---------- pure ----------
// "the Outfitter", but a name with its own article or an owner as it is: the engine's rule (engine/trade.js `the`, which engine.js does not pass on).
// Its own article is written small, since the words here put it inside a sentence ("from a strongbox").
export const theShop = (n) => (/^(the|a|an) /i.test(n) ? n.charAt(0).toLowerCase() + n.slice(1) : /\S's\b/.test(n) ? n : `the ${n}`);
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export const shopsOf = (state) => state?.shops ?? [];
export const storesOf = (state) => shopsOf(state).filter((x) => x.kind === 'store');
const KIND = { weapon: 'Weapon', armour: 'Armour', magic: 'Magic item', gear: 'Gear', trade: 'Trade goods', valuable: 'Valuable' };
const PACK = () => [...Object.values(CONTENT.weapons).map((d) => [d, 'weapon']), ...Object.values(CONTENT.armour).map((d) => [d, 'armour']), ...Object.values(CONTENT.items).map((d) => [d, 'magic'])];
export const kindWord = (k) => KIND[k] ?? KIND.gear;
const defOf = (line) => { for (const t of ['items', 'weapons', 'armour']) if (typeof line.item === 'string' && Object.hasOwn(CONTENT[t], line.item)) return CONTENT[t][line.item]; return null; };

// The characters this person may shop with: a player's own, alive; for the DM every hero.
export const shoppers = (state, userId, dm = false) => Object.values(state?.entities ?? {}).filter((e) => e.side === 'party' && e.abil && !e.dead && (dm ? e.kind === 'pc' : !!userId && ownerOf(state, e) === userId));

// Who is offered at a shop's head (#2447): at a store, a companion with no purse is left out beside its master (it has nothing to pay with, and no shop rule says it buys).
// A pile still offers it: it may carry what is taken.
export const shopperList = (state, shop, userId, dm = false) => shoppers(state, userId, dm).filter((e) => shop?.kind === 'loot' || e.kind === 'pc' || !e.bond || e.coins !== undefined);

// ---------- the DM's side ----------
// A shop of the DM's own state in the shape a player is sent one, prices and all, made by the same function that makes theirs (view-shops.js), as if it were shown and its
// hidden specials revealed; then what players are not told is marked: `hidden` on each such line, and `shown`. `dm` says whose it is, `real` is the shop itself.
export function dmShop(state, shop) {
  const hidden = new Set((shop.lines ?? []).filter((l) => l.hidden === true).map((l) => l.id));
  const open = { ...shop, shown: 'all', lines: (shop.lines ?? []).map(({ hidden: _h, ...l }) => l) };
  const rec = viewShops({ ...state, shops: [open], shopAlias: [shop.id] }, { role: 'player', userId: 'dm' })[0];
  return { ...rec, id: shop.id, dm: true, real: shop, shown: shop.shown, lines: rec.lines.map((l) => (hidden.has(l.id) ? { ...l, hidden: true } : l)) };
}
export const shownWords = (shown) => (shown === 'all' ? 'Every player sees this.' : Array.isArray(shown) && shown.length ? `${shown.length === 1 ? 'One player sees' : `${shown.length} players see`} this.` : 'Hidden from players: nobody has been shown this.');
export const shownRow = (x) => `${x.kind === 'loot' ? 'Things to take' : 'Shop'}, ${x.shown === 'all' ? 'shown to everyone' : Array.isArray(x.shown) && x.shown.length ? `shown to ${x.shown.length}` : 'hidden from players'}`;
// The DM's switch for a special of the store itself: put it on the shelf, or take it back out of sight.
export function hideButton(shop, lineId) {
  const l = shop.dm && shop.kind === 'store' ? shop.real.lines.find((x) => x.id === lineId) : null; if (!l) return null;
  return { words: l.hidden ? 'Show it to players' : 'Hide it from players', why: '', action: { type: 'revealGoods', shop: shop.id, line: lineId, ...(l.hidden ? {} : { hide: true }) } };
}
// Sharing out a package's coins evenly among the heroes named, as the engine would do it: what each gets and what stays.
export function shareButton(state, shop, ids) {
  const action = { type: 'take', shop: shop.id, split: ids }, r = ids.length ? ask(state, shop, shop.lines, { ...action, actor: ids[0] }) : null, t = r?.ok ? r.events.find((e) => e.type === 'took') : null;
  return { words: 'Share out evenly', why: ids.length ? whyOf(r) : 'Name who shares.', says: t ? `${formatCoins(t.each)} each${Object.keys(t.left).length ? `; ${formatCoins(t.left)} stays` : ''}.` : '', action };
}

// The offer standing for this character on a line, if any (a quote to sell is another thing).
const offerFor = (shop, line, who) => (shop.quotes ?? []).find((q) => !q.sell && q.line === line.id && q.for === who);
// The cards of a store, in order: goods just revealed, then by kind, then by name. `fresh` holds the line ids revealed while this page was open.
export function rowsOf(shop, who = null, fresh = new Set()) {
  return (shop?.lines ?? []).map((l) => {
    const q = offerFor(shop, l, who), price = q ? q.price : l.price;
    return { id: l.id, name: l.name, kind: l.kind, ...(price !== undefined ? { price, priceText: formatCp(price) } : { priceText: '' }), ...(q && q.price !== l.price ? { was: formatCp(l.price) } : {}),
      ...(l.qty !== undefined ? { left: l.qty } : {}), stock: l.qty === undefined ? '' : shop.kind === 'loot' ? (l.qty > 1 ? `${l.qty} here` : '') : l.qty <= 0 ? 'Sold out' : `${l.qty} left`, out: l.qty !== undefined && l.qty <= 0, fresh: fresh.has(l.id), ...(l.hidden ? { hidden: true } : {}),
      ...(l.art !== undefined ? { art: l.art } : {}), ...(l.note !== undefined ? { note: l.note } : {}) };
  }).sort((a, b) => Number(b.fresh) - Number(a.fresh) || kindWord(a.kind).localeCompare(kindWord(b.kind)) || a.name.localeCompare(b.name));
}
// A shelf longer than this has a search box and a chip for each kind on it (Decision 8). Every word typed must be in the name or the kind.
export const FIND_OVER = 12;
export const findable = (rows) => rows.length > FIND_OVER;
export const kindsOf = (rows) => [...new Set(rows.map((r) => r.kind))].sort((a, b) => kindWord(a).localeCompare(kindWord(b)));
export function wanted(row, { text = '', kind = null } = {}) {
  const t = `${row.name} ${kindWord(row.kind)}`.toLowerCase();
  return (!kind || row.kind === kind) && String(text).toLowerCase().split(/\s+/).every((w) => t.includes(w));
}
// What the detail says of a line beside its price: its kind, whether it needs Attunement, and the pack's own short text.
export function aboutLine(line) {
  const d = defOf(line);
  return { sub: [kindWord(line.kind), Number.isFinite(d?.weight) && d.weight > 0 ? `${d.weight} lb.` : '', d?.attunement ? 'needs Attunement' : ''].filter(Boolean).join(', '), text: [line.note, d?.text].filter((t) => typeof t === 'string' && t).join(' ') };
}
export const purseText = (e) => formatCoins(e?.coins);
// Ready, beside a line of the shelf that is a weapon `who` carries and has not ready (#2200): what was just bought can be drawn at once. null for no such thing.
export function readyButton(state, shop, lineId, who) {
  const e = state?.entities?.[who], id = shop?.lines.find((l) => l.id === lineId)?.item;
  const name = id && e ? (e.gear ?? []).find((g) => gearWeapon(g)?.id === id) : undefined;
  const c = name === undefined ? null : weaponChange(state, e, name, true);
  return c?.id && !c.why ? { words: `Ready the ${c.name}`, why: '', action: { type: 'equip', actor: who, item: name, on: true } } : null;
}
// Where the character stands, from the store's own `here` list; '' when the store has no area this player was sent. `alone`: this player has no other character here, so it is "you" (#2125).
export function placeWords(shop, e, state, alone = false) {
  if (shop?.dm) { const why = shop.kind === 'store' && e ? placeProblem(state, shop.real, e) : null; return why ? `${why} A player could not trade; you still can.` : shop.area && e && shop.here?.includes(e.id) ? `${e.name} is in ${theShop(shop.name)}.` : ''; }
  if (!shop?.area || !shop.here || !e) return '';
  if (alone) return shop.here.includes(e.id) ? `You are in ${theShop(shop.name)}.` : `Walk into ${theShop(shop.name)}'s area to trade.`;
  return shop.here.includes(e.id) ? `${e.name} is in ${theShop(shop.name)}.` : `Walk ${e.name} into ${theShop(shop.name)}'s area to trade.`;
}

// What the engine would answer to a trade, on a copy of the state this screen holds: its result, or null when a copy cannot tell (the table then answers
// when the button is pressed). The view is not a state the engine can trade in (a player's shop has only what they may know), so what was sent of the shop
// is laid out as a shop of its own, at the prices the engine sent. Two things a player is not sent are left to the table: the shop's area when none of
// it was sent (it may have no place, or one not yet seen), and the damage type of an item that has one. `anywhere`: ask as if the character stood in the shop.
function ask(state, shop, lines, action, userId, anywhere = false) {
  const me = state?.entities?.[action.actor]; if (!me) return null;
  if (shop.dm) {                                            // the DM holds the whole state: the very action, on a copy (the markets, which no action changes in place, lent and not copied)
    try { const { markets, ...rest } = state, s = structuredClone({ ...rest, timeline: [] }); if (markets) s.markets = markets; return apply(s, { ...action, shop: shop.id }, { role: 'dm', userId }); } catch { return null; }
  }
  const area = !anywhere && shop.area ? shop.area : state.map && me.pos ? { level: under(state.map, me.pos)?.level.id, hexes: Object.values(state.entities).filter((e) => e.side === 'party' && e.pos).map((e) => col(e.pos)) } : null;
  const typedOne = (l) => l.item !== undefined && CONTENT.items[l.item]?.variant === 'damageType';
  const probe = { id: 's1', kind: shop.kind, name: shop.name, from: null, lists: [], markup: 100, buys: shop.buys ?? {}, haggle: {}, shown: 'all', quotes: (shop.quotes ?? []).filter((q) => q.for === me.id), joint: (shop.joint ?? []).map((j) => ({ id: j.id, line: j.line, qty: j.qty, price: j.price, buyer: j.buyer, pledges: j.pledges })), waits: {}, seq: 0, ...(shop.kind === 'loot' ? { coins: shop.coins ?? {} } : { at: { area: 'here' } }),
    lines: lines.map((l) => ({ id: l.id, name: l.name, kind: l.kind, ...(l.item !== undefined && !typedOne(l) ? { item: l.item } : {}), ...(l.base !== undefined ? { base: l.base } : {}), ...(l.spell !== undefined ? { spell: l.spell } : {}) })),
    overrides: Object.fromEntries(lines.map((l) => [l.id, { ...(l.price !== undefined ? { price: l.price } : {}), ...(l.qty !== undefined ? { qty: l.qty } : {}) }])) };
  try {
    const s = structuredClone({ ...state, timeline: [], shops: [probe], shopAlias: ['s1'], markets: [] });
    if (s.map) s.map.areas = area ? [{ id: 'here', name: shop.name, ...area }] : [];
    return apply(s, { ...action, shop: 'sh1' }, { role: 'player', userId });
  } catch { return null; }
}
const whyOf = (r) => (!r || r.ok ? '' : r.error);
// Why this character may not buy this: the engine's own sentence, or '' when it would go through (or when a copy cannot tell).
export const buyWhy = (state, shop, line, who, qty, userId) => (line ? whyOf(ask(state, shop, [line], { type: 'buy', actor: who, line: line.id, qty }, userId)) : '');

// What this character carries, each with what the store pays for one: the engine's own answer to a sale, made on a copy as if they stood in the store
// (`price`, `priceText`), or why there is none (`why`). A name carried twice is one row with how many.
//   The view does not send a store's markup: what the store pays a player's own character comes with the shop (`offers`), and the copy supplies only why a sale would be refused.
export function sellRows(state, shop, who, userId) {
  const e = state?.entities?.[who]; if (!e) return [];
  const goods = [];
  for (const x of e.sheet?.items ?? []) goods.push({ id: x.id, name: itemName(CONTENT.items[x.item], x), kind: 'magic', count: 1 });
  for (const g of e.gear ?? []) {
    const key = String(g), t = gearThing(key, shop, null, marketEnv()), name = t.unit, had = goods.find((y) => y.gear && y.id.toLowerCase() === key.toLowerCase()); if (had) { if (!t.rest) had.count++; continue; }
    const pack = PACK().find(([d]) => d.name.toLowerCase() === name.toLowerCase()), line = shop.lines.find((l) => l.name.toLowerCase() === name.toLowerCase());
    goods.push({ id: key, name, gear: true, kind: pack?.[1] ?? line?.kind ?? 'gear', count: t.count });
  }
  return goods.map(({ gear, ...g }) => {
    // A player is sent what the store would pay (`shop.offers`); the copy the sale is tried on is given it as an offer, so its sentence is for everything else.
    const known = shop.dm ? null : shop.offers?.[who], cp = known && Object.hasOwn(known, g.id) ? known[g.id] : undefined;
    const told = cp === undefined ? shop : { ...shop, quotes: [{ sell: true, for: who, item: g.id, price: cp }, ...(shop.quotes ?? []).filter((q) => !(q.sell && q.for === who && q.item === g.id))] };
    const r = ask(state, told, shop.lines, { type: 'sell', actor: who, item: g.id }, userId, true), sold = r?.ok ? r.events.find((ev) => ev.type === 'sold') : null;
    if (sold && known && cp === undefined) return { ...g, why: `${theShop(shop.name).replace(/^t/, 'T')} makes no offer for ${g.name}. Ask the DM.` };
    return { ...g, ...(sold ? { price: sold.price, priceText: formatCp(sold.price), why: '' } : { why: whyOf(r) || 'Ask the DM for an offer.' }) };
  }).sort((a, b) => Number(b.price !== undefined) - Number(a.price !== undefined) || a.name.localeCompare(b.name));
}
// The Sell button for one of those rows: `qty` of the thing (one unless asked), for the coins it names.
export function sellButton(state, shop, row, who, userId, qty = 1) {
  const n = Math.max(1, Math.min(qty, row.count, 99)), action = { type: 'sell', actor: who, shop: shop.id, item: row.id, ...(n > 1 ? { qty: n } : {}) };
  const words = row.price === undefined ? 'Sell' : n > 1 ? `Sell ${n === row.count ? 'all ' : ''}${n} for ${formatCp(row.price * n)}` : `Sell ${row.count > 1 ? 'one ' : ''}for ${row.priceText}`;
  return { words, why: row.why || readiedRefusal(state.entities?.[who], row.id, n) || (n > 1 ? '' : whyOf(ask(state, shop, shop.lines, action, userId))), action, qty: n, most: Math.min(row.count, 99) };
}
// The Buy button for a line: its words, how many it is for, and why it is grey ('' when it is not).
export function buyButton(state, shop, lineId, who, qty, userId) {
  const line = shop?.lines?.find((l) => l.id === lineId); if (!line) return null;
  const row = rowsOf(shop, who).find((r) => r.id === lineId), most = Math.max(1, Math.min(99, line.qty ?? 99)), n = Math.max(1, Math.min(most, Math.trunc(qty) || 1));
  const why = who ? buyWhy(state, shop, line, who, n, userId) : 'You have no character to buy with.';
  return { qty: n, most, words: `Buy${n > 1 ? ` ${n}` : ''} for ${formatCp(row.price * n)}`, why, action: { type: 'buy', actor: who, shop: shop.id, line: line.id, qty: n } };
}
// ---------- haggling (Decision 6) ----------
// A player asks; the DM calls for the check, adds the bonus for good roleplaying, sets a price, or takes the offer back. `ref` is what is haggled over: { line } the store sells,
// or { item } the character sells. Every answer is the engine's; the roll itself is made at the table, never here (a copy's dice are not shown).
export const HAGGLE_SKILLS = ['persuasion', 'deception', 'intimidation', 'performance'];
export const skillWord = (k) => capital(String(k).replace(/-/g, ' '));
export const askHaggle = (shop, lineId, who) => ({ type: 'askCheck', actor: who, skill: 'persuasion', about: { shop: shop.id, line: lineId } });
// A price as it is written here, "12 GP 5 SP": the engine reads one coin at a time, so each part is read by it. Null when a part is no price.
export function typedPrice(text) {
  const parts = String(text ?? '').trim().match(/[\d.,]+\s*[a-z]*|\S+/gi) ?? [], cp = parts.map((x) => parsePrice(x.trim()));
  return cp.length && !cp.includes(null) ? cp.reduce((a, b) => a + b, 0) : null;
}
export function haggleTools(state, shop, ref, who, { skill = HAGGLE_SKILLS[0], dc } = {}, userId) {
  if (!shop.dm || shop.kind !== 'store' || !who) return null;
  const real = shop.real, sell = ref.item !== undefined, base = { type: 'quote', shop: shop.id, for: who, ...ref, ...(sell ? { sell: true } : {}) }, keeper = real.keeper ? state.entities[real.keeper]?.abil?.int : undefined;
  const q = (real.quotes ?? []).find((x) => x.for === who && !!x.sell === sell && (sell ? x.item === ref.item : x.line === ref.line));
  const tool = (words, extra) => { const action = { ...base, ...extra }; return { words, action, why: whyOf(ask(state, shop, shop.lines, { ...action, actor: who }, userId)) }; };
  const dcDefault = haggleDc(real, keeper), typed = dc !== undefined && String(dc).trim() !== '' ? Number(dc) : undefined;
  return { dc: dcDefault, roll: tool(`Haggle: roll ${skillWord(skill)}`, { check: { skill, ...(typed !== undefined ? { dc: typed } : {}) } }), roleplay: tool('Good roleplaying', { roleplay: true }), give: sell ? null : tool('Give it away', { price: 0 }),
    set: (text) => { const cp = typedPrice(text); return tool('Set price', { price: cp ?? String(text ?? '') }); },
    ...(q ? { withdraw: tool('Take the offer back', { withdraw: true }), offer: `${formatCp(q.price)}, ${q.by === 'dm' ? 'set by you' : [q.steps ? `${q.steps === 1 ? 'one step' : `${q.steps} steps`} from the check` : '', q.roleplay ? 'good roleplaying' : ''].filter(Boolean).join(' and ')}` } : {}) };
}
// The log. A price set by hand is just the price; the DC, the steps and the bonus are only in the DM's own event, and are said to the DM alone.
export function quotedWords(ev, n, shops = []) {
  const name = shops.find((x) => x.id === ev.shop)?.name, shop = name ? theShop(name) : 'the shop', it = ev.name;
  if (ev.withdrawn) return `${capital(shop)}'s offer to ${n(ev.for)} for ${it} is taken back.`;
  const only = ev.check && (ev.dc !== undefined || ev.steps) || ev.roleplay ? ` (Hidden from players: ${[ev.dc !== undefined ? `DC ${ev.dc}` : '', ev.steps ? `${ev.steps} step${ev.steps === 1 ? '' : 's'}` : '', ev.roleplay ? 'good roleplaying' : ''].filter(Boolean).join(', ')}.)` : '';
  if (ev.check) return `${n(ev.for)} haggles over ${it} (${skillWord(ev.check.skill)} ${ev.check.total}): ${ev.price === null ? 'no offer' : formatCp(ev.price)}.${only}`;
  return `${capital(shop)} will ${ev.sell ? `buy ${it} from ${n(ev.for)}` : `sell ${n(ev.for)} ${it}`} for ${formatCp(ev.price)}.${only}`;
}
// A haggle that failed (#2409): until the day is up (shops.md, Decision 6) the player's storefront says so in place of the button, from the `mustWait` the view sends them, so a page
// loaded again says it too. With an offer made since, only the wait is said. '' when there is no wait.
export function waitWords(shop, line, who) {
  const until = (shop.mustWait ?? []).find((w) => w.for === who && w.line === line)?.until;
  if (until === undefined) return '';
  return `${(shop.quotes ?? []).some((q) => !q.sell && q.for === who && q.line === line) ? '' : 'Haggling failed: the price stands. '}No new try until ${clockText(Math.ceil(until))}.`;
}
// "Brenna asks to haggle over Longsword at the Outfitter."
export function askedToHaggle(ev, n, shops = []) {
  const shop = shops.find((x) => x.id === ev.about?.shop), line = shop && (shop.lines ?? []).find((l) => l.id === ev.about.line);
  return `${n(ev.actor)} asks to haggle${line?.name ? ` over ${line.name}` : ''}${shop ? ` at ${theShop(shop.name)}` : ''} (${skillWord(ev.skill)}).`;
}
// ---------- asks still waiting (#2441) ----------
// What stands over a line for a character: the offer, and the wait after a failed haggle (a player is sent `mustWait`, the DM holds `waits`). A change since
// the ask is the DM's answer, whether this page met it or was away.
export function answerMark(shop, line, who, clock) {
  const q = (shop?.quotes ?? []).find((x) => !x.sell && x.for === who && x.line === line);
  const until = (shop?.mustWait ?? []).find((w) => w.for === who && w.line === line)?.until ?? shop?.waits?.[`${who}:${line}`];
  return JSON.stringify([q?.price ?? null, until > clock ? until : null]);
}
// The asks the DM has not answered, kept for this window (sessionStorage: a reload keeps them) under the seat's id, which differs at every table. Nothing is
// sent for it: it is only what this page was told. `ask` is { shop, line, who, skill, mark }.
export function askStore(storage, seat) {
  const name = `hextable.haggle.${seat}`;
  let map;
  try { map = new Map(JSON.parse(storage.getItem(name)) ?? []); } catch { map = new Map(); }
  const save = () => { try { storage.setItem(name, JSON.stringify([...map])); } catch { /* storage unavailable: kept while the page is */ } };
  const drop = (k) => { if (map.delete(k)) save(); };
  return {
    has: (k) => map.has(k), skill: (k) => map.get(k)?.skill, delete: drop, all: () => [...map],
    add: (k, ask) => { map.set(k, ask); save(); },
    prune: (shops, clock) => { for (const [k, a] of map) { const shop = shops.find((x) => x.id === a.shop); if (shop && answerMark(shop, a.line, a.who, clock) !== a.mark) drop(k); } },
  };
}
// The same asks as "Waiting for you" lists them for the DM (#2447), so a page loaded again says them: only those the DM can still open (the shop, the line and who asked are there;
// no fight, which closes the shop). `key` is the store's own.
export function askLines(asks, state, n) {
  if (state?.encounter) return [];
  return asks.all().flatMap(([key, a]) => {
    const found = shopsOf(state).find((x) => x.id === a.shop), shop = found && dmShop(state, found);
    if (!shop?.lines?.some((l) => l.id === a.line) || !state.entities?.[a.who]) return [];
    return [{ key, shop: a.shop, who: a.who, line: a.line, text: askedToHaggle({ actor: a.who, skill: a.skill, about: a }, n, [shop]), short: `${n(a.who)} asks to haggle` }];
  });
}
const windowStorage = () => { try { return globalThis.sessionStorage; } catch { return null; } };
// ---------- buying with help (Decision 5, Paying together) ----------
// Opening a purchase several pay for: the same line and count as Buy, and no coin moves.
export function helpButton(state, shop, lineId, who, qty, userId) {
  const line = shop.lines.find((l) => l.id === lineId), action = { type: 'buy', actor: who, shop: shop.id, line: lineId, qty, split: true };
  return { words: 'Buy with help', why: who && line ? whyOf(ask(state, shop, [line], action, userId)) : 'You have no character to buy with.', action };
}
// The purchases being paid together, as this person may act on them. `left` is the buyer's own share as the engine's `settle` reckons it (asked with purses that never
// run out, so it is known while somebody is still short). Pay and Cancel are for whoever plays the buyer; a pledge is for the chosen character, if they are not the buyer.
export function jointRows(state, shop, who, userId, mayAct = (e) => !!e && ownerOf(state, e) === userId) {
  const nm = (id) => state.entities[id]?.name ?? 'someone';
  return (shop.joint ?? []).map((j) => {
    const pledged = Object.entries(j.pledges ?? {}), deep = Object.fromEntries([j.buyer, ...pledged.map(([id]) => id)].map((id) => [id, { pp: 10_000_000 }])), sum = settle(j, deep);
    const send = (extra) => ({ type: 'buy', actor: j.buyer, shop: shop.id, joint: j.id, ...extra }), mine = mayAct(state.entities[j.buyer]);
    return { id: j.id, name: j.qty > 1 ? `${j.name} x${j.qty}` : j.name, buyer: nm(j.buyer), total: formatCp(j.price * j.qty), pledges: pledged.map(([id, cp]) => ({ id, name: nm(id), text: formatCp(cp) })), left: sum.ok ? formatCp(sum.shares[j.buyer]) : '',
      ...(mine ? { pay: { words: 'Pay', why: whyOf(ask(state, shop, shop.lines, send(), userId)), action: send() }, cancel: { words: 'Call it off', why: '', action: send({ cancel: true }) } } : {}),
      ...(who && who !== j.buyer ? { may: who, had: Object.hasOwn(j.pledges ?? {}, who) } : {}) };
  });
}
// The Pledge button for coins typed as { gp: '10', sp: '5' }.
export function pledgeButton(state, shop, joint, who, typed, userId) {
  const c = Object.fromEntries(PLEDGE_KINDS.map((k) => [k, Math.max(0, Math.trunc(Number(typed?.[k])) || 0)])), share = purseCp(c), action = { type: 'chipIn', actor: who, shop: shop.id, joint, share };
  return { words: share ? `Pledge ${formatCp(share)}` : 'Pledge', why: share ? whyOf(ask(state, shop, shop.lines, action, userId)) : 'Say how much.', action };
}
export const PLEDGE_KINDS = ['gp', 'sp', 'cp'];
// The log's words. Only the opening says what is bought, so its name is kept for the lines that follow it.
const jointNames = new Map(), ENDED = { fight: 'a fight began', buyer: 'the buyer cannot trade', pledger: 'someone who pledged is gone', stock: 'it is no longer on the shelf', left: 'the buyer left the shop', closed: 'the shop closed', hidden: 'the buyer is no longer shown the shop' };
export function jointWords(ev, n, shops = []) {
  const key = `${ev.shop}:${ev.joint}`, name = shops.find((x) => x.id === ev.shop)?.joint?.find((j) => j.id === ev.joint)?.name ?? jointNames.get(key), what = name ?? 'something';
  if (ev.type === 'jointOpened') { const goods = ev.qty > 1 ? `${ev.name} x${ev.qty}` : ev.name; jointNames.set(key, goods); return `${n(ev.buyer)} asks for help to buy ${goods}: ${formatCp(ev.price * ev.qty)}.`; }
  if (ev.type === 'pledged') return ev.share ? `${n(ev.who)} pledges ${formatCp(ev.share)} towards ${what}.` : `${n(ev.who)} takes back their pledge towards ${what}.`;
  if (ev.why === 'paid') return null;                       // its `bought` says it
  return ev.why === 'cancelled' ? `Buying ${what} together was called off.` : `Buying ${what} together has ended${ENDED[ev.why] ? `: ${ENDED[ev.why]}` : ''}.`;
}
// ---------- a loot package (Decision 7): the same shelf with Take in place of Buy, and its coins as one card ----------
export const COIN_CARD = '$coins';
const COIN_KINDS = [...COINS].reverse();
export const hasCoins = (shop) => COIN_KINDS.some((k) => shop?.coins?.[k] > 0);
export function lootRows(shop, fresh) {
  const coins = hasCoins(shop) ? [{ id: COIN_CARD, name: 'Coins', kind: 'valuable', priceText: formatCoins(shop.coins), stock: '', out: false, fresh: false }] : [];
  return [...coins, ...rowsOf(shop, null, fresh)];
}
// The coins asked for, of those there: `want` is { gp: '30', ... } as typed; a kind not typed is all of it. Whole numbers only; more than there are is sent as it is, for the engine to refuse.
export function coinsWanted(shop, want = {}) {
  const out = {};
  for (const k of COIN_KINDS) if (shop?.coins?.[k] > 0) { const n = want[k] === undefined ? shop.coins[k] : Math.max(0, Math.trunc(Number(want[k])) || 0); if (n) out[k] = n; }
  return out;
}
// The Take button for a line (or the coins). A package tied to an object says nowhere that it is, so whether the character stands near it is the table's to answer.
export function takeButton(state, shop, id, who, { qty = 1, coins } = {}, userId) {
  const mine = who ? '' : 'You have no character to take it with.';
  if (id === COIN_CARD) {
    const c = coinsWanted(shop, coins), action = { type: 'take', actor: who, shop: shop.id, coins: c };
    return { words: Object.keys(c).length ? `Take ${formatCoins(c)}` : 'Take', why: mine || whyOf(ask(state, shop, shop.lines, action, userId)), action };
  }
  const line = shop.lines.find((l) => l.id === id); if (!line) return null;
  const most = Math.max(1, Math.min(99, line.qty ?? 1)), n = Math.max(1, Math.min(most, Math.trunc(qty) || 1)), action = { type: 'take', actor: who, shop: shop.id, line: id, qty: n };
  return { qty: n, most, words: `Take${n > 1 ? ` ${n}` : ''}`, why: mine || whyOf(ask(state, shop, shop.lines, action, userId)), action };
}
export function tookWords(ev, n, shops = []) {
  const shop = shops.find((x) => x.id === ev.shop), from = shop ? ` from ${theShop(shop.name)}` : '';
  if (ev.split) return `The DM shares out ${shop ? theShop(shop.name) : 'the coins'}: ${formatCoins(ev.each)} each to ${ev.split.map(n).join(', ')}${ev.left && Object.keys(ev.left).length ? `; ${formatCoins(ev.left)} left` : ''}.`;
  return `${n(ev.id)} takes ${ev.coins ? formatCoins(ev.coins) : ev.qty > 1 ? `${ev.name} x${ev.qty}` : ev.name}${from}.`;
}
// #2397: what the one who took is told; the loser of a take has the table's refusal. `mine`: the characters this player plays. A share-out by the DM is not a take.
export function gotWords(events, mine, n, shops = []) {
  return (events ?? []).filter((ev) => ev.type === 'took' && !ev.split && mine.some((e) => e.id === ev.id)).map((ev) => tookWords(ev, n, shops)).join(' ');
}
// The log line of a purchase (Decision 9). `n(id)`: a creature's name.
export function boughtWords(ev, n, shops = []) {
  const shop = shops.find((x) => x.id === ev.shop), at = shop ? ` at ${theShop(shop.name)}` : '';
  const said = `${n(ev.id)} buys ${ev.qty > 1 ? `${ev.name} x${ev.qty}` : ev.name}${at} for ${formatCp(ev.price)}`;
  if (ev.payers) return `${said}: ${ev.payers.map((p) => `${n(p.id)} ${formatCp(p.paid)}`).join(', ')}.`;
  return `${said}${ev.change && Object.keys(ev.change).length ? ` (paid ${formatCoins(ev.paid)}, ${formatCoins(ev.change)} back)` : ''}.`;
}
export function soldWords(ev, n, shops = []) {
  const shop = shops.find((x) => x.id === ev.shop);
  return `${n(ev.id)} sells ${ev.qty > 1 ? `${ev.name} x${ev.qty}` : ev.name}${shop ? ` to ${theShop(shop.name)}` : ''} for ${formatCp(ev.price)}.`;
}
// The `gear` events that only say again what a trade's own line said ("buys Rope", then "receives Rope"), of a run of events in order; the log leaves those out.
// The engine writes a trade as `bought`, `sold` or `took`, then the coins (and the sheet made again), then what was carried (engine/trade.js): a `gear` belongs to the
// trade before it when it is the same creature's, for the same reason, with only those and that trade's other things between, and no more things than were traded.
// A player not shown the shop is sent no trade, only the `gear`, which stays.
// A loot package shown as it is made (the DM's log): "You make it. Players are not shown it yet" is left out, and "It is open" says it.
const TRADE_WHY = { bought: 'buy', sold: 'sell', took: 'take' };
export function echoesOf(events) {
  const out = [];
  let on = null;
  for (const [i, ev] of (events ?? []).entries()) {
    if (ev?.type === 'shopOpened' && events[i + 1]?.type === 'shopShown' && events[i + 1].shop === ev.shop) out.push(ev);
    if (Object.hasOwn(TRADE_WHY, ev?.type)) on = ev.name !== undefined ? { id: ev.id, why: TRADE_WHY[ev.type], left: ev.qty ?? 1, qty: ev.qty ?? 1 } : null;
    else if (ev?.type === 'gear' && on && ev.id === on.id && ev.why === on.why && on.left > 0) { out.push(ev); on.left -= ev.key !== undefined ? 1 : on.qty; }
    else if (!['coins', 'jointEnded', 'edited', 'effectEnd', 'condEnd'].includes(ev?.type)) on = null;
  }
  return out;
}
// The log's words for a shop itself. `shopHidden` names nothing and a closed shop is gone from the state, so each shop's name is kept from the lines that said it.
// `dm`: whose log it is; the DM is also told who it was shown to, which no player is.
const shopNames = new Map();
// Another table, or another seat: what this one's log said is not its to name.
export function forgetNames() { shopNames.clear(); jointNames.clear(); }
export function shopWords(ev, dm = false, shops = []) {
  const name = ev.type !== 'goodsRevealed' && ev.name ? ev.name : shops.find((x) => x.id === ev.shop)?.name ?? shopNames.get(ev.shop), it = name ? theShop(name) : 'a shop';
  if (name) shopNames.set(ev.shop, name);
  const few = dm && Array.isArray(ev.to) ? (ev.to.length === 1 ? ' for one player' : ` for ${ev.to.length} players`) : '';
  switch (ev.type) {
    case 'shopShown': return name && (ev.kind === 'loot' || shops.find((x) => x.id === ev.shop)?.kind === 'loot') ? lootWordsFor(name, few) : `${capital(it)} is open${few}.`;
    case 'shopHidden': return dm ? `${capital(it)} is hidden again${few}.` : `${capital(it)} is no longer open to you.`;
    case 'shopClosed': return `${capital(it)} has closed.`;
    case 'goodsRevealed': return `Something new at ${it}: ${ev.name}${ev.price !== null && ev.price !== undefined ? `, ${formatCp(ev.price)}` : ''}.`;
    case 'shopOpened': return `You make ${it}. Players are not shown it yet.`;
    case 'shopEdited': return `You change ${it}.`;
    default: return null;
  }
}
export const openWords = (name, kind) => (kind === 'loot' ? lootWordsFor(name) : `${capital(theShop(name))} is open.`);
// #2397: a loot package is not a shop that opens.
const lootWordsFor = (name, few = '') => `Things to take${few}: ${name}.`;

// ---------- the screen ----------
const ICON = {        // one drawing for each kind of goods, in the text colour
  weapon: '<path d="M19 3l2 0 0 2L10 16l-3-3zM5 13l6 6M8 16l-5 5"/>', armour: '<path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"/>', magic: '<path d="M12 2l2.5 7.500L22 12l-7.500 2.500L12 22l-2.500-7.500L2 12l7.500-2.500z"/>',
  gear: '<path d="M6 9h12l2 12H4zM9 9V6a3 3 0 016 0v3"/>', trade: '<path d="M3 8l9-5 9 5v9l-9 5-9-5zM3 8l9 5 9-5M12 13v9"/>', valuable: '<path d="M7 4h10l4 6-9 11L3 10zM3 10h18"/>',
};
export const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${ICON[k] ?? ICON.gear}</svg>`;
// One card of the grid, as HTML: `picture` is its art slot's (the storefront's, and the preview's of the market editor, markets.js).
export const cardOf = (r, picture, { pressed = false, hide = false } = {}) => `<li${hide ? ' hidden' : ''}><button type="button" class="sh-item${r.out ? ' out' : ''}${r.hidden ? ' hid' : ''}" data-line="${esc(r.id)}" aria-pressed="${pressed}"><span class="sh-art">${picture}</span>${r.hidden ? '<em class="sh-tag">Hidden from players</em>' : ''}<b>${esc(r.name)}</b><span class="sh-price">${r.priceText ? priceOf(r) : ''}</span>${r.fresh || r.stock ? `<small>${[r.fresh ? 'New' : '', r.stock].filter(Boolean).join(', ')}</small>` : ''}</button></li>`;
const priceOf = (r) => `${r.was ? `<s>${esc(r.was)}</s> ` : ''}${esc(r.priceText)}`;
const TOAST_MS = 12000;
// Whether a tap at `at` is the last one again, not a second purchase: until the table has answered (or SENT_MS has gone by with no answer), and for DOUBLE_MS after the tap whatever
// the answer: a table answers in some 50 ms, and the second half of a double tap comes after that.
const SENT_MS = 1200, DOUBLE_MS = 500;
export const sameTap = (at, sent, answered) => at - sent < (answered ? DOUBLE_MS : SENT_MS);

// `row`: the menu's row; `foldMenu` puts the menu away; `busy()` is true when a tap only skipped what is playing (app.js `skippedBy`).
export function initShop({ act, state, me, isPlayer, isDM, toast = () => {}, name = (id) => id, selected, foldMenu, busy, assetUrl, pan = null }) {
  const $ = (id) => document.getElementById(id), wrap = $('shop'), note = $('shop-toast'), row = $('menu-shops');
  let selling = false, changing = false, cc = {}, sellMemo = null, open = null, who = null, line = null, qty = 1, want = {}, pledge = {}, apart = new Set(), hag = {}, find = {}, drawn = [], from = null, told = null, timer = null, sent = 0, answered = true;
  let asks = askStore(null);                                // "shop:line:creature": who waits for the DM's word on a price (read from the window's storage at `reset`, when the seat is known)
  const askKey = (shop, l, e) => `${shop}:${l}:${e}`;
  const fresh = new Map();                                  // shop id -> Set of line ids revealed while this page was open
  const now = () => (isPlayer() || isDM() ? shopsOf(state()) : []);
  const shopNow = () => { const x = now().find((y) => y.id === open); return !x ? null : isDM() ? dmShop(state(), x) : x; };
  const mayAct = () => (isDM() ? () => true : undefined);
  const hush = () => { clearTimeout(timer); told = null; note.hidden = true; };

  function pictures() {
    for (const img of wrap.querySelectorAll('img[data-art]:not([src])')) assetUrl(img.dataset.art).then((u) => { img.src = u; }, () => { img.outerHTML = icon(img.dataset.kind); });
  }
  const art = (r) => (r.art && !r.art.startsWith('icon:') ? `<img data-art="${esc(r.art)}" data-kind="${esc(r.kind)}" alt="">` : icon(r.kind));

  // What the character may sell, asked of the engine again only when they or the shop changed (each row is a run of it).
  function goods(shop, e) {
    const sig = JSON.stringify([shop, e]);
    if (sellMemo?.sig !== sig) sellMemo = { sig, rows: e ? sellRows(state(), shop, e.id, me()) : [] };
    return sellMemo.rows;
  }
  const refOf = () => (selling ? { item: line } : { line });
  // The DM's tools for a price, under the goods it is about.
  function haggling(s, shop, e) {
    const t = e ? haggleTools(s, shop, refOf(), who, hag, me()) : null; if (!t) return '';
    const btn = (k, x) => (x ? `<button type="button" data-hag="${k}"${x.why ? ` disabled title="${esc(x.why)}"` : ''}>${esc(x.words)}</button>` : ''), asked = asks.skill(askKey(shop.id, line, who));
    const why = [...new Set([t.roll.why, t.roleplay.why].filter(Boolean))];
    return `<div class="sh-only sh-hag"><b>${asked ? `${esc(e.name)} asks to haggle over this (${esc(skillWord(asked))})` : `A price for ${esc(e.name)}`}</b> <em class="sh-tag">Hidden from players</em>
      ${t.offer ? `<p>The offer now: ${esc(t.offer)}.</p>` : ''}
      <div class="sh-hrow"><label>Check <select id="sh-skill">${HAGGLE_SKILLS.map((k) => `<option value="${k}"${k === (hag.skill ?? HAGGLE_SKILLS[0]) ? ' selected' : ''}>${skillWord(k)}</option>`).join('')}</select></label><label>DC <input id="sh-dc" type="number" inputmode="numeric" min="1" max="40" placeholder="${t.dc}" value="${esc(hag.dc ?? '')}"></label></div>
      <div class="sh-more">${btn('roll', t.roll)}${btn('roleplay', t.roleplay)}</div>${why.map((w) => `<p>${esc(w)}</p>`).join('')}
      <div class="sh-hrow"><label>Price <input id="sh-price" placeholder="12 GP 5 SP" maxlength="40" autocomplete="off" value="${esc(hag.price ?? '')}"></label>${btn('set', { words: 'Set price', why: '' })}</div>
      ${t.give || t.withdraw ? `<div class="sh-more">${btn('give', t.give)}${btn('withdraw', t.withdraw)}</div>` : ''}</div>`;
  }
  // "Ask to haggle", or for a day after a failed try what came of it (#2409).
  function asking(shop) {
    const key = askKey(shop.id, line, who), waiting = waitWords(shop, line, who);
    if (waiting) return `<p class="sh-failed" role="status">${esc(waiting)}</p>`;
    return `<div class="sh-more"><button type="button" data-sh="ask"${asks.has(key) ? ' disabled' : ''}>${asks.has(key) ? 'The DM has been asked' : 'Ask to haggle'}</button></div>`;
  }
  // The strip of purchases being paid together, above the cards.
  const strip = (s, shop) => jointRows(s, shop, who, me(), mayAct()).map((j) => { const p = j.may ? pledgeButton(s, shop, j.id, who, pledge[j.id], me()) : null; return `<section class="sh-joint" data-joint="${esc(j.id)}" aria-label="Buying ${esc(j.name)} together">
      <p><b>${esc(j.buyer)} is buying ${esc(j.name)} for ${esc(j.total)}, with help.</b></p>
      <ul>${j.pledges.map((x) => `<li>${esc(x.name)} puts in ${esc(x.text)}</li>`).join('')}${j.left ? `<li>${esc(j.buyer)} pays ${j.pledges.length ? `the other ${esc(j.left)}` : `all of it so far: ${esc(j.left)}`}</li>` : ''}</ul>
      ${j.pay ? `<div class="sh-buy"><button type="button" class="sh-go" data-sh="pay"${j.pay.why ? ' disabled' : ''}>Pay</button><button type="button" data-sh="calloff">${j.cancel.words}</button></div>${j.pay.why ? `<p class="sh-why">${esc(j.pay.why)}</p>` : ''}` : ''}
      ${p ? `<div class="sh-coinsin">${PLEDGE_KINDS.map((k) => `<label>${k.toUpperCase()} <input id="sh-p-${esc(j.id)}-${k}" data-pledge="${k}" type="number" inputmode="numeric" min="0" value="${esc(pledge[j.id]?.[k] ?? '')}" placeholder="0"></label>`).join('')}</div>
      <div class="sh-buy"><button type="button" class="sh-go" data-sh="pledge"${p.why ? ' disabled' : ''}>${esc(p.words)}</button>${j.had ? '<button type="button" data-sh="unpledge">Take it back</button>' : ''}</div><p class="sh-why" data-pwhy${p.action.share && p.why ? '' : ' hidden'}>${esc(p.why)}</p>` : ''}</section>`; }).join('');
  // Change coins (#2417): why the table would refuse each of its two buttons, asked of the engine on a copy as the other buttons are.
  function ccWhy(s, shop, e) {
    const why = (action) => whyOf(ask(s, shop, shop.lines, action, me()));
    return { refused: why(changeAction(who, changeForm(e.coins, cc), shop.id)), fewRefused: why(fewestAction(who, shop.id)) };
  }
  function draw() {
    const shop = shopNow(); if (!shop) return close();
    const s = state(), mine = shopperList(s, shop, me(), isDM());
    if (!mine.some((e) => e.id === who)) who = (mine.find((e) => e.id === selected()) ?? mine[0])?.id ?? null;
    const loot = shop.kind === 'loot', e = s.entities[who], rows = loot ? lootRows(shop, fresh.get(shop.id)) : selling ? goods(shop, e).map((r) => ({ ...r, priceText: r.priceText ?? 'No offer', stock: r.count > 1 ? `${r.count} carried` : '', out: r.price === undefined })) : rowsOf(shop, who, fresh.get(shop.id)), at = rows.find((r) => r.id === line);
    if (!at) line = null;
    // What is typed or picked counts only while the box is there: a shelf that has grown short shows all of itself.
    const seek = findable(rows), kinds = seek ? kindsOf(rows) : []; if (!seek) find = {}; else if (find.kind && !kinds.includes(find.kind)) find.kind = null;
    drawn = rows;
    const b = !at ? null : loot ? takeButton(s, shop, line, who, { qty, coins: want }, me()) : selling ? sellButton(s, shop, goods(shop, e).find((r) => r.id === line), who, me(), qty) : buyButton(s, shop, line, who, qty, me()), about = !at ? null : line === COIN_CARD ? { sub: `${formatCoins(shop.coins)} here`, text: '' } : selling ? { sub: kindWord(at.kind), text: '' } : aboutLine(shop.lines.find((l) => l.id === line));
    if (b?.qty) qty = b.qty;
    const ready = at && !selling ? readyButton(s, shop, line, who) : null;
    const h = at && !loot && !selling ? helpButton(s, shop, line, who, qty, me()) : null, joint = loot ? '' : strip(s, shop), flip = at ? hideButton(shop, line) : null, sharers = mine.filter((x) => !apart.has(x.id)).map((x) => x.id), share = shop.dm && line === COIN_CARD ? shareButton(s, shop, sharers) : null;
    const place = placeWords(shop, e, s, isPlayer() && mine.length === 1);
    const html = `<div class="sh-card" role="dialog" aria-modal="true" aria-labelledby="sh-name">
      <header><h2 id="sh-name" tabindex="-1">${esc(shop.name)}</h2><button type="button" class="sh-x" data-sh="close" aria-label="Close">&times;</button></header>
      ${shop.dm ? `<p class="sh-only${shop.shown === 'all' || shop.shown?.length && shop.shown !== 'none' ? '' : ' hid'}">${esc(shownWords(shop.shown))}</p>${shop.shown === 'all' || (Array.isArray(shop.shown) && shop.shown.length) ? '' : '<div class="sh-only sh-showrow"><button type="button" data-sh="showall">Show to players</button></div>'}${shop.real.notes ? `<p class="sh-only hid">Your notes, hidden from players: ${esc(shop.real.notes)}</p>` : ''}` : ''}
      ${shop.blurb ? `<p class="sh-blurb">${esc(shop.blurb)}</p>` : ''}
      <div class="sh-purse">${mine.length > 1 ? `<select id="sh-who" aria-label="${loot ? 'Who takes it' : 'Who is buying'}">${mine.map((x) => `<option value="${esc(x.id)}"${x.id === who ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : `<b>${esc(e?.name ?? 'No character')}</b>`}
        ${e ? `<span id="sh-coins">${esc(purseText(e))}</span>${loot ? '' : `<button type="button" data-sh="change" aria-expanded="${changing}">Change coins</button><span class="sh-tabs" role="group" aria-label="Buy or sell"><button type="button" data-sh="buying" aria-pressed="${!selling}">Buy</button><button type="button" data-sh="selling" aria-pressed="${selling}">Sell</button></span>`}` : ''}</div>
      ${changing && e && !loot ? `<div class="sh-change">${changeHtml('sh', e.coins, cc, ccWhy(s, shop, e))}</div>` : ''}
      ${!place ? '' : pan && shop.area ? `<button type="button" class="sh-place" data-sh="pan"><span>${esc(place)}</span> <u>Show on the map</u></button>` : `<p class="sh-place">${esc(place)}</p>`}
      ${joint ? `<div class="sh-joints">${joint}</div>` : ''}
      ${seek ? `<div class="sh-find"><input id="sh-find" type="search" placeholder="Search" aria-label="Search the shelf" autocomplete="off" value="${esc(find.text ?? '')}"><div class="sh-kinds" role="group" aria-label="Kinds">${kinds.map((k) => `<button type="button" id="sh-k-${esc(k)}" data-kind="${esc(k)}" aria-pressed="${find.kind === k}">${esc(kindWord(k))}</button>`).join('')}</div></div>` : ''}
      <ul class="sh-grid">${seek ? `<li class="note" id="sh-none"${rows.some((r) => wanted(r, find)) ? ' hidden' : ''}>Nothing here is called that.</li>` : ''}${rows.map((r) => cardOf(r, art(r), { pressed: r.id === line, hide: !wanted(r, find) })).join('') || `<li class="note">${selling ? `${esc(e.name)} carries nothing to sell.` : loot ? 'Empty' : 'Nothing is on the shelf.'}</li>`}</ul>
      ${b ? `<section class="sh-detail" aria-label="${esc(at.name)}"><div class="sh-dhead"><span class="sh-art">${art(at)}</span><div><h3>${esc(at.name)}</h3><small>${esc(about.sub)}</small></div><button type="button" class="sh-x" data-sh="back" aria-label="Back to the shelf">&times;</button></div>
        ${at.hidden ? '<p class="sh-only hid">Hidden from players: they have not been told of it.</p>' : ''}
        ${about.text ? `<p class="sh-text">${esc(about.text)}</p>` : ''}
        ${line === COIN_CARD ? `<div class="sh-coinsin">${COIN_KINDS.filter((k) => shop.coins[k] > 0).map((k) => `<label>${k.toUpperCase()} <input id="sh-c-${k}" data-coin="${k}" type="number" inputmode="numeric" min="0" max="${shop.coins[k]}" value="${esc(want[k] ?? shop.coins[k])}"></label>`).join('')}</div>` : ''}
        <div class="sh-buy">${line === COIN_CARD || (selling && !(b.most > 1)) ? '' : `<span class="sh-step" role="group" aria-label="How many"><button type="button" data-sh="less" aria-label="One fewer"${b.qty <= 1 ? ' disabled' : ''}>&minus;</button><b aria-live="polite">${b.qty}</b><button type="button" data-sh="more" aria-label="One more"${b.qty >= b.most ? ' disabled' : ''}>+</button></span>`}
        <button type="button" class="sh-go" data-sh="go"${b.why ? ' disabled aria-describedby="sh-why"' : ''}>${esc(b.words)}</button></div>
        <p id="sh-why" class="sh-why"${b.why ? '' : ' hidden'}>${esc(b.why)}</p>
        ${ready ? `<div class="sh-more"><button type="button" data-sh="ready">${esc(ready.words)}</button></div>` : ''}
        ${share ? `<div class="sh-only"><b>Share out evenly</b><div class="sh-who">${mine.map((x) => `<label><input type="checkbox" id="sh-s-${esc(x.id)}" data-share="${esc(x.id)}"${apart.has(x.id) ? '' : ' checked'}> ${esc(x.name)}</label>`).join('')}</div><div class="sh-buy"><button type="button" class="sh-go" data-sh="share"${share.why ? ' disabled' : ''}>${share.words}</button></div><p>${esc(share.why || share.says)}</p></div>` : ''}
        ${!loot && !shop.dm && !selling && who ? asking(shop) : ''}
        ${shop.dm && !at.hidden ? haggling(s, shop, e) : ''}
        ${flip ? `<div class="sh-more"><button type="button" data-sh="flip">${flip.words}</button></div>` : ''}
        ${h ? `<div class="sh-more"><button type="button" data-sh="help"${h.why ? ` disabled title="${esc(h.why)}"` : ''}>${h.words}</button></div>` : ''}</section>` : ''}</div>`;
    if (wrap.dataset.sig === html) return;
    // Drawn again under a finger or a reader: the scroll and the focus stay where they were.
    const f = wrap.contains(document.activeElement) ? document.activeElement : null, sel = f?.id ? `#${f.id}` : f?.dataset.line ? `[data-line="${CSS.escape(f.dataset.line)}"]` : f?.dataset.sh ? `[data-sh="${f.dataset.sh}"]` : null;
    const top = wrap.querySelector('.sh-grid')?.scrollTop ?? 0;
    const caret = f?.id === 'sh-find' ? f.selectionStart : null;
    wrap.dataset.sig = html; wrap.innerHTML = html; wrap.querySelector('.sh-grid').scrollTop = top;
    if (f) { const back = sel && wrap.querySelector(sel); (back && !back.disabled ? back : $('sh-name')).focus({ preventScroll: true }); if (caret !== null) $('sh-find')?.setSelectionRange(caret, caret); }
    pictures();
  }
  function show(id, at = null) {
    if (!now().some((x) => x.id === id) || state().encounter) return;
    from = document.activeElement; hush(); foldMenu();
    open = id; selling = false; changing = false; cc = {}; line = null; qty = 1; want = {}; pledge = {}; apart.clear(); hag = {}; find = {}; who = at?.who ?? null; line = at?.line ?? null; wrap.hidden = false;
    draw(); $('sh-name')?.focus({ preventScroll: true });
  }
  function close() {
    if (open === null) return;
    open = null; line = null; sellMemo = null; wrap.hidden = true; wrap.innerHTML = ''; delete wrap.dataset.sig;
    if (from?.isConnected && from.getClientRects().length) from.focus({ preventScroll: true });
    from = null;
  }
  const back = () => { const was = line; line = null; qty = 1; draw(); wrap.querySelector(`[data-line="${CSS.escape(was)}"]`)?.focus({ preventScroll: true }); };

  // A button that sends one action, once: `make` says it afresh from the state now.
  function send(make) {
    if (sameTap(Date.now(), sent, answered) || busy()) return;
    const go = make(state(), shopNow());
    if (!go || go.why || !act(go.action)) return false;
    sent = Date.now(); answered = false; return true;
  }
  wrap.addEventListener('click', (ev) => {
    const h = ev.target.closest('[data-hag]')?.dataset.hag;
    if (h) return send((s, shop) => { const t = haggleTools(s, shop, refOf(), who, hag, me()), go = h === 'set' ? t.set(hag.price) : t[h]; if (go.why) toast(go.why); return go; });
    if (ev.target === wrap) return close();
    const c = ev.target.closest('button[data-xc]')?.dataset.xc;
    if (c) return send((s, shop) => ({ why: '', action: c === 'fewest' ? fewestAction(who, shop.id) : changeAction(who, changeForm(s.entities[who]?.coins, cc), shop.id) }));
    const item = ev.target.closest('[data-line]'), b = ev.target.closest('[data-sh]');
    if (item) { line = item.dataset.line; qty = 1; want = {}; hag = {}; draw(); wrap.querySelector(`[data-line="${CSS.escape(line)}"]`)?.scrollIntoView({ block: 'nearest' }); return; }
    const kind = ev.target.closest('[data-kind]')?.dataset.kind;
    if (kind && ev.target.closest('.sh-kinds')) { find.kind = find.kind === kind ? null : kind; draw(); return; }
    if (!b) return;
    if (b.dataset.sh === 'close') close();
    else if (b.dataset.sh === 'pan') { const area = shopNow()?.area; close(); if (area) pan(area); }       // the storefront covers the map: it closes, and the map shows the place
    else if (b.dataset.sh === 'back') back();
    else if (b.dataset.sh === 'change') { changing = !changing; cc = {}; line = null; qty = 1; draw(); }       // the line takes the detail's room on a phone
    else if (b.dataset.sh === 'buying' || b.dataset.sh === 'selling') { selling = b.dataset.sh === 'selling'; line = null; qty = 1; find = {}; draw(); }
    else if (b.dataset.sh === 'less' || b.dataset.sh === 'more') { qty += b.dataset.sh === 'more' ? 1 : -1; draw(); }
    else if (b.dataset.sh === 'go') {
      send((s, shop) => {
        const row = selling ? goods(shop, s.entities[who]).find((r) => r.id === line) : null;
        return shop.kind === 'loot' ? takeButton(s, shop, line, who, { qty, coins: want }, me()) : selling ? row && sellButton(s, shop, row, who, me(), qty) : buyButton(s, shop, line, who, qty, me());
      });
    }
    else if (b.dataset.sh === 'showall') send((s, shop) => ({ why: '', action: { type: 'showShop', shop: shop.id, to: 'all' } }));       // the DM's tools' own action (shops-dm.js `showAll`)
    else if (b.dataset.sh === 'ready') send((s, shop) => readyButton(s, shop, line, who));
    else if (b.dataset.sh === 'ask') { send((s, shop) => ({ why: '', action: askHaggle(shop, line, who) })); }       // marked as asked when the table says so (`events`), not before: it may refuse
    else if (b.dataset.sh === 'flip') send((s, shop) => hideButton(shop, line));
    else if (b.dataset.sh === 'share') send((s, shop) => shareButton(s, shop, shoppers(s, me(), true).filter((x) => !apart.has(x.id)).map((x) => x.id)));
    else if (b.dataset.sh === 'help') send((s, shop) => helpButton(s, shop, line, who, qty, me()));
    else if (['pay', 'calloff', 'pledge', 'unpledge'].includes(b.dataset.sh)) {
      const jid = b.closest('[data-joint]').dataset.joint, k = b.dataset.sh;
      send((s, shop) => { const j = jointRows(s, shop, who, me(), mayAct()).find((x) => x.id === jid); return !j ? null : k === 'pay' ? j.pay : k === 'calloff' ? j.cancel : k === 'pledge' ? pledgeButton(s, shop, jid, who, pledge[jid], me()) : { why: '', action: { type: 'chipIn', actor: who, shop: shop.id, joint: jid, share: 0 } }; });
    }
  });
  wrap.addEventListener('change', (ev) => { if (ev.target.id === 'sh-skill') { hag.skill = ev.target.value; draw(); } if (ev.target.id === 'sh-who') { who = ev.target.value; cc = {}; draw(); } const k = ev.target.dataset.xc; if (k === 'from') { cc = { from: ev.target.value, to: cc.to }; draw(); } if (k === 'to') { cc.to = ev.target.value; draw(); } const x = ev.target.dataset.share; if (x) { if (ev.target.checked) apart.delete(x); else apart.add(x); draw(); } });
  // Typing how many coins changes the button's words and reason in place, so the field under the finger is not drawn again.
  wrap.addEventListener('input', (ev) => {
    if (ev.target.id === 'sh-find') {                       // the cards are hidden where they stand, so the box under the finger is not drawn again
      find.text = ev.target.value;
      for (const r of drawn) wrap.querySelector(`[data-line="${CSS.escape(r.id)}"]`).closest('li').hidden = !wanted(r, find);
      $('sh-none').hidden = drawn.some((r) => wanted(r, find)); delete wrap.dataset.sig; return;
    }
    if (ev.target.dataset.xc === 'n') {                     // the words and buttons change in place, under the box being typed in
      cc.n = ev.target.value;
      const s = state(), e = s.entities[who]; paintChange(wrap.querySelector('.sh-change'), e.coins, cc, ccWhy(s, shopNow(), e)); delete wrap.dataset.sig; return;
    }
    if (ev.target.id === 'sh-dc') { hag.dc = ev.target.value; delete wrap.dataset.sig; return; }
    if (ev.target.id === 'sh-price') { hag.price = ev.target.value; delete wrap.dataset.sig; return; }
    const pk = ev.target.dataset.pledge;
    if (pk) {
      const box = ev.target.closest('[data-joint]'), id = box.dataset.joint; (pledge[id] ??= {})[pk] = ev.target.value;
      const b = pledgeButton(state(), shopNow(), id, who, pledge[id], me()), go = box.querySelector('[data-sh="pledge"]'), why = box.querySelector('[data-pwhy]');
      go.textContent = b.words; go.disabled = !!b.why; why.textContent = b.why; why.hidden = !b.why || !b.action.share; delete wrap.dataset.sig; return;
    }
    const k = ev.target.dataset.coin; if (!k) return;
    want[k] = ev.target.value;
    const b = takeButton(state(), shopNow(), line, who, { coins: want }, me()), go = wrap.querySelector('.sh-go'), why = $('sh-why');
    go.textContent = b.words; go.disabled = !!b.why; why.textContent = b.why; why.hidden = !b.why; delete wrap.dataset.sig;
  });
  wrap.addEventListener('keydown', (ev) => {
    ev.stopPropagation();                                   // the map's keys do not walk the party behind the counter
    if (ev.key === 'Escape') { ev.preventDefault(); if (line) back(); else close(); }
    if (ev.key !== 'Tab') return;
    const all = [...wrap.querySelectorAll('button, select, input')].filter((x) => !x.disabled), first = all[0], last = all.at(-1);
    if (ev.shiftKey && (ev.target === first || ev.target.id === 'sh-name')) { ev.preventDefault(); last.focus(); } else if (!ev.shiftKey && ev.target === last) { ev.preventDefault(); first.focus(); }
  });
  row.addEventListener('click', (ev) => { const b = ev.target.closest('[data-shop]'); if (b) show(b.dataset.shop); });
  $('shop-look').onclick = () => { if (told) show(told.shop, told.at); };
  $('shop-later').onclick = hush;

  function tell(what, words) { told = what; $('shop-says').textContent = words; note.hidden = false; clearTimeout(timer); timer = setTimeout(hush, TOAST_MS); }
  // After every update, with its events.
  function events(evs) {
    if (!isPlayer() && !isDM()) return;
    for (const ev of evs ?? []) {
      if (ev.type === 'checkAsked' && ev.about && ev.by !== 'dm') {       // the player who asked is sent this too
        const mark = answerMark((state().shops ?? []).find((x) => x.id === ev.about.shop), ev.about.line, ev.actor, state().clock);
        asks.add(askKey(ev.about.shop, ev.about.line, ev.actor), { shop: ev.about.shop, line: ev.about.line, who: ev.actor, skill: ev.skill, mark }); if (!isDM()) answered = true;
        if (isDM() && !state().encounter) tell({ shop: ev.about.shop, at: { who: ev.actor, line: ev.about.line } }, askedToHaggle(ev, name, now().map((x) => dmShop(state(), x))));
      }
      if (ev.type === 'quoted') { answered = true; asks.delete(askKey(ev.shop, ev.line, ev.for)); if (ev.for === who) hag = {}; }
      if (ev.type === 'bought') asks.delete(askKey(ev.shop, ev.line, ev.id));       // bought without waiting: nothing waits for the DM
      if (ev.type === 'goodsRevealed') { if (!fresh.has(ev.shop)) fresh.set(ev.shop, new Set()); fresh.get(ev.shop).add(ev.line); }
      if (ev.type !== 'shopShown' || isDM() || open !== null || state().encounter || !now().some((x) => x.id === ev.shop)) continue;
      tell({ shop: ev.shop }, openWords(ev.name, now().find((x) => x.id === ev.shop)?.kind));
    }
    if ((evs ?? []).some((ev) => ['bought', 'sold', 'took'].includes(ev.type) && (ev.id === who || ev.split))) { answered = true; qty = 1; want = {}; }
    { const got = gotWords(evs, isPlayer() ? shoppers(state(), me(), false) : [], name, now()); if (got) toast(got); }
    const changed = (evs ?? []).some((ev) => ev.type === 'coins' && ev.why === 'exchange' && ev.id === who);
    if (changed) { answered = true; changing = false; cc = {}; if (open !== null) draw(); }       // done: the line closes
    for (const ev of evs ?? []) {
      if (ev.type === 'jointOpened' && ev.buyer === who) { answered = true; line = null; }       // the strip says the rest
      if (ev.type === 'pledged' && ev.who === who) { answered = true; delete pledge[ev.joint]; }
      if (ev.type === 'equip' && ev.id === who) answered = true;
    }
  }
  function refresh() {
    const s = state(), fight = !!s?.encounter, list = fight ? [] : now();
    asks.prune(s?.shops ?? [], s?.clock);
    const html = list.map((x) => `<button type="button" class="menu-row" data-shop="${esc(x.id)}"><span class="mr-sym" aria-hidden="true">${icon(x.kind === 'loot' ? 'valuable' : 'gear')}</span><span class="mr-name">${esc(x.name)}</span><span class="mr-sum">${isDM() ? esc(shownRow(x)) : x.kind === 'loot' ? 'Things to take' : 'Shop'}</span><span class="mr-chev" aria-hidden="true">&rsaquo;</span></button>`).join('');
    if (row.dataset.sig !== html) { row.dataset.sig = html; row.innerHTML = html; }
    row.hidden = !list.length;
    if (told && !list.some((x) => x.id === told.shop)) hush();
    if (open !== null) { if (fight) close(); else draw(); }       // a fight closes it (Decision 8); a shop taken back closes itself in `draw`
  }
  function reset() { fresh.clear(); asks = askStore(windowStorage(), me()); forgetNames(); hush(); close(); }
  // The DM's unanswered asks for "Waiting for you", and the way back to one (#2447).
  const waiting = () => (isDM() && state() ? askLines(asks, state(), name) : []);
  const look = (key) => { const a = waiting().find((x) => x.key === key); if (a) show(a.shop, { who: a.who, line: a.line }); };
  return { events, refresh, reset, open: show, close, waiting, look };
}
