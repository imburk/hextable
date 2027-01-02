// Rewards at the end of a fight: Experience Points and loot (docs/specs/table-ui.md, Decision 4).
//
// A fight that is won (or that the DM ends) leaves a conclusion in `state.conclusion`: the foes that
// took part with each one's XP from the pack, the party's characters who took part, bonus lines,
// each character's share and the loot lines the DM enters. Under the table setting `conclusion` the
// DM reviews it first ('dm', the default), it is published at once ('auto'), or none is made ('off').
// Until it is published players are told only that one is waiting (view.js). Publishing adds each
// share to the character's `xp`, puts each assigned loot line in its `gear`, and writes the record.
// A line that is only coins ("20 gp") goes into the purse instead, shared among the living who took part when nobody is named; a line
// that names a thing of the game is that thing (`readLoot`, exact names only: where several fit, the DM picks). `words: true` on a line
// is the DM's "keep it as plain words", and gives back the words as typed (`typed`, held while the line goes by another name). `lootPlan` says what publishing will do with a line, for the DM's form.
// Levelling up stays the DM's `levelUp` action: the engine only says who has reached the XP for it.
//
// The SRD gives each monster's XP and the XP for each level (content/srd52/advancement.js); it does not
// say how a group divides it or what a monster carries. Dividing it equally among the characters who
// took part and are alive is a table convention (setting `xpShare`: 'split', or 'full' for each the
// whole amount); loot is what the DM enters, never rolled.
import { CONTENT } from './content/index.js';
import { seenName, unknown } from './vision.js';
import { itemBase, itemName } from './derive.js';
import { DAMAGE_TYPES } from './content/schema.js';
import { COINS, MARKET_LIMITS, PURSE_MOST, addCoins, cleanPurse, formatCoins, parseCoins } from './market.js';
import { SHOP_MOST, newShop } from './shopids.js';

export const REWARD_LIMITS = { loot: 40, bonus: 20, name: 60, reason: 80, xp: 1000000, qty: 9999 };

const up = (e) => !e.dead && e.hp > 0;
const isInt = (n) => Number.isInteger(n);
const text = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '');

// The XP a character needs for each level, and the level a total reaches.
export const xpFor = (level) => CONTENT.advancement.levels[Math.max(1, Math.min(20, level | 0)) - 1].xp;
export const levelForXp = (xp) => CONTENT.advancement.levels.filter((r) => r.xp <= xp).at(-1)?.level ?? 1;

// The entries of a pack table called `t` (lower case), or else called it without the plural "s" of the first word ("potions of healing").
const calledIn = (pool, t) => {
  const all = Object.entries(pool), is = (w) => all.filter(([, d]) => d.name.toLowerCase() === w);
  const exact = is(t);
  return exact.length ? exact : is(t.replace(/^(\S+?)s\b/, '$1'));
};
const basePool = (def) => (def.base?.weapon !== undefined ? CONTENT.weapons : CONTENT.armour);
// What `spec` ({ item, base?, type?, spell? }) still needs choosing for its item, as every whole spec it could become. One entry: nothing to choose.
function finish(spec) {
  const def = CONTENT.items[spec.item];
  let out = [spec];
  const each = (key, values) => { if (spec[key] === undefined && values.length > 1) out = out.flatMap((x) => values.map((v) => ({ ...x, [key]: v }))); };
  if (def.base) each('base', Object.keys(basePool(def)).filter((id) => itemBase(def, { base: id })));
  if (def.variant === 'damageType') each('type', DAMAGE_TYPES);
  if (def.variant === 'spell') each('spell', Object.keys(CONTENT.spells));
  return out;
}
// Whether `spec` is a whole item the pack can make: what `derive` asks of a sheet's item.
export function wholeSpec(spec) {
  // Words only: `hasOwn` and a lookup would read ['longsword'] as "longsword" and put the list itself on a sheet.
  if (!['item', 'base', 'type', 'spell'].every((k) => spec[k] === undefined || typeof spec[k] === 'string') || !Object.hasOwn(CONTENT.items, spec.item)) return false;
  const def = CONTENT.items[spec.item];
  return (def.base ? !!itemBase(def, spec) : spec.base === undefined)
    && (def.variant === 'damageType' ? DAMAGE_TYPES.includes(spec.type) : spec.type === undefined)
    && (def.variant === 'spell' ? Object.hasOwn(CONTENT.spells, spec.spell) : spec.spell === undefined);
}
// The name of a whole spec, its base said where the item's own name does not ("Defender (Longsword)"): what the DM picks from.
export function specName(spec) {
  const def = CONTENT.items[spec.item], name = itemName(def, spec), base = spec.base === undefined ? null : basePool(def)[spec.base]?.name;
  return base && !name.includes(base) ? `${name} (${base})` : name;
}

// The things of the game a name can mean: `spec` when it names exactly one, `choices` (whole specs) when the DM has to say which. Names
// match whole, never by likeness; only the word after "+1" may be the end of several names ("+1 crossbow"), and that is always a choice.
// A named item that only lacks its base (Defender) is that item still, with the bases as choices.
function thingNamed(name) {
  const t = name.toLowerCase().replace(/\s+/g, ' ').trim(), found = [];
  let partial = false;
  const items = (words) => calledIn(CONTENT.items, words);
  const exact = items(t);
  for (const [item] of exact) found.push({ item });
  if (!found.length) {
    const front = /^\+\s?([123]) (.+)$/.exec(t), back = !front && /^(.+?),? \+\s?([123])$/.exec(t);
    const scroll = /^(?:spell )?scrolls?(?: of | ?: ?| (?=\())\(?([^()]+?)\)?$/.exec(t);
    const typed = /^(.+?) \((\w+)\)$/.exec(t), of = /^(potion|ring|armou?r)s? of (\w+) resistance$/.exec(t);
    if (front || back) {
      const n = front ? front[1] : back[2], word = front ? front[2] : back[1];
      const plus = (kind, more = {}) => { for (const [item] of items(`${kind}, +${n}`)) found.push({ item, ...more }); };
      if (word === 'weapon') plus('weapon');
      else if (word === 'armor' || word === 'armour') plus('armor');
      else if (word === 'shield') plus('shield');
      else {
        for (const [base] of calledIn(CONTENT.weapons, word)) plus('weapon', { base });
        const worn = word.replace(/ armou?r$/, '');
        for (const [base] of [...calledIn(CONTENT.armour, word), ...calledIn(CONTENT.armour, `${worn} armor`)].slice(0, 1)) plus('armor', { base });
        if (!found.length && word.length >= 3) {
          partial = true;
          for (const [kind, pool] of [['weapon', CONTENT.weapons], ['armor', CONTENT.armour]])
            for (const [base, d] of Object.entries(pool)) if (d.category !== 'shield' && d.name.toLowerCase().endsWith(word)) plus(kind, { base });
        }
      }
    } else if (scroll) {
      for (const [spell] of calledIn(CONTENT.spells, scroll[1])) for (const [item, d] of items('spell scroll')) if (d.variant === 'spell') found.push({ item, spell });
    } else if (of && DAMAGE_TYPES.includes(of[2])) {
      for (const [item] of items(`${of[1] === 'armour' ? 'armor' : of[1]} of resistance`)) found.push({ item, type: of[2] });
    } else if (typed && DAMAGE_TYPES.includes(typed[2])) {
      for (const [item, d] of items(typed[1])) if (d.variant === 'damageType') found.push({ item, type: typed[2] });
    }
  }
  const all = found.flatMap(finish);
  if (!all.length) return {};
  if (all.length === 1 && !partial) return { spec: all[0] };
  const lacks = exact.length === 1 && !CONTENT.items[found[0].item].variant;
  return { ...(lacks ? { spec: found[0] } : {}), choices: all };
}
// A quantity written in a thing's name, read apart (#2087): "Potion of Healing x2", "2x Rope", "2 potions of healing" (a bare leading
// number only before a pack item, so "35 gp" stays as it is). Gives { name, qty, item?, base?, type?, spell?, choices? }; a pack item goes
// by its own name. `qty`: how many of the name as written.
export function readLoot(raw, qty = 1) {
  const tail = /^(.*[^\d\s])\s+\(?[x×]\s*(\d+)\)?$/i.exec(raw), head = !tail && /^(\d+)\s*[x×]\s+(\S.*)$/i.exec(raw), count = !tail && !head && /^(\d+)\s+(\S.*)$/.exec(raw);
  const name = tail ? tail[1] : (head || count)?.[2] ?? raw, n = Number(tail ? tail[2] : (head || count)?.[1] ?? 1), { spec, choices } = thingNamed(name);
  if ((count && !spec && !choices) || !(n >= 1 && n * qty <= REWARD_LIMITS.qty)) return { name: raw, qty };
  return { name: spec ? itemName(CONTENT.items[spec.item], spec) : name, qty: n * qty, ...spec, ...(choices ? { choices } : {}) };
}

const SPEC = ['item', 'base', 'type', 'spell'];
// A line that goes by another name (or count) than the DM's words keeps those words, so that "keep as words" gives them back.
const keepTyped = (line, was) => { if (line.name !== was.name || line.qty !== was.qty) line.typed = { name: was.name, qty: was.qty }; return line; };
const specOf = (x) => Object.fromEntries(SPEC.filter((k) => x[k] !== undefined).map((k) => [k, x[k]]));
// Whether a name's reading can be the item `spec`: a name the game knows nothing by is the DM's own name for it.
function agrees(read, spec) {
  const same = (x) => x.item === spec.item && ['base', 'type', 'spell'].every((k) => x[k] === undefined || spec[k] === undefined || x[k] === spec[k]);
  if (parseCoins(read.name)) return false;
  return read.item ? same(read) : !read.choices || read.choices.some(same);
}
// A line as publishing reads it: the quantity in its name apart and the item it names, unless the DM kept it as words. An item already
// on the line stands, and a name that says something else is left as it is. (A line saved before #2087 may still hold its quantity in its name.)
function lineRead(l) {
  if (l.words) return l;
  const { choices, ...read } = readLoot(l.name, l.qty);
  if (!l.item) return { ...l, ...read };
  return agrees({ ...read, choices }, specOf(l)) ? { ...l, ...read, ...specOf(l) } : l;
}
// The coins of a line as read, all of them: null when the line is not coins, { over: true } when no purse could hold them.
function lineCoins(l) {
  const one = l.words || l.item ? null : parseCoins(l.name);
  if (!one) return null;
  const coins = Object.fromEntries(Object.entries(one).map(([k, n]) => [k, n * l.qty]));
  return Object.values(coins).some((n) => n > PURSE_MOST) ? { over: true } : { coins };
}
// Who gets which coins: the holder all of them; with no holder (or one since removed from the game), those who took part and are alive, kind by
// kind, the first taking the odd ones.
function coinShares(s, c, to, coins) {
  const ids = to && s.entities[to] ? [to] : c.party.filter((id) => s.entities[id] && !s.entities[id].dead);
  const part = (i) => Object.fromEntries(COINS.map((k) => [k, Math.floor((coins[k] ?? 0) / ids.length) + (i < (coins[k] ?? 0) % ids.length ? 1 : 0)]).filter(([, n]) => n > 0));
  return ids.map((id, i) => ({ id, coins: part(i) })).filter((x) => Object.keys(x.coins).length);
}
// The shares of every coin line, in order (null for a line that is not coins). A share that a purse cannot hold, with the lines before it, is
// marked `full`: publishing leaves it as a note on that hero's sheet and pays everyone else.
function coinPayments(s, c, loot) {
  const purses = new Map();
  return loot.map((l) => {
    const coins = lineCoins(l)?.coins;
    return coins ? coinShares(s, c, l.to, coins).map((x) => {
      const next = addCoins(purses.get(x.id) ?? cleanPurse(s.entities[x.id].coins) ?? {}, x.coins);
      if (next) purses.set(x.id, next);
      return next ? x : { ...x, full: true };
    }) : null;
  });
}
// What publishing will do with a loot line, for the DM's form: the same reading publish makes, so the two cannot differ.
//   { as: 'coins', shares: [{ id, coins, full? }] }   into the purses; `full`: that purse cannot hold it, so a note on the sheet
//   { as: 'item', spec, choices? }             that item (`choices`: it still lacks its base, which the DM may say)
//   { as: 'choose', choices }                  several things fit: until the DM picks, words
//   { as: 'words', over?, kept?, could? }      a note (`over`: more coins than a purse holds; `kept`: the DM's choice, `could`: it reads as something)
export function lootPlan(s, c, l) {
  if (l.words) return { as: 'words', kept: true, could: lootPlan(s, c, { ...l, words: undefined }).as !== 'words' };
  const read = lineRead(l), coins = lineCoins(read);
  if (coins?.over) return { as: 'words', over: true };
  if (coins) {
    const at = c.loot.findIndex((x) => x.id === l.id), before = (at < 0 ? c.loot : c.loot.slice(0, at)).map(lineRead);
    const shares = coinPayments(s, c, [...before, read]).at(-1);
    return shares.length ? { as: 'coins', shares, qty: read.qty } : { as: 'words' };
  }
  const { choices } = readLoot(l.name, l.qty), open = choices && !(read.item && wholeSpec(specOf(read))) ? choices : null;
  if (read.item) return { as: 'item', spec: specOf(read), name: read.name, qty: read.qty, ...(open ? { choices: open } : {}) };
  return open ? { as: 'choose', choices: open, qty: read.qty } : { as: 'words', name: read.name, qty: read.qty };
}

// Each character's share, from the foes that count and the bonus lines. A share the DM set by hand
// (`xp.fixed`) is kept as set. Characters who are dead (or gone) start at 0.
function share(s, c) {
  const base = c.foes.filter((f) => f.counts).reduce((n, f) => n + f.xp, 0);
  const total = base + c.xp.bonus.reduce((n, b) => n + b.amount, 0);
  const alive = c.party.filter((id) => s.entities[id] && !s.entities[id].dead);
  const each = (s.settings.xpShare ?? 'split') === 'full' ? total : alive.length ? Math.floor(total / alive.length) : 0;
  c.xp.base = base;
  for (const id of c.party) if (!c.xp.fixed.includes(id)) c.xp.per[id] = alive.includes(id) ? Math.max(0, each) : 0;
}

// At the end of a fight (engine/resolve.js, endEncounter), before the fight is cleared. `who` is the fight's
// creatures; `enc` the fight.
export function concludeFight(s, ev, result, enc, who, land = null) {
  if (result !== 'victory' && result !== 'ended') return;
  const mode = s.settings.conclusion ?? 'dm';
  if (mode === 'off') return;
  const party = who.filter((e) => e.side === 'party' && e.kind === 'pc').map((e) => e.id);
  // Every foe counts unless it is still up, a foe's companions too (companions.md, amendment A3): a summon block's
  // XP of 0 stays 0, and the DM may untick any. One the party saw vanish in the fight is kept by the fight (`gone`,
  // resolve.js, vanish) and counts as a death does; one that vanished unseen is a dead husk among `who`. So seen,
  // unseen, killed or vanished, a foe counts the same, once.
  const xpOf = (tpl) => CONTENT.monsters[tpl]?.xp ?? 0, xpNow = (e) => (e.legend?.lair && Number.isInteger(e.legendary?.lair?.xp) ? e.legendary.lair.xp : xpOf(e.tpl)), ids = new Set(who.map((e) => e.id));
  const foes = [
    ...who.filter((e) => e.side === 'foe').map((e) => ({ id: e.id, name: e.name, tpl: e.tpl ?? null, xp: xpNow(e), counts: !up(e) })),
    ...(enc.gone ?? []).filter((g) => !ids.has(g.id)).map((g) => ({ id: g.id, name: g.name, tpl: g.tpl, xp: xpOf(g.tpl), counts: true, gone: true, shown: g.shown })),
  ];
  const c = { id: enc.id, fight: enc.id, result, rounds: enc.round, where: enc.where ?? null, foes, party,
    xp: { base: 0, bonus: [], per: {}, fixed: [] }, loot: [], next: 1, published: false };
  // Rewards the DM has not settled are never lost (#2459): `p` takes in what this fight has to give. A foe `p` already counts is not counted again.
  const p = s.conclusion && !s.conclusion.published ? s.conclusion : null;
  if (p) c.foes = c.foes.filter((f) => !p.foes.some((o) => o.id === f.id && o.counts));
  share(s, c);
  // A foe the party knows nothing of is marked now (publishing reads it afresh): it must not make players' wait line show (#2443).
  for (const f of c.foes) if (s.entities[f.id] ? unknown(s, s.entities[f.id]) : !f.gone) f.seen = false;
  const nothing = p && nothingToGive(c);            // then `p` stays as it is, not even published under 'auto'
  if (p) s.conclusion = nothing ? p : carry(s, p, c);
  else s.conclusion = c;
  ev.push({ type: 'conclusionReady', fight: s.conclusion.fight });
  if (mode === 'auto' && !nothing) publish(s, ev, land);
}

// The waiting rewards `p` with those of the fight just over, `c`: one card, `p`'s lines and the DM's edits kept. Players are told a waiting card's `fight`, so it takes the new
// fight's only when that gives something the party knows of; else an unseen death would show in it. A share set by hand takes the new fight's on top (one set to 0 stays 0).
function carry(s, p, c) {
  const head = c.foes.some((f) => f.counts && f.seen !== false) ? c : p;
  const next = { ...p, id: head.id, fight: head.fight, result: head.result, where: head.where, rounds: p.rounds + c.rounds,
    foes: [...p.foes.filter((o) => !c.foes.some((f) => f.id === o.id)), ...c.foes], party: [...new Set([...p.party, ...c.party])] };
  for (const id of next.xp.fixed) if (next.xp.per[id] > 0) next.xp.per[id] = Math.min(REWARD_LIMITS.xp, next.xp.per[id] + (c.xp.per[id] ?? 0));
  share(s, next);
  return next;
}

// Whether pending rewards hold nothing yet (a fight the DM ended with nothing defeated, #2443): no line stands over the map for
// them. The DM can still open the card from the DM tab and add to it. `foes`: which foes count toward it.
export const nothingToGive = (c, foes = c.foes) => !foes.some((f) => f.counts) && !c.loot.length && !c.xp.bonus.length
  && !c.xp.fixed.some((id) => c.xp.per[id] > 0);

// Publish: shares into `xp`, assigned loot into `gear`, the record into the timeline.
// A loot line that names a magic item of the pack (`item`) lands on a built character's sheet as that item, through
// `land` (engine/sheets.js, landItem); a character typed in by hand, or a sheet that cannot take it, gets its name in `gear`.
function publish(s, ev, land = null) {
  const c = s.conclusion, loot = c.loot.map(lineRead).map((l) => (l.to && !s.entities[l.to] ? { ...l, to: null } : l));      // the record names no holder who is gone
  const shares = coinPayments(s, c, loot);
  // Who the party knew of, now: the published record names only those (view.js shapes it per viewer).
  // One the party saw vanish (`gone`: in the fight, or after the fight's end and before this) it knew of, as `shown`.
  for (const f of c.foes) f.seen = s.entities[f.id] ? !unknown(s, s.entities[f.id]) : !!f.gone;
  for (const id of c.party) {
    const e = s.entities[id], n = c.xp.per[id] ?? 0;
    if (!e || e.kind !== 'pc') continue;
    const was = e.xp ?? xpFor(e.level), total = was + n;
    e.xp = total;
    if (n) ev.push({ type: 'xp', id, amount: n, total });
    const reach = levelForXp(total);
    if (reach > (e.level ?? 1) && reach > levelForXp(was)) ev.push({ type: 'levelReady', id, level: reach });
  }
  c.loot = loot;
  const paid = new Map();          // hero -> the coins that went into the purse
  for (const x of shares.flatMap((list) => list ?? [])) {
    const e = s.entities[x.id];
    if (x.full) {
      const item = `${formatCoins(x.coins)} (the purse is full)`;
      e.gear.push(item);
      ev.push({ type: 'gear', id: e.id, item, why: 'loot' });
      continue;
    }
    e.coins = addCoins(cleanPurse(e.coins) ?? {}, x.coins);
    const given = paid.get(x.id) ?? {};
    for (const [k, n] of Object.entries(x.coins)) given[k] = (given[k] ?? 0) + n;
    paid.set(x.id, given);
  }
  for (const [id, given] of paid) ev.push({ type: 'coins', id, coins: { ...s.entities[id].coins }, why: 'loot', given });
  for (const l of c.loot) {
    const e = l.to && s.entities[l.to];
    if (!e || lineCoins(l)?.coins) continue;
    if (l.item && land && e.sheet && l.qty <= 20) {
      const spec = specOf(l);
      const got = land(s, e, Array.from({ length: l.qty }, () => ({ ...spec })), ev);
      if (got) { for (const x of got) ev.push({ type: 'gear', id: e.id, item: l.name, key: x.id, pack: l.item, why: 'loot' }); continue; }
    }
    const item = l.qty > 1 ? `${l.name} x${l.qty}` : l.name;
    e.gear.push(item);
    ev.push({ type: 'gear', id: e.id, item, why: 'loot' });
  }
  c.published = true;
  ev.push({ type: 'conclusion', ...record(c) });
  // Named as players were shown them (vision.js, seenName): the chronicle is public.
  const beaten = c.foes.filter((f) => f.counts && f.seen).map((f) => (s.entities[f.id] ? seenName(s.entities[f.id]) : f.shown ?? f.name));
  const words = { victory: 'won', ended: 'ended' }[c.result] ?? c.result;
  const per = [...new Set(c.party.map((id) => c.xp.per[id] ?? 0))];
  ev.push({ type: 'chronicle', title: `A fight${c.where ? ` at ${c.where}` : ''}: ${words}`,
    text: [`${c.rounds} round${c.rounds === 1 ? '' : 's'}.`, beaten.length ? `Beaten: ${beaten.join(', ')}.` : '',
      per.length === 1 ? `${per[0]} XP each.` : `XP: ${c.party.map((id) => `${s.entities[id]?.name ?? 'someone'} ${c.xp.per[id] ?? 0}`).join(', ')}.`,
      c.loot.length ? `Found: ${c.loot.map((l) => (l.qty > 1 ? `${l.name} x${l.qty}` : l.name)).join(', ')}.` : ''].filter(Boolean).join(' '),
    tags: ['fight'], public: true, fight: c.fight });
}

// What the foes of a fight carried, for the DM's card (#1914): each foe of the fight that is down and still has a body on the
// map, with the items in its `gear` (a pack item's name as that item) and its coins as one line ("35 gp, 5 sp"). `added` is how
// many of each the loot lines already hold: the lines are matched by name and handed out foe by foe, so two daggers and one
// Dagger line show one of them added. A line that left the form in a package counts too (`packed`, written by `packageLoot`), so
// that it is not offered, and handed out, a second time. Nothing here changes the state, and publishing never takes a thing off a
// foe: the loot line is a copy, the DM's decision. The DM's card only; `playerConclusion` sends none of it.
export function foeCarry(s, c) {
  const pool = new Map();
  for (const l of [...c.loot, ...(Array.isArray(c.packed) ? c.packed : [])]) {
    if (typeof l?.name === 'string') pool.set(l.name.toLowerCase(), (pool.get(l.name.toLowerCase()) ?? 0) + l.qty);
  }
  const out = [];
  for (const f of c.foes) {
    const e = s.entities[f.id];
    if (!e || e.side !== 'foe' || up(e)) continue;
    const have = new Map(), lines = [];
    for (const g of Array.isArray(e.gear) ? e.gear : []) {
      const raw = text(String(g));
      if (!raw || raw.length > REWARD_LIMITS.name) continue;
      const { choices, ...l } = readLoot(raw), k = l.name.toLowerCase(), at = have.get(k);
      if (at) at.qty += l.qty; else { have.set(k, l); lines.push(l); }
    }
    const purse = Object.entries(e.coins ?? {}).filter(([, n]) => isInt(n) && n > 0);
    const coins = ['cp', 'sp', 'ep', 'gp', 'pp'].flatMap((k) => purse.filter(([x]) => x === k)).map(([k, n]) => `${n} ${k}`).join(', ');
    if (coins) lines.push({ name: coins, qty: 1, coins: true });
    for (const l of lines) {
      const k = l.name.toLowerCase(), took = Math.min(pool.get(k) ?? 0, l.qty);
      pool.set(k, (pool.get(k) ?? 0) - took);
      l.added = took;
    }
    if (lines.length) out.push({ id: f.id, name: e.name ?? f.name, lines });
  }
  return out;
}

// Two loot packages a player is shown do not go by one name (docs/specs/shops.md, P8 part 2): the one coming into view is numbered,
// "Spoils 2". Only packages that all of its viewers are shown count, so a name never tells anyone of a package they were not shown.
export function numberPackage(s, shop) {
  if (shop.kind !== 'loot' || shop.shown === 'none') return;
  const seen = (x) => x.shown === 'all' || (Array.isArray(x.shown) && Array.isArray(shop.shown) && shop.shown.every((u) => x.shown.includes(u)));
  const taken = new Set((s.shops ?? []).filter((x) => x !== shop && x.kind === 'loot' && seen(x)).map((x) => x.name.toLowerCase()));
  if (!taken.has(shop.name.toLowerCase())) return;
  for (let n = 2; ; n++) {
    const name = `${shop.name.slice(0, MARKET_LIMITS.name - String(n).length - 1).trimEnd()} ${n}`;
    if (!taken.has(name.toLowerCase())) { shop.name = name; return; }
  }
}

// "Make a package of these" (docs/specs/shops.md, P8 part 2): the loot lines nobody has been given become a loot package, shown to
// everyone, and leave the form; XP and the lines that have a holder stay. Coin lines are its coins, a whole item of the pack is that item,
// anything else its name, each as publishing would have read it. All of it is checked before anything changes.
export function packageable(s, c) {
  return c.loot.filter((l) => !(l.to && s.entities[l.to]));
}
function packageLoot(fail, s, c, how, ev) {
  (how && typeof how === 'object' && !Array.isArray(how) && Object.keys(how).every((k) => ['name', 'object'].includes(k))) || fail('A package takes a name and, if you like, the thing it lies at.');
  const name = how.name === undefined ? 'Spoils' : text(how.name);
  (name && name.length <= MARKET_LIMITS.name) || fail(`A name is 1 to ${MARKET_LIMITS.name} letters.`);
  how.object === undefined || s.map?.objects?.some((o) => o.id === how.object) || fail('No such object.');
  const free = packageable(s, c);
  free.length || fail('There is nothing on the form to make a package of: every line is given to someone, or there is none.');
  (s.shops?.length ?? 0) < SHOP_MOST || fail(`A table holds ${SHOP_MOST} shops at most.`);
  let coins = {};
  const lines = [];
  for (const l of free) {
    const read = lineRead(l), money = lineCoins(read);
    if (money) {
      coins = money.over ? null : addCoins(coins, money.coins);
      coins || fail(`That is more coins than a package holds (${MARKET_LIMITS.maxGp.toLocaleString('en')} of a kind).`);
      continue;
    }
    const id = `p${lines.length + 1}`;
    lines.push(read.item && wholeSpec(specOf(read)) ? { id, ...specOf(read), qty: read.qty } : { id, name: read.name, qty: read.qty });
  }
  const shop = newShop(s, { id: '', kind: 'loot', name, from: null, lists: [], lines, coins, ...(how.object !== undefined ? { at: { object: how.object } } : {}),
    overrides: {}, shown: 'all', quotes: [], joint: [], waits: {}, seq: 0 });
  numberPackage(s, shop);
  c.loot = c.loot.filter((l) => !free.includes(l));
  // What went into the package, by name, for `foeCarry`. Optional: a conclusion that never made one has no such field.
  c.packed = [...(c.packed ?? []), ...free.map((l) => ({ name: l.name, qty: l.qty }))];
  ev.push({ type: 'shopOpened', shop: shop.id, name: shop.name, kind: 'loot' }, { type: 'shopShown', shop: shop.id, name: shop.name, to: 'all', except: [] }, { type: 'conclusionEdited', fight: c.fight });
}

// The record as it is kept and sent to the DM; view.js shapes it for players.
const record = (c) => structuredClone({ fight: c.fight, result: c.result, rounds: c.rounds, where: c.where, foes: c.foes, party: c.party, xp: c.xp, loot: c.loot });

// The DM's action. { type: 'conclusion', edit: { foes?, bonus?, per?, loot? } } | { publish: true } | { skip: true } | { package: { name?, object? } }
export function rewardActions(fail, land = null) {
  return {
    conclusion(s, a, ctx, ev) {
      ctx.role === 'dm' || fail('Only the DM can settle the rewards.');
      const c = s.conclusion;
      (c && !c.published) || fail('There are no rewards waiting to be settled.');
      const forms = ['edit', 'publish', 'skip', 'package'].filter((k) => a[k] !== undefined);
      forms.length === 1 || fail('Edit, publish, skip or package the rewards: one of them.');
      if (a.package !== undefined) return void packageLoot(fail, s, c, a.package, ev);
      if (a.skip !== undefined) {
        a.skip === true || fail('Skip is true.');
        s.conclusion = null;
        ev.push({ type: 'conclusionSkipped', fight: c.fight });
        return;
      }
      if (a.publish !== undefined) {
        a.publish === true || fail('Publish is true.');
        publish(s, ev, land);
        return;
      }
      // Every change is checked on a copy first, so a refused edit changes nothing.
      const e = a.edit, next = structuredClone(c);
      (e && typeof e === 'object' && !Array.isArray(e)) || fail('Say what to change.');
      for (const k of Object.keys(e)) ['foes', 'bonus', 'per', 'loot'].includes(k) || fail(`Rewards have no "${k}" to change.`);
      if (e.foes !== undefined) {
        (e.foes && typeof e.foes === 'object' && !Array.isArray(e.foes)) || fail('Foes are { id: true or false }.');
        for (const [id, on] of Object.entries(e.foes)) {
          const f = next.foes.find((x) => x.id === id) || fail('That creature was not in the fight.');
          typeof on === 'boolean' || fail('A foe counts or it does not: true or false.');
          f.counts = on;
        }
      }
      if (e.bonus !== undefined) {
        (Array.isArray(e.bonus) && e.bonus.length <= REWARD_LIMITS.bonus) || fail(`Bonus XP is a list of at most ${REWARD_LIMITS.bonus} lines.`);
        next.xp.bonus = e.bonus.map((b) => {
          (b && typeof b === 'object' && isInt(b.amount) && b.amount >= 0 && b.amount <= REWARD_LIMITS.xp) || fail('Bonus XP is a whole number, 0 or more.');
          const reason = text(b.reason);
          (reason && reason.length <= REWARD_LIMITS.reason) || fail(`Give each bonus a reason of at most ${REWARD_LIMITS.reason} characters.`);
          return { id: `b${next.next++}`, amount: b.amount, reason };
        });
      }
      if (e.per !== undefined) {
        (e.per && typeof e.per === 'object' && !Array.isArray(e.per)) || fail('Shares are { character id: XP }.');
        for (const [id, n] of Object.entries(e.per)) {
          next.party.includes(id) || fail('That character was not in the fight.');
          if (n === null) { next.xp.fixed = next.xp.fixed.filter((x) => x !== id); continue; }      // back to the engine's figure
          (isInt(n) && n >= 0 && n <= REWARD_LIMITS.xp) || fail('A share is a whole number of XP, 0 or more.');
          next.xp.per[id] = n;
          if (!next.xp.fixed.includes(id)) next.xp.fixed.push(id);
        }
      }
      if (e.loot !== undefined) {
        const l = e.loot;
        (l && typeof l === 'object' && !Array.isArray(l)) || fail('Loot is { add, remove, assign, set }.');
        for (const k of Object.keys(l)) ['add', 'remove', 'assign', 'set'].includes(k) || fail(`Loot has no "${k}".`);
        const holder = (to) => {
          if (to === null || to === undefined) return null;
          (typeof to === 'string' && next.party.includes(to) && s.entities[to]) || fail('Loot goes to a character who was in the fight, or to nobody.');
          return to;
        };
        if (l.remove !== undefined) {
          (Array.isArray(l.remove) && l.remove.every((id) => next.loot.some((x) => x.id === id))) || fail('No such loot line.');
          next.loot = next.loot.filter((x) => !l.remove.includes(x.id));
        }
        if (l.add !== undefined) {
          Array.isArray(l.add) || fail('Loot to add is a list.');
          for (const x of l.add) {
            (x && typeof x === 'object') || fail('A loot line has a name.');
            // `item`: a magic item of the pack (and its base, type or spell), so the line lands as that item; its name is the item's unless given.
            const def = x.item === undefined ? null : (typeof x.item === 'string' && Object.hasOwn(CONTENT.items, x.item) ? CONTENT.items[x.item] : fail(`"${String(x.item)}" is not a magic item of the pack.`));
            for (const k of ['base', 'type', 'spell']) (x[k] === undefined || (def && typeof x[k] === 'string' && x[k].length <= 40)) || fail(`A loot line's ${k} goes with a magic item.`);
            const given = x.name === undefined && def ? itemName(def, x) : text(x.name), from = x.from === undefined ? undefined : text(x.from);
            given || fail('Type what was found first.');
            given.length <= REWARD_LIMITS.name || fail(`Name each item in at most ${REWARD_LIMITS.name} characters.`);
            const count = x.qty ?? 1;
            (isInt(count) && count >= 1 && count <= REWARD_LIMITS.qty) || fail('A quantity is a whole number, 1 or more.');
            // A quantity in the name is the line's quantity, and a pack item's name is that item (#2087). One given as `item` keeps its variant's name.
            // A name that says another thing than the item sent ("Spell Scroll of Shield" with fireball) is put as the item: the line shows what will land.
            const got = readLoot(given, count), read = def && !agrees(got, specOf(x)) ? { name: itemName(def, x), qty: count } : got, { name, qty } = read;
            const spec = def ? specOf(x) : specOf(read);
            (from === undefined || from.length <= REWARD_LIMITS.name) || fail(`Say where it came from in at most ${REWARD_LIMITS.name} characters.`);
            next.loot.push(keepTyped({ id: `l${next.next++}`, name, qty, ...(from ? { from } : {}), to: holder(x.to), ...spec }, { name: x.name === undefined ? name : given, qty: x.name === undefined ? qty : count }));
          }
        }
        if (l.assign !== undefined) {
          (l.assign && typeof l.assign === 'object' && !Array.isArray(l.assign)) || fail('Assign is { loot id: character id or null }.');
          for (const [id, to] of Object.entries(l.assign)) (next.loot.find((x) => x.id === id) || fail('No such loot line.')).to = holder(to);
        }
        // How a line is read: kept as plain words or read again, or the thing the DM picked where several fit.
        if (l.set !== undefined) {
          (l.set && typeof l.set === 'object' && !Array.isArray(l.set)) || fail('Set is { loot id: how to read the line }.');
          for (const [id, how] of Object.entries(l.set)) {
            const line = next.loot.find((x) => x.id === id) || fail('No such loot line.');
            const keys = how && typeof how === 'object' && !Array.isArray(how) ? Object.keys(how) : [];
            (keys.length === 1 && keys[0] === 'words' && typeof how.words === 'boolean') || (keys.includes('item') && keys.every((k) => SPEC.includes(k)) && wholeSpec(how))
              || fail('Keep the line as words, read it again, or pick a whole item of the pack for it.');
            const was = line.typed ?? { name: line.name, qty: line.qty };
            for (const k of [...SPEC, 'words', 'typed']) delete line[k];
            if (how.words) Object.assign(line, was, { words: true });
            else {
              const { choices, ...read } = readLoot(was.name, was.qty);
              Object.assign(line, keys[0] === 'words' ? read : { name: itemName(CONTENT.items[how.item], how), qty: read.qty, ...specOf(how) });
              keepTyped(line, was);
            }
          }
        }
        next.loot.length <= REWARD_LIMITS.loot || fail(`At most ${REWARD_LIMITS.loot} loot lines.`);
      }
      share(s, next);
      s.conclusion = next;
      ev.push({ type: 'conclusionEdited', fight: next.fight });
    },
  };
}

// What a player is sent of a conclusion: that one is waiting, or the published record with only the
// foes the party knew of, the shares, the bonus lines and the loot. Never the base figure, a foe's XP
// or a foe they did not know of. `name` gives the name players know a creature by.
export function playerConclusion(c, name = (f) => f.name) {
  if (!c) return null;
  if (!c.published) return { id: c.id, fight: c.fight, pending: true, ...(nothingToGive(c, c.foes.filter((f) => f.seen !== false)) ? { empty: true } : {}) };
  return {
    id: c.id, fight: c.fight, result: c.result, rounds: c.rounds, where: c.where, published: true,
    foes: c.foes.filter((f) => f.seen).map((f) => ({ id: f.id, name: name(f), counts: f.counts })),
    party: [...c.party],
    xp: { bonus: c.xp.bonus.map((b) => ({ amount: b.amount, reason: b.reason })), per: { ...c.xp.per } },
    loot: c.loot.map((l) => ({ id: l.id, name: l.name, qty: l.qty, ...(l.from ? { from: l.from } : {}), to: l.to, ...(l.item ? { item: l.item } : {}) })),
  };
}
