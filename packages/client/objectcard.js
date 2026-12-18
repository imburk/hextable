// The card at a map object (issue #1918): a tap on a lever, a chest or a door the selected hero could use shows its name and its uses as buttons; one tap on a use sends it, or walks the hero to the nearest cell
// the engine's own reach (`nearObject`) holds from and then sends it (`pending`, taken up by `updated` when the walk's own update comes). Where the tap met the hero's body over the object's cell or edge, the card
// first asks which was meant. What decides is objectuse.js (pure, tested); this is the screen and the memory of the walk. Nothing new is sent to players: only objects the view already sends are read.
import { usesFor, objectName } from './shared/engine.js';
import { objectDef } from './shared/walls.js';
import { objectUses, reachPlan, objectsTapped, afterWalk, standOf } from './objectuse.js';

const turnOf = (S) => (S?.encounter ? `${S.encounter.id ?? 0}:${S.encounter.round}:${S.encounter.turn}` : 'none');
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The words under a use's button: what it takes to get there.
export const reachWords = (plan) => (plan.kind === 'walk' ? `walk ${plan.cost} ft first${plan.provokers?.length ? `, ${plan.provokers.join(' and ')} may strike as you go` : ''}` : plan.kind === 'none' ? plan.words : '');

export function initObjectCard({ state, selected, mine, act, toast, skipping, options, provokes, screen, moved, retap }) {
  const host = document.createElement('div');
  host.id = 'use-card'; host.hidden = true; host.setAttribute('role', 'dialog'); host.setAttribute('aria-label', 'Use an object');
  document.body.append(host);
  let card = null, pending = null, raf = 0;

  const close = () => { if (!card) return; card = null; host.hidden = true; host.replaceChildren(); cancelAnimationFrame(raf); };
  const place = () => {
    if (!card) return;
    const S = state(), o = S?.map.objects.find((x) => x.id === card.object), p = (o && standOf(S, o) && screen(standOf(S, o))) || (card.at ? { x: card.at[0], y: card.at[1] } : null);
    if (!p) return;
    const w = host.offsetWidth, h = host.offsetHeight, x = Math.max(8, Math.min(innerWidth - w - 8, p.x - w / 2)), top = p.y - h - 36, y = top < 56 ? Math.min(innerHeight - h - 8, p.y + 28) : top;
    host.style.left = `${Math.round(x)}px`; host.style.top = `${Math.round(y)}px`;
  };
  const loop = () => { place(); raf = requestAnimationFrame(loop); };

  function render() {
    const S = state(), e = S?.entities[selected()];
    if (!card || !S || !e) return close();
    const btn = (cls, data, label, sub = '') => `<button type="button" class="${cls}" ${data}><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
    if (card.pick) {
      const names = card.pick.map((id) => { const o = S.map.objects.find((x) => x.id === id); return o ? btn('uc-use', `data-pick="${esc(id)}"`, objectName(o)) : ''; });
      host.innerHTML = `<p class="uc-t"><b>Which did you mean?</b></p><div class="uc-row">${btn('uc-use', 'data-hero', e.name, 'the hero')}${names.join('')}</div><button type="button" class="uc-x" data-close aria-label="Close">\u00d7</button>`;
    } else {
      const o = S.map.objects.find((x) => x.id === card.object);
      if (!o) return close();
      const uses = objectUses(S, e, o.id);
      if (!uses.length) return close();
      const opts = options(e), plan = reachPlan(S, e, o.id, opts, (h) => provokes(e, h, opts));
      const state_ = objectDef(o).states[o.state]?.name ?? o.state;
      host.innerHTML = `<p class="uc-t"><b>${esc(objectName(o))}</b> <small>${esc(state_)}</small></p><div class="uc-row">${uses.map((u) => btn(`uc-use${u.why ? ' off' : ''}`, `data-verb="${esc(u.verb)}" aria-disabled="${u.why ? 'true' : 'false'}" data-why="${esc(u.why)}"`, u.label, u.why || reachWords(plan))).join('')}${plan.kind === 'walk' ? btn('uc-walk', 'data-walk', 'Walk there first', `${plan.cost} ft`) : ''}</div>${plan.kind === 'none' ? `<p class="uc-why">${esc(plan.words)}</p>` : ''}<button type="button" class="uc-x" data-close aria-label="Close">\u00d7</button>`;
    }
    host.hidden = false; place(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
  }

  // Send the use, or walk first. A plan with no way says why and sends nothing.
  function go(e, object, verb) {
    const S = state();
    if (!S || !e || skipping()) return;
    const o = S.map.objects.find((x) => x.id === object);
    if (!o) return;
    const opts = options(e), plan = reachPlan(S, e, object, opts, (h) => provokes(e, h, opts));
    if (plan.kind === 'none') return void toast(plan.words, false, 4500);
    if (plan.kind === 'here') { pending = null; return void act({ type: 'use', actor: e.id, object, verb }); }
    pending = verb ? { actor: e.id, object, verb, from: { ...e.pos }, hex: { ...plan.hex }, at: Date.now(), turn: turnOf(S) } : null;
    moved(plan.hex);
    act({ type: 'move', actor: e.id, to: plan.hex });
  }

  host.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    const S = state(), e = S?.entities[selected()];
    if (b.hasAttribute('data-close')) return close();
    if (!card || !e) return;
    if (b.hasAttribute('data-hero')) { const raw = card.raw; close(); return retap(raw); }
    if (b.dataset.pick) { card = { object: b.dataset.pick, raw: card.raw, at: card.at }; return render(); }
    if (b.hasAttribute('data-walk')) { const o = card.object; close(); return go(e, o, null); }
    if (b.dataset.verb) {
      if (b.getAttribute('aria-disabled') === 'true') return toast(b.dataset.why);
      const o = card.object; close(); go(e, o, b.dataset.verb);
    }
  });
  addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && card) close(); });

  return {
    close, go, open: () => !!card,
    // A tap on the map (move mode): true if it was the card's. `raw`: the renderer's hit; `hit`: the settled hit (its `hex`); `tapped`: the creature under the finger, if any.
    tap(raw, hit, tapped) {
      if (raw.noObject) return false;
      const S = state(), e = S?.entities[selected()];
      if (!S || !e || !mine(e) || !e.pos || !hit.hex || (tapped && tapped.id !== e.id)) { close(); return false; }
      const found = objectsTapped(S, e, { hex: hit.hex, at: raw.at ?? null, screen });
      if (!found.length) { close(); return false; }
      const first = found[0].id, many = found.length > 1;
      card = tapped ? { pick: found.map((f) => f.id), raw, at: raw.at ?? null, object: first } : many ? { pick: found.map((f) => f.id), raw, at: raw.at ?? null, object: first } : { object: first, raw, at: raw.at ?? null };
      render();
      return true;
    },
    // After each update: the walk that was sent for a use is taken up once it is done; an open card is drawn again.
    updated(S) {
      if (pending) {
        const p = pending, e = S.entities[p.actor], u = e ? usesFor(S, e).find((x) => x.object === p.object && x.verb === p.verb) : null;
        const step = afterWalk(p, { now: Date.now(), hero: e, turn: turnOf(S), pending: !!(S.prompt || S.pending), can: !!u });
        if (step !== 'wait') {
          pending = null;
          if (step === 'go') { if (u.why) toast(u.why); else act({ type: 'use', actor: p.actor, object: p.object, verb: p.verb }); }
          else if (e?.pos && (e.pos.q !== p.from.q || e.pos.r !== p.from.r)) toast(`${e.name} stopped short of the ${(S.map.objects.find((x) => x.id === p.object) ? objectName(S.map.objects.find((x) => x.id === p.object)) : 'object').toLowerCase()}.`);
        }
      }
      if (card) render();
    },
    refused() { pending = null; },
  };
}
