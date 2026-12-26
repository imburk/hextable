// The party's characters who are not where the table is (docs/specs/travel.md, "The screens" and Decision 5; stage W9, #2183): their rows at the end of the
// party bar ("At the keep"), a sheet that can be read and not changed, and, for the DM, which player is only watching. The DM's state keeps them in `parked`; a
// player is sent them as `away`, with the place by the id they were given (view-places.js). Nothing is read here that the viewer was not sent.
// The top of the file is pure; `initAwaySheet` is the only part that touches the page.
import { acShown, controllerOf, mod, passive } from './shared/engine.js';
import { SKILLS } from './shared/content/schema.js';
import { CONTENT, SPELLS } from './shared/content/index.js';
import { ROAD } from './shared/places.js';
import { atlasOf, spotName } from './travel.js';
import { skillBonus, nice } from './classes.js';
import { classTitle } from './buildsheet.js';
import { featuresHtml } from './features.js';
import { esc } from './esc.js';

// "The keep" reads "At the keep"; a name with no article stands as it is.
export const atWords = (name) => (name ? `At ${name.replace(/^The /, 'the ')}` : 'Somewhere else');

// Every party creature elsewhere: [{ id, e, node, where, effects }], by place as the viewer may know it. `dm`: the state is the DM's own.
export function awayList(S, dm) {
  const out = [], at = atlasOf(S, dm);
  // By the pin they stand at, where this reader knows it (travel.js).
  const stands = (node, id) => atWords(spotName(at, node, [id]) ?? (dm ? S.world?.nodes : S.atlas?.nodes)?.[node]?.name);
  if (dm) {
    for (const [node, rec] of Object.entries(S?.parked ?? {})) {
      if (node === S.place) continue;
      for (const e of Object.values(rec?.entities ?? {})) if (e.side === 'party') out.push({ id: e.id, e, node, where: node === ROAD ? 'On the road' : stands(node, e.id), entities: rec.entities, effects: rec.effects ?? [] });
    }
  } else {
    const entities = Object.fromEntries(Object.entries(S?.away ?? {}).map(([id, a]) => [id, a.record]));      // a companion's master is among them
    for (const [id, a] of Object.entries(S?.away ?? {})) out.push({ id, e: a.record, node: a.node, where: stands(a.node, id), entities, effects: [] });
  }
  return out;
}

// The players who are only watching (all their characters are elsewhere), as view-places.js judges it: a Set of user ids. The DM's to know.
export function watchingIds(S) {
  const inPlay = new Set(), parked = new Set();
  for (const e of Object.values(S?.entities ?? {})) if (e.side === 'party') inPlay.add(controllerOf(S, e));
  for (const [node, rec] of Object.entries(S?.parked ?? {})) {
    if (node === S.place) continue;
    for (const e of Object.values(rec?.entities ?? {})) if (e.side === 'party') parked.add(controllerOf({ entities: rec.entities }, e));
  }
  return new Set([...parked].filter((u) => typeof u === 'string' && u !== '' && !inPlay.has(u)));
}

const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);
// The sheet of one of them, read only: no button, nothing to tap but what folds open. `S` is the viewer's state, `row` a row of `awayList`.
export function awaySheetHtml(S, row, dm) {
  const e = row.e;
  const head = `<p class="note aw-where">${esc(row.where)}. This sheet can be read, not changed.</p>`;
  if (!e.abil) return `${head}<p class="note">${e.dead ? 'Dead.' : esc(nice(e.health ?? 'No more is known from here.'))}</p>`;
  const st = { ...S, entities: row.entities, effects: row.effects };
  const ac = dm ? acShown(st, e, true) : { ac: e.acNow ?? e.ac, why: e.acWhy ?? [] };
  const abil = Object.entries(e.abil).map(([k, v]) => `<div><small>${k}</small><b>${signed(mod(v))}</b><small>${v}</small></div>`).join('');
  const saves = Object.keys(e.abil).map((k) => `${k.toUpperCase()} ${signed(e.saveBonus?.[k] ?? mod(e.abil[k]) + ((e.saveProf ?? []).includes(k) ? e.prof : 0))}`).join(' · ');
  const conds = Object.keys(e.cond ?? {}).map((c) => CONTENT.conditions?.[c]?.name ?? nice(c));
  const slots = Object.entries(e.slotsMax ?? {}).filter(([, n]) => n > 0).map(([lv, n]) => `level ${lv}: ${e.slots?.[lv] ?? 0} of ${n}`);
  const facts = [`HP ${e.hp} / ${e.maxHp}${e.tempHp > 0 ? ` (+${e.tempHp} temporary)` : ''}`, `AC ${ac.ac}${ac.why?.length ? ` (${ac.why.join(', ')})` : ''}`, `Speed ${e.speed} ft`, `Initiative ${signed(e.initBonus ?? mod(e.abil.dex))}`, `Proficiency ${signed(e.prof)}`, e.dead ? 'Dead' : '', conds.join(', ')];
  const sec = (title, body) => (body ? `<section><h3>${title}</h3>${body}</section>` : '');
  const chips = (list) => (list.length ? `<div class="facts">${list.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : '');
  return `${head}<div class="facts">${facts.filter(Boolean).map((f) => `<span>${esc(f)}</span>`).join('')}</div><div class="stats">${abil}</div><p class="note">Saving throws: ${saves}</p>
    ${sec(`Skills · passive Perception ${passive(st, e, 'perception')}`, chips(Object.keys(SKILLS).map((k) => `${nice(k)} ${signed(skillBonus(st, e, k))}`)))}
    ${sec('Attacks', (e.attacks ?? []).length ? `<table><tr><th>Name</th><th>To hit</th><th>Damage</th></tr>${e.attacks.map((a) => `<tr><td>${esc(a.name)}</td><td>${signed(a.bonus)}</td><td>${esc(`${a.damage} ${a.dtype}`)}</td></tr>`).join('')}</table>` : '')}
    ${featuresHtml(e, false)}
    ${sec('Spells', `${chips((e.spells ?? []).map((id) => SPELLS[id]?.name ?? nice(id)))}${slots.length ? `<p class="note">Spell slots left, ${esc(slots.join('; '))}.</p>` : ''}`)}
    ${sec('Gear', chips(e.gear ?? []))}`;
}
export const awayLevel = (e) => (e.level ? `Level ${e.level} ${classTitle(e)}` : '');

export function initAwaySheet({ state, isDM }) {
  const box = document.createElement('dialog');
  box.id = 'away-sheet'; box.setAttribute('aria-labelledby', 'away-name');
  box.innerHTML = '<header><div><h2 id="away-name"></h2><p class="note" id="away-level"></p></div><button type="button" id="away-close">Close</button></header><div id="away-body"></div>';
  document.body.append(box);
  const $ = (id) => box.querySelector(`#${id}`);
  let id = null, drawn = '';
  $('away-close').onclick = () => box.close();
  box.addEventListener('close', () => { id = null; drawn = ''; });
  box.addEventListener('click', (ev) => { if (ev.target === box) box.close(); });      // a tap beside the card
  function draw() {
    const S = state(), row = S && awayList(S, isDM()).find((r) => r.id === id);
    if (!row) return box.close();      // they have come to the table, or left it
    const html = awaySheetHtml(S, row, isDM());
    $('away-name').textContent = row.e.name; $('away-level').textContent = awayLevel(row.e);
    if (html !== drawn) { drawn = html; $('away-body').innerHTML = html; }
  }
  return {
    open(who) { id = who; drawn = ''; if (!box.open) box.showModal(); draw(); $('away-body').scrollTop = 0; },
    sync() { if (box.open && id !== null) draw(); },
    fresh() { box.close(); },
  };
}
