// Handouts and notes to one player: things the DM shares that are not on the map.
// Design: docs/specs/maps-and-objects.md, "Sharing things that are not on the map".
//
//   state.handouts: [{ id, title, text?, asset?, shown: [userIds] | 'all', from? }]
//
// `from` (docs/specs/adventure-module.md, Decision 11): the campaign id (`alias/id`) of the module's handout this one was made from.
// DM-only: view.js never sends it.
//
// The DM's own notebook (#2333), private notes to themselves: state.notebook: [{ id, title, text? }], absent until the first one.
// No player is told of it: view.js builds a player's view field by field and never names it, and the action makes no event, so
// nothing of it is on the timeline, in a player's history or in what an Undo tells them.
//
// The engine knows user ids only as strings it is given. Whether an id belongs to someone at the
// table is the server's business (it checks a note's recipient before the action reaches here).
// What a player is sent of all this is decided in view.js.
import { ASSET_ID } from './map.js';

// The most file bytes (before base64) a table export carries. A table may keep 50 MB; the export is one
// JSON message, so it takes files up to this much and lists the rest by record only.
export const EXPORT_ASSET_BYTES = 24 * 1024 * 1024;
export const HANDOUT_LIMITS = { handouts: 200, title: 80, text: 2000, note: 1000, shownTo: 50 };
export const NOTEBOOK_LIMITS = { notes: 100, title: 80, text: 2000 };
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

// A campaign id, `<alias>/<id>`, naming something of a module in this game's campaign (docs/specs/adventure-module.md,
// Decision 11): { alias, id, rec } with the module's record, or null for anything else.
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export function campaignRef(s, v) {
  if (typeof v !== 'string' || v.length > 81) return null;
  const [alias, id, more] = v.split('/');
  if (more !== undefined || !KEBAB.test(alias ?? '') || !KEBAB.test(id ?? '') || alias.length > 40 || id.length > 40) return null;
  const mods = s?.campaign?.modules;
  if (!mods || typeof mods !== 'object' || !Object.hasOwn(mods, alias)) return null;
  return { alias, id, rec: mods[alias] };
}

const cleanText = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max + 1);
const nextId = (list, prefix = 'h') => {
  let n = 0;
  for (const h of list) { const m = new RegExp(`^${prefix}(\\d+)$`).exec(h.id); if (m) n = Math.max(n, +m[1]); }
  return `${prefix}${n + 1}`;
};

// The action handlers, given the engine's way of refusing. Each validates everything before it
// changes anything, so a refused action leaves the state as it was.
export function handoutActions(fail) {
  const dmOnly = (ctx) => ctx.role === 'dm' || fail('Only the DM can do that with handouts.');
  const find = (s, id) => (s.handouts ?? []).find((h) => h.id === id) || fail('No such handout.');
  const users = (to) => {
    if (to === 'all') return 'all';
    (Array.isArray(to) && to.length > 0 && to.length <= HANDOUT_LIMITS.shownTo && to.every((u) => typeof u === 'string' && USER_ID.test(u)))
      || fail("Say who to show it to: everyone, or a list of players.");
    return [...new Set(to)];
  };
  return {
    // Make a handout or change one. { type: 'handout', handout: { id?, title, text?, asset?, from? } }
    // `asset: null` or `text: ''` takes that part away. `from` names the module's handout it is made from (a campaign id); a
    // change keeps the one it had.
    handout(s, a, ctx, ev) {
      dmOnly(ctx);
      const h = a.handout;
      (h && typeof h === 'object' && !Array.isArray(h)) || fail('A handout needs a record.');
      const list = s.handouts ?? [];
      const had = h.id === undefined ? null : find(s, h.id);
      const title = h.title === undefined && had ? had.title : cleanText(h.title, HANDOUT_LIMITS.title);
      title || fail('Give the handout a title.');
      title.length <= HANDOUT_LIMITS.title || fail(`A title can be at most ${HANDOUT_LIMITS.title} characters.`);
      const text = h.text === undefined ? had?.text : cleanText(h.text, HANDOUT_LIMITS.text) || undefined;
      (text ?? '').length <= HANDOUT_LIMITS.text || fail(`A handout's text can be at most ${HANDOUT_LIMITS.text} characters.`);
      const asset = h.asset === undefined ? had?.asset : h.asset === null ? undefined : h.asset;
      (asset === undefined || (typeof asset === 'string' && ASSET_ID.test(asset))) || fail("That isn't a file of this table.");
      (text || asset) || fail('A handout needs a picture or some text.');
      had || list.length < HANDOUT_LIMITS.handouts || fail(`A table can have at most ${HANDOUT_LIMITS.handouts} handouts.`);
      const from = h.from === undefined ? had?.from : h.from;
      if (from !== undefined && from !== had?.from) {
        const ref = campaignRef(s, from) ?? fail('That is not a handout of a module in this campaign.');
        ref.rec.status !== 'retired' || fail(`${ref.rec.title} is retired.`);
      }
      const rec = { id: had?.id ?? nextId(list), title, ...(text && { text }), ...(asset && { asset }), shown: had ? had.shown : [], ...(from !== undefined && { from }) };
      s.handouts = list;
      if (had) list[list.indexOf(had)] = rec; else list.push(rec);
      ev.push({ type: 'handout', handout: rec.id, title, ...(had ? { edited: true } : {}) });
    },
    // Show a handout to everyone or to chosen players, on top of whoever has it already.
    // { type: 'showHandout', handout, to: 'all' | [userIds] }
    showHandout(s, a, ctx, ev) {
      dmOnly(ctx);
      const h = find(s, a.handout), to = users(a.to);
      h.shown = to === 'all' || h.shown === 'all' ? 'all' : [...new Set([...h.shown, ...to])];
      ev.push({ type: 'handoutShown', handout: h.id, title: h.title, to: to === 'all' ? 'all' : [...to] });
    },
    // Take a handout back from everyone, or from the players named. { type: 'hideHandout', handout, from? }
    // Taking it from some players of a handout shown to everyone is refused: 'all' includes people
    // who have not joined yet, so there is no list to take them out of.
    hideHandout(s, a, ctx, ev) {
      dmOnly(ctx);
      const h = find(s, a.handout);
      if (a.from === undefined) h.shown = [];
      else {
        const from = users(a.from);
        if (from === 'all') h.shown = [];
        else {
          h.shown !== 'all' || fail('That handout is shown to everyone. Hide it from everyone, then show it to the players who should keep it.');
          h.shown = h.shown.filter((u) => !from.includes(u));
        }
      }
      ev.push({ type: 'handoutHidden', handout: h.id, title: h.title });
    },
    removeHandout(s, a, ctx, ev) {
      dmOnly(ctx);
      const h = find(s, a.handout);
      s.handouts = s.handouts.filter((x) => x !== h);
      ev.push({ type: 'handoutRemoved', handout: h.id, title: h.title });
    },
    // The DM's notebook. { type: 'notebook', op: 'add' | 'edit' | 'delete', id?, title?, text? }
    // `id` names the note of an edit or a delete. An edit keeps what it does not say; `text: ''` takes the text away.
    notebook(s, a, ctx) {
      ctx.role === 'dm' || fail('Only the DM has these notes.');
      ['add', 'edit', 'delete'].includes(a.op) || fail('Say what to do with the note: add, edit or delete.');
      const list = s.notebook ?? [];
      const had = a.op === 'add' ? null : list.find((n) => n.id === a.id) || fail('No such note.');
      if (a.op === 'delete') { s.notebook = list.filter((n) => n !== had); return; }
      const title = a.title === undefined && had ? had.title : cleanText(a.title, NOTEBOOK_LIMITS.title);
      title || fail('Give the note a title.');
      title.length <= NOTEBOOK_LIMITS.title || fail(`A title can be at most ${NOTEBOOK_LIMITS.title} characters.`);
      const text = a.text === undefined ? had?.text : cleanText(a.text, NOTEBOOK_LIMITS.text) || undefined;
      (text ?? '').length <= NOTEBOOK_LIMITS.text || fail(`A note can be at most ${NOTEBOOK_LIMITS.text} characters.`);
      had || list.length < NOTEBOOK_LIMITS.notes || fail(`A table can have at most ${NOTEBOOK_LIMITS.notes} notes.`);
      const rec = { id: had?.id ?? nextId(list, 'n'), title, ...(text && { text }) };
      s.notebook = had ? list.map((n) => (n === had ? rec : n)) : [...list, rec];
    },
    // A note from the DM to one player, or from a player to the DM. { type: 'note', to: userId | 'dm', text }
    // It is an event like any other and goes on the timeline; view.js sends it only to the two people
    // it is between (the DM sees every event).
    note(s, a, ctx, ev) {
      const text = cleanText(a.text, HANDOUT_LIMITS.note);
      text || fail('Write something first.');
      text.length <= HANDOUT_LIMITS.note || fail(`A note can be at most ${HANDOUT_LIMITS.note} characters.`);
      let from, to;
      if (ctx.role === 'dm') {
        (typeof a.to === 'string' && USER_ID.test(a.to) && a.to !== 'dm') || fail('Pick a player to send it to.');
        from = 'dm'; to = a.to;
      } else {
        a.to === 'dm' || fail('A player can send a note to the DM only.');
        (typeof ctx.userId === 'string' && ctx.userId) || fail('Join the table first.');
        from = ctx.userId; to = 'dm';
      }
      ev.push({ type: 'privateNote', from, to, text });
    },
  };
}

// The asset ids a state refers to: in handouts, as level backgrounds, and as a scene's picture and
// the portraits of those in it. Run on a player's view, this is exactly the files that player may fetch.
export function assetRefs(state) {
  const out = new Set();
  if (typeof state?.scene?.image === 'string') out.add(state.scene.image);
  for (const p of state?.scene?.present ?? []) if (typeof p.portrait === 'string') out.add(p.portrait);
  for (const h of state?.handouts ?? []) if (typeof h.asset === 'string') out.add(h.asset);
  for (const l of state?.map?.levels ?? []) if (typeof l.image?.asset === 'string') out.add(l.image.asset);
  // The picture of each place a player has been sent (`atlas`, view.js; travel.md, Decision 12): a player may fetch it with the place.
  for (const n of Object.values(state?.atlas?.nodes ?? {})) if (typeof n?.image === 'string') out.add(n.image);
  return out;
}

// Whether a player (by user id) has been shown a handout.
export const shownTo = (h, userId) => h.shown === 'all' || (typeof userId === 'string' && Array.isArray(h.shown) && h.shown.includes(userId));
