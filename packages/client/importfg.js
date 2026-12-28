// Import a character from a Fantasy Grounds 5E export (.xml): pick a file, read it here in the browser, run
// the importer (rules import-fgxml.js; docs/import-characters.md), and SHOW what it did before anything changes.
// On confirm the sheet goes through the ordinary action, { type: 'setSheet', sheet } (a new character) or
// { type: 'setSheet', actor, sheet } (the selected one made again), and the engine may refuse it; its words are shown.
// Nothing is decided here: the sheet and the report are the importer's, the file never leaves this tab.
//
// A sheet has no field for notes, so the report cannot live in the character. On confirm it is written to the DM's
// chronicle by itself, titled with the character's name and not public (a chronicle entry reaches a player only when
// `public` is set: view.js), and the character's sheet says so for the DM (tablecontrols.js). A text file can be saved too.
// Only the DM can import: setSheet is a DM action.
import { importEntry } from './tablecontrols.js';
import { importFgxml, XML_LIMITS } from './shared/import-fgxml.js';
import { CONTENT } from './shared/content/index.js';
import { derive, heldItems, itemBase } from './shared/derive.js';
import { untrainedGear } from './shared/modifiers.js';
import { PREGEN_SHEETS } from './shared/content/index.js';
import { esc } from './esc.js';

const MAX_BYTES = 6_000_000;               // the importer reads 4,000,000 characters at most; this only stops a huge file being read at all
// The table server refuses any non-map action over this many bytes of JSON (MAX_ACTION_BYTES in packages/server/src/tables.js, 4 * 1024); keep the two equal.
// The server is not importable from the browser, so the number is repeated here. SLACK leaves room for fields the client adds on the way out.
export const ACTION_MAX_BYTES = 4096, ACTION_SLACK = 128;
const CUT_LINE = '\n[cut here: the rest is in the saved text file]';
const bytes = (a) => new TextEncoder().encode(JSON.stringify(a)).length;
// The chronicle action for a report, trimmed so the whole action's JSON fits the server's cap. Pure.
export function fitChronicle(make, text, max = ACTION_MAX_BYTES - ACTION_SLACK) {
  if (bytes(make(text)) <= max) return make(text);
  let lo = 0, hi = text.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (bytes(make(text.slice(0, mid) + CUT_LINE)) <= max) lo = mid; else hi = mid - 1; }
  let cut = lo; const c = text.charCodeAt(cut - 1); if (cut > 0 && c >= 0xd800 && c <= 0xdbff) cut--;      // never split a surrogate pair
  return make(text.slice(0, cut) + CUT_LINE);
}
// The setSheet action for a sheet, trimmed so the whole action's JSON fits the same cap (#1722). A sheet holds the gear names the importer kept (`gear`, up to 60,
// names only: they do nothing in play), and a hero with long names for them can go over the server's 4 KB: the table then refuses the character itself. The names
// that do not fit are left off the sheet, last first, and named in `dropped` (the import report lists them). `action` is null when even a sheet without any gear
// is too large. Pure; the sheet given is not changed.
export function fitSheetAction(make, sheet, max = ACTION_MAX_BYTES - ACTION_SLACK) {
  if (bytes(make(sheet)) <= max) return { action: make(sheet), dropped: [] };
  const names = Array.isArray(sheet.gear) ? sheet.gear : [], withGear = (k) => { const out = { ...sheet }; if (k) out.gear = names.slice(0, k); else delete out.gear; return out; };
  if (!names.length || bytes(make(withGear(0))) > max) return { action: null, dropped: [] };
  let lo = 0, hi = names.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (bytes(make(withGear(mid))) <= max) lo = mid; else hi = mid - 1; }
  return { action: make(withGear(lo)), dropped: names.slice(lo) };
}
// The report with the gear names that did not fit on the sheet listed among the gear that was not entered (a new report; the one given is not changed).
export function withDroppedGear(rep, dropped) {
  if (!dropped.length) return rep;
  return { ...rep, gear: [...(rep.gear ?? []), { name: `${dropped.length} gear name${dropped.length === 1 ? '' : 's'}`, why: 'Left off the sheet: the table takes at most 4 KB for a character, and these names did not fit. Gear names do nothing in play.', items: dropped }] };
}
const cap = (s) => s.replace(/^./, (c) => c.toUpperCase());
// "level 5 Fighter", or "level 3 Cleric / level 2 Wizard" for a sheet built from several classes (it has `classes`, no `class` or `level`).
export const builtAs = (sh, up = true) => { const w = (x) => (up ? cap(String(x)) : String(x)); return Array.isArray(sh.classes) && sh.classes.length ? sh.classes.map((c) => `level ${c.level} ${w(c.class)}`).join(' / ') : `level ${sh.level} ${w(sh.class)}`; };

// A character that has spells and wears armour it has no training with cannot cast while it is worn (SRD Armor Training; the engine refuses the cast). The record's own
// `untrained` list, read through the rules' `untrainedGear`, says what; nothing is granted here. '' when there is nothing to warn of.
export function untrainedCasterLine(sheet) {
  try {
    const rec = derive(sheet)?.record, gear = untrainedGear(rec);
    return gear.length && rec.spells?.length ? `Wears ${gear.join(' and ')} without training: can't cast spells while it is worn (SRD Armor Training).` : '';
  } catch { return ''; }
}
// The DM's three choices for such a character (issue 1260; nothing changes until one is picked). The rule in plain words, shown next to them:
export const ARMOUR_RULE = 'Armor Training (SRD 5.2.1): armour you are not trained in gives Disadvantage on any D20 Test that uses Strength or Dexterity, and you can not cast spells while you wear it.';
export const ARMOUR_CHOICES = [['off', 'Take the armour off', 'it is carried, not worn'], ['train', 'Mark them trained in it', 'a house rule: the DM grants training in that armour\'s category'], ['keep', 'Leave them in it', 'as the rules say: no spells while it is worn']];
// The suit worn without training that bars a caster: { name, category, item? } (item: the sheet's magic item id when the suit is one), else null.
export function untrainedSuit(sheet) {
  try {
    if (!untrainedCasterLine(sheet)) return null;
    const rec = derive(sheet).record, name = rec.untrained[0];
    const it = heldItems(sheet).find((y) => y.def.wear === 'armour' && y.x.equipped === true);
    const base = it ? itemBase(it.def, it.x) : CONTENT.armour[sheet.armour];
    if (!base || base.name !== name) return null;
    return { name, category: base.category, ...(it ? { item: it.x.id } : {}) };
  } catch { return null; }
}
// The sheet each choice loads (a new sheet; the one given is not changed). 'keep' is the sheet as it is. 'off' writes `armourCarried` (the suit's id, carried not worn; `equip` puts it on, DEBT T163); a magic suit is set `equipped: false`.
// 'train' writes `trainedArmour`, which derive() reads for `untrained` and nothing else.
export function applyArmourChoice(sheet, choice) {
  const out = structuredClone(sheet), suit = untrainedSuit(sheet);
  if (!suit || choice === 'keep') return out;
  if (choice === 'train') { out.trainedArmour = [...new Set([...(out.trainedArmour ?? []), suit.category])]; return out; }
  if (choice !== 'off') return out;
  if (suit.item) { const x = out.items.find((i) => i.id === suit.item); if (x) x.equipped = false; } else delete out.armour;
  if (!suit.item) out.armourCarried = sheet.armour;      // a plain suit: carried, and `equip` can put it on again
  return out;
}
// The homebrew subclasses the importer matched to the sheet's names (`report.imported.homebrewSubclasses`, docs/specs/homebrew-subclasses.md, Decision 5; DEBT T84):
// one plain sentence each, "Paladin: the sheet's "Ember" matched the table's homebrew subclass Oath of the Ember (pack ember-folk)." The importer's own words
// are used; nothing is matched here. Entries that are not the shape the importer makes are left out.
export function homebrewSubclassLines(rep) {
  const list = Array.isArray(rep?.imported?.homebrewSubclasses) ? rep.imported.homebrewSubclasses : [];
  return list.filter((x) => x && typeof x === 'object' && typeof x.name === 'string' && typeof x.text === 'string')
    .map((x) => `${typeof x.class === 'string' && x.class ? `${cap(x.class)}: ` : ''}${typeof x.sheet === 'string' && x.sheet ? `the sheet's "${x.sheet}" ` : 'it '}${x.text}.`);
}
// The name the summary gives the sheet's subclass: the matched homebrew subclass's own name (its id is "hb-pack-name"), else the SRD id as words.
export const subclassShown = (rep, id) => {
  if (!id) return '';
  const hb = (Array.isArray(rep?.imported?.homebrewSubclasses) ? rep.imported.homebrewSubclasses : []).find((x) => x && x.id === id && typeof x.name === 'string');
  return hb ? hb.name : cap(String(id).replace(/-/g, ' '));
};

// The species the importer mapped (`report.imported.species`: { id, name, lineage?, homebrew }, docs/specs/species.md, Decision 6): "Elf, Wood Elf" or "Ash-born (this table's)", '' when none was.
// The importer's own name is used; the lineage by its name in the species entry loaded here, else its id as words. Anything that is not the importer's shape gives ''.
export function speciesShown(rep) {
  const x = rep?.imported?.species;
  if (!x || typeof x !== 'object' || typeof x.name !== 'string' || !x.name) return '';
  const named = typeof x.lineage === 'string' && Object.hasOwn(CONTENT.species, x.id) ? CONTENT.species[x.id].lineage?.options?.find((o) => o.id === x.lineage)?.name : '';
  const lin = typeof named === 'string' && named ? named : typeof x.lineage === 'string' && x.lineage ? cap(x.lineage.replace(/-/g, ' ')) : '';
  return `${x.name}${lin && lin.toLowerCase() !== x.name.toLowerCase() ? `, ${lin}` : ''}${x.homebrew === true ? ' (this table\'s)' : ''}`;
}

// The lists of what was not mapped, in the order they are shown: [key, heading, what it holds].
const LISTS = [
  ['multiclass', 'Other classes', 'Only one class is built; these levels are not on the sheet.'],
  ['subclass', 'Subclass', 'Not an SRD 5.2 subclass.'],
  ['feats', 'Feats not entered', 'The pack holds no feats yet.'],
  ['features', 'Features not entered', 'Class features that are not in the pack, or not automatic.'],
  ['spells', 'Spells not entered', 'Not in the pack, not on the class list, or over the limit.'],
  ['magicItems', 'Magic items', 'The engine has no magic items; they do nothing on the sheet.'],
  ['species', 'Species', 'How the species was mapped, and the traits of the file the species does not have.'],
  ['background', 'Background', 'Backgrounds are not in the pack.'],
  ['gear', 'Gear not entered', 'Weapons, armour and other entries that were not imported.'],
  ['proficiencies', 'Proficiencies not entered', 'Tool entries that are choices or not tools.'],
  ['ruleDifferences', 'Differences between the 2014 and 5.2 rules', 'Things that will play differently.'],
];

// The whole report as plain text, for the file and the chronicle.
export function reportText(rep, sheet) {
  const L = [`Import from Fantasy Grounds: ${rep.name || 'a character'}`];
  if (sheet) L.push(`Built as: ${builtAs(sheet, false)}${sheet.subclass ? ` (${subclassShown(rep, sheet.subclass)})` : ''}.`);
  const im = rep.imported ?? {};
  for (const l of homebrewSubclassLines(rep)) L.push(`Homebrew subclass: ${l}`);
  if (speciesShown(rep)) L.push(`Species: ${speciesShown(rep)}.`);
  if (im.class) L.push(`Imported: ${[`${im.skills ?? 0} skills`, im.armour && `armour ${im.armour}`, im.shield && 'shield', im.weapons?.length && `weapons ${im.weapons.join(', ')}`, im.cantrips && `${im.cantrips} cantrips`, im.prepared && `${im.prepared} prepared spells`].filter(Boolean).join('; ')}.`);
  if (rep.adjustments?.length) { L.push('', 'ADJUSTMENTS (set so the sheet loads; the DM should check these):'); for (const a of rep.adjustments) L.push(`- ${a.what}${a.from !== undefined ? `: ${a.from} to ${a.to}` : `: ${a.to}`}. ${a.why}`); }
  for (const [k, head] of LISTS) if (rep[k]?.length) { L.push('', `${head.toUpperCase()} (${rep[k].length}):`); for (const x of rep[k]) L.push(`- ${x.name}${x.level !== undefined ? ` (level ${x.level})` : ''}: ${x.why}${x.items?.length ? ` [${x.items.join(', ')}]` : ''}`); }
  if (rep.numbers?.length) { L.push('', 'NUMBERS THAT DIFFER (the sheet\'s against what the engine works out):'); for (const n of rep.numbers) L.push(`- ${n.what}: file ${n.sheet}, engine ${n.engine}${n.why ? `. ${n.why}` : ''}`); }
  const st = rep.state ?? {};
  if (Object.keys(st).length) L.push('', `NOT APPLIED (a sheet has no field for them): Hit Points ${st.hpCurrent ?? '?'} of ${st.hp ?? '?'}${st.tempHp ? `, ${st.tempHp} temporary` : ''}${Object.keys(st.slotsUsed ?? {}).length ? `; spent slots ${Object.entries(st.slotsUsed).map(([l, n]) => `level ${l}: ${n}`).join(', ')}` : ''}${rep.languages?.length ? `; languages ${rep.languages.join(', ')}` : ''}.`);
  return L.join('\n');
}

// Decode the file the way its XML declaration says (Fantasy Grounds writes iso-8859-1), else as UTF-8.
export function decodeXml(buf) {
  const head = new TextDecoder('latin1').decode(buf.slice(0, 200));
  const label = /<\?xml[^>]*encoding\s*=\s*["']([A-Za-z0-9._:-]+)["']/.exec(head)?.[1] ?? 'utf-8';
  try { return new TextDecoder(label).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

// What the picker gives back for a file: { error } or { character, report }. Never throws.
export async function readImport(file) {
  if (!file) return { error: 'No file was chosen.' };
  if (file.size === 0) return { error: 'That file is empty.' };
  if (file.size > MAX_BYTES) return { error: `That file is too large (${(file.size / 1e6).toFixed(1)} MB). A character export is a few hundred kilobytes at most; the limit here is ${MAX_BYTES / 1e6} MB.` };
  let text;
  try { text = decodeXml(await file.arrayBuffer()); } catch { return { error: 'That file could not be read.' }; }
  if (text.length > XML_LIMITS.chars) return { error: `That file is too large to read (over ${XML_LIMITS.chars.toLocaleString('en-US')} characters).` };
  if (!/^\s*(<\?xml|<!--|<)/.test(text.replace(/^﻿/, ''))) return { error: 'That does not look like an XML file. Fantasy Grounds characters are exported as .xml with "Save" in the character window.' };
  let out;
  try { out = importFgxml(text); } catch { return { error: 'The importer could not read that file.' }; }
  if (!out.report?.ok || !out.character) return { error: out.report?.error ?? 'That file could not be imported.' };
  return out;
}

// The ready-made heroes of the starter valley that nobody has touched: still on the table with their own sheet, undamaged, run by no player, out of a fight.
// (#1229: a DM who brings their own party does not want them standing beside it.) Their ids, in the table's order; [] when there is none to offer.
export function untouchedStarters(state) {
  const inFight = new Set((state?.encounter?.order ?? []).map((o) => o.id));
  return Object.keys(PREGEN_SHEETS).filter((id) => {
    const e = state?.entities?.[id];
    return e && e.kind === 'pc' && e.side === 'party' && !e.owner && !e.dead && e.hp === e.maxHp && !inFight.has(id) && JSON.stringify(e.sheet) === JSON.stringify(PREGEN_SHEETS[id]);
  });
}

// `id` names this copy's page elements (a page may hold two: the DM's table tools, and the Bring a character screen). A button made with
// `button(text, { use })` is the bring route (#783): the same reading and review, then the sheet goes to `use(sheet)` (which keeps it and offers it
// to the DM, and returns '' or a sentence saying why not) and not to the table as a `setSheet`; there is no table to ask, so `act` is never called.
// With `offer: false` (My characters with no table; start-page.md S4) the sheet is only kept, nobody is offered it, and the panel says so: the report is shown once.
export function initImport({ act, toast, getState, getSelected, id = 'fgi' }) {
  const file = Object.assign(document.createElement('input'), { type: 'file', id: `${id}-file`, accept: '.xml,text/xml,application/xml', hidden: true });
  const panel = Object.assign(document.createElement('aside'), { className: 'panel qe fgi', hidden: true });
  panel.id = id;
  panel.setAttribute('aria-label', 'Import a Fantasy Grounds character');
  document.body.append(file, panel);
  let cur = null, pending = null, busy = false, mode = null, dropIds = [], dropWanted = true, queue = [], sentAt = 0;      // `mode`: { use, offer } for the bring and keep routes

  function pick() { file.value = ''; file.click(); }
  file.onchange = async () => {
    const f = file.files?.[0];
    if (!f) return;
    cur = { name: f.name, size: f.size, ...(await readImport(f)) };
    pending = null; busy = false;
    draw(); panel.hidden = false; panel.scrollTop = 0;
  };

  const li = (x) => `<li><b>${esc(x.name)}${x.level !== undefined ? ` <small>level ${esc(x.level)}</small>` : ''}</b> ${esc(x.why ?? '')}${x.items?.length ? `<br><small>${x.items.map(esc).join(', ')}</small>` : ''}</li>`;
  const section = (id, head, sub, count, body, open) => `<details class="fgi-sec" id="fgi-${id}" data-count="${count}"${open ? ' open' : ''}><summary>${esc(head)} <span class="fgi-n">${count}</span></summary>${sub ? `<p class="note">${esc(sub)}</p>` : ''}${body}</details>`;

  function draw() {
    const keepScroll = panel.scrollTop;
    const head = `<div class="qe-head"><h2>Import from Fantasy Grounds</h2><button type="button" class="close" id="fgi-close">Close</button></div>`;
    if (cur.error) {
      panel.innerHTML = `${head}<p class="note">${esc(cur.name)}</p><p class="fgi-error" id="fgi-error" role="alert">${esc(cur.error)}</p><div class="row"><button type="button" id="fgi-again">Choose another file</button></div>`;
      return bind();
    }
    const rep = cur.report, sh = cur.character, im = rep.imported ?? {};
    const sel = mode ? null : getState()?.entities[getSelected()], canReplace = sel?.kind === 'pc' && sel.abil;
    cur.target = canReplace ? sel.id : null;      // the one the button names, even if the selection moves while this is open
    const adj = rep.adjustments ?? [];
    const lists = LISTS.filter(([k]) => rep[k]?.length);
    const hbLines = homebrewSubclassLines(rep), hbNames = (im.homebrewSubclasses ?? []).filter((x) => x && typeof x.name === 'string').map((x) => x.name);
    const imported = [`${im.skills ?? 0} skill${im.skills === 1 ? '' : 's'}`, im.expertise && `${im.expertise} with expertise`, im.armour && `armour: ${im.armour}`, im.shield && 'a shield', im.weapons?.length && `weapons: ${im.weapons.join(', ')}`,
      im.cantrips && `${im.cantrips} cantrips`, im.prepared && `${im.prepared} prepared spells`, im.tools && `${im.tools} tool${im.tools === 1 ? '' : 's'}`, hbLines.length && `${hbLines.length === 1 ? 'a homebrew subclass' : `${hbLines.length} homebrew subclasses`}: ${hbNames.join(', ')}`, im.gear && `${im.gear} gear name${im.gear === 1 ? '' : 's'}`].filter(Boolean);
    const spellTiers = Object.entries(rep.spellTiers ?? {}).filter(([, v]) => v.length).map(([t, v]) => `${v.length} ${t}`).join(', ');
    const st = rep.state ?? {}, untrained = untrainedCasterLine(sh), suit = !mode && untrainedSuit(cur.character);      // the DM's choice is the DM's: a player (mode) never sees it
    const pickable = !suit || !!cur.armourChoice;
    const sendSheet = () => (cur.armourChoice ? applyArmourChoice(cur.character, cur.armourChoice) : structuredClone(cur.character));
    const fit = mode ? { action: true, dropped: [] } : fitSheetAction((x) => ({ type: 'setSheet', sheet: x }), sendSheet());
    cur.trim = fit.dropped;
    const body = [
      `<p class="note">${esc(cur.name)} · ${Math.max(1, Math.round(cur.size / 1024))} KB. Nothing has been changed yet: read this, then choose.</p>
      ${mode ? `<p class="note" id="fgi-bring-note">${mode.offer ? 'This keeps the character in My characters on this device and offers it to the DM, who reads the sheet and lets it in or not. The file stays on this device.' : 'This keeps the character in My characters on this device. The file stays on this device.'}</p>` : '<p class="note" id="fgi-dm-only">Only the DM can import a character: the table refuses a sheet from anyone else.</p>'}`,
      `<section class="fgi-sum" id="fgi-summary"><h3>What will be set up</h3>
        <p><b>${esc(sh.name)}</b>, ${esc(builtAs(sh))}${sh.subclass ? ` (${esc(subclassShown(rep, sh.subclass))})` : ''}</p>
        ${speciesShown(rep) ? `<p id="fgi-species">Species: <b>${esc(speciesShown(rep))}</b></p>` : ''}
        ${untrained ? `<p class="fgi-error" id="fgi-untrained" role="alert">${esc(untrained)}</p>` : ''}
        ${suit ? `<fieldset class="fgi-armour" id="fgi-armour"><legend>What should ${esc(sh.name)} do about the ${esc(suit.name)}? Pick one.</legend><p class="note">${esc(ARMOUR_RULE)}</p>${ARMOUR_CHOICES.map(([v, t, w]) => `<label class="fgi-armour-opt"><input type="radio" name="fgi-armour" value="${v}"${cur.armourChoice === v ? ' checked' : ''}> <span><b>${esc(t)}</b>: ${esc(w)}.</span></label>`).join('')}</fieldset>` : ''}
        ${hbLines.length ? `<ul class="fgi-list" id="fgi-homebrew-subclass">${hbLines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
        <p class="note">Mapped: ${esc(imported.join(' · ') || 'nothing besides class, level and ability scores')}.${spellTiers ? ` Spells by how far the engine plays them: ${esc(spellTiers)}.` : ''} The engine works out Hit Points, Armor Class and the rest from this sheet; they are not copied from the file.</p>
        ${fit.dropped.length ? `<p class="note" id="fgi-trim">The table takes at most 4 KB for a character. ${fit.dropped.length} of the ${(sh.gear ?? []).length} gear names will be left off the sheet (they do nothing in play) and listed in the report.</p>` : ''}
        ${fit.action ? '' : '<p class="fgi-error" id="fgi-toolarge" role="alert">This character is too large for the table to take (over 4 KB), even without its gear names.</p>'}
        ${rep.loadable ? '' : `<p class="fgi-error" role="alert">This sheet cannot be played yet: ${esc((rep.problems ?? []).join(' '))}</p>`}</section>`,
      adj.length ? `<section class="fgi-adj" id="fgi-adjustments"><h3>Adjustments and stand-ins (${adj.length})</h3><p class="note">The file could not give these, so the nearest value was set so the sheet loads. Check them.</p><ul class="fgi-list">${adj.map((a) => `<li><b>${esc(a.what)}</b>${a.from !== undefined ? ` ${esc(a.from)} &rarr; ${esc(a.to)}` : ` &rarr; ${esc(a.to)}`}<br>${esc(a.why)}</li>`).join('')}</ul></section>` : `<section id="fgi-adjustments"><h3>Adjustments and stand-ins</h3><p class="note">None.</p></section>`,
      `<section><h3>Not on the sheet</h3>${lists.length ? '' : '<p class="note">Nothing was left out.</p>'}${lists.map(([k, h, sub]) => section(k, h, sub, rep[k].length, `<ul class="fgi-list">${rep[k].map(li).join('')}</ul>`, rep[k].length <= 12)).join('')}
        ${rep.numbers?.length ? section('numbers', 'Numbers that differ from the file', 'What the file says against what the engine works out from the sheet.', rep.numbers.length, `<ul class="fgi-list">${rep.numbers.map((n) => `<li><b>${esc(n.what)}</b> file ${esc(n.sheet)}, engine ${esc(n.engine)}${n.why ? `<br><small>${esc(n.why)}</small>` : ''}</li>`).join('')}</ul>`, false) : ''}
        ${Object.keys(st).length ? `<details class="fgi-sec" id="fgi-state"><summary>Not applied: damage, spent slots, languages</summary><p class="note">A sheet has no field for these. Hit Points in the file: ${esc(st.hpCurrent ?? '?')} of ${esc(st.hp ?? '?')}${st.tempHp ? ` (+${esc(st.tempHp)} temporary)` : ''}.${Object.keys(st.slotsUsed ?? {}).length ? ` Spent slots: ${esc(Object.entries(st.slotsUsed).map(([l, n]) => `level ${l}: ${n}`).join(', '))}.` : ''}${rep.languages?.length ? ` Languages: ${esc(rep.languages.join(', '))}.` : ''} A new character starts rested; a replaced one keeps what it had.</p></details>` : ''}</section>`,
      `<section class="fgi-keep"><h3>Keeping this report</h3>${mode ? `<p class="note" id="fgi-keep-note">The character sheet has no place for notes, ${mode.offer ? 'and the DM is not sent this report' : 'so this report is shown only now and is not kept'}. Save it as a text file if you want to keep what was left out.</p>` : `<p class="note" id="fgi-keep-note">The character sheet has no place for notes, so when you add or replace the character this report is written to your chronicle (DM panel) under &ldquo;${esc(sh.name)}&rdquo;. Only you can see it; players are never sent it. The sheet will tell you where it is.</p>`}
        <div class="row"><button type="button" id="fgi-save">Save the report as a text file</button></div></section>`,
    ].join('');
    const starters = mode ? [] : untouchedStarters(getState());
    const foot = `<div class="qe-foot"><p class="fgi-error" id="fgi-refused" role="alert" hidden></p><div class="row">
      ${starters.length ? `<label class="fgi-drop"><input type="checkbox" id="fgi-drop"${dropWanted ? ' checked' : ''}> Remove the ${starters.length === 4 ? 'four' : starters.length} ready-made hero${starters.length === 1 ? '' : 'es'} (${esc(starters.map((i) => getState().entities[i].name).join(', '))})</label>` : ''}
      <button type="button" id="fgi-add" class="qe-save"${rep.loadable && !busy && pickable && fit.action ? '' : ' disabled'}>${mode ? (mode.offer ? `Save ${esc(sh.name)} and offer to the DM` : `Save ${esc(sh.name)} to My characters`) : `Add ${esc(sh.name)} to the table`}</button>
      ${canReplace ? `<button type="button" id="fgi-replace"${rep.loadable && !busy && pickable && fit.action ? '' : ' disabled'}>Replace ${esc(sel.name)}</button>` : ''}
      <button type="button" id="fgi-cancel">Cancel</button></div></div>`;
    panel.innerHTML = head + body + foot;
    panel.scrollTop = keepScroll;
    bind();
  }

  function bind() {
    const q = (id) => panel.querySelector(`#${id}`);
    q('fgi-close').onclick = close;
    if (q('fgi-again')) q('fgi-again').onclick = pick;
    if (!q('fgi-add')) return;
    q('fgi-cancel').onclick = close;
    panel.querySelectorAll('input[name="fgi-armour"]').forEach((r) => { r.onchange = () => { cur.armourChoice = r.value; draw(); }; });
    q('fgi-save').onclick = () => {
      const url = URL.createObjectURL(new Blob([reportText(withDroppedGear(cur.report, cur.trim ?? []), cur.character)], { type: 'text/plain' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `${(cur.character.name || 'character').replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-') || 'character'}-import-report.txt` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
    };
    const go = (actor) => {
      if (busy) return;
      if (mode) {
        const why = mode.use(structuredClone(cur.character), structuredClone(cur.report.standIns ?? []));      // the stand-ins go in the character file (#2267)
        if (!why) { close(); return; }
        q('fgi-refused').textContent = why; q('fgi-refused').hidden = false; return;
      }
      dropWanted = q('fgi-drop') ? q('fgi-drop').checked : dropWanted;
      dropIds = !actor && dropWanted && q('fgi-drop') ? untouchedStarters(getState()) : [];
      const fit = fitSheetAction((sheet) => ({ type: 'setSheet', ...(actor ? { actor } : {}), sheet }), cur.armourChoice ? applyArmourChoice(cur.character, cur.armourChoice) : structuredClone(cur.character));
      if (!fit.action) { q('fgi-refused').textContent = 'This character is too large for the table to take (over 4 KB), even without its gear names.'; q('fgi-refused').hidden = false; return; }
      cur.sent = fit.dropped;      // the report written to the chronicle says what was left off
      busy = true; pending = actor ? 'edited' : 'spawned';
      q('fgi-refused').hidden = true; q('fgi-add').disabled = true; if (q('fgi-replace')) q('fgi-replace').disabled = true;
      act(fit.action);
    };
    q('fgi-add').onclick = () => go(null);
    if (q('fgi-replace')) q('fgi-replace').onclick = () => go(cur.target);
  }
  // Remove the next untouched ready-made hero in the queue. act() drops what is sent while beats play, so if the hero is still there a little later, ask again.
  let tries = 0, timer = 0;
  function pump() {
    clearTimeout(timer);
    const next = untouchedStarters(getState()).find((i) => queue.includes(i));
    if (!next) { queue = []; tries = 0; return; }
    if (++tries > 30) { queue = []; tries = 0; return; }
    act({ type: 'remove', actor: next });
    timer = setTimeout(pump, 800);
  }
  function close() { panel.hidden = true; pending = null; busy = false; cur = null; mode = null; }

  return {
    // A button that opens the file picker. Each place that offers the import makes its own.
    button(text = 'Import from Fantasy Grounds (.xml)', opts = {}) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'fgi-open', textContent: text });
      b.onclick = () => { mode = typeof opts.use === 'function' ? { use: opts.use, offer: opts.offer !== false } : null; pick(); };
      return b;
    },
    // The table refused the sheet: say so in the panel, in the engine's words, and let the DM choose again.
    refused(msg) {
      if (sentAt && Date.now() - sentAt < 5000 && /too large/i.test(String(msg))) { sentAt = 0; toast('The character is added, but the table refused to keep the import report in the chronicle: it is too long.'); return; }
      if (!pending || panel.hidden) return;
      pending = null; busy = false;
      draw();
      const r = panel.querySelector('#fgi-refused');
      if (r) { r.textContent = msg; r.hidden = false; r.scrollIntoView({ block: 'nearest' }); }
    },
    events(events) {
      // The ready-made heroes go one at a time (see pump); a 'removed' event answers the last one at once.
      if (queue.length && events.some((ev) => ev.type === 'removed')) pump();
      if (!pending || panel.hidden) return;
      const done = events.find((ev) => ev.type === pending);
      if (!done) return;
      const name = getState()?.entities[done.id]?.name ?? cur?.character?.name ?? 'The character', was = pending;
      const gone = was === 'spawned' ? untouchedStarters(getState()).filter((i) => dropIds.includes(i)) : [];      // asked for, and still untouched now
      queue = gone; tries = 0;
      if (cur) {
        const text = reportText(withDroppedGear(cur.report, cur.sent ?? []), cur.character);
        sentAt = Date.now(); act(fitChronicle((t) => importEntry(name, t), text));
      }
      // The removal starts from the character's own event, whether or not the chronicle entry is sent or refused; each later one waits for the last 'removed' (above).
      pump();
      close();
      toast(`${name} ${was === 'edited' ? 'was made again from the import' : 'joins the party'}${gone.length ? `; the ${gone.length === 4 ? 'four ' : ''}ready-made hero${gone.length === 1 ? '' : 'es'} ${gone.length === 1 ? 'is' : 'are'} removed` : ''}.`, true);
    },
    close,
  };
}
