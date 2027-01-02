// The rewards after a fight (docs/specs/table-ui.md, Decision 4; docs/specs/table-ui.md build notes, "Engine, part 2").
//
//   the DM:      after a won fight (or one the DM ended) the engine keeps a conclusion in `state.conclusion`. This file draws it as a form:
//                the foes with their XP and a tick for each that counts, bonus lines with a reason, each character's share, the loot lines.
//                Every edit is the `conclusion` action ({ edit }), so it is undoable and the form can be left half done and come back to
//                from the DM tab. [Show to the players] publishes it, [No rewards] skips it. In solo the one button is "Done".
//   players:     "The fight is over. The DM is working out the rewards." until it is published, and nothing else: the view sends no
//                XP, loot or foes before then. After it, the card: XP each, the bonus lines with their reasons, loot and who holds it,
//                and a note for anyone who can level up (levelling stays the DM's action).
//
// Under each loot line, and under the new one as it is typed, the form says what showing the rewards will do with it (the engine's `lootPlan`):
// coins into purses, an item of the game, a pick where several fit, or a note. "Keep as words" and "Read it again" are the engine's `loot.set`.
//
// The client decides nothing: totals, shares, who counts and the refusals are the engine's. A number typed in the form is sent as typed;
// the engine says whether it is a whole number of XP. What is not a rule here (grouping "Goblin x3", thousands commas) is presentation.
import { xpFor, levelForXp, foeCarry, lootPlan, specName, packageable, nothingToGive } from './shared/rewards.js';
import { nearObject, objectName, objectShown } from './shared/engine.js';
import { formatCoins } from './shared/market.js';
import { gearWeapon } from './shared/weapons.js';
import { gearNamed } from './shared/gearnames.js';
import { levelUpHtml, levelWhyOnce, levelReady } from './levelup.js';
import { CONTENT } from './shared/content/index.js';
import { esc } from './esc.js';
import { key as cellKey, col as cellCol, pathTo } from './shared/grid.js';
import { STEP_MAX, under } from './shared/space.js';
import { objectDef } from './shared/walls.js';

const $ = (id) => document.getElementById(id);
const num = (n) => Number(n).toLocaleString('en-US');
const SEEN = 'hextable.conclusionSeen';

// ---- words, as pure functions so they can be tested from a view ----

// "Goblin warrior x3, Wolf": the foes that counted, the same name together.
export function foeLine(foes) {
  const n = new Map();
  for (const f of foes ?? []) if (f.counts) { const k = f.name.replace(/ \d+$/, ''); n.set(k, (n.get(k) ?? 0) + 1); }      // the engine numbers copies ("Wolf 1"); the card counts them
  return [...n].map(([name, k]) => (k > 1 ? `${name} x${k}` : name)).join(', ');
}
// "Carried by the foes" (#1914): one row per thing a defeated foe has on it, from the engine's `foeCarry`. The DM's card only. What is left to add of a line, and the
// loot line one tap on it sends (a pack item as that item, else by name; no `from`, so nothing of the foe reaches the players).
export const carryLeft = (l) => Math.max(0, l.qty - l.added);
export const carryEdit = (l) => ({ loot: { add: [{ name: l.name, qty: carryLeft(l), ...(l.item ? { item: l.item, ...Object.fromEntries(['base', 'type', 'spell'].filter((k) => l[k] !== undefined).map((k) => [k, l[k]])) } : {}) }] } });
// #2110: what is typed into the new-bonus and new-loot boxes and not yet added, as one edit (null when both boxes are empty), so finishing the card never drops it.
// One edit is all or nothing: a half-filled line is the engine's to refuse, and the card then stays with its words. `bonus` is the bonus lines already on the card.
export function typedEdit(draft, bonus = []) {
  const amt = String(draft.bonus.amount).trim(), reason = draft.bonus.reason.trim(), name = draft.loot.name.trim(), edit = {};
  if (amt || reason) edit.bonus = [...bonus, { amount: cleaned(amt), reason }];
  if (name) edit.loot = { add: [{ name, qty: cleaned(draft.loot.qty), ...(draft.loot.to ? { to: draft.loot.to } : {}) }] };
  return edit.bonus || edit.loot ? edit : null;
}
export const lootText = (l) => (l.qty > 1 ? `${l.name} x${l.qty}` : l.name);
// #2305: what becomes of a loot line when the rewards are shown, in words. `p` is the engine's `lootPlan`; `holder` the hero it is for, or null.
export function lootWords(p, holder, nameOf) {
  const note = holder ? 'Kept as a note on the sheet.' : 'A note under Found, on no sheet.';
  if (p.as === 'coins') {
    if (holder) return p.shares[0].full ? `${holder.name}'s purse is full: kept as a note on the sheet.` : `Coins: ${formatCoins(p.shares[0].coins)} into ${holder.name}'s purse.`;
    return `Coins, shared: ${p.shares.map((x) => `${nameOf(x.id)} ${formatCoins(x.coins)}${x.full ? ' (purse full, a note on the sheet)' : ''}`).join(', ')}.`;
  }
  if (p.choices) return `Several match. Pick one, or it is ${holder ? 'kept as a note on the sheet' : 'only a note under Found'}.`;
  if (p.as === 'item') {
    if (!holder) return `${specName(p.spec)}, an item of the game. Nobody holds it, so it is only listed under Found.`;
    return holder.sheet && p.qty <= 20 ? `The item ${specName(p.spec)}, onto ${holder.name}'s sheet.` : `${specName(p.spec)}, on ${holder.name}'s gear list by name.`;
  }
  if (p.over) return `More coins than a purse holds. ${note}`;
  if (holder?.sheet && p.name && gearWeapon(p.name)) return `On ${holder.name}'s gear list: a weapon they can ready.`;
  if (holder && p.name && gearNamed(p.name, CONTENT)) return `On ${holder.name}'s gear list, to give or drop.`;      // #2404: a thing of the table arrives as a thing
  return note;
}
// The shares: one figure for all, or one per character. `nameOf(id)` gives a character's name.
// `diedOf(id)` (optional): whether a hero died, so its row can say why it got nothing (#1824). A hero who is only down gets a share, as the standing one is made (rewards.js `share`).
export function shares(c, nameOf, diedOf = () => false) {
  const rows = (c.party ?? []).map((id) => ({ id, name: nameOf(id), n: c.xp?.per?.[id] ?? 0, ...(diedOf(id) ? { died: true } : {}) }));
  const same = rows.length > 0 && rows.every((r) => r.n === rows[0].n);
  return { each: same ? rows[0].n : null, rows };
}
// A bonus line on the published card (#2080): a split bonus is the whole table's figure and says so, or it reads as each hero's beside "+N each"; with `xpShare` 'full' each hero does get it.
export const bonusWords = (amount, share = 'split') => (share === 'full' ? `+${num(amount)} XP each` : `${num(amount)} XP in all`);
export const resultLine = (c) => (c.result === 'ended' ? 'The fight has ended.' : 'The fight is won.');
// The log's line for the published record.
export function logLine(c, nameOf) {
  const s = shares(c, nameOf), bonus = (c.xp?.bonus ?? []).map((b) => `${b.amount} for ${b.reason}`);
  const xp = !s.rows.length ? '' : s.each !== null ? `${num(s.each)} XP each` : s.rows.map((r) => `${r.name} ${num(r.n)}`).join(', ');
  const found = (c.loot ?? []).map((l) => `${lootText(l)}${l.to ? ` (${nameOf(l.to)})` : ''}`);
  return `${resultLine(c)} ${[xp && `Experience: ${xp}${bonus.length ? `, including ${bonus.join(', ')}` : ''}.`, found.length && `Found: ${found.join(', ')}.`].filter(Boolean).join(' ')}`.trim();
}
// A party character's XP against the next level, from the character's own record and the SRD's table.
export function xpFact(e) {
  if (e?.kind !== 'pc' || typeof e.xp !== 'number') return '';
  return `<span>XP ${num(e.xp)}${e.level < 20 ? ` / ${num(xpFor(e.level + 1))}` : ''}</span>`;
}
export const xpToLevel = (e) => (typeof e?.xp !== 'number' ? '' : e.level < 20 ? `${num(e.xp)} of ${num(xpFor(e.level + 1))} XP for level ${e.level + 1}` : `${num(e.xp)} XP`);
// The engine's own helper says whether the XP has reached a level above the character's.
export const readyToLevel = levelReady;

// Heroes at 0 Hit Points, not Stable, not dead: what a fight's end leaves behind. Made from the fields a party creature is sent (hp, dead, cond.stable, death).
// The engine rolls a dying hero's Death Saving Throw on their turn in a fight, and after it only as time passes (a rest, travel, the `time` action,
// a failed Stabilize attempt out of a fight): nothing rolls by itself when the last foe falls.
export const dyingHeroes = (st) => Object.values(st?.entities ?? {}).filter((e) => e.side === 'party' && e.kind === 'pc' && !e.dead && e.hp <= 0 && !e.cond?.stable && !e.away);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : w.endsWith('s') ? 'es' : 's'}`;
export const tally = (e) => `${plural(e.death?.s ?? 0, 'success')} and ${plural(e.death?.f ?? 0, 'failure')}`;
export function dyingLine(list) {
  const n = list.map((e) => e.name);
  if (!n.length) return '';
  return `The fight is over, but ${n.length === 1 ? n[0] : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`} ${n.length === 1 ? 'is' : 'are'} dying.`;
}
export const dyingHow = 'Healing brings them up. Someone within 5 feet can try to stabilise them (Wisdom (Medicine) check, DC 10, the Stabilize action), or Spare the Dying makes them Stable. There is no turn out of a fight, so their Death Saving Throws are rolled for them as time passes (a rest, or the DM moving the clock on).';
// The line a player waits under while the DM works out the rewards: the others who are dying to heal or stabilise, and their own state said once, not as an order to themselves. `owns(e)`: whether this viewer plays that hero.
// #2050: `settled` is true once the line has stood a while (see `waitFresh`): the news is old, and it shrinks. #2338: it does not go, or a player has no sign that rewards are still to come.
export function waitLine(st, owns = () => false, settled = false) {
  const down = dyingHeroes(st), own = down.filter(owns), others = down.filter((e) => !owns(e));
  const parts = [settled ? 'Rewards are still to come.' : 'The fight is over. The DM is working out the rewards.'];
  if (others.length) parts.push(`${dyingLine(others).replace('The fight is over, but ', '')} Heal or stabilise them.`);
  if (own.length) parts.push('You are dying: your friends can heal or stabilise you.');
  return parts.join(' ');
}
// What a map tap says before it moves a creature, when the move cannot be undone with a step back: a climb down a drop where there is no ladder or stair, a climb up onto a roof or an upper floor, or a step onto a pit that is open.
// Lives here only because this file is the pure one the app loads at once (render-three.js is loaded later); the app asks, and a second tap on the same hex sends the move.
// `ways()` gives the places the creature may reach (`moveOptions`); it is asked only for a tap on a lower floor or an upper one above the ground. Returns the words, or null when the tap is plain.
const the = (n) => { const l = String(n).trim().toLowerCase(); return /^(the|a|an)\s/.test(l) ? l : `the ${l}`; };
export function tapAsk(S, e, to, ways) {
  if (!S?.map || !e?.pos || !to) return null;
  const who = e.name ?? 'It';
  // An open pit: the step onto it is a fall, with no save (a pit still covered or only spotted has one, and says nothing here).
  for (const o of S.map.objects ?? []) {
    const def = objectDef(o);
    if (!def?.triggers || cellCol(o.at) !== cellCol(to)) continue;
    const lv = S.map.levels.find((l) => l.id === o.level), top = (lv?.z ?? 0) + (lv?.tiles[cellCol(o.at)]?.h ?? 0);
    if (Math.abs(top - (to.z ?? 0)) > STEP_MAX || def.states?.[o.state]?.hidden) continue;
    const t = def.triggers.find((x) => x.on === 'enter' && x.from.includes(o.state) && (x.who !== 'party' || e.side === 'party') && x.effects?.some((f) => typeof f.fall === 'number'));
    if (t) return `Open pit, ${t.effects.find((f) => typeof f.fall === 'number').fall} ft. Tap again`;
  }
  // A drop: a way down more than a step at a time that no ladder or stair makes, which is a climb down a face.
  // A climb up onto a roof or an upper floor the hero is not on asks too (#2202): a roof drawn over a hidden yard took taps meant for the yard. Stairs and ramps go up a step at a time and ask nothing.
  const up = (to.z ?? 0) - (e.pos.z ?? 0) > STEP_MAX ? under(S.map, to)?.level : null;
  const climbs = !!up && up.z > 0 && up.id !== under(S.map, e.pos)?.level.id;       // out of a cellar onto the ground is no roof
  if ((e.pos.z ?? 0) - (to.z ?? 0) <= STEP_MAX && !climbs) return null;
  let reach; try { reach = ways(); } catch { reach = null; }
  if (!reach?.has(cellKey(to))) return null;
  const way = [e.pos, ...pathTo(reach, cellKey(to))], rungs = S.map.objects.filter((o) => o.to && objectDef(o)?.connects);
  const joined = (a, b) => rungs.some((o) => [a, b].every((h) => cellCol(h) === cellCol(o.at) || cellCol(h) === cellCol(o.to)));
  if (climbs) {
    if (!way.some((b, i) => i && (b.z ?? 0) - (way[i - 1].z ?? 0) > STEP_MAX && !joined(way[i - 1], b))) return null;
    const name = String(up.name ?? up.id);
    return `That is ${/roof/i.test(name) ? 'the roof' : the(name.replace(/\s*\([^)]*\)$/, ''))}, ${to.z - (e.pos.z ?? 0)} ft up. Tap again to climb.`;
  }
  let feet = 0, end = null;
  for (let i = 1; i < way.length; i++) {
    const a = way[i - 1], b = way[i], dz = (b.z ?? 0) - (a.z ?? 0);
    if (dz < -STEP_MAX && !joined(a, b)) { feet -= dz; end = b; }
  }
  if (!end) return null;
  const lv = under(S.map, end)?.level;
  return `This takes ${who} down to ${the(lv?.name ?? lv?.id ?? 'lower level')} (${feet} ft). Tap again`;
}
// Whether a player sees the wait line: the rewards are pending, and no fight runs (while one does, the turn line is the news; the line comes back when it ends).
export const waitShown = (st, dm) => !!st?.conclusion?.pending && !st.conclusion.empty && !dm && !st.encounter;
// #2050: "The fight is over. The DM is working out the rewards." stood over every phone's map for as long as the rewards were unsettled (twenty minutes at a rehearsal). The long words stay WAIT_MS from the first time
// this fight's wait was shown, then give way to a short line (#2338); the fight's end stays in the log. `prev` is { fight, at } (or null); -> { mem, fresh }.
export const WAIT_MS = 12000;
export function waitFresh(prev, st, now, ms = WAIT_MS) {
  const fight = st?.conclusion?.fight ?? null, at = prev && prev.fight === fight ? prev.at : now;
  return { mem: { fight, at }, fresh: now - at < ms };
}
// The block on a card: a line for each hero and the ways out. It comes after the XP and the loot, and the ways out fold, so a phone sees what was got first (#1796).
const dyingBlock = (st) => {
  const list = dyingHeroes(st);
  return !list.length ? '' : `<div class="cc-dying" role="status"><h3>Dying</h3><p class="cc-dline">${esc(dyingLine(list))}</p><ul class="cc-list">${list.map((e) => `<li class="cc-line"><span>${esc(e.name)}</span><span>${esc(tally(e))}</span></li>`).join('')}</ul><details class="cc-how"><summary>What can be done</summary><p class="note">${esc(dyingHow)}</p></details></div>`;
};

const SHARE_NOTE = { split: 'Shared equally among the characters who took part and are alive.', full: 'Each character gets the whole amount.' };
const cleaned = (v) => (/^-?\d+$/.test(String(v).trim()) ? Number(v) : v);      // a whole number goes as a number; anything else goes as typed, for the engine to refuse

// What a package of the loot could lie at: a chest, a pile or another thing (never a door or a stair) that someone of the party is next to.
export const lootSpots = (st) => (st.map?.objects ?? []).filter((o) => { const d = objectDef(o); return d && d.kind !== 'door' && !d.connects && objectShown(st.map, o) &&
  Object.values(st.entities).some((e) => e.side === 'party' && e.kind === 'pc' && !e.dead && nearObject(st, e, o)); }).map((o) => ({ id: o.id, name: objectName(o) }));

// The package the form's button made, while there is such a shop: a refused one made none, and Undo takes it away. `made`: the fight,
// the name asked for, and the shops there were before.
export const madeShop = (st, made, fight) => (made?.fight === fight ? (st.shops ?? []).find((x) => x.kind === 'loot' && x.name === made.name && !made.had.includes(x.id)) ?? null : null);

// Whoever of the fight's party can reach a level, all together at the head of the published card (#2392): one under each row of a long card left all but the first below the fold.
export function readyHtml(st, c, draw, dm = true) {
  const list = c.party.map((id) => st.entities[id]).filter((e) => e && readyToLevel(e));
  return list.length ? `<div class="cc-ready">${list.map((e) => (dm ? draw(e) : draw(e).replace(/<p class="lu-why"[^>]*>[^<]*<\/p>/, ''))).join('')}${levelWhyOnce(st, list, { dm })}</div>` : '';
}

// ctx: { act, state(), isDM(), solo(), code(), prefs, userId() }      (#1944: `userId` is who is looking, so only the owner's hero is offered "Ask the DM to level up")
// Whether the DM's "Rewards waiting. Show" line stands over the map: not while the card is up or held back, not for nothing to give (#2443), and not while a fight is running (#2457): the DM tab
// still opens the card then, and the line is back when the fight is over.
export const chipStands = (c, { open, held, fighting }) => !open && !held && !fighting && !nothingToGive(c);
export function initConclusion(ctx) {
  const wrap = document.createElement('div'); wrap.id = 'cc'; wrap.hidden = true;
  const wait = document.createElement('div'); wait.id = 'cc-wait'; wait.hidden = true; wait.setAttribute('role', 'status');
  const chip = document.createElement('button'); chip.type = 'button'; chip.id = 'cc-chip'; chip.hidden = true; chip.textContent = 'Rewards waiting. Show';
  document.body.append(wrap, wait, chip);
  const names = CONTENT.weapons ? Object.values(CONTENT.weapons).map((w) => w.name) : [];
  const gear = [...names, ...Object.values(CONTENT.armour ?? {}).map((a) => a.name)];

  let arrived = false, upFight = null;      // #2074: the next state is the first of a table (sat down, rejoined, reconnected); the published card that was up then
  let finishing = null, draftOf = null;       // #2110: the card is being finished (what was typed was sent, and publish follows it); which fight the typed boxes are for
  let offered = null, later = null, doneSolo = null, error = '', key = '', draft = { bonus: { amount: '', reason: '' }, loot: { name: '', qty: '1', to: '' }, pack: { name: '', at: '' } }, made = null, focusNext = false, shownFight = null, shownForm = null;
  const S = () => ctx.state();
  const nameOf = (id) => S()?.entities[id]?.name ?? 'Someone';
  const seenKeys = () => ctx.prefs.get(SEEN) ?? [];
  const tag = (c) => `${ctx.code()}:${c.fight}`;
  const isSeen = (c) => seenKeys().includes(tag(c));
  const markSeen = (c) => ctx.prefs.set(SEEN, [...seenKeys().filter((k) => k !== tag(c)), tag(c)].slice(-20));
  const send = (edit) => { error = ''; return ctx.act({ type: 'conclusion', edit }); };
  // #2109: a line sent and not yet back from the table (a slow one). Until it is, its box still shows what was typed: a second Add, or Finish, must not send it again. `had`: what the card held when it was sent.
  const flying = { loot: null, bonus: null }, SLOW_MS = 10000;       // after that the answer is taken for lost, and the buttons work again
  const lootIds = (c) => c.loot.map((l) => l.id), alike = (c, was) => c.xp.bonus.filter((b) => b.amount === cleaned(was.amount) && b.reason === was.reason.trim()).length;
  const mark = (k, c) => { flying[k] = { at: Date.now(), was: { ...draft[k] }, had: k === 'loot' ? lootIds(c) : alike(c, draft.bonus), n: c.xp.bonus.length }; };
  const onWay = (k) => !!flying[k] && Date.now() - flying[k].at < SLOW_MS;
  function land(c) {       // the lines that have come back leave their boxes, unless something else has been typed there since
    for (const k of ['loot', 'bonus']) {
      const f = flying[k]; if (!f || !(k === 'loot' ? lootIds(c).some((id) => !f.had.includes(id)) : alike(c, f.was) > f.had || c.xp.bonus.length > f.n)) continue;
      if (JSON.stringify(draft[k]) === JSON.stringify(f.was)) draft[k] = emptyDraft()[k];
      flying[k] = null;
    }
  }
  // Finish: what is on its way first, then what is typed and not added, then publish; `sync` comes back here as each lands.
  function finish(c) {
    error = '';
    finishing = { fight: c.fight, at: Date.now() };
    if (onWay('loot') || onWay('bonus')) return;
    const edit = typedEdit(draft, bonusList());
    if (!edit) { finishing = null; draft = emptyDraft(); return publishNow(c); }
    for (const k of ['loot', 'bonus']) if (edit[k]) mark(k, c);
    if (!ctx.act({ type: 'conclusion', edit })) finishing = flying.loot = flying.bonus = null;       // not sent (offline, or beats play): nothing is finished
  }
  const emptyDraft = () => ({ bonus: { amount: '', reason: '' }, loot: { name: '', qty: '1', to: '' }, pack: { name: '', at: '' } });
  const publishNow = (c) => { error = ''; if (ctx.solo()) doneSolo = c.fight; ctx.act({ type: 'conclusion', publish: true }); };

  // #2305: what the new line will be, said while it is typed: finishing the card adds it and shows it at once.
  function preview(c) {
    const name = draft.loot.name.trim(), qty = cleaned(draft.loot.qty), to = draft.loot.to || null;
    if (!name) return '';
    const p = lootPlan(S(), c, { name, qty: Number.isInteger(qty) && qty > 0 ? qty : 1, to });
    return p.choices ? 'Several match: press Add to pick one.' : lootWords(p, to ? S().entities[to] ?? null : null, nameOf);
  }
  function previewNow() {
    const el = wrap.querySelector('[data-nl-says]'), c = S()?.conclusion;
    if (!el || c?.published !== false) return;
    el.textContent = preview(c); el.hidden = !el.textContent;
  }

  // "Make a package of these" (docs/specs/shops.md, P8 part 2): the lines nobody has been given, in one step, for the players to take from.
  function packing(c) {
    const free = packageable(S(), c), mine = madeShop(S(), made, c.fight), said = mine ? `<p class="note" role="status">${esc(mine.name)} is made and the players have it. It is in the menu with the shops.</p>` : '';
    if (!free.length) return said;
    const spots = lootSpots(S()), at = spots.some((o) => o.id === draft.pack.at) ? draft.pack.at : '';
    return `${said}<div class="cc-pack"><p class="note">Or let the players take what nobody holds yet: it leaves this list and they see it at once. XP and lines given to someone stay.</p>
      <label>Package name <input type="text" data-pk-name maxlength="60" placeholder="Spoils" autocomplete="off" value="${esc(draft.pack.name)}"></label>
      ${spots.length ? `<label>Where it lies <select data-pk-at><option value="">Anywhere: anyone can take</option>${spots.map((o) => `<option value="${esc(o.id)}"${o.id === at ? ' selected' : ''}>At the ${esc(o.name.toLowerCase())}: only a hero next to it</option>`).join('')}</select></label>` : ''}
      <button type="button" data-pack>Make a package of these</button></div>`;
  }
  function pack(c) {
    const name = draft.pack.name.trim(), at = lootSpots(S()).some((o) => o.id === draft.pack.at) ? draft.pack.at : '';
    error = '';
    const before = made;
    made = { fight: c.fight, name: name || 'Spoils', had: (S().shops ?? []).map((x) => x.id) };                    // set first: a game in this tab draws the card again inside `act`
    if (!ctx.act({ type: 'conclusion', package: { ...(name ? { name } : {}), ...(at ? { object: at } : {}) } })) { made = before; return; }      // not sent (offline, or beats play): what was typed stays
    draft.pack = emptyDraft().pack;
    redraw();
  }

  // ---- the DM's form ----
  function form(c) {
    const solo = ctx.solo(), party = c.party.map((id) => S().entities[id]).filter(Boolean);
    const foes = c.foes.length ? c.foes.map((f) => `<li class="cc-row"><label class="check"><input type="checkbox" data-foe="${esc(f.id)}"${f.counts ? ' checked' : ''}> <span>${esc(f.name)}</span></label><span class="cc-n">${num(f.xp)} XP</span></li>`).join('') : '<li class="note">No foes took part.</li>';
    const bonus = c.xp.bonus.map((b, i) => `<li class="cc-bonus" data-i="${i}"><input type="text" inputmode="numeric" class="cc-amt" data-bamt value="${esc(b.amount)}" aria-label="Bonus XP"><input type="text" class="cc-reason" data-breason maxlength="80" value="${esc(b.reason)}" aria-label="Reason"><button type="button" data-brm="${i}" aria-label="Remove this bonus">&times;</button></li>`).join('');
    const mine = party.map((e) => {
      const fixed = c.xp.fixed.includes(e.id);
      return `<li class="cc-share"><span class="cc-who"><b>${esc(e.name)}${e.inspired ? ' <span class="cc-insp" title="Heroic Inspiration">\u2605 Inspired</span>' : ''}</b><small>${e.dead ? 'died' : esc(xpToLevel(e))}</small></span>
        ${e.dead ? '' : `<button type="button" class="cc-inspire" data-inspire="${esc(e.id)}" aria-pressed="${e.inspired ? 'true' : 'false'}">${e.inspired ? 'Take inspiration' : 'Give inspiration'}</button>`}
        <input type="text" inputmode="numeric" data-per="${esc(e.id)}" value="${esc(c.xp.per[e.id] ?? 0)}" aria-label="XP for ${esc(e.name)}"><span class="cc-unit">XP</span>
        ${fixed ? `<button type="button" class="cc-reset" data-reset="${esc(e.id)}">Set by you. Reset</button>` : ''}</li>`;
    }).join('');
    const holder = (sel, none = 'The party (nobody yet)') => `<option value="">${none}</option>${party.map((e) => `<option value="${esc(e.id)}"${sel === e.id ? ' selected' : ''}>${esc(e.name)}</option>`).join('')}`;
    const loot = c.loot.map((l) => {
      const p = lootPlan(S(), c, l), to = l.to ? S().entities[l.to] ?? null : null;
      const pick = p.choices ? `<select class="cc-pick" data-pick="${esc(l.id)}" aria-label="Which ${esc(l.name)}"><option value="">Which one?</option>${p.choices.map((x, i) => `<option value="${i}">${esc(specName(x))}</option>`).join('')}</select>` : '';
      const flip = p.kept ? (p.could ? `<button type="button" data-read="${esc(l.id)}">Read it again</button>` : '') : p.as !== 'words' || p.over ? `<button type="button" data-words="${esc(l.id)}">Keep as words</button>` : '';
      return `<li class="cc-loot"><span class="cc-lname">${esc(lootText(l))}${l.from ? `<small> from ${esc(l.from)}</small>` : ''}</span>
      <select data-assign="${esc(l.id)}" aria-label="Who holds ${esc(l.name)}">${holder(l.to, p.as === 'coins' ? 'Shared by the party' : undefined)}</select><button type="button" data-lrm="${esc(l.id)}" aria-label="Remove ${esc(l.name)}">&times;</button>
      <span class="cc-read" data-says="${esc(l.id)}">${esc(lootWords(p, to, nameOf))}</span>${pick}${flip}</li>`;
    }).join('');
    const carried = foeCarry(S(), c), carry = !carried.length ? '' : `<h3>Carried by the foes</h3><ul class="cc-list cc-carry">${carried.map((f, fi) => f.lines.map((l, li) => `<li class="cc-loot cc-carried"><span class="cc-lname">${esc(lootText(l))}<small> on ${esc(f.name)}</small></span>${carryLeft(l) ? `<button type="button" data-carry="${fi}:${li}" aria-label="Add ${esc(lootText({ ...l, qty: carryLeft(l) }))} from ${esc(f.name)} to the loot">Add</button>` : '<span class="cc-added" role="status">Added</span>'}</li>`).join('')).join('')}</ul>`;
    return `<div class="cc-card cc-dm" role="dialog" aria-modal="false" aria-labelledby="cc-title">
      <div class="cc-head"><h2 id="cc-title" tabindex="-1">${resultLine(c)}</h2><button type="button" class="cc-x" data-cc="later" aria-label="Decide later and look at the map">&times;</button></div>
      <p class="cc-sub">${c.rounds} round${c.rounds === 1 ? '' : 's'}${c.where ? ` &middot; ${esc(c.where)}` : ''}</p>
      <p class="note">${solo ? 'Settle the rewards for this fight.' : 'The players are told only that the rewards are being worked out, until you show them.'}</p>
      ${dyingBlock(S())}
      <h3>Foes</h3><ul class="cc-list">${foes}</ul>
      <p class="cc-total">From foes: <b>${num(c.xp.base)} XP</b></p>
      <h3>Bonus XP</h3><ul class="cc-list">${bonus}
        <li class="cc-bonus cc-new"><input type="text" inputmode="numeric" class="cc-amt" data-nb-amt placeholder="50" value="${esc(draft.bonus.amount)}" aria-label="New bonus XP"><input type="text" class="cc-reason" data-nb-reason maxlength="80" placeholder="Reason, for example Freed the prisoner" value="${esc(draft.bonus.reason)}" aria-label="Reason for the new bonus"><button type="button" data-badd>Add</button></li></ul>
      <h3>Each character gets</h3><p class="note">${esc(SHARE_NOTE[S().settings.xpShare ?? 'split'] ?? '')}</p><ul class="cc-list">${mine}</ul>
      <h3>Loot</h3><ul class="cc-list">${loot}
        <li class="cc-loot cc-new"><input type="text" list="cc-names" data-nl-name maxlength="60" placeholder="Shortbow, 35 gp..." value="${esc(draft.loot.name)}" aria-label="New loot"><input type="text" inputmode="numeric" class="cc-qty" data-nl-qty value="${esc(draft.loot.qty)}" aria-label="Quantity"><select data-nl-to aria-label="Who holds it">${holder(draft.loot.to)}</select><button type="button" data-ladd>Add</button><span class="cc-read" data-nl-says role="status"${preview(c) ? '' : ' hidden'}>${esc(preview(c))}</span></li></ul>
      ${packing(c)}
      ${carry}
      <datalist id="cc-names">${gear.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      <p class="cc-err" id="cc-err" role="alert"${error ? '' : ' hidden'}>${esc(error)}</p>
      <div class="cc-actions"><button type="button" class="cc-go" data-cc="publish">${solo ? 'Done' : 'Show to the players'}</button><button type="button" data-cc="skip">No rewards</button><button type="button" data-cc="later">Decide later</button></div>
    </div>`;
  }

  // ---- the published card: what the players see, and the DM too ----
  function result(c) {
    const st = S(), s = shares(c, nameOf, (id) => !!st.entities[id]?.dead), beaten = foeLine(c.foes.filter((f) => f.seen !== false));
    const bonus = c.xp.bonus.map((b) => `<li>Bonus: <b>${bonusWords(b.amount, st.settings?.xpShare)}</b> ${esc(b.reason)}</li>`).join('');
    const xpHead = !s.rows.length ? '' : s.each !== null ? `+${num(s.each)} each` : '';
    const rows = s.each === null ? s.rows.map((r) => `<li class="cc-line"><span>${esc(r.name)}${r.died ? ' <small class="cc-died">died</small>' : ''}</span><b>+${num(r.n)}</b></li>`).join('') : '';
    const progress = c.party.map((id) => st.entities[id]).filter(Boolean).map((e) => `<li class="cc-line"><span>${esc(e.name)}${e.inspired ? ' <span class="cc-insp" title="Heroic Inspiration">\u2605 Inspired</span>' : ''}</span><span>${esc(xpToLevel(e))}</span></li>`).join('');
    const ready = readyHtml(st, c, (e) => levelUpHtml(st, e, { dm: ctx.isDM(), tag: 'cc', me: ctx.userId?.() ?? null }), ctx.isDM());
    const loot = c.loot.map((l) => `<li class="cc-line"><span>${esc(lootText(l))}</span><span>${l.to ? esc(nameOf(l.to)) : 'the party'}</span></li>`).join('');
    return `<div class="cc-card" role="dialog" aria-modal="false" aria-labelledby="cc-title">
      <div class="cc-head"><h2 id="cc-title" tabindex="-1">${resultLine(c)}</h2><span class="cc-rounds">${c.rounds} round${c.rounds === 1 ? '' : 's'}</span></div>
      ${beaten ? `<p class="cc-sub">${esc(beaten)}</p>` : ''}
      ${ready}
      <h3>Experience${xpHead ? `<span class="cc-each">${xpHead}</span>` : ''}</h3>
      ${rows ? `<ul class="cc-list">${rows}</ul>` : ''}${bonus ? `<ul class="cc-list cc-bonuses">${bonus}</ul>` : ''}
      ${progress ? `<ul class="cc-list">${progress}</ul>` : ''}
      ${loot ? `<h3>Found</h3><ul class="cc-list">${loot}</ul>` : ''}
      ${dyingBlock(st)}
      <div class="cc-actions"><button type="button" class="cc-go" data-cc="continue">Continue</button></div></div>`;
  }

  // The wait line, for a player: whole for WAIT_MS, then only what is still to do for a dying hero; a timer takes it down when that time is up.
  let waitMem = null, waitTimer = null;
  function paintWait(St, dm) {
    clearTimeout(waitTimer); waitTimer = null;
    if (!waitShown(St, dm)) { wait.hidden = true; return; }
    const now = Date.now(), { mem, fresh } = waitFresh(waitMem, St, now);
    waitMem = mem;
    const text = waitLine(St, ctx.owns, !fresh);
    wait.hidden = !text; wait.textContent = text;
    if (fresh) waitTimer = setTimeout(() => { waitTimer = null; const cur = S(); if (cur) paintWait(cur, ctx.isDM()); }, WAIT_MS - (now - mem.at) + 20);
  }

  function sync(St, { calm = true } = {}) {
    const c = St?.conclusion, dm = ctx.isDM(), held = !!(St && (St.prompt || St.pending));
    // #2074: rewards the DM already showed are settled: a DM who sits down again, on this device or another, is not shown them again (the Log still can). One that was up through a reconnect stays up.
    // A player's is left to the device's own memory: they may not have been there to see it.
    if (St && arrived) { arrived = false; if (dm && c?.published === true && c.fight !== upFight) markSeen(c); }
    const pendingDM = !!c && dm && c.published === false;
    // A new fight's rewards wait as a line at the top, not over the map: the DM may still want to place, heal or look first.
    if (pendingDM && offered !== c.fight) { offered = c.fight; later = c.fight; }
    if (pendingDM && draftOf !== tag(c)) { if (draftOf !== null) draft = emptyDraft(); draftOf = tag(c); }      // another fight's boxes open empty
    if (c) land(c);
    // #2110: what was typed has landed: now finish, after this update is over.
    if (finishing && c?.published === false && c.fight === finishing.fight && !onWay('loot') && !onWay('bonus')) {
      const fight = finishing.fight; finishing = null;
      setTimeout(() => { const cur = S()?.conclusion; if (cur?.fight === fight && cur.published === false) finish(cur); }, 0);
    }
    paintWait(St, dm);
    const dmBox = $('dm-rewards');
    if (dmBox) { dmBox.hidden = !pendingDM; $('dm-rewards-open').hidden = !pendingDM; }
    if (!c || c.pending || !calm) { if (!c || c.pending) { wrap.hidden = chip.hidden = true; wrap.textContent = ''; key = ''; document.body.classList.remove('cc-open'); } return; }
    let show = false;
    if (pendingDM) { show = later !== c.fight; chip.hidden = !chipStands(c, { open: show, held, fighting: !!St.encounter }); }       // #2443: nothing to give, no line; the DM tab still opens the card
    else { chip.hidden = true; show = c.published === true && !isSeen(c) && !(doneSolo === c.fight); }
    show = show && !held;
    wrap.hidden = !show; document.body.classList.toggle('cc-open', show);
    if (!show) { wrap.textContent = ''; key = ''; return; }
    const k = JSON.stringify([c, error, pendingDM ? lootSpots(St) : 0, pendingDM ? madeShop(St, made, c.fight)?.id : 0, pendingDM ? foeCarry(St, c) : 0, pendingDM ? c.loot.map((l) => lootWords(lootPlan(St, c, l), St.entities[l.to] ?? null, nameOf)) : 0, S().settings.xpShare, dyingHeroes(S()).map((e) => [e.id, e.death?.s, e.death?.f]), pendingDM ? Object.values(S().entities).map((e) => !!e.inspired) : Object.values(S().entities).map((e) => [e.xp, e.level, !!e.inspired])]);
    if (k === key) return;
    key = k;
    const f = document.activeElement?.closest?.('#cc') ? document.activeElement : null;
    const keep = f ? ['data-foe', 'data-per', 'data-assign', 'data-bamt', 'data-breason', 'data-nb-amt', 'data-nb-reason', 'data-nl-name', 'data-nl-qty', 'data-nl-to', 'data-pick', 'data-words', 'data-read', 'data-cc', 'data-pk-name', 'data-pk-at', 'data-pack'].map((a) => (f.hasAttribute(a) ? `[${a}="${CSS.escape(f.getAttribute(a))}"]` : null)).find(Boolean) : null;
    const scroll = wrap.querySelector('.cc-card')?.scrollTop ?? 0;
    wrap.innerHTML = pendingDM ? form(c) : result(c);
    const card = wrap.querySelector('.cc-card');
    if (shownFight === c.fight && !focusNext && shownForm === pendingDM) card.scrollTop = scroll;          // the form's scroll is not the card's: the card opens at its top
    shownForm = pendingDM;
    if (shownFight !== c.fight || focusNext) { shownFight = c.fight; focusNext = false; if (!document.body.classList.contains('drawer-open')) $('cc-title').focus({ preventScroll: true }); }
    else if (keep) wrap.querySelector(keep)?.focus({ preventScroll: true });
  }

  const redraw = () => { key = ''; sync(S()); };
  const bonusList = () => [...wrap.querySelectorAll('.cc-bonus:not(.cc-new)')].map((li) => ({ amount: cleaned(li.querySelector('[data-bamt]').value), reason: li.querySelector('[data-breason]').value }));
  wrap.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.matches('[data-nb-amt]')) draft.bonus.amount = t.value; else if (t.matches('[data-nb-reason]')) draft.bonus.reason = t.value;
    else if (t.matches('[data-nl-name]')) draft.loot.name = t.value; else if (t.matches('[data-nl-qty]')) draft.loot.qty = t.value;
    else if (t.matches('[data-pk-name]')) draft.pack.name = t.value;
    previewNow();
  });
  wrap.addEventListener('change', (ev) => {
    const t = ev.target, c = S()?.conclusion;
    if (!c || c.published !== false) return;
    if (t.matches('[data-foe]')) send({ foes: { [t.dataset.foe]: t.checked } });
    else if (t.matches('[data-bamt], [data-breason]')) send({ bonus: bonusList() });
    else if (t.matches('[data-per]')) send({ per: { [t.dataset.per]: cleaned(t.value) } });
    else if (t.matches('[data-assign]')) send({ loot: { assign: { [t.dataset.assign]: t.value || null } } });
    else if (t.matches('[data-nl-to]')) { draft.loot.to = t.value; previewNow(); }
    else if (t.matches('[data-pk-at]')) draft.pack.at = t.value;
    else if (t.matches('[data-pick]')) {
      const l = c.loot.find((x) => x.id === t.dataset.pick), how = l && t.value !== '' ? lootPlan(S(), c, l).choices?.[Number(t.value)] : null;
      if (how) send({ loot: { set: { [l.id]: how } } });
    }
  });
  wrap.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b || b.disabled) return;
    const c = S()?.conclusion; if (!c) return;
    const d = b.dataset;
    if (d.cc === 'continue') { markSeen(c); redraw(); return; }
    if (d.levelup) { markSeen(c); redraw(); ctx.levelUp?.(d.levelup); return; }          // the card steps aside for the build screen; Log brings it back
    if (d.inspire) { ctx.act({ type: 'inspire', actor: d.inspire, on: !S().entities[d.inspire]?.inspired }); return; }
    if (c.published !== false) return;
    if (d.cc === 'later') { later = c.fight; error = ''; redraw(); chip.focus({ preventScroll: true }); }
    else if (d.cc === 'publish') {
      if (finishing && Date.now() - finishing.at < SLOW_MS) return;
      finish(c);
    }
    else if (d.pack !== undefined) pack(c);
    else if (d.cc === 'skip') { error = ''; draft = emptyDraft(); ctx.act({ type: 'conclusion', skip: true }); }
    else if (d.brm !== undefined) send({ bonus: bonusList().filter((_, i) => i !== +d.brm) });
    else if (d.badd !== undefined) { if (onWay('bonus')) return; mark('bonus', c); if (!send({ bonus: [...bonusList(), { amount: cleaned(draft.bonus.amount === '' ? 0 : draft.bonus.amount), reason: draft.bonus.reason }] })) flying.bonus = null; }
    else if (d.reset) send({ per: { [d.reset]: null } });
    else if (d.carry !== undefined) { const [fi, li] = d.carry.split(':').map(Number), l = foeCarry(S(), c)[fi]?.lines[li]; if (l && carryLeft(l)) send(carryEdit(l)); }
    else if (d.lrm) send({ loot: { remove: [d.lrm] } });
    else if (d.words) send({ loot: { set: { [d.words]: { words: true } } } });
    else if (d.read) send({ loot: { set: { [d.read]: { words: false } } } });
    else if (d.ladd !== undefined) { if (onWay('loot')) return; mark('loot', c); if (!send({ loot: { add: [{ name: draft.loot.name, qty: cleaned(draft.loot.qty), ...(draft.loot.to ? { to: draft.loot.to } : {}) }] } })) flying.loot = null; }
  });
  wrap.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); const c = S()?.conclusion; if (c?.published === false) later = c.fight; else if (c) markSeen(c); redraw(); } });
  chip.addEventListener('click', () => { later = null; focusNext = true; redraw(); });
  $('dm-rewards-open')?.addEventListener('click', () => { later = null; focusNext = true; redraw(); });
  $('log-rewards')?.addEventListener('click', () => {
    const c = S()?.conclusion; if (!c?.published) return;
    ctx.prefs.set(SEEN, seenKeys().filter((k) => k !== tag(c))); doneSolo = null; focusNext = true; redraw();
  });

  return {
    sync,
    // The engine refused an edit: show why, in its words, on the form.
    refused(msg) { flying.loot = flying.bonus = null; const was = finishing; finishing = null; if (wrap.hidden) return; error = was ? `Not finished: what you typed was not added. ${msg}` : msg; redraw(); $('cc-err')?.scrollIntoView({ block: 'nearest' }); },
    fresh() { upFight = !wrap.hidden && shownForm === false ? shownFight : null; arrived = true; later = doneSolo = offered = finishing = made = null; error = ''; key = ''; flying.loot = flying.bonus = null; shownFight = null; wrap.hidden = wait.hidden = chip.hidden = true; wrap.textContent = ''; document.body.classList.remove('cc-open'); },
    // The Log tab's button to bring the last published card back.
    reopenable: (St) => !!St?.conclusion?.published,
  };
}
