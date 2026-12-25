// The first night at the game (#2109): what a newcomer is told, once, and what a DM is told of a newcomer. Pure but for the storage it is lent; app.js draws it.
//
//   createFirstSteps        the four one-time lines of a solo game's hint bar (walk, meet a foe, your turn, after the fight), each leaving when it is done; "Hide tips" ends them all
//   shouldAskEnd, endWords  whether End turn asks once before an unused turn ends, and its words
//   offerItems              the characters players have offered, as things that wait for the DM
//   inviteUrl, inviteFrom   the address that carries a table's code (the code and nothing else), and what an opened address says
//
// What is kept is this viewer's own (`prefs`: this device), nothing is sent to the table, and storage that is full or forbidden only means that a line may be said again.

export const TIPS_PREF = 'hextable.firstSteps';       // { done: [step ids], hidden: true }
export const END_ASK_PREF = 'hextable.askEndTurn';    // false: End turn never asks
export const STEPS = ['walk', 'meet', 'turn', 'after'];

// ---------- the four lines ----------
// The way from one point of the screen to another (page pixels, y down), in words that hold however the map is turned. '' when they are the same point or either is not known.
const WAYS = ['to the right', 'down and to the right', 'down the screen', 'down and to the left', 'to the left', 'up and to the left', 'up the screen', 'up and to the right'];
export function wayWords(from, to) {
  if (![from?.x, from?.y, to?.x, to?.y].every(Number.isFinite)) return '';
  const dx = to.x - from.x, dy = to.y - from.y;
  return Math.hypot(dx, dy) < 1 ? '' : WAYS[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8];
}
// The foe the lines send a newcomer to: the starter valley's nearest one still up, its two skeletons in the ruins first (the smaller fight). On any other map nobody is named: where its foes are is the adventure's to tell.
export function foeToMeet(S, from, dist) {
  if (!from?.pos || !/^valley/.test(String(S?.map?.id ?? ''))) return null;
  const up = Object.values(S.entities ?? {}).filter((e) => e.side === 'foe' && e.pos && !e.dead && !e.hidden && !(e.hp <= 0));
  const ruins = up.filter((e) => e.tpl === 'skeleton'), pool = ruins.length ? ruins : up;
  return pool.reduce((best, e) => (!best || dist(from.pos, e.pos) < dist(from.pos, best.pos) ? e : best), null);
}
// `way`: wayWords to the foe; `ruins`: it is one of the skeletons; `foes`: some are still up (null when that is not known: not the valley).
// `auto`: a fight starts by itself when a foe is met (the table's `autoEngage`); an adventure may keep its fights for a button.
export function stepWords(id, { way = '', ruins = false, foes = null, auto = true } = {}) {
  if (id === 'walk') return 'Tap the ground to walk. Drag to look round. Tilt: two fingers up or down, or From above.';
  if (id === 'meet') return way ? `Something moves ${ruins ? 'in the ruins' : 'out there'}, ${way}. Walk that way.` : `Walk on until you meet someone.${auto ? ' A fight starts by itself.' : ''}`;
  if (id === 'turn') return 'Your turn: move, then act, then End turn.';
  if (id === 'after') return `The fight is over. Tap the die to see your hero${way ? `, or walk on: more foes are ${way}.` : foes === false ? '. The valley is quiet now.' : ', or walk on.'}`;
  return '';
}

export function readSteps(prefs) {
  let o = null; try { o = prefs.get(TIPS_PREF); } catch { /* storage unavailable */ }
  const ok = o && typeof o === 'object' && !Array.isArray(o);
  return { done: ok && Array.isArray(o.done) ? STEPS.filter((s) => o.done.includes(s)) : [], hidden: ok && o.hidden === true };
}

// Where the party stands, as one string: it changes when anybody walks.
const partyAt = (S) => Object.values(S.entities ?? {}).filter((e) => e.side === 'party' && e.pos).map((e) => `${e.id}:${e.pos.q},${e.pos.r},${e.pos.z ?? 0}`).sort().join(' ');

/**
 * `see(S, { on, mine })` is told of every state the page draws and answers the step to show now, or null. `on`: a solo game this person plays (not a copy to look at, not the map editor); `mine`: the turn that is
 * up is one they run. A step is done by what happens in the game, whatever was shown: a walk, a fight begun, a fight I had a turn in ended, a walk (or a new fight) after a fight.
 */
export function createFirstSteps({ prefs }) {
  let mem = readSteps(prefs), was = null;       // `was`: the last state seen: { at, fight }
  let played = false;       // #2139: a turn of mine was seen in the fight that is on: the turn's line is said on every one of them, every hero's, and is done when that fight ends
  const keep = () => { try { prefs.set(TIPS_PREF, { done: mem.done, ...(mem.hidden ? { hidden: true } : {}) }); } catch { /* storage unavailable: said again next time */ } };
  const done = (...ids) => { const next = STEPS.filter((s) => mem.done.includes(s) || ids.includes(s)); if (next.length !== mem.done.length) { mem.done = next; keep(); } };
  const has = (id) => mem.done.includes(id);
  return {
    see(S, { on = true, mine = false } = {}) {
      if (!S || !on) { was = null; played = false; return null; }
      const enc = S.encounter ?? null, now = { at: partyAt(S), fight: enc ? enc.id ?? 'fight' : null };
      if (now.fight !== null) { if (has('turn') && was && was.fight === null) done('after'); done('walk', 'meet'); }
      if (was) {
        if (was.fight !== null && now.fight === null && played) done('turn');
        if (was.fight === null && now.fight === null && was.at !== now.at) done(...(has('meet') ? ['walk', 'after'] : ['walk']));
      }
      was = now;
      played = now.fight !== null && (played || mine);
      if (mem.hidden) return null;
      if (now.fight !== null) return mine && !has('turn') ? 'turn' : null;
      if (!now.at) return null;       // nobody of the party is on the map
      return !has('walk') ? 'walk' : !has('meet') ? 'meet' : !has('after') ? 'after' : null;
    },
    /** Another game: what was seen of the last one says nothing of it (its heroes standing elsewhere are not a walk). What is done stays done. */
    fresh() { was = null; played = false; },
    get hidden() { return mem.hidden; },
    hide() { mem.hidden = true; keep(); },
    /** Setup's switch: on again starts the four from the first. */
    show() { mem = { done: [], hidden: false }; was = null; played = false; keep(); },
  };
}

// ---------- End turn asks once ----------
export const asksEnd = (prefs) => { try { return prefs.get(END_ASK_PREF) !== false; } catch { return true; } };
// `turn`: a key of the turn that is up; `asked`: the key of the turn that was asked about last. Asked at most once in a turn, and only with an Action left and a foe that can be hit now (`foe`, its name).
export const shouldAskEnd = ({ on = true, turn, asked = null, action = false, foe = '' }) => !!(on && turn && asked !== turn && action && foe);
export const endWords = (who, foe) => `${who} still has an Action, and can hit ${foe} now. Tap End turn again to end the turn.`;
export const END_AGAIN_MS = 500;       // the second tap of a double tap is the same press, not the answer

// ---------- a character a player offers ----------
// `S.offers` is the DM's alone. `nameOf(userId)` names the player, `what(sheet)` says "level 3 Wizard". The words are plain text: the page escapes them.
export function offerItems(offers, nameOf, what = () => '') {
  return (Array.isArray(offers) ? offers : []).filter((o) => o && typeof o.user === 'string' && o.sheet).map((o) => {
    const who = nameOf(o.user) || 'Someone who left', hero = String(o.sheet.name ?? 'a character'), of = what(o.sheet);
    return { text: `${who} offers a character: ${hero}${of ? `, ${of}` : ''}`, short: `${who} offers ${hero}`, label: 'Read', act: `offer:${o.user}` };
  });
}

// ---------- the invite link ----------
// A table's code as the server makes it (tables.js ALPHABET: no 0, O, 1, I or L). Anything else in an address is not a code: it is never put in the page.
const CODE = /^[A-HJKMNP-Z2-9]{6}$/;
export const INVITE_BAD = 'That invite link has no table code we can read. Ask your DM for a new link, or type the six-character code.';
export const inviteWords = (code) => `You are invited to table ${code}. Enter your name and press Join.`;
export const inviteBack = (code) => `This device already sat at table ${code}. Rejoin takes the same seat; Join asks for a new one.`;
// The seat that joining table `code` would replace: this window's own at another table, or, for a window with none, the one this device runs a table from (the seat a DM comes back by). null: none.
export function heldSeat(own, last, code) {
  const h = own ?? (last?.dm ? last : null);
  return h?.code && h.code !== String(code ?? '').toUpperCase() ? { code: h.code, dm: !!h.dm, here: !!own } : null;
}
export const heldWords = (h) => (h.here ? `You have a seat at table ${h.code}${h.dm ? ' as its DM' : ''}. Joining leaves it in this window.` : `You are the DM of table ${h.code} on this device. If you join, Rejoin will no longer take you back to it.`);
// The page's own address with the code and nothing else: whatever else the DM's address held (a token, a setting, a hash) is left out. '' without a code.
export function inviteUrl(href, code) {
  if (!CODE.test(String(code ?? ''))) return '';
  let u; try { u = new URL(href); } catch { return ''; }
  return /^https?:$/.test(u.protocol) ? `${u.origin}${u.pathname}?join=${code}` : '';
}
// What the address this page was opened with asks for: null (no invite), { code } or { bad: true }.
export function inviteFrom(search) {
  const raw = new URLSearchParams(String(search ?? '')).get('join');
  if (raw === null) return null;
  const code = raw.trim().toUpperCase();
  return CODE.test(code) ? { code } : { bad: true };
}
// The same address without the invite, so that a reload or a bookmark does not ask again.
export function withoutInvite(href) { const u = new URL(href); u.searchParams.delete('join'); return `${u.pathname}${u.search}${u.hash}`; }
