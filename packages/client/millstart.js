// The Flooded Mill in one tap (#2112): the example adventure built into the game (scripts/build.mjs), started solo from Play or hosted from Host, and the guide that lets one person play it to its end with no DM.
//
//   fetchMill()                  the built module, read: { file, read }                 (the page says where it is: <meta name="hextable-mill">; with no such line the buttons stay hidden)
//   initMill(ctx)                the guide: a line with the goal beside the menu button, and a card for each part of the story, drawn from the state (so a reload, an undo or a saved game finds its place)
//
// Solo, the module is added under an alias of its own (`ALIAS`), and that is what marks a guided game: the same module started from a file (Start from a module, Add a module) has the usual alias and plays as it did.
// The guide decides no rule and keeps no state: each button sends actions that exist (move and partyFollow, stage, startEncounter, handout, use, rest), as the DM's desk would, and the engine may refuse them.
// Hosted, nothing here is sent to players: the module goes up by the route a DM's own file takes (startflow.js `deliverHostModule`), and only the opening's read-aloud text is said, by the DM, as Read aloud does.
//
// The top half is pure (millstart.test.js).
import { gridWords } from './tablecontrols.js';
import { gridOf } from './shared/grid.js';
import { fallen, up } from './shared/engine.js';
import { regionAt, under } from './shared/space.js';
import { encounterState, handoutSteps, sayActions, stagedFight } from './adventurepanel.js';
import { leaderFor, plan } from './groupmove.js';
import { esc } from './esc.js';

export const MODULE = 'flooded-mill';
export const ALIAS = 'flooded-mill-solo';
export const TITLE = 'The Flooded Mill';
const RATS = 'cellar-rats', GOBLINS = 'loft-goblins', LEVER = 'sluice';
// Where a "take us there" button walks the party: the foot of the ladder, and just inside the loft.
export const SPOTS = { cellar: { q: 3, r: 2, z: -10 }, loft: { q: 5, r: 3, z: 0 } };

// What a new solo game of it is given after it is made, through `apply` like everything: the opening is the guide's card and not a scene (an empty panel over the map), a fight waits for its button (else it begins the
// moment the first hero is down the ladder, with the rest still on it), the leader carries the lantern Oswin holds out (the cellar is dark, and rats see in the dark), the rewards of a fight are shown at once (there is no DM to settle them), and the party walks together. Of the cellar's six
// rats four stay: this is somebody's first fight. (Played by the monster brain on both sides, 24 fights each, the party won 20 against six rats and 24 against four; in the dark, 9 of 60 against six.)
export const SOLO_RATS = 4;
export const soloSteps = (s, leader = 'fighter') => [{ type: 'endScene' }, { type: 'setting', key: 'autoEngage', value: false }, { type: 'setting', key: 'conclusion', value: 'auto' }, { type: 'setLight', actor: leader, item: 'hooded-lantern' },
  ...encounterState(s, ALIAS, RATS).ids.slice(SOLO_RATS).map((actor) => ({ type: 'remove', actor })), { type: 'partyFollow', leader }];
// The settings a hosted table is given beside the module's own: the fights wait for the DM, who is asked when the party walks in (adventurepanel.js).
export const HOST_SETTINGS = [{ type: 'setting', key: 'autoEngage', value: false }];
/** The start scene's read-aloud text as the DM's own lines, so that the scene does not open on a blank panel. */
export const openingLines = (data) => sayActions(list(data?.scenes).find((x) => x.id === data?.start?.scene)?.readAloud);

const list = (v) => (Array.isArray(v) ? v : []);
export const isGuided = (s) => s?.campaign?.modules?.[ALIAS]?.id === MODULE && s.map?.from === `${ALIAS}/mill`;
const party = (s) => Object.values(s?.entities ?? {}).filter((e) => e?.side === 'party' && e.kind === 'pc' && !e.dead && e.pos);
const roomOf = (s, e) => { const sf = under(s.map, e.pos); return sf ? regionAt(s.map, sf.level.id, e.pos)?.id ?? null : null; };
const lever = (s) => list(s?.map?.objects).find((o) => o.id === LEVER);
const beaten = (s, id) => encounterState(s, ALIAS, id).status === 'done';
const down = (s) => party(s).filter((e) => e.hp <= 0);
const names = (es) => { const n = es.map((e) => e.name); return n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)}` : n[0]; };
const hurt = (s) => party(s).some((e) => e.hp < e.maxHp || Object.entries(e.slotsMax ?? {}).some(([k, n]) => (e.slots?.[k] ?? 0) < n));

/** Which part of the story the game is at, from the state alone. null: not a guided game; 'wait': a fight or its rewards, which have cards of their own. */
export function stepOf(s) {
  if (!isGuided(s)) return null;
  if (s.encounter) return 'wait';
  if (fallen(s)) return 'fallen';
  if (s.conclusion?.published === false) return 'wait';
  const rats = beaten(s, RATS), goblins = beaten(s, GOBLINS), rooms = new Set(party(s).filter(up).map((e) => roomOf(s, e)));
  if (!goblins && rooms.has('loft')) return 'goblins';
  if (!rats) return rooms.has('cellar') ? 'rats' : 'gate';
  if (!goblins) return list(s.handouts).some((h) => h?.from === `${ALIAS}/ledger`) ? 'loft' : rooms.has('cellar') ? 'search' : 'back';
  return lever(s)?.state === 'up' ? 'end' : 'lever';
}

const PAY = 10;                                     // what Oswin pays each hero (the gate's text)
// He pays once. That he has is a note among the handouts, so it is in the save and an Undo takes it back; whichever way the lever went up (the guide's button, or the lever itself), it is looked for.
const PAID = { title: 'Oswin\u2019s thanks', text: `Oswin counts ${PAY} gold pieces into each hero\u2019s hand.`, from: `${ALIAS}/pay` };
export const paid = (s) => list(s?.handouts).some((h) => h?.from === PAID.from);
const payment = (s) => (paid(s) ? [] : [...party(s).map((e) => ({ type: 'give', actor: e.id, coins: { gp: PAY } })), { type: 'handout', handout: { ...PAID } }]);
const NUMBERS = [null, null, 'Two', 'Three', 'Four'];
const GOALS = {
  gate: 'Go in by the mill door and climb down the ladder to the cellar',
  rats: 'Clear the rats out of the cellar',
  search: 'Search the cellar: who flooded it?',
  back: 'Go back down to the cellar and search it',
  loft: 'Look in the grain loft, at the back of the mill',
  goblins: 'Drive the goblins out of the loft',
  lever: 'Push the sluice lever in the loft back up',
  end: 'The end: you have saved the mill',
  fallen: 'Your party has fallen. Tap here to try again',
};
/** The goal in a line. In a fight it is the fight's. */
export function goalOf(s) {
  const step = stepOf(s);
  if (step !== 'wait') return GOALS[step] ?? '';
  if (!s.encounter) return 'Settle the rewards of the fight';
  return !beaten(s, RATS) && !beaten(s, GOBLINS) ? (Object.values(s.entities).some((e) => e.enc === `${ALIAS}/${GOBLINS}` && !e.dead) ? GOALS.goblins : GOALS.rats) : !beaten(s, RATS) ? GOALS.rats : !beaten(s, GOBLINS) ? GOALS.goblins : GOALS.lever;
}

/** The card of a step: { title, aloud?, text?, goal, buttons: [{ do, label, quiet? }] } or null. `data` is the module's own (its read-aloud words); without it the card has the guide's words only. */
export function cardOf(s, data, { retry = true } = {}) {
  const step = stepOf(s), aloud = (sec, id) => list(data?.[sec]).find((x) => x.id === id)?.readAloud ?? '', ledger = list(data?.handouts)[0];
  if (!step || step === 'wait') return null;
  // After a total defeat the card of the fallen (defeat.js) is asked first; "Carry on" there puts it away, and with nobody up there is nothing to carry on with. `retry`: the start of the fight is still kept.
  if (step === 'fallen') return { step, title: 'Your party has fallen', aloud: '', text: retry ? 'Nobody is left standing. Try the fight again with new dice, or start the adventure over.' : 'Nobody is left standing. The start of the fight is no longer kept, but you can start the adventure over.', goal: GOALS.fallen,
    buttons: [...(retry ? [{ do: 'retry', label: 'Try the fight again' }] : []), { do: 'again', label: 'Start over', quiet: retry }, { do: 'close', label: 'Look at the map', quiet: true }] };
  // Heroes left at 0 Hit Points when the fight is over: there is no turn to heal them in, and a night's rest does not (the engine rolls their Death Saving Throws through it). At a table the DM would see to them; here it is a button.
  const fell = step === 'gate' || step === 'rats' || step === 'goblins' || step === 'end' ? [] : down(s);
  const help = fell.length ? [{ do: 'mend', label: `Help ${names(fell)} up` }] : [];
  const card = (title, o) => ({ step, title, goal: GOALS[step], aloud: '', ...o, text: `${o.text ?? ''}${fell.length ? ` ${names(fell)} ${fell.length > 1 ? 'are' : 'is'} down: Oswin comes running with a flask of something strong.` : ''}`, buttons: [...help, ...(o.buttons ?? []).map((b) => (help.length ? { ...b, quiet: true } : b))] });
  const rest = hurt(s) && !down(s).length ? [{ do: 'rest', label: 'Rest for the night first', quiet: true }] : [];
  switch (step) {
    case 'gate': if (beaten(s, GOBLINS)) return card('The cellar is still to do', { text: 'The loft is yours, but something is still eating the grain below.', buttons: [{ do: 'cellar', label: 'Go down to the cellar' }, { do: 'close', label: 'Not yet', quiet: true }] });
      return card(TITLE, { aloud: aloud('scenes', 'gate'), text: gridWords('Tap a hex to walk; the others follow. This card comes back when you tap the goal at the top.', gridOf(s.map)), buttons: [{ do: 'cellar', label: 'Go down to the cellar' }, { do: 'close', label: 'Look around first', quiet: true }] });
    case 'rats': return card('The cellar', { aloud: aloud('notes', 'n-cellar'), text: `${NUMBERS[encounterState(s, ALIAS, RATS).alive] ?? 'The'} giant rats rush at you out of the dark.`, buttons: [{ do: 'rats', label: 'Fight the rats' }] });
    case 'search': return card('The cellar is quiet', { text: 'The rats are dead, but the water is still pouring in. Somebody opened the sluice. Something pale is wedged under the ladder.', buttons: [{ do: 'search', label: 'Search under the ladder' }] });
    case 'back': return card('Who flooded the cellar?', { text: 'The rats are dead, but the water is still pouring in. You have not searched the cellar yet.', buttons: [{ do: 'cellar', label: 'Go down to the cellar' }, { do: 'close', label: 'Not yet', quiet: true }] });
    case 'loft': return card(ledger?.title ?? 'A torn ledger page', { aloud: ledger?.text ?? '', text: `So Oswin let someone into the grain loft. That is where the sluice lever is.${rest.length ? ' You are hurt or have used spells: a night\u2019s rest brings everything back.' : ''}`, buttons: [{ do: 'loft', label: 'Go to the loft' }, ...rest] });
    case 'goblins': return card('The loft', { aloud: aloud('notes', 'n-loft'), text: 'Goblins jump up from behind the sacks.', buttons: [{ do: 'goblins', label: 'Fight the goblins' }] });
    case 'lever': return card('The loft is yours', { text: 'The goblins are beaten. The sluice lever is still down, and the river is still running into the cellar.', buttons: [{ do: 'lever', label: 'Push the lever up' }] });
    default: return card('The end', { aloud: aloud('scenes', 'ending'), text: `You have finished ${TITLE}. Thank you for playing.${paid(s) ? '' : ` ${PAID.text.replace('counts', 'is waiting to count')}`}`, buttons: [...(paid(s) ? [] : [{ do: 'pay', label: 'Take Oswin\u2019s pay' }]), { do: 'again', label: 'Play it again', quiet: !paid(s) }, { do: 'leave', label: 'Back to the start page', quiet: true }, { do: 'close', label: 'Stay here', quiet: true }] });
  }
}

const dm = { role: 'dm', userId: 'local' };
const staged = (s, id, room) => [{ key: `${ALIAS}/${id}`, rooms: [room], ids: encounterState(s, ALIAS, id).ids, who: party(s).filter((e) => roomOf(s, e) === room).map((e) => e.id) }];
/**
 * The actions one of the card's buttons sends now: { actions, why?, then? }. `why` is a refusal in words (nothing is sent). `then`: the same button is to be asked again once these are done (the goblins are staged first,
 * and the fight is laid out round where they stand; the hero walks to the lever before pushing it).
 */
export function actionsOf(s, what, data) {
  // Whoever the others follow goes on leading, else whoever carries the light.
  const first = party(s).find((e) => e.follow)?.follow ?? party(s).find((e) => e.light)?.id, lead = leaderFor(s, first, () => true), none = (why) => ({ actions: [], why });
  if (!lead) return none('Nobody can do that just now.');
  const walk = (to) => { const p = plan(s, lead, to, dm); return p.why ? none(p.why) : { actions: p.actions }; };
  const fight = (id, room) => { const { step } = stagedFight(s, staged(s, id, room)); return step ? { actions: [step] } : none('Nobody is near enough to fight. Walk closer and try again.'); };
  switch (what) {
    case 'cellar': case 'loft': return walk(SPOTS[what]);
    case 'rats': return fight(RATS, 'cellar');
    case 'goblins': return encounterState(s, ALIAS, GOBLINS).status === 'not yet' ? { actions: [{ type: 'stage', encounter: `${ALIAS}/${GOBLINS}` }], then: true } : fight(GOBLINS, 'loft');
    case 'search': { const h = list(data?.handouts)[0], make = h ? handoutSteps(ALIAS, h, s.handouts, null).make : null; return make ? { actions: [make] } : none('The adventure is still being read. Try again in a moment.'); }
    case 'mend': return { actions: down(s).map((e) => ({ type: 'setHp', actor: e.id, hp: 1 })) };
    case 'rest': return { actions: [{ type: 'rest' }] };
    case 'lever': {
      const o = lever(s);
      if (!o) return none('The lever is not there.');
      const near = party(s).filter(up).sort((a, b) => gap(a, o) - gap(b, o))[0];
      if (gap(near, o) <= 1) return { actions: [{ type: 'use', actor: near.id, object: LEVER, verb: 'push' }, ...payment(s)] };
      return { ...walk({ ...BESIDE_LEVER }), then: true };
    }
    case 'pay': return { actions: payment(s) };
    default: return { actions: [] };
  }
}
/** #2139: where "Look around first" turns the view: the mill door the goal names, lit, with the middle of the view halfway to the party so that both stand on a phone's screen. null with no door. */
export function doorLook(s) {
  const door = list(s?.map?.objects).find((o) => o.id === 'door'), who = party(s).find((e) => e.pos.z === 0);
  if (!door) return null;
  const mid = (a, b) => Math.round((a + (b ?? a)) / 2);
  return { at: { level: door.level, q: mid(door.at.q, who?.pos.q), r: mid(door.at.r, who?.pos.r) }, hexes: [`${door.at.q},${door.at.r}`] };       // render-three.js lookAt takes "q,r"
}
const BESIDE_LEVER = { q: 7, r: 2, z: 0 };
const gap = (e, o) => (e.pos.z !== 0 ? 99 : Math.max(Math.abs(e.pos.q - o.at.q), Math.abs(e.pos.r - o.at.r), Math.abs(e.pos.q + e.pos.r - o.at.q - o.at.r)));

// ---------- the built module ----------
/** Where the page says the built module is, or null (a build without it). */
export const millAt = (doc = globalThis.document) => doc?.querySelector?.('meta[name="hextable-mill"]')?.getAttribute('content') || null;
/** Fetches and reads it: { file, read }. Throws an Error with a sentence. */
export async function fetchMill(at = millAt(), fetcher = (...a) => fetch(...a)) {
  let bytes;
  try { const r = await fetcher(`./${at}`); if (!r.ok) throw new Error(String(r.status)); bytes = new Uint8Array(await r.arrayBuffer()); } catch { throw new Error(`${TITLE} could not be fetched. Check your connection and try again.`); }
  const { readModuleZip } = await import('./modulezip.js');
  const read = await readModuleZip(bytes);
  if (!read.ok) throw new Error(`${TITLE} could not be read: ${read.problems[0]}`);
  return { file: new Blob([bytes], { type: 'application/zip' }), read };
}
/** The new solo game, made and held for the next solo transport (transport.js `startFromModule`): true. Throws an Error with a sentence. `still()` false: something else was started meanwhile, so nothing is made or held: false. */
export async function soloMill({ progress, from = fetchMill, start = null, still = () => true } = {}) {
  const { read } = await from(), go = start ?? (await import('./transport.js')).startFromModule;
  if (!still()) return false;
  const r = await go(read, { alias: ALIAS, then: (s) => { if (!still()) throw new Error('another game was started'); return soloSteps(s); }, progress });       // asked again in the step that holds the game: one no longer wanted must not wait for the next solo start
  if (!still()) return false;
  if (!r.ok) throw new Error(`${TITLE} could not be started: ${r.problems[0]}`);
  return true;
}
/** What Host sends the new table, as the module dialog hands one over (`hostWithModule`), with the opening's lines to say once the party is there. */
export async function hostMill({ from = fetchMill } = {}) {
  const { file, read } = await from(), { settingsOf } = await import('./adventureimport.js');
  return { body: file, title: read.manifest.module.title, heroes: false, alias: read.manifest.module.id, opening: openingLines(read.data),
    settings: (served) => [...settingsOf({ settings: served ?? read.data.settings }, {}).actions, ...HOST_SETTINGS] };
}

// ---------- the guide on the page ----------
/** ctx: { state(), solo(), act(action), busy(), toast(text, quiet), module(alias) -> the module's copy or null, again(button, words) (asks with a second tap, then starts it over), retry() -> what goes back to the start of the fight, or null, leave(), look(doorLook's answer) turns the view there } */
export function initMill(ctx) {
  const $ = (id) => document.getElementById(id);
  const goal = document.createElement('button'), box = document.createElement('section');
  goal.type = 'button'; goal.id = 'mill-goal'; goal.hidden = true; goal.setAttribute('aria-controls', 'mill-card');
  goal.innerHTML = '<b>Goal</b><span></span>';
  box.id = 'mill-card'; box.hidden = true; box.setAttribute('aria-labelledby', 'mill-title');
  $('menu-open').after(goal); document.body.append(box);
  let folded = null, drawn = '', queue = [], pump = 0, next = null;
  let last = null;       // the step of the drawing before: a defeat's card comes folded (the fallen's own card is up), and the goal opens it
  const cardNow = () => cardOf(ctx.state(), data(), { retry: !!ctx.retry?.() });
  const data = () => ctx.module(ALIAS)?.data ?? null, on = () => ctx.solo() && isGuided(ctx.state());

  function sync() {
    if (!on()) { goal.hidden = box.hidden = true; folded = last = null; drawn = ''; queue = []; next = null; clearTimeout(pump); pump = 0; return; }
    const s = ctx.state(), step = stepOf(s), card = cardNow();
    if (folded !== null && folded !== step) folded = null;       // the story has moved on: its card opens
    if (step === 'fallen' && last !== 'fallen') folded = step;
    last = step;
    goal.hidden = false; goal.lastChild.textContent = goalOf(s); goal.classList.toggle('fight', !!s.encounter);
    const busy = ctx.busy() || queue.length > 0 || !!next, show = !!card && folded === null && !busy;
    goal.setAttribute('aria-expanded', String(show)); goal.disabled = !card;
    box.hidden = !show;
    if (busy && !pump) wait();
    if (!show) return;
    const html = `<h2 id="mill-title" tabindex="-1">${esc(card.title)}</h2>${card.aloud ? `<p class="mill-aloud">${esc(card.aloud)}</p>` : ''}${card.text ? `<p>${esc(card.text)}</p>` : ''}
      ${step === 'end' || step === 'fallen' ? '' : `<p class="mill-goal"><b>Goal</b> ${esc(card.goal)}${/[?.!]$/.test(card.goal) ? '' : '.'}</p>`}<div class="row">${card.buttons.map((b) => `<button type="button" data-mill="${b.do}"${b.quiet ? ' class="quiet"' : ''}>${esc(b.label)}</button>`).join('')}</div>`;
    if (html === drawn && box.dataset.step === step) return;
    const fresh = box.dataset.step !== step || !drawn; drawn = html; box.dataset.step = step; box.innerHTML = html; box.scrollTop = 0;
    if (fresh && !document.body.classList.contains('drawer-open')) $('mill-title').focus({ preventScroll: true });
  }
  // One action at a time, each once the beats of the one before have played (as the module panel does), then the button's second half, then the next card.
  function wait() { clearTimeout(pump); pump = setTimeout(step, 80); }
  function step() {
    pump = 0;
    if (!on()) return sync();
    if (ctx.busy()) return wait();
    if (queue.length) { ctx.act(queue.shift()); return wait(); }
    if (next) { const what = next; next = null; press(what, true); }
    sync();
  }
  function press(what, again = false) {
    const r = actionsOf(ctx.state(), what, data());
    if (r.why) return void ctx.toast(r.why, true);
    queue = [...r.actions]; next = r.then && !again ? what : null;
    wait(); sync();
  }
  goal.onclick = () => { if (!cardNow()) return; folded = box.hidden ? null : stepOf(ctx.state()); sync(); };
  box.onclick = (ev) => {
    const what = ev.target.closest('button[data-mill]')?.dataset.mill;
    if (!what) return;
    if (what === 'leave') return void ctx.leave();
    if (what === 'again') return void ctx.again(ev.target.closest('button'), 'Tap again to start over');
    if (what === 'retry') return void ctx.retry?.()?.();
    if (what === 'close') {
      folded = stepOf(ctx.state()); sync();
      const see = folded === 'gate' ? doorLook(ctx.state()) : null; if (see) ctx.look?.(see);       // #2139
      return void goal.focus({ preventScroll: true });
    }
    press(what);
  };
  box.onkeydown = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); folded = stepOf(ctx.state()); sync(); goal.focus({ preventScroll: true }); } };
  return { sync, on };
}
