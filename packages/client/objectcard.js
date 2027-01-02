// The card at a map object (issue #1918): a tap on a lever, a chest or a door the selected hero could use shows its name and its uses as buttons; one tap on a use sends it, or walks the hero to the nearest cell
// the engine's own reach (`nearObject`) holds from and then sends it (`pending`, taken up by `updated` when the walk's own update comes). Where the tap met the hero's body over the object's cell or edge, the card
// first asks which was meant. What decides is objectuse.js (pure, tested); this is the screen and the memory of the walk. Nothing new is sent to players: only objects the view already sends are read.
// A pile on the ground has its own card (#2410): a line for each thing with "Pick up", and Take all, from the sheet's own list (`groundRows`); a walk is taken up with the `pickUp` instead of a `use`.
import { usesFor, objectName, objectShown, isPile, hostile } from './shared/engine.js';
import { objectDef, objectHexes } from './shared/walls.js';
import { gridOf, key as cellKey } from './shared/grid.js';
import { objectUnderFinger, objectWhy } from './tilepick.js';       // #1992
import { objectUses, reachPlan, objectsTapped, objectsBehind, afterWalk, dropWords, askStep, standOf, askSay, armedWords, armUse, pileRow, pileAct, TIME_WORDS } from './objectuse.js';

const turnOf = (S) => (S?.encounter ? `${S.encounter.id ?? 0}:${S.encounter.round}:${S.encounter.turn}` : 'none');
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The words under a use's button: what it takes to get there.
// A door kind of thing whose present state bars no step: it is a way, not a thing to tap.
export const openDoor = (d, o) => d?.kind === 'door' && !d.states[o.state]?.blocks?.includes('move');
// #2227: whole feet, rounded down, as the engine says a walk's cost (a diagonal on squares costs 5 times the root of 2).
export const reachWords = (plan) => (plan.kind === 'walk' ? `walk ${Math.floor(plan.cost)} ft first${plan.provokers?.length ? `, ${plan.provokers.join(' and ')} may strike as you go` : ''}` : plan.kind === 'none' ? plan.words : '');

// The page lends what the ordinary tap-to-move asks: `drop(e, h, opts)` the question of a way down or a pit, `question(e, h)` the whole of it (that, or an Opportunity Attack's, and whose hero it is), `gate(e)` the words
// that refuse a move while one an Opportunity Attack gave is unspent (null if none), `ttl` how long the same press again answers.
export function initObjectCard({ state, selected, mine, act, toast, skipping, options, provokes, drop, question, gate, ttl, screen, moved, retap, armChanged, isDM = () => false, body = () => null }) {
  const host = document.createElement('div');
  host.id = 'use-card'; host.hidden = true; host.setAttribute('role', 'dialog'); host.setAttribute('aria-label', 'Use an object');
  document.body.append(host);
  let card = null, openAt = null, openHero = null, pending = null, raf = 0, asked = null, armed = null, armTimer = 0;
  // #1926: a row whose press only asked waits for the second one: it says so until the ask lapses (`ttl`), the card changes or closes.
  const disarm = () => { const was = armed; armed = null; armUse(null); clearTimeout(armTimer); if (was) armChanged?.(); };       // #1939: the Use list's row follows the same state (objectuse.js armUse), and the page draws it again
  const isArmed = (verb) => !!armed && armed.object === card?.object && armed.verb === (verb ?? '') && Date.now() < armed.until;
  const arm = (actor, object, verb, ask) => {
    clearTimeout(armTimer);
    armed = { actor, object, verb: verb ?? '', say: askSay(ask), until: Date.now() + (ttl ?? 6000) };
    armUse(armed);
    armTimer = setTimeout(() => { armed = null; armUse(null); if (card) render(); armChanged?.(); }, ttl ?? 6000); armTimer.unref?.();
    if (card) render();
    armChanged?.();
  };

  const close = () => { disarm(); if (!card) return; card = null; openAt = openHero = null; host.hidden = true; host.replaceChildren(); cancelAnimationFrame(raf); };
  const place = () => {
    if (!card) return;
    const S = state(), o = S?.map.objects.find((x) => x.id === card.object), p = (o && standOf(S, o) && screen(standOf(S, o))) || (card.at ? { x: card.at[0], y: card.at[1] } : null);
    if (!p) return;
    const w = host.offsetWidth, h = host.offsetHeight, x = Math.max(8, Math.min(innerWidth - w - 8, p.x - w / 2)), top = p.y - h - 36, y = top < 56 ? Math.min(innerHeight - h - 8, p.y + 28) : top;
    host.style.left = `${Math.round(x)}px`; host.style.top = `${Math.round(y)}px`;
  };
  // #2428: the sheet or a page of the menu covers the map: the card is closed, not left on top of it.
  const loop = () => { if (document.body.classList.contains('drawer-open')) return close(); place(); raf = requestAnimationFrame(loop); };

  const button = (cls, data, label, sub = '') => `<button type="button" class="${cls}" ${data}><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
  const closeX = '<button type="button" class="uc-x" data-close aria-label="Close">\u00d7</button>';
  const walkButton = (plan) => (plan.kind !== 'walk' ? '' : isArmed(null) ? button('uc-walk armed', 'data-walk data-armed="true" aria-pressed="true"', armedWords(armed.say), 'Walk there first') : button('uc-walk', 'data-walk', 'Walk there first', `${Math.floor(plan.cost)} ft`));
  // The card at a pile (#2410). A pile bars no step, so the card also offers the step onto its own cell, which the tap it took would have made ("Move onto it": the ordinary tap, with all it asks).
  function pileHtml(S, e, o, row) {
    const opts = options(e), plan = row.here ? { kind: 'here' } : reachPlan(S, e, o.id, opts, plans(e, opts));
    const why = row.why || (plan.kind === 'none' ? plan.words : '');
    const act_ = (a, label, says) => { const on = !why && isArmed(a.id); return button(`uc-use${why ? ' off' : ''}${on ? ' armed' : ''}`, `data-verb="${esc(a.id)}" aria-label="${esc(on ? armedWords(armed.say) : says)}" aria-disabled="${why ? 'true' : 'false'}" data-why="${esc(why)}"${on ? ' data-armed="true" aria-pressed="true"' : ''}`, on ? armedWords(armed.say) : label, on ? label : why ? '' : reachWords(plan)); };
    const onto = !(o.at.q === e.pos.q && o.at.r === e.pos.r) && !!new Map(opts).get(cellKey(o.at))?.canStop;
    const more = `${row.all ? act_(row.all, row.all.label, row.all.label) : ''}${walkButton(plan)}${onto ? button('uc-walk', 'data-onto', 'Move onto it') : ''}${row.make ? button('uc-use', 'data-make', row.make.label) : ''}`;
    return `<p class="uc-t"><b>${esc(row.label)}</b>${row.unseen ? ' <small>Not seen by the players</small>' : ''}</p><div class="uc-list">${row.things.map((x) => `<div class="uc-line"><span>${esc(x.label)}</span>${act_(x, 'Pick up', `Pick up ${x.label}`)}</div>`).join('')}</div>${more ? `<div class="uc-row">${more}</div>` : ''}${
      why ? `<p class="uc-why">${esc(why)}</p>` : TIME_WORDS[row.time] ? `<p class="uc-why">${esc(TIME_WORDS[row.time])}</p>` : ''}${closeX}`;
  }

  function render() {
    const S = state(), e = S?.entities[selected()];
    if (!card || !S || !e) return close();
    const btn = button;
    if (card.pick) {
      const names = card.pick.map((id) => { const o = S.map.objects.find((x) => x.id === id); return o ? btn('uc-use', `data-pick="${esc(id)}"`, objectName(o), o.by !== undefined ? 'Not seen by the players' : '') : ''; });
      host.innerHTML = `<p class="uc-t"><b>Which did you mean?</b></p><div class="uc-row">${btn('uc-use', 'data-hero', card.who ?? e.name, card.who ? 'the creature' : 'the hero')}${names.join('')}</div><button type="button" class="uc-x" data-close aria-label="Close">\u00d7</button>`;
    } else {
      const o = S.map.objects.find((x) => x.id === card.object);
      if (!o) return close();
      if (isPile(o)) {
        const row = pileRow(S, e, o.id, { dm: isDM() });
        if (!row) return close();       // emptied, or no longer in view
        const at = host.querySelector?.('.uc-list')?.scrollTop ?? 0;
        host.innerHTML = pileHtml(S, e, o, row);
        host.hidden = false; const list = host.querySelector?.('.uc-list'); if (list) list.scrollTop = at;
        place(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
        return;
      }
      const uses = objectUses(S, e, o.id);
      if (card.info && !uses.length) {       // #1992: an object seen where no tile was sent: its name, its state and why nothing is offered from here
        const d = objectDef(o);
        host.innerHTML = `<p class="uc-t"><b>${esc(objectName(o))}</b> <small>${esc(d.states[o.state]?.name ?? o.state)}</small></p><p class="uc-why">${esc(objectWhy({ door: d.kind === 'door', blocks: !!d.states[o.state]?.blocks?.includes('move') }))}</p><button type="button" class="uc-x" data-close aria-label="Close">\u00d7</button>`;
        host.hidden = false; place(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
        return;
      }
      if (card.info) card.info = false;       // a use has come up since: it is the ordinary card
      if (!uses.length) return close();
      const opts = options(e), plan = reachPlan(S, e, o.id, opts, plans(e, opts));
      const state_ = objectDef(o).states[o.state]?.name ?? o.state;
      host.innerHTML = `<p class="uc-t"><b>${esc(objectName(o))}</b> <small>${esc(state_)}</small></p><div class="uc-row">${uses.map((u) => { const why = u.why || (plan.kind === 'none' ? plan.words : ''); const on = !why && isArmed(u.verb); return btn(`uc-use${why ? ' off' : ''}${on ? ' armed' : ''}`, `data-verb="${esc(u.verb)}" aria-disabled="${why ? 'true' : 'false'}" data-why="${esc(why)}"${on ? ' data-armed="true" aria-pressed="true"' : ''}`, on ? armedWords(armed.say) : u.label, on ? u.label : why || reachWords(plan)); }).join('')}${walkButton(plan)}</div>${plan.kind === 'none' ? `<p class="uc-why">${esc(plan.words)}</p>` : ''}<button type="button" class="uc-x" data-close aria-label="Close">\u00d7</button>`;
    }
    host.hidden = false; place(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
  }

  const plans = (e, opts) => ({ provokes: (h) => provokes(e, h, opts), drop: (h) => drop(e, h, opts) });
  // Send the use, or walk first. Returns 'sent' (the use or the walk went), 'asked' (the walk's question was put; the same press again goes) or 'refused' (said why, nothing sent).
  // The walk asks what a tap on its last cell would ask (a way down, a pit, an Opportunity Attack, another player's hero) and refuses while movement an Opportunity Attack gave is unspent.
  function go(e, object, verb) {
    const S = state();
    if (!S || !e) return 'refused';
    if (skipping()) { toast('That press only skipped what was playing. Press again.', true, 3000); return 'refused'; }       // #1955: the ask (`asked`, the armed row) is kept, so the press again goes
    const o = S.map.objects.find((x) => x.id === object);
    if (!o) { toast('That is no longer there.'); return 'refused'; }
    const opts = options(e), plan = reachPlan(S, e, object, opts, plans(e, opts));
    if (plan.kind === 'none') { toast(plan.words, false, 4500); return 'refused'; }
    const pile = isPile(o);
    if (plan.kind === 'here') { pending = null; act(pile ? pileAct(pileRow(S, e, object, { dm: isDM() }), verb).send : { type: 'use', actor: e.id, object, verb }); return 'sent'; }
    const stop = gate(e);
    if (stop) { toast(stop); return 'refused'; }
    // #1955: the walk is named by its question's words, not by the cell it ends on: a state update between the presses (another phone's move, a hero shifting) may change the cheapest cell, and that is no new question.
    const say = question(e, plan.hex) ?? '', key = `${e.id}|${object}|${verb ?? ''}|${say}`, step = askStep({ say, key, mem: asked, now: Date.now(), ttl });
    if (!step.go) { asked = step.mem; toast(verb ? armedWords(askSay(step.ask)) : step.ask, true, 4500); arm(e.id, object, verb, step.ask); return 'asked'; }       // #1939: a use says it as its row does, "Tap again: Player Two plays Zaarth.", not "to move them"
    asked = null; disarm();
    pending = verb ? { actor: e.id, object, verb, pile, from: { ...e.pos }, hex: { ...plan.hex }, at: Date.now(), turn: turnOf(S) } : null;
    moved(plan.hex);
    act({ type: 'move', actor: e.id, to: plan.hex });
    return 'sent';
  }

  host.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    const S = state(), e = S?.entities[selected()];
    if (b.hasAttribute('data-close')) return close();
    if (!card || !e) return;
    if (b.hasAttribute('data-hero')) { const raw = card.raw; close(); return retap(raw); }
    if (b.dataset.pick) { disarm(); card = { object: b.dataset.pick, raw: card.raw, at: card.at }; return render(); }
    if (b.hasAttribute('data-walk')) { const o = card.object; if (go(e, o, null) === 'sent') close(); return; }
    if (b.hasAttribute('data-onto')) { const raw = card.raw; close(); return retap(raw); }
    if (b.hasAttribute('data-make')) {
      const a = pileRow(S, e, card.object, { dm: isDM() })?.make?.send;
      if (skipping()) return toast('That press only skipped what was playing. Press again.', true, 3000);
      close(); return a && act(a);
    }
    if (b.dataset.verb) {
      if (b.getAttribute('aria-disabled') === 'true') return toast(b.dataset.why);
      const o = card.object, row = pileRow(S, e, o, { dm: isDM() });       // a pick up in reach leaves the card open for the next thing
      if (go(e, o, b.dataset.verb) === 'sent' && !row?.here) close();
    }
  });
  addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && card) close(); });

  // #1992: a tap that met no tile (`hit.hex` null) on an object drawn where none was sent opens its card, which says what it is. Only objects the state shows are read, as the Use list reads them.
  function seen(S, e, raw) {
    const G = gridOf(S.map), candidates = [];
    for (const o of S.map.objects ?? []) {
      const d = objectDef(o);
      if (!d || d.kind === 'pile' || d.connects || openDoor(d, o) || !objectShown(S.map, o) || !standOf(S, o)) continue;       // #2103: a raised portcullis or an open door takes no tap meant for the way through it
      const pts = objectHexes(o, G).map((h) => screen({ q: h.q, r: h.r, z: standOf(S, o).z })).filter(Boolean);
      if (pts.length) candidates.push({ id: o.id, mid: { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length } });
    }
    const id = objectUnderFinger(candidates, { hex: null, at: raw.at ?? null });
    if (!id) { close(); return false; }
    disarm();
    card = { object: id, raw, at: raw.at ?? null, info: true };
    openHero = e.id; openAt = { ...e.pos };
    render();
    return true;
  }

  return {
    close, go, open: () => !!card,
    // A tap on the map (move mode): true if it was the card's. `raw`: the renderer's hit; `hit`: the settled hit (its `hex`); `tapped`: the creature under the finger, if any.
    tap(raw, hit, tapped) {
      if (raw.noObject) return false;
      const S = state(), e = S?.entities[selected()];
      if (!S || !e || !mine(e) || !e.pos) { close(); return false; }
      const other = !!tapped && tapped.id !== e.id;
      // #2453: what the tapped figure stands over is offered beside the creature itself. Never on a foe's figure: that tap is the attack's or the selection's.
      const behind = tapped && raw.pointer && !(other && hostile(e, tapped)) ? objectsBehind(S, e, { body: body(tapped.id), at: raw.at, z: tapped.pos?.z, screen }) : [];
      if (other && !behind.length) { close(); return false; }
      if (!hit.hex && !behind.length) return seen(S, e, raw);       // #1992: a tap that met no tile
      const canStop = (h) => !(h.q === e.pos.q && h.r === e.pos.r) && !!new Map(options(e)).get(cellKey(h))?.canStop;       // #2332
      const found = other ? [] : objectsTapped(S, e, { hex: hit.hex, at: raw.at ?? null, screen, canStop: (h) => !!raw.pointer && canStop(h), dm: isDM(), piles: !!raw.pointer });       // (a real tap: a door in a refused walk's way, app.js, has no pointer)
      for (const b of behind) if (!found.some((f) => f.id === b.id)) found.push(b);
      if (!found.length) { close(); return false; }
      const first = found[0].id, many = found.length > 1;
      disarm();
      card = tapped ? { pick: found.map((f) => f.id), raw, at: raw.at ?? null, object: first, ...(other && { who: tapped.name }) } : many ? { pick: found.map((f) => f.id), raw, at: raw.at ?? null, object: first } : { object: first, raw, at: raw.at ?? null };
      openHero = e.id; openAt = { ...e.pos };
      render();
      return true;
    },
    // After each update: the walk that was sent for a use is taken up once it is done; an open card is drawn again.
    updated(S, events = []) {
      if (pending) {
        const p = pending, e = S.entities[p.actor], row = p.pile && e ? pileRow(S, e, p.object, { dm: isDM() }) : null;
        const u = p.pile ? (row?.here ? pileAct(row, p.verb) : null) : e ? usesFor(S, e).find((x) => x.object === p.object && x.verb === p.verb) : null;
        const step = afterWalk(p, { now: Date.now(), hero: e, turn: turnOf(S), pending: !!(S.prompt || S.pending), can: !!u, echo: events.some((x) => x.type === 'moved' && x.id === p.actor) });
        if (step !== 'wait') {
          pending = null;
          if (step === 'go') { if (u.why) toast(u.why); else queueMicrotask(() => { skipping(); act(p.pile ? u.send : { type: 'use', actor: p.actor, object: p.object, verb: p.verb }); }); }       // not inside the update that carries the walk (solo nests it). #1955: beats still playing (the walk's own, another hero's) would make `act` only skip them and drop the use unsaid: they are skipped first
          else {       // #1955: a use that was dropped says why
            const O = S.map.objects.find((x) => x.id === p.object);
            toast(dropWords(p, { now: Date.now(), hero: e, turn: turnOf(S) }, { who: e?.name, pile: p.pile, what: p.pile ? 'pile' : (O ? objectName(O) : 'object').toLowerCase() }));
          }
        }
      }
      if (card) {       // a card left open closes when the hero is moved by anyone but the card's own walk, or another is selected (#1922)
        const e = S.entities[selected()], at = e?.pos, sameAt = at && openAt && at.q === openAt.q && at.r === openAt.r && (at.z ?? 0) === (openAt.z ?? 0);
        if (!e || e.id !== openHero) return close();
        if (!sameAt && !pending) return close();
        if (!sameAt) openAt = { ...at };       // the card's own walk moved it: the card is for where it stands now
      }
      if (card) render();
    },
    refused() { pending = null; asked = null; disarm(); if (card) render(); },
  };
}
