// The words of the aim bar and the log that the V103 playtests found wrong or missing (#1750). Pure: plain data in, a sentence out; nothing here decides a rule.
// The engine's own refusal stays the one that refuses; these say, before the tap, who an armed attack or feature can reach and why not, and say a few things the log left out.

// A list of names for a line of words: "A", "A or B", "A, B or C", "A, B, C or 2 more". At most `most` are named.
export function nameList(names, most = 3) {
  const list = names.filter((x) => typeof x === 'string' && x);
  if (list.length <= 1) return list[0] ?? '';
  const shown = list.length > most ? list.slice(0, most) : list.slice(0, -1), last = list.length > most ? `${list.length - most} more` : list.at(-1);
  return `${shown.join(', ')} or ${last}`;
}

// An armed attack with foes in reach: "Longsword: tap a target, Goblin 1 or Wolf 1". `foes` are `{ name, cover? }` (cover: "half cover"). `rest` is what follows (the lit wall's words, a refusal's).
export function foeWords(what, foes, rest = '') {
  return `${what}: tap a target, ${nameList(foes.map((f) => (f.cover ? `${f.name} (${f.cover})` : f.name)))}${rest}`;
}

// Why an armed attack or feature has no one to tap, from the nearest foe: `near` is `{ name, feet, why? }` (`why` is the engine's own refusal for that foe when it is within reach, a wall between, say) or null
// when no foe is in the fight. `reach` is how far the attack goes, in feet. A foe out of reach is named with how far it is.
export function nobodyWords(what, reach, near) {
  if (!near) return `${what}: nobody in reach (${reach} ft)`;
  if (near.why) return `${what}: ${near.why.replace(/\.$/, '')}`;
  return `${what}: ${near.name} is ${near.feet} ft away, and it reaches ${reach} ft`;
}

// A tap on a creature the armed attack cannot reach: the engine's words for it, or ours if the engine had none to give.
export const outOfReach = (why, name, feet, what, reach) => why || `${name} is ${feet} ft away. ${what} reaches ${reach} ft.`;

// A class feature aimed at a creature (Divine Spark): how far it reaches, said before the tap, and who is in reach (`ids`: null when that is not known yet).
export function featureWords(name, far, ids) {
  if (!(far > 0)) return `${name}: tap a creature`;
  return ids === null || ids.length ? `${name}: tap a creature within ${far} ft` : `${name}: nobody within ${far} ft`;
}

// A spell or feature that waits for the die says so once on a device. A weapon attack has no die: on a phone the first tap on the foe says which attack at whom and the same foe tapped again sends it, and a mouse click sends at once.
export const DIE_HELP = 'The die is the confirm: pick a target, then tap the d20. Weapons need no die: tap the foe, then tap it again on a phone.';
// #2397: the same words while a spell is aimed, without the line about weapons.
export const dieHelp = (spell) => (spell ? DIE_HELP.slice(0, DIE_HELP.indexOf(' Weapons')) : DIE_HELP);

// #2020 (turn-from-sheet.md, Decision 3): said once on a device, at the first turn that is mine to run, since nothing stands over the die to say it.
export const TURN_HELP = 'Your turn: the die opens your sheet.';

// #2049 (dress rehearsal KT50, finding 5): does the sheet fold away when a spell is armed? Where the menu stands over the map (`columns` false: a phone upright) and the spell is aimed on the map (`aimed`), and the only thing it asks of the
// sheet is the slot (`groups`, as confirm.js has them: each with `options`, one `on`) at the lowest one that can cast it (the answer it has by itself). Any other choice (a pick, a light, a shape, a second group) keeps the sheet up to be
// made, and so does a slot already moved off the lowest: the sheet is where that is changed and read, and the die brings it back over the aim. Pure.
export function foldAnswered({ groups, aimed, columns }) {
  if (columns || !aimed || !Array.isArray(groups) || groups.length !== 1 || groups[0]?.id !== 'slot') return false;
  const first = (groups[0].options ?? []).find((o) => o && !o.why);
  return !!first?.on;
}

// A move that leaves the reach of foes who may take an Opportunity Attack: the question, answered by tapping the same hex again.
export function provokeWords(names) {
  return `Leaving ${nameList(names, 2)}'s reach can draw an Opportunity Attack. Tap again to go anyway, or Disengage first`;
}

// #2355: a foe's attack as a player reads it: "with Advantage (attacker in darkness)". Only the reasons their own screen already shows are said (what they cannot see, and how their hero stands); a reason that is
// the monster's own (a trait, a feature) stays behind the DM's screen with its dice.
const TOLD = /^(attacker (in darkness|out of sight|heavily obscured|invisible)|target (prone|restrained|unconscious|stunned|paralyzed|blinded|petrified|in darkness|out of sight|heavily obscured))$/;
export function foeHow(ev) {
  if (ev?.mode !== 'adv' && ev?.mode !== 'dis') return '';
  const why = [...new Set((Array.isArray(ev.why) ? ev.why : []).filter((x) => TOLD.test(x)))];
  return ` with ${ev.mode === 'adv' ? 'Advantage' : 'Disadvantage'}${why.length ? ` (${why.join(', ')})` : ''}`;
}

// A save in the log: "with Advantage (Pack Tactics)" when two d20 were rolled and one kept. `mode` and `why` are on the event when so; empty otherwise.
export function saveHow(ev) {
  if (ev?.mode !== 'adv' && ev?.mode !== 'dis') return '';
  const why = Array.isArray(ev.why) ? ev.why.filter((x) => typeof x === 'string' && x) : [];
  return ` with ${ev.mode === 'adv' ? 'Advantage' : 'Disadvantage'}${why.length ? ` (${[...new Set(why)].join(', ')})` : ''}`;
}

// A spell that failed to Counterspell, in the log. The view sends the spell's name only for a caster the viewer knows, and `by` only for a counterspeller they know of; `n` is the name of a creature.
// null for any other event.
export function counterWords(ev, n) {
  if (ev?.type !== 'countered') return null;
  const spell = typeof ev.name === 'string' && ev.name ? ev.name : 'spell';
  return `${n(ev.id)}'s ${spell} is countered${ev.by !== undefined ? ` by ${n(ev.by)}` : ''}.`;
}

// #1910: the strike beside an armed cantrip (#1388) is what the hero holds now: the cantrip was armed with the weapon the tap plan found then (`strike`: { foe, attack, name }), and the weapon may have changed since (put
// away, taken up, changed by a spell). `weapon` is what the plan finds now, `{ id, name }`, or null: the strike follows it, and with none the strike is gone (the chip is put away; a tap on it would send an attack the
// creature no longer has). The same strike back when it is still the one.
export function strikeFollows(strike, weapon) {
  if (!strike) return null;
  if (!weapon || typeof weapon.id !== 'string') return null;
  return weapon.id === strike.attack && weapon.name === strike.name ? strike : { ...strike, attack: weapon.id, name: weapon.name };
}

// #1820: what a map tap says when it cannot go anywhere (playtest 14 Dec, item 19: a far tap did nothing and said nothing on a phone). Short, and never about what is not on the screen.
export const TAP_WORDS = {
  void: 'Nothing there. Tap the ground.',
  noOne: 'Nobody is selected. Tap a character first.',
  notYours: (who) => `${who} is not yours to move. Tap one of your own characters.`,
  menuShut: 'The menu just closed. Tap again.',
  noCreature: (what) => `No creature there. Tap one for ${what}, or Cancel.`,
  noBody: (what) => `No body there. Tap one for ${what}, or Cancel.`,       // #2387
  follow: 'Tap a member of the party to follow.',
};
// While beats play at the pace `wait`, the first tap says what is playing and the next skips it (#1820, playtest ana21: a tap after a kill only skipped, and nothing said so). `who` is the name whose turn is on screen, or ''.
export const playingTapWords = (who) => `Playing ${who ? `${who}'s turn` : 'the last turn'}. Tap again to skip.`;

// #1884: a tap that a name took from another creature's body, or from another name, is not sent: the creature it is taken for is marked and asked, the same tap again goes (a tap elsewhere takes it back).
// "Attack Gargoyle 2, not Imp 1? Tap again." The name is said once and the verb first, so that two long names still fit two lines at 390 wide with Large text. `verb` is what the aim does ("attack", or "use Shove on");
// `touch`: the last thing used was a finger, which taps; anything else clicks, or presses Enter, as the mark's words do.
export function doubtWords({ took, other, verb = 'attack', touch = false }) {
  return `${verb[0].toUpperCase()}${verb.slice(1)} ${took}, not ${other}? ${touch ? 'Tap again.' : 'Click again, or press Enter.'}`;
}
// The hint bar's button for that question: what it sends, at a thumb's size.
export const doubtGo = (verb, took) => `${verb[0].toUpperCase()}${verb.slice(1)} ${took}`;

// ---------- #2095 (KT54) ----------
// The falls through a map object this screen was told of (`fell` with `object`): how deep, and the level landed on when that is another one, by map and object.
export function hearFalls(heard, mapId, events) {
  for (const ev of events ?? []) if (ev?.type === 'fell' && ev.object !== undefined && Number.isInteger(ev.feet)) heard.set(`${mapId}|${ev.object}`, { feet: ev.feet, level: ev.level });
  return heard;
}
// conclusion.js `tapAsk` reads the depth off the object's definition (10 ft). A deep pit's own `fall` is on the state of the DM and of a solo game only (view-map.js does not send it), so a table player's page
// takes it from a fall it was told of (`heard`), and with none (`unsure`: that player) says "at least". `ask` is any of tapAsk's words: only the open pit's are changed.
export function pitWords(ask, S, to, heard, unsure = false) {
  const m = /^Open pit, (\d+) ft\. Tap again$/.exec(ask ?? '');
  if (!m) return ask;
  const topOf = (l, at) => l.z + (l.tiles[`${at.q},${at.r}`]?.h ?? 0);
  const [pit] = S.map.objects.filter((o) => o.at.q === to.q && o.at.r === to.r).flatMap((o) => {
    const l = S.map.levels.find((x) => x.id === o.level);
    return l ? [{ o, top: topOf(l, o.at), told: heard.get(`${S.map.id}|${o.id}`) }] : [];
  }).sort((a, b) => Math.abs(a.top - (to.z ?? 0)) - Math.abs(b.top - (to.z ?? 0)) || !!(b.o.fall ?? b.told) - !!(a.o.fall ?? a.told));
  const feet = pit?.o.fall ?? pit?.told?.feet;
  if (feet === undefined) return unsure ? `Open pit, at least ${m[1]} ft. Tap again` : ask;
  // Where it lands: as the fall was told, or (DM, solo) the highest floor of another level within the depth.
  const under = pit.o.fall > 10 ? S.map.levels.filter((l) => l.id !== pit.o.level && l.tiles[`${to.q},${to.r}`]).map((l) => ({ name: l.name, z: topOf(l, to) }))
    .filter((f) => f.z <= pit.top - 10 && f.z >= pit.top - feet).sort((a, b) => b.z - a.z)[0]?.name : undefined;
  const into = String(pit.told?.level ?? under ?? '').replace(/\s*\([^)]*\)$/, '');
  return `Open pit, ${feet} ft${into ? ` into ${into}` : ''}. Tap again`;
}
// The log's words for a thing that went. "No longer has" is for the last one only: `left` is the engine's (DM, solo); table players are not sent it (view-events.js), so their page counts its own sheet (`held`).
export function goneWords(who, ev, off = '', held = 0) {
  if (ev.why === 'spell') return `${who} used up ${ev.item}.`;         // a spell's material (#2380): what was used, not what is left
  const left = ev.left ?? held;
  return left > 0 ? `${who} has ${left} ${ev.item} left.` : `${who} no longer has ${ev.item}${off}.`;
}
// Coins a spell used up (#2380): the coins event's `taken`, with the spell's name.
export const spentCoinWords = (who, ev) => `${who} used ${Object.entries(ev.taken ?? {}).map(([k, v]) => `${v.toLocaleString('en')} ${k.toUpperCase()}`).join(', ')} for ${ev.spell}.`;
// How many of the gone thing the creature still carries, by the state this screen holds. `nameOf`: derive.js `itemName` for a sheet item, or null.
export function stillHeld(S, ev, nameOf) {
  const e = S?.entities?.[ev.id];
  if (ev.key !== undefined) return (e?.sheet?.items ?? []).filter((x) => x.item === ev.pack && nameOf(x) === ev.item).length;
  return (e?.gear ?? []).filter((g) => String(g).toLowerCase() === String(ev.item).toLowerCase()).length;
}

// ---------- #2108 (KT56) ----------
// A foe the turn's hint may suggest: in a fight, only one in the order. A creature a staged fight left out as another room's (`encounter.apart`, which players are not sent) is not in it.
export const ofThisFight = (S, id) => !S?.encounter || S.encounter.order.some((o) => o.id === id);

// Who the DM's "Bring them in" would bring, asked of the engine itself: its own action, the one the button sends, run by `apply` on a copy of the game (engine/world.js `bringIn` holds the rule).
// `ids`: the party members outside the fight. -> { can: [ids], cannot: [{ id, why }] }, `why` the engine's note or '' where it gave none; null where the copy cannot answer (a question waits).
export function whoJoins(S, ids, apply) {
  try {
    const work = structuredClone({ ...S, timeline: [] }), r = apply(work, { type: 'joinFight' }, { role: 'dm' });
    if (!r.ok) return null;
    const can = ids.filter((id) => work.encounter?.order.some((o) => o.id === id));
    return { can, cannot: ids.filter((id) => !can.includes(id)).map((id) => ({ id, why: r.events.find((e) => e.type === 'note' && e.why === 'joinFight' && e.id === id)?.text ?? '' })) };
  } catch { return null; }
}
// Why the rest stay out, in one line each reason: "Jed and Ventus are too far to be brought in: walk into the fight to join." `list`: [{ name, why }].
export function cannotWords(list) {
  const by = new Map();
  for (const { name, why } of list) {
    const rest = why.startsWith(`${name} `) ? why.slice(name.length + 1) : "can't be brought in now.";
    by.set(rest, [...(by.get(rest) ?? []), name]);
  }
  return [...by].map(([rest, n]) => `${n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)} ${rest.replace(/^is /, 'are ')}` : `${n[0]} ${rest}`}`).join(' ');
}

// ---------- #2137 ----------
// Dark under the sight rules `rooms` and `los`. A player's view there carries no light (view-map.js sends it under `light` only), so nothing here judges where it is dark: the words come from what the player
// was already sent, the `why` of an attack (the engine's "target in darkness", "attacker in darkness") and the `lightBand` event of a place lit by the hour. Under `light` the aim line and the Explore row say it.
// `heroes` are `{ name, lit, darkvision, torch }`: `torch` is the label of the light they could light ("Light a torch"), or null when they carry none. `magic`: a magical Darkness is up, which no torch lights.
const bothNames = (n) => (n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`);
const torchTip = (heroes) => { const l = [...new Set(heroes.map((x) => x.torch).filter(Boolean))]; return l.length ? ` ${l.length > 1 ? 'Light a torch or lamp' : l[0]} (Items).` : ' A torch or lamp would help.'; };
export const saysDark = (settings) => (settings?.sight ?? 'rooms') !== 'light';
// The attack that darkness made worse for a hero of this screen: { hero, foe, kind: 'dis' | 'adv' } or null. `isHero(id)`: one of this screen's own.
export function darkAttack(ev, isHero) {
  if (ev?.type !== 'attack' || !Array.isArray(ev.why) || ev.actor === null) return null;
  if (ev.mode === 'dis' && ev.why.includes('target in darkness') && isHero(ev.actor)) return { hero: ev.actor, foe: ev.target, kind: 'dis' };
  if (ev.mode === 'adv' && ev.why.includes('attacker in darkness') && isHero(ev.target)) return { hero: ev.target, foe: ev.actor, kind: 'adv' };
  return null;
}
export function darkAttackWords({ kind, hero, foe, magic = false }) {
  return `Too dark for ${hero.name} to see ${foe}: ${kind === 'dis' ? 'Disadvantage' : 'it attacks with Advantage'}.${hero.lit || magic ? '' : torchTip([hero])}`;
}
// Night has fallen on a place lit by the hour: the heroes with no light and no Darkvision are named. '' when there is nothing to say (not night, a moonlit table where it is only dim, everyone can see).
export function nightWords(ev, settings, heroes) {
  if (ev?.type !== 'lightBand' || ev.band !== 'night' || settings?.night === 'moon' || !saysDark(settings)) return '';
  const blind = heroes.filter((h) => !h.lit && !(h.darkvision > 0));
  return blind.length ? `It is dark outdoors. ${bothNames(blind.map((h) => h.name))} ${blind.length === 1 ? 'has' : 'have'} no light or Darkvision.${torchTip(blind)}` : '';
}

// ---------- #2139 (KT57) ----------
// A spell that may name one target again (Magic Missile's darts, Scorching Ray's rays): the ones not tapped go where the last tap went. `picked`: the taps in order; the answer is what is cast.
export const allDarts = (picked, most) => (picked.length ? [...picked, ...Array(Math.max(0, most - picked.length)).fill(picked.at(-1))] : []);
// Said before the die: "all 3 at Rat 1; tap another to split", or "1 at Rat 1, 2 at Rat 2; tap another to split". `name(id)` names a target.
export function dartWords(picked, most, name) {
  const darts = allDarts(picked, most), by = new Map();
  for (const id of darts) by.set(id, (by.get(id) ?? 0) + 1);
  const where = by.size === 1 ? `all ${darts.length} at ${name(darts[0])}` : [...by].map(([id, n]) => `${n} at ${name(id)}`).join(', ');
  return `${where}${picked.length < most ? '; tap another to split' : ''}`;
}

// The reach lit on the map holds no space of a floor the ceiling lifts out of the drawing: a tap there says that floor is hidden. `levelZ(key)`: the height of the level that space stands on.
export const tappable = (keys, levelZ, ceiling = Infinity) => keys.filter((k) => !(levelZ(k) > ceiling));

// ---------- #2249 ----------
// The DM has a foe selected on the turn of a hero nobody at the table plays: the line says whose turn it is (and why the attack cannot be made), the button makes the attack the tap was meant for.
export const dmTurnWords = (hero, foe, why = '') => `${hero}'s turn. ${foe} is selected.${why ? ` ${why.replace(/\.?$/, '.')}` : ''}`;
// `attack` is '' where there is none to name (nothing reaches); `walk` is the feet walked first, or null.
// #2254: the words say what the press does: where it lights the walk and waits, or (`arms`, a cantrip) readies the spell for the die, they do not say it attacks.
export const dmStrikeWords = (attack, hero, walk = null, arms = false) => `${arms ? `Ready ${attack} at it` : walk !== null ? `Walk ${walk} ft to it, then attack${attack ? ` with ${attack}` : ''}` : `Attack it${attack ? ` with ${attack}` : ''}`} (${hero}'s turn)`;

// The note about the health ring round the die waits while the creature it would be about is dying or dead (#2392): a first-time tip does not speak over a death.
export const ringQuiet = (e) => !!e && (!!e.dead || e.hp <= 0);

// Whether a finished Long Rest's log line is said as a toast as well (#2392).
export const restSaid = (ev, line) => ev?.type === 'rest' && !ev.short && !!line?.[0];
