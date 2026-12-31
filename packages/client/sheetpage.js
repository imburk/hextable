// The character sheet's page (#626 row 7, docs/specs/popout-windows.md): the markup of `#sheet-body` and its taps, the same for the main window and a sheet pop-out.
// It reads only what it is handed. `o`: { S, dm, solo, mine(e), act(action), dry(action), spells (spellpicks.js `sheetSpells`), chron() (the DM's import records),
// levelUp (the Level up block, ready), onLevelUp(id), banner() and bindBanner(root) (the class notices),
// popOut() (opens the sheet in a window of its own; null where that is not offered), isHomebrew(id), packOf(id), reading(id), refresh() }.
import { reactionsHtml, bindReactions } from './reactionsheet.js';
import { featuresHtml } from './features.js';
import { sigilPanel } from './portalaim.js';
import { acShown, spellStats, mod, passive } from './shared/engine.js';
import { actionProfile, rangeAt } from './shared/effects.js';
import { armed as imbued } from './shared/imbue.js';
import { SKILLS } from './shared/content/schema.js';
import { CONTENT, SPELLS } from './shared/content/index.js';
import { spellAttrs } from './spellcard.js';
import { pocketHtml } from './companions.js';
import { purseText } from './shop.js';
import { diceFromHTML, bindDiceFrom } from './dicein.js';
import { skillBonus, isLent, lentList, nice as niceId } from './classes.js';
import { sheetHandsHtml } from './handsrow.js';
import { refreshNote, refreshBlockNote } from './refresh.js';
import { classTitle, missingText } from './buildsheet.js';
import { dmArmourLine } from './buildparts.js';
import { dmLine, tableRule } from './shared/scores.js';
import { importLine } from './tablecontrols.js';
import { xpFact } from './conclusion.js';
import { carryHtml, bindCarry, speedFact } from './carried.js';
import { escStrict as esc } from './esc.js';
const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);

// What is lent to the creature for a time (a feature of a subclass: DEBT T96): the skills and tools, and what lent them. The sheet itself is not changed.
const lentLine = (S, e) => { const l = lentList(S, e); return l.length ? `<p class="note" id="sheet-lent">Proficiency lent for a time: ${l.map((x) => `${esc(niceId(x.skill ?? x.tool))} (${esc(x.name)}${x.lasts ? `, ${esc(x.lasts)}` : ''})`).join('; ')}.</p>` : ''; };

// The Armor Class that applies, and what changed it ("15 (Mage Armor)").
function acLine(S, e, dm) { const a = acShown(S, e, dm); return a.why.length ? `${a.ac} (${a.why.join(', ')})` : `${a.ac}`; }
// What is known of a character's story: the choices its sheet records.
function storyHtml(e) {
  const sh = e.sheet, facts = [];
  const sp = sh?.species?.id ? CONTENT.species?.[sh.species.id] : null;
  const lin = sp?.lineage?.options?.find?.((o) => o.id === sh.species.lineage)?.name;
  if (sp) facts.push(`Species: ${sp.name}${lin ? ` (${lin})` : ''}`);
  if (typeof sh?.background === 'string' && sh.background) facts.push(`Background: ${niceId(sh.background)}`);
  if (e.kind === 'pc') facts.push(`Level ${e.level} ${classTitle(e)}`);
  if (e.ownerName) facts.push(`Played by ${e.ownerName}`);
  return facts.length ? `<div class="facts">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}</div>` : '';
}
const spellLine = (st) => (st ? `Spell save DC ${st.dc} · Spell attack ${signed(st.attack)}` : '');
// The table of a creature with no build sheet; beside the list of one that has it, the spells the list does not hold (lent by an item or a feature) and the homebrew ones, with their Reading.
function spellTable(o, e, st, ids, rest) {
  if (rest && !ids.length) return '';
  const head = rest ? 'Other and homebrew spells' : `Spells · save DC ${st.dc} · attack ${signed(st.attack)} · ${Object.keys(e.slotsMax).map((l) => `level ${l} slots ${e.slots[l]}/${e.slotsMax[l]}`).join(', ')}`;
  return `<section><h3>${head}</h3>
      <table><tr><th>Spell</th><th>Level</th><th>Casting</th><th>Range</th><th>Effect</th></tr>
      ${ids.map((id) => { const sp = SPELLS[id]; if (!sp) return `<tr class="hb-missing"><td colspan="5">${o.isHomebrew(id) ? 'A homebrew spell this page does not have yet' : 'A spell this page does not know'}: <code>${esc(id)}</code>. It shows here when its pack arrives.</td></tr>`; return `<tr${spellAttrs(id)} tabindex="0"><td>${esc(sp.name)}${o.isHomebrew(id) ? ` <small class="hb-tag">homebrew${o.packOf(id) ? `: ${esc(o.packOf(id).name)}` : ''}</small> <button type="button" class="hb-read" data-hb="${esc(id)}">Reading</button>` : ''}</td><td>${sp.level || 'Cantrip'}</td><td>${sp.time === 'bonus' ? 'Bonus Action' : sp.time === 'action' ? 'Action' : esc(sp.time)}</td><td>${sp.area ? `${sp.area.size} ft ${sp.area.shape}` : rangeAt(sp.def, e.level) === 5 ? 'Touch' : sp.range === 0 ? 'Self' : `${rangeAt(sp.def, e.level)} ft`}</td><td>${sp.heal ? `Heal ${sp.heal.dice}${sp.heal.addMod ? signed(mod(e.abil[e.castAbil])) : ''}` : esc(sp.long)}</td></tr>`; }).join('')}</table></section>`;
}
// #974 (portalaim.js `sigilPanel`): the DM gives a creature the sigil of a permanent circle, or takes it away, by place and circle name. Only the DM's own state (it holds the world) lists any.
let sigilRows = [];
function sigilsHtml(e, o) {
  sigilRows = o.dm ? sigilPanel(o.S, e.id, o.dry) : [];
  if (!sigilRows.length) return '';
  const btn = (r, i) => `<button type="button" data-sigil="${i}"${r.why ? ` disabled title="${esc(r.why)}"` : ''}>${r.has ? 'Take' : 'Give'}: ${esc(r.circle)}, ${esc(r.place)}</button>`;
  return `<section id="sheet-sigils"><h3>Sigils</h3><p class="note">${sigilRows.some((r) => r.has) ? `${esc(e.name)} knows ${sigilRows.filter((r) => r.has).length === 1 ? 'one circle' : `${sigilRows.filter((r) => r.has).length} circles`}. A sigil lets Teleportation Circle open to that circle.` : `${esc(e.name)} knows no circle's sigil yet. Giving one lets Teleportation Circle open to that circle.`}</p><div class="row" style="flex-wrap:wrap;gap:6px">${sigilRows.map(btn).join('')}</div></section>`;
}

export function drawSheet(root, e, o) {
  const { S, dm, mine, act, dry } = o;
  if (root.dataset) root.dataset.spellhero = e.id;   // #2380: a spell's card in here is this creature's
  const st = e.castAbil ? spellStats(e, S) : null;
  const abil = Object.entries(e.abil).map(([k, v]) => `<div><small>${k}</small><b>${signed(mod(v))}</b><small>${v}</small></div>`).join('');
  const saves = Object.keys(e.abil).map((k) => `${k.toUpperCase()} ${signed(e.saveBonus?.[k] ?? mod(e.abil[k]) + (e.saveProf.includes(k) ? e.prof : 0))}`).join(' · ');
  // The sheet in four parts (docs/specs/one-token-menu.md, Decision 4 and M5), each under a small heading. M10: the sheet is one section of the character's page
  // (actionpanel.js puts `#sheet-body` in it), so its parts no longer open and shut by themselves (R21: one accordion, no folds in place). What a notice says (a level
  // to take, a form, a missing pack) is above them. The name and the class are the status block's; the heading is kept for a screen reader.
  const sec = (id, title, body) => (body.trim() ? `<section class="sh-sec" data-sh="${id}" aria-label="${title}"><h3 class="sh-h">${title}</h3><div class="sh-in">${body}</div></section>` : '');
  const story = storyHtml(e), listed = o.spells.shown(e);
  root.innerHTML = `
    <h2 class="sr-only">${esc(e.name)}</h2>
    ${o.popOut ? '<button type="button" id="sheet-popout" aria-label="Open the sheet in its own window">Sheet window</button>' : ''}
    ${dm ? importLine(o.chron(), e) : ''}
    ${o.levelUp}
    ${o.takeHome ? '<button type="button" id="sheet-takehome">Take this character home</button>' : ''}
    ${dm && missingText(e) ? `<p class="note" id="sheet-subclass-missing">${esc(missingText(e))}</p>` : ''}
    ${o.banner()}
    ${sec('abilities', 'Abilities and skills', `
    <div class="facts">${e.inspired ? '<span class="insp" id="sheet-inspired" title="Heroic Inspiration: reroll any die right after rolling it">\u2605 Inspired</span>' : ''}<span>HP ${e.hp} / ${e.maxHp}${e.tempHp > 0 ? ` (+${e.tempHp} temporary)` : ''}</span><span id="sheet-ac">AC ${acLine(S, e, dm)}</span>${speedFact(S, e)}<span>Initiative ${signed(e.initBonus ?? mod(e.abil.dex))}</span><span>Proficiency ${signed(e.prof)}</span>${xpFact(e)}${(mine(e) || dm) && (e.kind === 'pc' || e.coins) ? `<span id="sheet-coins">Coins: ${esc(e.coins ? purseText(e) : 'none')}</span>` : ''}</div>
    ${carryHtml(S, e)}
    <div class="stats">${abil}</div>
    ${dm && e.sheet && dmLine(e.sheet, tableRule(S.settings)) ? `<p class="note" id="sheet-scores-line">${esc(dmLine(e.sheet, tableRule(S.settings)))}</p>` : ''}
    ${e.sheet && dmArmourLine(e.sheet) ? `<p class="note" id="sheet-armour-training">${esc(dmArmourLine(e.sheet))}.</p>` : ''}
    <p class="note">Saving throws: ${saves}</p>
    <section><h3>Skills · passive Perception ${passive(S, e, 'perception')}</h3><div class="facts">${Object.keys(SKILLS).map((k) => `<button type="button" class="skill${e.skills?.includes(k) ? ' prof' : ''}${isLent(S, e, k) ? ' prof lent' : ''}" data-skill="${k}"${isLent(S, e, k) ? ' data-lent="1"' : ''}>${k.replace(/-/g, ' ')} ${signed(skillBonus(S, e, k))}${isLent(S, e, k) ? ' · lent' : ''}</button>`).join('')}</div>${lentLine(S, e)}<p class="note">Tap a skill to roll it. The DM says what comes of it.</p></section>
    ${e.vuln.length || e.immune.length || e.resist.length ? `<section><h3>Defenses</h3><div class="facts">${e.vuln.map((v) => `<span>Vulnerable: ${v}</span>`).join('')}${e.resist.map((v) => `<span>Resistant: ${v}</span>`).join('')}${e.immune.map((v) => `<span>Immune: ${v}</span>`).join('')}</div></section>` : ''}
    ${e.actions ? `<section><h3>Actions</h3><table><tr><th>Name</th><th>Roll</th><th>Effect</th><th>Reach</th></tr>
      ${e.actions.map(actionProfile).map((p) => `<tr><td>${esc(p.name)}</td><td>${p.bonus !== undefined ? signed(p.bonus) : p.dc ? `${p.save.toUpperCase()} DC ${p.dc}` : ''}</td><td>${esc(p.long)}${p.recharge ? ` · recharge ${p.recharge[0]}–6` : ''}${p.uses ? ` · ${p.uses.n}/day` : ''}</td><td>${p.far ? `${p.far} ft` : p.area ? `${p.area.size} ft ${p.area.shape}` : ''}</td></tr>`).join('')}</table></section>` : `<section><h3>Attacks</h3><table><tr><th>Name</th><th>To hit</th><th>Damage</th><th>Range</th></tr>
      ${e.attacks.map((a0) => { const a = imbued(S, e, a0); return `<tr><td>${esc(a.name)}${a.imbued?.length ? ` <small>(${esc(a.imbued.join(', '))})</small>` : ''}</td><td>${signed(a.bonus)}</td><td>${a.damage} ${[a.dtype, ...(a.alt ?? [])].join(' or ')}</td><td>${a.type === 'melee' ? `${a.reach} ft` : `${a.range[0]}/${a.range[1]} ft`}</td></tr>`; }).join('')}</table></section>${sheetHandsHtml(S, e)}`}`)}
    ${sec('features', 'Features and traits', `
    ${featuresHtml(e, mine(e))}
    ${Object.keys(e.features).length && !e.feats?.length ? `<section><h3>Features</h3><div class="facts">${[e.features.sneak && `Sneak Attack ${e.features.sneak}`, e.features.secondWind && `Second Wind (${e.uses.secondWind} left)`, e.features.extraAttack && `Extra Attack (${1 + e.features.extraAttack} attacks)`, e.features.packTactics && 'Pack Tactics', e.features.nimbleEscape && 'Nimble Escape'].filter(Boolean).map((f) => `<span>${f}</span>`).join('')}</div></section>` : ''}
    ${mine(e) ? pocketHtml(e) : ''}
    ${mine(e) ? reactionsHtml(S, e, { dm: dm }) : ''}`)}
    ${sec('owndice', 'Your own dice', diceFromHTML(S, e, { mine: !!o.solo || (!dm && mine(e)), dm }))}
    ${sec('spells', 'Spells known', `
    ${listed ? `<div id="sheet-spells"></div>${spellTable(o, e, st, (e.spells ?? []).filter((id) => o.isHomebrew(id) || !listed.has(id)), true)}` : st ? spellTable(o, e, st, e.spells, false) : ''}`)}
    ${sec('story', 'Story', `${story}
    ${e.gear.length ? `<section><h3>Gear</h3><div class="facts">${e.gear.map((g) => `<span>${esc(g)}</span>`).join('')}</div></section>` : ''}
    ${sigilsHtml(e, o)}
    ${dm && e.side === 'party' ? `<section id="sheet-inspire-box"><h3>Heroic Inspiration</h3><div class="row"><button type="button" id="sheet-inspire" data-inspire="${e.inspired ? 'off' : 'on'}">${e.inspired ? 'Take Heroic Inspiration' : 'Give Heroic Inspiration'}</button></div></section>` : ''}
    ${dm && e.kind === 'pc' && e.side === 'party' ? `<section id="sheet-refresh-box"><h3>Sheet</h3><div class="row"><button type="button" id="sheet-refresh">Refresh from sheet</button></div><p class="note" id="sheet-refresh-note">${esc(refreshNote(dry({ type: 'refresh', actor: e.id })))}</p></section>` : ''}
    ${dm && e.kind === 'npc' ? `<section id="sheet-refresh-box"><h3>Stat block</h3><div class="row"><button type="button" id="sheet-refresh">Refresh from stat block</button></div><p class="note" id="sheet-refresh-note">${esc(refreshBlockNote(dry({ type: 'refresh', actor: e.id })))}</p></section>` : ''}`)}`;
  o.spells.mount(root.querySelector('#sheet-spells'), e, { can: mine(e), dm: o.dm, fight: !!o.S?.encounter, line: spellLine(st), tag: (id) => (o.isHomebrew(id) ? 'homebrew' : '') });
  bindReactions(root, e, act); o.bindBanner(root); bindDiceFrom(root, e, act); bindCarry(root);
  const own = root.querySelector('#sheet-popout'); if (own) own.onclick = () => o.popOut();
  const home = root.querySelector('#sheet-takehome'); if (home) home.onclick = () => o.takeHome();
  for (const b of root.querySelectorAll('[data-levelup]')) b.onclick = () => { o.onLevelUp(b.dataset.levelup); };
  for (const b of root.querySelectorAll('[data-sigil]')) b.onclick = () => { const r = sigilRows[Number(b.dataset.sigil)]; if (r) act(r.send); };
  const again = root.querySelector('#sheet-refresh'); if (again) again.onclick = () => o.refresh();
  for (const b of root.querySelectorAll('[data-hb]')) b.onclick = () => o.reading(b.dataset.hb);
  for (const b of root.querySelectorAll('[data-inspire]')) b.onclick = () => act({ type: 'inspire', actor: e.id, on: b.dataset.inspire === 'on' });
  for (const b of root.querySelectorAll('[data-skill]')) b.onclick = () => act({ type: 'check', actor: e.id, skill: b.dataset.skill });
}
