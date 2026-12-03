// The DM's "Ask for a roll" (docs/specs/prompts.md, "Call for a roll"; issue #1226): pick creatures, a saving throw or a check, a DC, Advantage or
// Disadvantage, and for a save the damage and the condition that follow. It sends the engine's own `save` (one action for the whole group) or `check`
// (one for each creature: a check is one creature's roll). It decides no rule: the engine rolls, refuses and tells in its own words.
// The top of the file is pure (a state in, plain data out); `initAskRoll` draws the form into a host and is the only part that touches the page.
import { ABILITIES, SKILLS, DAMAGE_TYPES } from './shared/content/schema.js';
import { CONTENT } from './shared/content/index.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const ABILITY_NAMES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
export const skillName = (k) => k.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
const cap = (s) => s.replace(/^./, (c) => c.toUpperCase());
export const MAX_WHO = 40;

// The creatures the DM may ask, as the DM's state holds them: not the dead, and only what rolls (an object on the map is not a creature). Party first, then the rest.
export function askable(S) {
  const rank = (e) => (e.side === 'party' ? 0 : e.side === 'foe' || e.side === 'enemy' ? 2 : 1);
  return Object.values(S?.entities ?? {}).filter((e) => !e.dead && e.abil).sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((e) => ({ id: e.id, name: e.name, side: e.side, hidden: !!e.hidden, saves: !!e.saveProf }));
}

// A blank form. `who` is a list of ids.
export const blank = (who = []) => ({ who, kind: 'save', ability: 'dex', skill: 'perception', dc: 15, adv: '', secret: false, damage: false, dice: '2d6', type: 'fire', half: true, cond: false, condition: 'prone' });

// The action(s) a form means: { actions: [...] } or { error: words }. Nothing is sent from here.
export function build(f, S) {
  const known = new Set(askable(S).map((c) => c.id)), who = [...new Set(f.who)].filter((id) => known.has(id));
  if (!who.length) return { error: 'Pick who rolls.' };
  if (who.length > MAX_WHO) return { error: `Pick up to ${MAX_WHO} creatures.` };
  const dc = Number(f.dc);
  if (!Number.isInteger(dc) || dc < 1 || dc > 40) return { error: 'The DC is a whole number from 1 to 40.' };
  const adv = f.adv === 'advantage' || f.adv === 'disadvantage' ? { adv: f.adv } : {};
  if (f.kind === 'check') {
    const pick = f.skill in SKILLS ? { skill: f.skill } : ABILITIES.includes(f.skill) ? { ability: f.skill } : null;
    if (!pick) return { error: 'Pick a skill or an ability.' };
    return { actions: who.map((id) => ({ type: 'check', actor: id, ...pick, dc, ...adv })) };
  }
  if (!ABILITIES.includes(f.ability)) return { error: 'Pick an ability.' };
  const a = { type: 'save', who, ability: f.ability, dc, ...adv };
  if (f.secret) a.secret = true;
  if (f.damage) {
    const dice = String(f.dice ?? '').trim().toLowerCase();
    if (!/^[1-9]\d?d(?:4|6|8|10|12|20|100)(?:[+-]\d{1,3})?$/.test(dice)) return { error: 'Damage dice look like 2d6 or 8d6+4.' };
    if (!DAMAGE_TYPES.includes(f.type)) return { error: 'Pick a damage type.' };
    a.damage = { dice, type: f.type, half: !!f.half };
  }
  if (f.cond) { if (!CONTENT.conditions[f.condition]) return { error: 'Pick a condition.' }; a.condition = f.condition; }
  return { actions: [a] };
}

const list = (names) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
// What pressing the button will do, in plain words: the line under the form.
export function words(f, S) {
  const by = new Map(askable(S).map((c) => [c.id, c.name])), names = [...new Set(f.who)].filter((id) => by.has(id)).map((id) => by.get(id));
  if (!names.length) return 'Pick who rolls.';
  const who = names.length > 4 ? `${names.length} creatures` : list(names);
  const what = f.kind === 'check' ? `a DC ${f.dc} ${f.skill in SKILLS ? `${skillName(f.skill)} check` : `${ABILITY_NAMES[f.skill] ?? ''} check`}` : `a DC ${f.dc} ${ABILITY_NAMES[f.ability] ?? ''} saving throw`;
  const mode = f.adv === 'advantage' ? ' with Advantage' : f.adv === 'disadvantage' ? ' with Disadvantage' : '';
  let out = `Ask ${who} for ${what}${mode}.`;
  if (f.kind === 'save') {
    if (f.secret) out += ' The players are not told the DC or the result.';
    if (f.damage) out += ` On a failure: ${f.dice} ${f.type} damage${f.half ? ', half on a success' : ''}.`;
    if (f.cond) out += ` A creature that fails becomes ${(CONTENT.conditions[f.condition]?.name ?? f.condition).toLowerCase()}.`;
  } else out += ' A check with a DC is rolled privately: the players do not see the DC or the result.';
  return out;
}

// ---------- the form ----------
const SEG = (name, opts, cur) => `<div class="ar-seg" role="radiogroup">${opts.map(([v, l]) => `<label class="ar-opt${cur === v ? ' on' : ''}"><input type="radio" name="${name}" value="${v}"${cur === v ? ' checked' : ''}>${l}</label>`).join('')}</div>`;
const OPTS = (pairs, cur) => pairs.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`).join('');

export function initAskRoll({ host, state, act, selected, toast }) {
  let f = blank(), touched = false, sig = '', drawn = false;
  const roster = () => askable(state());
  const draw = () => {
    const S = state(), people = roster(), pick = new Set(f.who);
    const row = (c) => `<label class="ar-who${pick.has(c.id) ? ' on' : ''}"><input type="checkbox" data-who="${esc(c.id)}"${pick.has(c.id) ? ' checked' : ''}><span>${esc(c.name)}${c.hidden ? ' (hidden)' : ''}</span></label>`;
    host.innerHTML = `
      <h3>Ask for a roll</h3>
      <p class="note">Say who rolls and what. The game rolls for them, adds their bonuses and tells you who passed.</p>
      <div class="ar-block"><strong>Who rolls</strong>
        <div class="row"><button type="button" data-ar="all-party">All the party</button><button type="button" data-ar="all">Everyone</button><button type="button" data-ar="none">Nobody</button></div>
        <div class="ar-whos" id="ar-whos">${people.map(row).join('') || '<p class="note">There is nobody to ask yet.</p>'}</div></div>
      <div class="ar-block"><strong>What</strong>${SEG('ar-kind', [['save', 'Saving throw'], ['check', 'Check']], f.kind)}
        ${f.kind === 'save'
          ? `<label class="assign">Ability <select id="ar-ability">${OPTS(ABILITIES.map((a) => [a, ABILITY_NAMES[a]]), f.ability)}</select></label>`
          : `<label class="assign">Skill or ability <select id="ar-skill"><optgroup label="Abilities">${OPTS(ABILITIES.map((a) => [a, ABILITY_NAMES[a]]), f.skill)}</optgroup><optgroup label="Skills">${OPTS(Object.keys(SKILLS).map((k) => [k, `${skillName(k)} (${ABILITY_NAMES[SKILLS[k]].slice(0, 3)})`]), f.skill)}</optgroup></select></label>`}
        <label class="assign">DC <input type="number" id="ar-dc" inputmode="numeric" min="1" max="40" value="${esc(f.dc)}"></label>
        <div class="note">Easy 10, medium 15, hard 20, very hard 25.</div></div>
      <div class="ar-block"><strong>Advantage</strong>${SEG('ar-adv', [['', 'Normal'], ['advantage', 'Advantage'], ['disadvantage', 'Disadvantage']], f.adv)}</div>
      ${f.kind === 'save' ? `<div class="ar-block">
        <label class="check"><input type="checkbox" id="ar-secret"${f.secret ? ' checked' : ''}> Secret: the players are not told the DC or who passed</label>
        <label class="check"><input type="checkbox" id="ar-damage"${f.damage ? ' checked' : ''}> It does damage</label>
        ${f.damage ? `<div class="row ar-row"><input type="text" id="ar-dice" aria-label="Damage dice" value="${esc(f.dice)}" placeholder="8d6" autocapitalize="off" autocomplete="off" spellcheck="false"><select id="ar-type" aria-label="Damage type">${OPTS(DAMAGE_TYPES.map((t) => [t, cap(t)]), f.type)}</select></div>
          <label class="check"><input type="checkbox" id="ar-half"${f.half ? ' checked' : ''}> Half damage on a success</label>` : ''}
        <label class="check"><input type="checkbox" id="ar-cond"${f.cond ? ' checked' : ''}> A failure puts a condition on them</label>
        ${f.cond ? `<select id="ar-condition" aria-label="Condition">${OPTS(Object.values(CONTENT.conditions).map((c) => [c.id, c.name]), f.condition)}</select><p class="note">It stays until you take it off (Creatures, Remove).</p>` : ''}</div>` : ''}
      <p class="note ar-says" id="ar-says" role="status"></p>
      <div class="row"><button type="button" id="ar-go" class="primary">Ask for the roll</button></div>`;
    sig = people.map((c) => `${c.id}:${c.name}:${c.hidden}`).join('|');
    drawn = true; says();
  };
  const says = () => { const el = host.querySelector('#ar-says'); if (el) el.textContent = words(f, state()); };
  const pickSelected = () => { const id = selected(); if (!touched && id) { const ok = roster().some((c) => c.id === id); if (ok) f.who = [id]; } };
  host.addEventListener('change', (ev) => {
    const t = ev.target, S = state();
    if (t.dataset.who) { touched = true; const s = new Set(f.who); t.checked ? s.add(t.dataset.who) : s.delete(t.dataset.who); f.who = [...s]; t.closest('.ar-who').classList.toggle('on', t.checked); return says(); }
    if (t.name === 'ar-kind') { f.kind = t.value; return draw(); }
    if (t.name === 'ar-adv') { f.adv = t.value; host.querySelectorAll('.ar-opt input[name="ar-adv"]').forEach((i) => i.closest('.ar-opt').classList.toggle('on', i.checked)); return says(); }
    const set = { 'ar-ability': ['ability', t.value], 'ar-skill': ['skill', t.value], 'ar-type': ['type', t.value], 'ar-condition': ['condition', t.value] }[t.id];
    if (set) { f[set[0]] = set[1]; return says(); }
    if (t.id === 'ar-secret') { f.secret = t.checked; return says(); }
    if (t.id === 'ar-half') { f.half = t.checked; return says(); }
    if (t.id === 'ar-damage') { f.damage = t.checked; return draw(); }
    if (t.id === 'ar-cond') { f.cond = t.checked; return draw(); }
  });
  host.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.id === 'ar-dc') { f.dc = t.value === '' ? '' : Number(t.value); says(); }
    if (t.id === 'ar-dice') { f.dice = t.value; says(); }
  });
  host.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b || !host.contains(b)) return;
    const people = roster();
    if (b.dataset.ar) { touched = true; f.who = (b.dataset.ar === 'all-party' ? people.filter((c) => c.side === 'party') : b.dataset.ar === 'all' ? people : []).map((c) => c.id); return draw(); }
    if (b.id === 'ar-go') {
      const r = build(f, state());
      if (r.error) return toast(r.error);
      for (const a of r.actions) act(a);
    }
  });
  return {
    // Called with every update: the list follows the table; the form keeps what the DM typed. A creature that is selected becomes the one asked until the DM picks others.
    sync() {
      const before = f.who.join(), people = roster(), now = people.map((c) => `${c.id}:${c.name}:${c.hidden}`).join('|');
      f.who = f.who.filter((id) => people.some((c) => c.id === id));
      pickSelected();
      if ((now !== sig || before !== f.who.join()) && !host.contains(document.activeElement)) draw();
      else if (!drawn) draw();
    },
  };
}
