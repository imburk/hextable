// Which name labels keep their name (#1845). With heroes and foes in one heap the names overlap ("GargoyleJed"), and a player reads a
// name to know which creature to tap. Where two names would be drawn over each other the more important one keeps its name; the other
// keeps its bar and its marks (the label draws its name in no colour: the words stay in the page for a screen reader) and gets the
// name back as soon as there is room. A place pill ("Sea cave (-140 ft)") gives way to any creature's name in the same way.
// The height tag ("up 10 ft") is a button and is never taken away: it is not handled here.
// #2446: a numbered name ("Goblin Warrior 2") that has no room whole is tried again as its number alone ("2"), so that creatures of one kind can still be told apart.
//
// Pure: no page, no clock. The renderer (render-three.js) measures a label's sizes when its words change, not every frame, and calls
// `keepNames` once a frame with the places they are drawn at. It imports nothing, so Node tests it as it is.

// Room, in pixels, a name that has lost its place must have around it before it comes back. A name that has it needs none: that is the
// hysteresis that keeps a label from flickering while the camera moves or a creature walks.
export const MARGIN = 6;
// A name that has its place beats another of the same importance unless the other is this much nearer the eye (a share of the distance).
export const STICK = 0.85;

// Importance, lowest first: the creature the keys marked, the one whose turn it is, the selected one, a player's own heroes (#2450, `hl.own`), those an armed action lit,
// the others (by distance to the eye), the dead last.
export const TIER = { marked: 0, turn: 1, selected: 2, yours: 2.5, lit: 3, rest: 4, dead: 5, mark: 6 };
// #2022 (adventure-places.md, Decision 5): a module's mark on the DM's map is an item `{ id, mark: true, name }` (`name` its drawn box). It ranks below every name and pill: it is drawn only where it
// meets no kept name, no drawn pill and nothing a label never takes away (its words, button, bar), and it takes nothing from any label. `keepNames` answers the marks kept in `marks`.
export function tierOf(id, hl = {}, dead = false) {
  const s = String(id), is = (x) => x !== null && x !== undefined && String(x) === s, has = (l) => Array.isArray(l) && l.some(is);
  if (is(hl.marked)) return TIER.marked;
  if (is(hl.turn)) return TIER.turn;
  if (is(hl.selected)) return TIER.selected;
  if (is(hl.asked) || has(hl.targets) || has(hl.allies)) return TIER.lit;       // #2343: `asked`, the creature a question that is up is about
  return dead ? TIER.dead : has(hl.own) ? TIER.yours : TIER.rest;
}

// Whether two rectangles { x, y, w, h } come within `pad` pixels of each other (pad 0: they share some area).
export const meets = (a, b, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

// #2446: the number at the end of the name this viewer is sent, or null. It is the short form of that name.
export const numberOf = (name) => /\s(\d+)$/.exec(String(name ?? ''))?.[1] ?? null;
// Where the short form is drawn: on the name's own line, in its middle (style.css). A number's width is worked from the line's height, a little generous, so nothing more is
// measured; a word's (#2450) cannot be guessed that way: the renderer measures it (`wide`) when the label's words change.
export function shortRect(name, short, wide) {
  if (!name || !short) return null;
  const w = Math.min(name.w, wide > 0 ? wide : name.h * (0.5 * short.length + 0.3));
  return { x: name.x + (name.w - w) / 2, y: name.y, w, h: name.h };
}

// ---------- telling the heroes apart (#2450) ----------
// A hero: a character of the party (a companion, a familiar, a foe and a stranger are not).
export const isHero = (e) => e?.side === 'party' && e.kind === 'pc';
// Every hero this viewer is told of: here, kept in another place (`away` for a player, `parked` for the DM).
const heroesOf = (S) => [S?.entities, S?.away && Object.fromEntries(Object.entries(S.away).map(([id, a]) => [id, { ...a.record, id }])), ...Object.values(S?.parked ?? {}).map((r) => r.entities)]
  .flatMap((m) => Object.values(m ?? {})).filter(isHero);
// The short form of a hero's name is its first word. Only a word no other hero's name begins with (capitals aside), so two heroes never show the same. Returns a Map id -> word; the
// renderer shows it only where it is shorter than what the label says.
export function shortNames(S) {
  const heroes = heroesOf(S).map((e) => [e.id, String(e.name ?? '').trim().split(/\s+/)[0]]), n = new Map(), key = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]+$/u, '');
  for (const [, w] of heroes) n.set(key(w), (n.get(key(w)) ?? 0) + 1);
  return new Map(heroes.filter(([, w]) => w && n.get(key(w)) === 1));
}
// A hero's own colour, on the base under its figure, under its name and on its row of the turn list (never alone: the name or its first letter goes with it). Given in the order the heroes
// joined (the ready-made ones have words for ids, the others `pc<number>`, rising), so a hero who joins later changes nobody's colour and a reload changes none. Bright enough to be seen on
// the ground, and no red: red is a foe's. Past the last colour they come round again, and the names tell.
export const HERO_COLOURS = ['#2f7df0', '#ff9416', '#ee62c8', '#16d3c0', '#f4ee3e', '#9a5cf0', '#9fe4ff', '#a8652c', '#b6e81c', '#26262e', '#ffffff', '#8a8f9c'];
export function heroColours(S) {
  const joined = (id) => { const m = /^pc(\d+)$/.exec(id); return m ? Number(m[1]) : -1; };
  const ids = [...new Set(heroesOf(S).map((e) => String(e.id)))].sort((a, b) => joined(a) - joined(b) || (a < b ? -1 : a > b ? 1 : 0));
  return new Map(ids.map((id, i) => [id, HERO_COLOURS[i % HERO_COLOURS.length]]));
}
// The heroes that are this player's own to pick out of a crowd: none for the DM, and none where every hero is theirs (there is nothing to tell them from).
export function ownHeroes(S, { dm = false, mine = () => false } = {}) {
  const heroes = Object.values(S?.entities ?? {}).filter(isHero), own = dm ? [] : heroes.filter(mine);
  return own.length < heroes.length ? own.map((e) => e.id) : [];
}

// items: [{ id, tier, dist, name, short, pill, follow, parts, bars, named, shorted, pilled, followed }] for the labels drawn now. `name`, `pill` and `follow` are rectangles in screen
// pixels (null: nothing to draw, or not measured yet); `parts` and `bars` are lists of them: what else the label draws and never takes away. `parts` are the words
// and the button (its marks but "Following", its height tag): words over words cannot be read, so they count against the names of every other creature. `bars` are
// its bar and its breath bar: they count only when the label is drawn above the name, that is, when its own name was kept first (#1851). `named`, `pilled` and `followed`
// say whether the name, the pill and the "Following" mark were drawn last frame. `short` is where the name's number alone would be drawn (`shortRect`; none: no number), `shorted` whether it was.
// Returns { names, shorts, pills, follows, z }: sets of the ids that keep the name, draw its number instead, keep the pill, the mark, and z, the stacking of the labels that keep their name (id -> number,
// the more important the higher): a kept name is drawn over the labels that lost theirs, so a bar behind it takes nothing away, and over the less important kept ones.
// A label with no name rectangle always keeps its name. The turn's, the selected and the armed action's names (tier lit or better) win over every part.
// #1978: the lead mark is among the `parts`, so a pill (below) and a name that is not a lit one give way to it.
export function keepNames(all0, { margin = MARGIN, stick = STICK } = {}) {
  const items = all0.filter((it) => !it.mark), placeMarks = all0.filter((it) => it.mark);
  const eff = (it) => it.dist * (it.named ? stick : 1);
  const order = [...items].sort((a, b) => a.tier - b.tier || eff(a) - eff(b) || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
  const hit = (r, list, pad) => list.some((q) => meets(r, q, pad));
  const names = new Set(), pills = new Set(), follows = new Set(), z = new Map(), drawn = [], kept = [];
  for (const it of order) {
    const pad = it.named ? 0 : margin, mine = it.tier <= TIER.lit;
    if (!it.name || (!hit(it.name, drawn, pad) && (mine || !(items.some((o) => o !== it && hit(it.name, o.parts ?? [], pad)) || kept.some((o) => hit(it.name, o.bars ?? [], pad)))))) {
      names.add(it.id); kept.push(it); z.set(it.id, items.length - order.indexOf(it) + 1); if (it.name) drawn.push(it.name);
    }
  }
  // #2446: a second try, in the same order, for the names that lost their place: the number alone, by the same rules and with the same margin before it comes back. It is tried only
  // after every whole name has its place, so it never takes one. A short label is stacked under every whole name (z 1).
  const shorts = new Set(), sooner = (a, b) => a.tier - b.tier || a.dist * (a.shorted ? stick : 1) - b.dist * (b.shorted ? stick : 1) || (String(a.id) < String(b.id) ? -1 : 1);
  for (const it of items.filter((o) => o.short && !names.has(o.id)).sort(sooner)) {
    const pad = it.shorted ? 0 : margin;
    if (!hit(it.short, drawn, pad) && (it.tier <= TIER.lit || !(items.some((o) => o !== it && hit(it.short, o.parts ?? [], pad)) || kept.some((o) => hit(it.short, o.bars ?? [], pad))))) {
      shorts.add(it.id); kept.push(it); z.set(it.id, 1); drawn.push(it.short);
    }
  }
  // What gives way, in turn: the level pill, then "Following". A pill gives way to a kept name and (#1978) to the words and buttons of another creature, which are never
  // taken away: the lead mark ("★ Zaarth leads"), a "Dying" or "Prone" chip, a height tag. The selected creature's own plate lay over Zaarth's mark on a crowded phone, and a
  // plate that gives way is clear for a moment (it comes back with room), a mark that is gone leaves nobody leading. "Following" gives way to a kept name, to the parts and
  // bars of another creature, and (#1978) to a pill that is drawn: a follower's mark is the one that goes when it is crowded, and the leader's mark (a part, kept) is what
  // says who leads; so the follower chips of a crowd are folded into that one. A creature's own pill and parts never count against its own mark.
  const all = (o) => [...(o.parts ?? []), ...(o.bars ?? [])];
  for (const it of items) {
    if (!it.pill || !(drawn.some((r) => r !== it.name && r !== it.short && meets(it.pill, r, it.pilled ? 0 : margin)) || items.some((o) => o !== it && hit(it.pill, o.parts ?? [], it.pilled ? 0 : margin)))) pills.add(it.id);
  }
  const plates = items.filter((o) => o.pill && pills.has(o.id));
  for (const it of items) {
    const pad = it.followed ? 0 : margin;
    if (!it.follow || (!drawn.some((r) => r !== it.name && r !== it.short && meets(it.follow, r, pad)) && !items.some((o) => o !== it && hit(it.follow, all(o), pad)) && !plates.some((o) => o !== it && meets(it.follow, o.pill, pad)))) follows.add(it.id);
  }
  const marks = new Set();
  for (const m of placeMarks) if (m.name && !drawn.some((r) => meets(m.name, r)) && !plates.some((o) => meets(m.name, o.pill)) && !items.some((o) => hit(m.name, all(o), 0))) marks.add(m.id);
  return { names, shorts, pills, follows, z, marks };
}

// A name whole on the screen (#1858). A label is centred on its creature, so one near the edge hangs over it ("ed Flying Sword 3"). `shiftIn` is how far to move
// the label (its box `w` wide, centred on `x`) sideways to lie inside [lo, hi], the clear part of the screen less the TV margin: inward by as much as it overhangs.
// A label wider than the room is put against the left side (the name starts there). A creature that is off the screen (x outside [0, vw]) is not moved, and the move
// fades out over `ramp` pixels beyond the edge, so that a creature walking off the screen does not make its label jump (no flicker while the camera turns).
// Pure: the renderer calls it once a label a frame with sizes it measured earlier, and `keepNames` then judges the moved place.
export function shiftIn(x, w, lo, hi, vw = hi, ramp = w) {
  const out = x < 0 ? -x : x > vw ? x - vw : 0, f = out >= ramp ? 0 : 1 - out / (ramp || 1);
  if (f <= 0 || !(w > 0)) return 0;
  const l = x - w / 2, r = x + w / 2;
  const d = w > hi - lo ? lo - l : l < lo ? lo - l : r > hi ? hi - r : 0;
  return d * f;
}

// #1945 (table-ui.md T3b, "The lead"): who leads the party now. A leader is a living party member the party is following outside a fight; the state a viewer
// is sent already holds `follow` on each follower, so nothing more is sent. Returns a Set of ids (empty in a fight, where nobody falls in line).
export function leaderIds(S) {
  const out = new Set();
  if (!S || S.encounter) return out;
  for (const x of Object.values(S.entities ?? {})) if (x.side === 'party' && !x.dead && !x.hidden && x.follow && x.follow !== x.id && S.entities[x.follow]) out.add(x.follow);
  return out;
}
// #1945: the marks on a creature's pawn label, in the order they are drawn (render-three.js keeps the words, MARKS). `leaders` is leaderIds(S), worked out once for all the pawns.
export function labelMarks(S, e, leaders) {
  if (e.dead) return [];
  return [e.hp <= 0 && !e.cond.stable && 'dying', e.cond.prone && e.hp > 0 && 'prone', e.cond.dodging && 'dodging', e.follow && !S.encounter && 'following', !S.encounter && leaders.has(e.id) && 'leading'].filter(Boolean);
}
// #1962: the words of the lead mark. A label that kept its name says "★ Leading" under it as before; one that lost its name (a nearer or more important name was
// drawn over it) has nothing left to say whose mark it is, and the name of another hero kept beside it reads as the owner. So the mark names its leader: "★ Zaarth leads".
// A long name is cut to its first word (and that to 12 letters) so the mark stays short on a phone.
export function leadWords(name, nameless) {
  if (!nameless) return '★ Leading';
  const full = String(name ?? '').replace(/\s*\(.*$/, '').trim();       // no form in brackets ("Wren (Brown Bear)"): who leads is the one in the party
  const w = full.length > 12 ? full.split(/\s+/)[0] : full, short = w.length > 12 ? `${w.slice(0, 11)}…` : w;
  return short ? `★ ${short} leads` : '★ Leading';
}

// #2084 (#2029 item 4, the 20 Dec rehearsal): a smite's damage and the weapon's came over one foe at the same moment and their numbers were drawn on each other, unread. A number that rises over a creature
// waits until the one before it over the same creature has risen `FLOAT_GAP` seconds. `free` (a Map the page keeps) holds when each creature's next number may start; `now` and the answer are in seconds,
// `base` the delay the number had already (the stagger of an update played at once). Answers the delay to give the number.
export const FLOAT_GAP = 0.5;
export function floatDelay(free, id, now, base = 0, gap = FLOAT_GAP) {
  const at = Math.max(now + base, free.get(id) ?? -Infinity);
  free.set(id, at + gap);
  return at - now;
}

// #2457: a creature that saves and is hurt all the same: "Saved" and the number come on the same beat, and the time `floatDelay` leaves between them is only a few pixels of rise from the DM's
// distance, so they were drawn on each other. They are one number, "Saved −11". `events` are the update's, `ev` one of them. Answers the text to float for it: `text` as it was, that joined
// text for the damage the save answers, or null for a "Saved" the number says. Nothing between the two may start another matter (an attack, a cast, an action, a turn, the creature's next save).
const NEW_MATTER = ['attack', 'cast', 'act', 'turn'];
export function savedFloat(events, ev, text) {
  const saved = ev.type === 'save' && ev.success;
  if (!saved && !(ev.type === 'damage' && ev.amount)) return text;
  const list = events ?? [], id = saved ? ev.id : ev.target, step = saved ? 1 : -1;
  for (let i = list.indexOf(ev) + step; i >= 0 && i < list.length && list.indexOf(ev) >= 0; i += step) {
    const x = list[i];
    if (NEW_MATTER.includes(x.type)) break;
    if (x.type === 'damage' && x.target === id && x.amount) { if (saved) return null; break; }       // an earlier number has the word already
    if (x.type === 'save' && x.id === id) { if (!saved && x.success) return `Saved ${text}`; break; }
  }
  return text;
}

// #2098 (KT54 small thing 4): the damage number and the "Prone" badge of a faller were drawn on each other. Where a number (its foot at `y`, screen pixels) would be written over a label that carries a badge
// (`top`: the label's upper edge, null for none), it stands just above the label instead, rising `FLOAT_RISE` pixels over its life (`k`, 0 to 1); never pushed higher than `FLOAT_MIN`, so it stays on the screen.
export const FLOAT_RISE = 28, FLOAT_MIN = 32;
export const floatY = (y, top, k) => (top === null || top === undefined ? y : Math.min(y, Math.max(FLOAT_MIN, top - 2 - k * FLOAT_RISE)));

// #2108 (KT56 small thing 4): foes spotted together and drawn on one spot wrote the word over itself. `shown`: where the same word is already up ([{ x, y }], screen pixels); is this one on that spot?
export const onSpot = (shown, p, dx = 70, dy = 40) => shown.some((o) => Math.abs(o.x - p.x) < dx && Math.abs(o.y - p.y) < dy);
