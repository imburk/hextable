// Class features on the character sheet and in the action bar, and the DM's Short Rest.
// A built character (derive.js) carries `feats`: each has its text, its uses (`e.uses[id]` left) and,
// when it can be used, an `action` (time, target, cost...). The engine decides everything; this file
// only lists them and sends { type: 'feature', actor, feature }.
import { blocked, up, ownerOf } from './shared/engine.js';
import { needsChoice, chooserButtons, usesLeft } from './classes.js';
import { esc } from './esc.js';

const TIME = { action: 'Action', bonus: 'Bonus Action', reaction: 'Reaction', free: 'Free' };

export function usesText(u) {
  if (!u) return '';
  const n = `${u.max} use${u.max === 1 ? '' : 's'}`;
  if (u.recharge === 'short') return `${n}, back on a Short Rest`;
  return `${n}, back on a Long Rest${u.short ? ` (${u.short} back on a Short Rest)` : ''}`;
}
// A feature that is a choice right after a hit (Stunning Strike, Open Hand Technique: `action.hit`, docs/specs/on-hit.md, Decision 4): the engine asks at the hit, or the attack names it
// ahead, and refuses it by hand, so it is never a button to tap.
export const hitFeature = (f) => !!f.action?.hit;
// What its `hit.with` goes with, in words for the row.
const HIT_WITH = { melee: 'a melee attack', weapon: 'a weapon attack', monk: 'a Monk weapon or an Unarmed Strike', flurry: 'a Flurry of Blows attack', pact: 'the pact weapon' };
export const hitText = (f) => `On a hit with ${HIT_WITH[f.action.hit.with] ?? 'an attack'}${f.action.hit.once === 'turn' ? ', once a turn' : ''}: you are asked`;
// A feature the bar can send by itself: it needs no target (self, or an extra action / attacks).
export const barFeature = (f) => !!f.action && !hitFeature(f) && !needsChoice(f) && f.action.time !== 'reaction' && !f.action.pool && (f.action.target?.self || f.action.gain);
// A feature aimed at one creature: the bar arms it and a tap on the creature sends it.
export const aimedFeature = (f) => !!f.action && !hitFeature(f) && !needsChoice(f) && f.action.time !== 'reaction' && !f.action.pool && !f.action.gain && !!f.action.target?.creature;
// Second Wind and friends are a feature here; the older hand-typed Second Wind has its own button.
export const hasFeat = (e, id) => (e.feats ?? []).some((f) => f.id === id);

// Buttons for the action bar: [{ label, sub, cls, why, send }].
export function featureButtons(S, e) {
  const out = [];
  for (const f of e.feats ?? []) {
    const aim = aimedFeature(f);
    if (!barFeature(f) && !aim) continue;
    const time = f.action.time === 'free' ? null : f.action.time;
    const left = f.uses ? (e.uses?.[f.id] ?? 0) : null;
    const cost = f.action.cost?.n ?? 1;
    const live = !!(S.effects ?? []).find((fx) => fx.source === e.id && fx.feature === f.id);
    const why = (time && blocked(S, e, time)) || (f.uses && !(f.action.renew && live) && left < cost && `${e.name} has no uses of ${f.name} left.`) ||
      (f.action.unless === 'heavy' && e.armour === 'heavy' && `${e.name} can't use ${f.name} in Heavy armor.`) || (!time && blocked(S, e, null)) || '';
    // `withAttack` (imbue.js): used with the attack that takes the Attack action, chosen on that attack in the Attacks tab, never by itself.
    const withAttack = f.action.withAttack === true;
    out.push({ label: live && f.action.renew ? `${f.name} (extend)` : f.name, cls: time === 'bonus' || f.action.time === 'free' ? 'bonus' : '', why: withAttack ? `${f.name} is used with the attack that takes the Attack action: choose it on that weapon attack in the Attacks tab.` : why,
      sub: [withAttack ? 'With the Attack action' : TIME[f.action.time], f.uses ? `${left} left` : ''].filter(Boolean).join(' · '), send: { type: 'feature', actor: e.id, feature: f.id }, ...(aim ? { aim: f.id } : {}), feature: f.id, time: f.action.time });
  }
  return out;
}

// ---------- the Features tab (docs/specs/table-ui.md, Decision 6) ----------
export const CHIP = { action: 'Action', bonus: 'Bonus', reaction: 'Reaction', free: 'Free' };
// "Back on a Long Rest", for the line under a feature's pips.
export const rechargeText = (u) => (!u ? '' : u.recharge === 'short' ? 'Back on a Short Rest' : `Back on a Long Rest${u.short ? ` (${u.short} back on a Short Rest)` : ''}`);
// The pool a feature draws on, as pips: its own uses, or those of the feature it spends (Divine Spark spends Channel Divinity).
function pipsOf(e, f) {
  const own = f.uses ? f : f.action?.cost?.resource ? (e.feats ?? []).find((x) => x.id === f.action.cost.resource) : null;
  if (!own?.uses) return null;
  return { left: e.uses?.[own.id] ?? 0, max: own.uses.max, text: rechargeText(own.uses), unit: f.action?.pool || f.exchange ? (f.action?.pool ? 'HP' : 'points') : '' };
}
// The rows of the Features tab: every feature that has a button, or uses to count, with its pips and how it comes back. `mode`: what is armed.
// A row: { id, kind ('send' | 'arm' | 'chooser' | 'none'), label, sub, why, chip, time, pips, armed, send?, arm?, mode?, feature }. The reason for a greyed row
// is the engine's own check (`blocked`, uses left); `why` is empty when the feature can be used now.
export function featureRows(S, e, { mode = null } = {}) {
  const rows = [], done = new Set();
  const fOf = (id) => (e.feats ?? []).find((f) => f.id === id);
  for (const b of chooserButtons(S, e)) {
    done.add(b.feature);
    rows.push({ id: `feat:${b.feature}`, kind: 'chooser', label: b.label, sub: b.kind === 'form' && formNow(e) ? b.sub : '', why: b.why, chip: CHIP[b.time] ?? '', time: b.time, feature: b.feature, pips: pipsOf(e, b.f),
      armed: b.cls.includes('armed') && b.kind === 'form' });
  }
  for (const fb of featureButtons(S, e)) {
    done.add(fb.feature);
    const armed = !!fb.aim && mode?.kind === 'feature' && mode.id === fb.aim;
    rows.push({ id: `feat:${fb.feature}`, kind: fb.aim ? 'arm' : 'send', label: fb.label, sub: fb.aim ? 'Tap a creature' : '', why: fb.why, chip: CHIP[fb.time] ?? '', time: fb.time, feature: fb.feature, pips: pipsOf(e, fOf(fb.feature)),
      armed, send: fb.send, ...(fb.aim ? { arm: { kind: 'feature', id: fb.aim }, mode: { kind: 'feature', id: fb.aim, name: fb.label } } : {}) });
  }
  // A feature with uses and no button of its own: it works by itself, on a Reaction's instruction, or the DM applies it. Listed so the count is visible. One that is a choice right
  // after a hit is listed for what it is (with the pool it spends, even when it has no uses of its own), never as something to tap.
  for (const f of e.feats ?? []) {
    if (done.has(f.id) || (!f.uses && !hitFeature(f)) || f.metamagic) continue;
    const reaction = f.action?.time === 'reaction';
    rows.push({ id: `feat:${f.id}`, kind: 'none', label: f.name, sub: hitFeature(f) ? hitText(f) : reaction ? 'Reaction: set on the Reactions tab' : (e.feats ?? []).some((x) => x.action?.cost?.resource === f.id) ? 'The pool the features above spend' : f.tier === 'manual' ? 'The DM applies it' : 'Works by itself, no button', why: '', chip: CHIP[f.action?.time] ?? '', time: f.action?.time ?? null, feature: f.id, pips: pipsOf(e, f), armed: false });
  }
  // The older hand-typed Second Wind, for a character whose record has it as a plain feature and not in `feats`.
  if (e.features?.secondWind && !hasFeat(e, 'second-wind')) {
    const left = e.uses?.secondWind ?? 0;
    const why = blocked(S, e, 'bonus') || (!left && 'No uses of Second Wind left.') || (e.hp >= e.maxHp && `${e.name} is at full Hit Points.`) || '';
    rows.push({ id: 'feat:secondWind', kind: 'send', label: 'Second Wind', sub: `Heal 1d10+${e.level}`, why, chip: 'Bonus', time: 'bonus', feature: 'secondWind',
      pips: { left, max: Math.max(left, e.features.secondWind), text: 'Back on a Short Rest', unit: '' }, armed: false, send: { type: 'secondWind', actor: e.id } });
  }
  return rows;
}
const formNow = (e) => !!(typeof e.form === 'string' ? e.form : e.form?.block);

// The Features section of the sheet.
export function featuresHtml(e, mineHere = false) {
  if (!e.feats?.length) return '';
  const rows = e.feats.map((f) => {
    const u = f.uses ? `<span class="fx-uses" data-feat-uses="${esc(f.id)}">${e.uses?.[f.id] ?? 0} of ${f.uses.max} left</span> · <span>${esc(usesText(f.uses))}</span>` : '';
    const how = f.action ? `<span>${TIME[f.action.time] ?? ''}</span>` : '';
    const use = !mineHere ? '' : needsChoice(f) ? `<p><button type="button" class="qb-use" data-feat-use="${esc(f.id)}">Use ${esc(f.name)}…</button></p>`
      : f.id === 'metamagic' && e.spells?.length ? `<p><button type="button" class="qb-use" data-meta-open="1">Cast a spell with Metamagic…</button></p>` : '';
    return `<details class="qb-feat" data-feat="${esc(f.id)}"><summary>${esc(f.name)}${f.uses ? ` · ${e.uses?.[f.id] ?? 0}/${f.uses.max}` : ''}</summary>
      <p class="note">${[how, u].filter(Boolean).join(' · ')}</p><p class="note">${esc(f.text)}${f.tier === 'manual' ? ' (The DM applies this one.)' : ''}</p>${use}</details>`;
  }).join('');
  return `<section id="sheet-feats"><h3>Class features</h3>${rows}</section>`;
}

// Who is dying in the party (0 HP, not dead, not Stable): resting rolls their Death Saving Throws as the time passes (engine rests.js, deathSavesOver), so the rest card warns (#1991).
export const dyingHeroes = (S) => Object.values(S.entities ?? {}).filter((e) => e.side === 'party' && !e.dead && !!e.death && e.hp <= 0 && !e.cond?.stable);
export const dyingWarning = (e) => `${e.name} is dying: resting rolls Death Saving Throws`;
// A button that needs a second tap while anyone is dying: arm() is the tap; it returns true when the action may go ahead.
export function twoTap(btn, label, armedLabel) {
  let armed = false;
  return {
    tap(dying) { if (!dying || armed) { armed = false; btn.textContent = label; return true; } armed = true; btn.textContent = armedLabel; return false; },
    reset() { armed = false; btn.textContent = label; },
  };
}

// #2198: the second tap's words for DM tools' rests and End the fight. A Long Rest closes an open Short Rest, so its button names it.
export const longRestAsk = (S, everyone = false) => `Tap again: Long Rest${everyone ? ' for everyone' : ''}${S?.restOpen ? ', closes the open Short Rest' : ''}`;
// Whether a foe of the fight that is on is still up: ending it then asks first.
export const foeStillUp = (S) => (S?.encounter?.order ?? []).some(({ id }) => { const e = S.entities[id]; return !!e && e.side === 'foe' && !e.dead && e.hp > 0; });

// #2012 (KT47 #8): while a Short Rest is open the desk says so: how many may still spend a Hit Point Die, and a way to close it. '' when none is open.
export const restChipWords = (S) => {
  if (!Array.isArray(S?.restOpen?.ids) || S.encounter) return '';
  const n = S.restOpen.ids.map((id) => S.entities[id]).filter((x) => x && !x.dead && x.hp > 0 && (x.hd ?? 0) > 0).length;
  return `Short Rest open: ${n} may still spend \u00b7 Close`;
};

// The DM's Short Rest: a small panel to choose how many Hit Point Dice each member spends.
export function initShortRest({ host, act, getState, after = () => {}, chip = null, isDM = () => true }) {
  const btn = document.createElement('button'); btn.type = 'button'; btn.id = 'dm-short-rest'; btn.textContent = 'Short rest…';
  // A card of its own over the map, not a section of a DM screen: the d20 menu's Rest row and the DM tools' button both open it at the form.
  const box = document.createElement('div'); box.id = 'dm-short-box'; box.hidden = true; box.className = 'qb-gain rest-card';
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Rest'); box.tabIndex = -1;
  host.after(btn); document.body.append(box);
  // "Long rest (everyone)" (app.js owns its action): while anyone is dying the first tap only warns, the second goes on to app.js's handler (#1991).
  const hostLabel = host.textContent, hostWarn = document.createElement('p'); hostWarn.className = 'rest-dying'; hostWarn.id = 'dm-rest-all-dying'; hostWarn.hidden = true; hostWarn.setAttribute('role', 'alert');
  btn.after(hostWarn);
  const hostTap = twoTap(host, hostLabel, 'Roll their Death Saves: rest anyway');
  host.addEventListener?.('click', (ev) => { if (!hostTap.tap(dyingHeroes(getState()).length > 0)) ev.stopImmediatePropagation(); }, true);
  const close = () => { box.hidden = true; };
  const closeRest = () => act({ type: 'closeRest' });       // the card's "Close the rest" and the desk chip send the same action
  if (chip) chip.onclick = () => closeRest();
  const head = (text) => {
    const bar = document.createElement('div'); bar.className = 'rest-head';
    const h = document.createElement('h4'); h.textContent = text;
    const x = document.createElement('button'); x.type = 'button'; x.className = 'rest-x'; x.setAttribute('aria-label', 'Close'); x.textContent = '×'; x.onclick = close;
    bar.append(h, x); box.append(bar);
  };
  box.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } });
  // The open rest (#1238, #1255): who may still spend a Hit Point Die. `sig` changes when it opens, closes or a die is spent, and the card is drawn again then.
  const openNow = (S) => (Array.isArray(S.restOpen?.ids) ? S.restOpen.ids.map((id) => S.entities[id]).filter((x) => x && !x.dead) : null);
  const sigOf = (S) => { const o = openNow(S); return `${dyingHeroes(S).map((x) => x.id).join(',')}#${o ? o.map((x) => `${x.id}:${x.hp}:${x.hd ?? 0}`).join('|') || '-' : ''}`; };
  let seen = '';
  const draw = btn.onclick = () => {
    const S = getState(); box.textContent = ''; seen = sigOf(S);
    if (S.encounter) { head('Rest'); const p = document.createElement('p'); p.textContent = "You can't rest in the middle of a fight."; box.append(p); box.hidden = false; return; }
    const who = Object.values(S.entities).filter((x) => x.side === 'party' && !x.dead);
    head('Short Rest: Hit Point Dice to spend');
    const stay = openNow(S);
    if (stay) {
      const wait = stay.filter((x) => x.hp > 0 && (x.hd ?? 0) > 0), p = document.createElement('p'); p.id = 'sr-open-now'; p.className = 'note';
      p.textContent = `The rest is open. ${wait.length ? `Still able to spend a die: ${wait.map((x) => `${x.name} (${x.hd} left)`).join(', ')}.` : 'Nobody has a die left to spend.'}`;
      const cl = document.createElement('button'); cl.type = 'button'; cl.id = 'dm-close-rest'; cl.textContent = 'Close the rest';
      cl.onclick = () => { closeRest(); box.hidden = true; };
      box.append(p, cl);
    }
    const theirs = (e) => !!ownerOf(S, e) && e.kind === 'pc';
    const inputs = [], restores = [];
    for (const e of who) {
      // Dice of more than one size left (a multiclass hero): a field for each size, largest first; otherwise the one field and a plain count.
      const sizes = e.hdBy ? Object.keys(e.hdBy).filter((d) => e.hdBy[d] > 0).map(Number).sort((x, y) => y - x) : [];
      // A row of several fields is a div (a label may not hold other labels).
      const row = document.createElement(sizes.length > 1 ? 'div' : 'label'); row.className = 'qe-f';
      const n = e.hd ?? 0, can = n > 0 && e.hp > 0 && e.hp < e.maxHp;
      row.innerHTML = `<span>${esc(e.name)}: HP ${e.hp}/${e.maxHp}, ${n} Hit Point Di${n === 1 ? 'e' : 'ce'}${sizes.length > 1 ? '' : e.hitDie ? ` (d${e.hitDie})` : ''} left</span>`;
      if (sizes.length > 1) {
        row.className = 'qe-f sr-sizes';
        const fs = [];
        for (const d of sizes) {
          const l = document.createElement('label'); l.className = 'sr-size'; l.append(document.createTextNode(`d${d} (${e.hdBy[d]} left) `));
          const i = document.createElement('input'); i.type = 'number'; i.min = 0; i.max = e.hdBy[d]; i.value = 0; i.disabled = e.hp <= 0; i.id = `sr-${e.id}-${d}`; i.inputMode = 'numeric';
          l.append(i); row.append(l); fs.push([d, i]);
        }
        inputs.push([e, fs]);
      } else if (e.hitDie) { const i = document.createElement('input'); i.type = 'number'; i.min = 0; i.max = n; i.value = 0; i.disabled = n === 0 || e.hp <= 0; i.id = `sr-${e.id}`; i.inputMode = 'numeric'; row.append(i); inputs.push([e, i]); }
      box.append(row);
      // A feature that gives points back on a Short Rest (Sorcerous Restoration): the DM says who uses it.
      const rf = (e.feats ?? []).find((f) => f.restore && (e.uses?.[f.id] ?? 0) > 0);
      if (rf) {
        const l = document.createElement('label'); l.className = 'check';
        const c = document.createElement('input'); c.type = 'checkbox'; c.id = `sr-restore-${e.id}`; c.disabled = e.hp <= 0; restores.push([e, c]);
        l.append(c, document.createTextNode(`${e.name} uses ${rf.name} (${e.uses[rf.restore.of] ?? 0} of ${(e.feats.find((f) => f.id === rf.restore.of)?.uses.max) ?? '?'} points now)`)); box.append(l);
      }
    }
    // Players spend their own dice while it is open; the fields stay for a hero nobody plays.
    const lets = document.createElement('label'); lets.className = 'check'; lets.id = 'sr-open-label';
    const open = document.createElement('input'); open.type = 'checkbox'; open.id = 'sr-open'; open.checked = who.some(theirs);
    lets.append(open, document.createTextNode(' Let players spend their own Hit Point Dice'));
    const fields = () => { for (const [e, i] of inputs) { const own = open.checked && theirs(e); for (const [, f] of Array.isArray(i) ? i : [[0, i]]) { f.disabled = own || (e.hd ?? 0) === 0 || e.hp <= 0; if (own) f.value = 0; } } };
    open.onchange = fields; fields();
    const dyingNow = dyingHeroes(S);
    const warn = (to) => { for (const e of dyingNow) { const p = document.createElement('p'); p.className = 'rest-dying'; p.setAttribute('role', 'alert'); p.textContent = dyingWarning(e); to.push(p); } };
    const warnings = []; warn(warnings);
    const go = document.createElement('button'); go.type = 'button'; go.id = 'dm-short-go'; go.className = 'qe-save'; go.textContent = 'Take the Short Rest';
    const goTap = twoTap(go, 'Take the Short Rest', 'Roll their Death Saves: take the rest');
    go.onclick = () => {
      if (!goTap.tap(dyingNow.length > 0)) return;
      const spend = {};
      for (const [e, i] of inputs) {
        if (Array.isArray(i)) { const by = {}; for (const [d, f] of i) { const c = Math.max(0, Math.min(e.hdBy[d] ?? 0, parseInt(f.value, 10) || 0)); if (c) by[d] = c; } if (Object.keys(by).length) spend[e.id] = by; continue; }
        const n = Math.max(0, Math.min(e.hd ?? 0, parseInt(i.value, 10) || 0)); if (n) spend[e.id] = n;
      }
      const restore = restores.filter(([, c]) => c.checked).map(([e]) => e.id);
      act({ type: 'shortRest', ids: who.map((x) => x.id), spend, ...(restore.length ? { restore } : {}), ...(open.checked ? { open: true } : {}) }); box.hidden = true;
    };
    const lg = document.createElement('button'); lg.type = 'button'; lg.id = 'dm-rest-card-long'; lg.textContent = 'Long Rest instead (the party)';
    const lgTap = twoTap(lg, lg.textContent, 'Roll their Death Saves: long rest');
    lg.onclick = () => { if (!lgTap.tap(dyingNow.length > 0)) return; act({ type: 'rest' }); close(); };
    const acts = document.createElement('div'); acts.className = 'rest-actions'; acts.append(go, lg);
    box.append(...warnings, lets, acts); box.hidden = false; after(box); go.focus?.({ preventScroll: true });
  };
  return { sync(S) { if (chip) { const w = isDM() ? restChipWords(S) : ''; chip.hidden = !w; if (chip.textContent !== w) chip.textContent = w; } const d = dyingHeroes(S); hostWarn.textContent = d.map(dyingWarning).join('. '); hostWarn.hidden = !d.length; if (!d.length) hostTap.reset(); btn.disabled = !!S.encounter; box.hidden = box.hidden || !!S.encounter; if (!box.hidden && !S.encounter && sigOf(S) !== seen) draw(); } };
}
