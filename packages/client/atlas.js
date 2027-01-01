// The atlas (docs/specs/travel.md, "The screens"; stage W9): the picture of the navigation map with its pins, routes and the party's markers, going from place to place, and journeys.
// It draws the state it is given and sends actions (`jump`, `enter`, `leave`, `goTo`, `loadMap { node }`, `journey`, `journeyStep`, `journeyEnd`, `rest`); what it reads and says is travel.js.
// The DM's "Fight here" (Decision 7; #2177) is a card of it: `nodeAdd { node: { site: true } }`, `journeyFight` and `journeyResume`; its lists and words are fighthere.js.
//
//   const AT = initAtlas({ state, isDM, act, busy, toast, transport, mine, setting, closeMenu, toStart });
//   AT.sync()      after every update: opens itself when the table comes to a navigation map, puts itself away when it comes to a battle map
//   AT.open()      the button beside the die, and "Atlas and travel" and "Open the atlas" in DM tools;   AT.close();   AT.isOpen();   AT.fresh() at a new table
// The DM's Edit mode (Decision 13; stage W9b) is `ed` below: a tap drops a pin, a drag moves one, and the card is a form. It sends `atlasEdit`, and `worldFile` writes the atlas out.
// A pin may lead to a map the DM has and the atlas does not (#2308): it is made a place with `nodeAdd` as the pin is saved.
// One screen, one card: the map, and a card (a sheet at the bottom of a phone, a column on a wide screen) for the pin, the group or the way tapped. With nothing tapped the card says where the party is and what can be done from there.
import { apply, fightChoices } from './shared/engine.js';
import { loadPack, overlayOf, usingBeside } from './shared/content/registry.js';
import { arrivalSpots, leftFor, parkedOf, ROAD } from './shared/places.js';
import { fightMap, STOCK_MAPS } from './shared/content/maps/index.js';
import { readMapFile } from './editor.js';
import { carryPictures, cleanOwnMap, OWN_MAP_BYTES, workshopMap, WORKSHOP_KEY } from './transport.js';
import { routeMiles, routeMinutes, maxPace, fasterThan } from './shared/travelrules.js';
import { NAV_SCALES, ROUTE_MODES, TRAVEL_TERRAIN, worldFile, WORLD_LIMITS } from './shared/worldpack.js';
import { escStrict as esc } from './esc.js';
import { READY_MAP, readyPicture } from './readymap.js';
import { battleChoices, chanceText, keptAt, newRow, tableAction, tableForm, tableOf, tablesFor, checksSay } from './atlasedit.js';
import { addFoe, DRAWN_ROWS, fightAction, foeName, foesShown, foesText, groundRows, searchFoes, startsTicked, stepFoe, stopOf, takeName, takeable, takesText, terrainWords } from './fighthere.js';
import { andList, atlasOf, awayWords, halted, daysText, farText, journeysOut, linesOn, loadWorldFile, mapFor, markersOn, MODE_WORDS, PACE_NOTES, PACE_WORDS, paced, pathTo, pinFor, roadTitle, staleDays, standText, timeText, travelChecks, travellerSpot, unseenWay, goingIn, watchingText, waysOut, waysTo, wayMinutes, wayName, mapSources, newPlace, pinToPlace, placeAction, placeNameFor, rolls, STOPPED_SAYS, homeTip, goAgain } from './travel.js';

const $ = (id) => document.getElementById(id);
const PACES = ['slow', 'normal', 'fast'];
const HOURS_ASKED = /give the (hours|minutes)/i;
const initials = (name) => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
const MAX_ZOOM = 8;
const SCALE_WORDS = { world: 'A world or a continent', region: 'A region', city: 'A city', district: 'A district', site: 'A site: a ruin, a large building' };
const cap = (x) => x[0].toUpperCase() + x.slice(1);
const round = (n) => Number(n.toPrecision(3));
// A distance as a person says it (#2181): one the DM typed to a tenth stays; 19.1644 is 19, 1.9164 is 1.9. The number kept is not changed.
const about = (n) => (Number.isInteger(n * 10) ? n : n >= 10 ? Math.round(n) : Number(n.toPrecision(2)));

// A picture the DM picked, as a file the table takes, with its size in pixels: one too big, or of a kind the table does not keep, is drawn again as a JPEG.
async function fitPicture(file, limit) {
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('That file is not a picture this browser can read.'); });
  if (file.size <= limit && ['image/png', 'image/jpeg', 'image/webp'].includes(file.type) && Math.max(bmp.width, bmp.height) <= 8192) return { file, size: [bmp.width, bmp.height] };
  const top = Math.min(1, 4096 / Math.max(bmp.width, bmp.height));
  for (let k = top; k > top * 0.1; k *= 0.75) {
    const cv = document.createElement('canvas'), g = cv.getContext('2d');
    cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise((done) => cv.toBlob(done, 'image/jpeg', 0.86));
    if (blob && blob.size <= limit * 0.95) return { file: new File([blob], `${file.name.replace(/\.[^.]*$/, '')}.jpg`, { type: 'image/jpeg' }), size: [cv.width, cv.height] };
  }
  throw new Error('That picture is too big to keep, even shrunk.');
}

// What an export's packs are lent as: a characters' pack with its guest mark, for it may share its id with one of the table's own.
export const savedLends = (packs = []) => overlayOf(packs.map((p) => (p.guest ? loadPack(p.data, { guest: true }).pack ?? p.data : p.data)));
// The world file from a table's export. Its encounter tables may name the table's own monsters; the page keeps the table's packs installed, so they are lent beside those (`using` refuses a second set).
export const writeWorld = (t, files) => usingBeside(savedLends(t.packs), () => worldFile(t.state, t.world, files));
export function initAtlas({ state, isDM, act, busy = () => false, toast, transport, mine, setting, closeMenu = () => {}, toStart = () => {}, drawing = null }) {
  const S = () => state(), T = () => transport();
  let shown = false, at = null, view = null;                 // the screen is up; the atlas as last read; the navigation map looked at
  let sel = null;                                            // what the card is about: { kind: 'pin' | 'way' | 'places', ... } or null
  let lastPlace, lastMap = null, lastSeen = null;                            // the place in play at the last update; where the party was last seen on the atlas ({ node, pin })
  let who = null;                                            // the DM's choice of who goes (a Set of ids), or null for everyone it applies to
  let pace = null, against = false, hours = '', minutes = '';      // the DM's choices for the way on the card
  let pan = { x: 0, y: 0, k: 1 }, fitted = '', size = [1000, 750];      // the picture's place on the stage
  let ending = null;                                         // 'now' or 'time': an arrival the DM chose at a place gone stale, waiting for their answer
  let keep = false;                                          // the DM's tick: the place made for a fight stays when they leave it
  let roller = null, asked = null, rolled = [];              // checks on the way: who rolls (an id), the check just sent, and what came of those of this journey
  let journeyOn = false;
  let trial = { s: null, m: new Map() };
  let ed = null;                                             // the DM's Edit mode: { tool: 'pins' | 'route' | 'scale' | 'map' | 'add', form, was, wrong, note, ... } or null
  let ahead = null, grab = null;                             // a map just added, looked at when it comes; the pin under the finger in Edit mode: { id, off, at }

  const box = document.createElement('section');
  box.id = 'atlas'; box.hidden = true; box.setAttribute('aria-label', 'Atlas');
  box.innerHTML = `
    <header class="at-head"><nav id="at-crumbs" aria-label="Where this map is"></nav><button type="button" id="at-edit" hidden>Edit</button><button type="button" id="at-places" aria-expanded="false">Places</button><button type="button" id="at-close">Close</button></header>
    <div class="at-main">
      <div id="at-stage" class="at-stage"><img id="at-pic" alt="" draggable="false" hidden><svg id="at-lines" aria-hidden="true"></svg><div id="at-pins"></div>
        <p id="at-blank" class="note" hidden></p>
        <div class="at-zoom" role="group" aria-label="Zoom"><button type="button" data-zoom="in" aria-label="Closer">+</button><button type="button" data-zoom="out" aria-label="Farther">&minus;</button><button type="button" data-zoom="fit" aria-label="Show the whole map">All</button></div></div>
      <div id="at-card" class="at-card" aria-live="polite"></div>
    </div>`;
  document.body.append(box);
  const stage = $('at-stage'), pic = $('at-pic'), card = $('at-card');
  const chip = document.createElement('button');
  chip.type = 'button'; chip.id = 'btn-atlas'; chip.hidden = true; chip.textContent = 'Atlas';
  $('chips').prepend(chip);

  // The road scene's header (scenes.js draws the scene): the way, how far, and the atlas one tap away.
  const band = document.createElement('p');
  band.id = 'watch-band'; band.hidden = true; band.setAttribute('role', 'status'); document.body.append(band);
  const strip = document.createElement('div');
  strip.id = 'sc-journey'; strip.hidden = true;
  $('scene').querySelector('.sc-head').after(strip);
  strip.addEventListener('click', (ev) => { if (ev.target.closest('button')) open(); });
  // scenes.js writes the title as the scene holds it, at every refresh of its own: it is mended after each.
  const heading = $('sc-title');
  new MutationObserver(() => { const t = roadTitle(heading.textContent, at); if (t) heading.textContent = t; }).observe(heading, { childList: true });
  function drawStrip() {
    // A player is told that the road has stopped, with or without a way they know (and with no atlas at all).
    const j = at?.journey ?? null, waits = !isDM() && !!S()?.roadStopped;
    strip.hidden = !at && !waits; if (strip.hidden) return;
    const f = j ? Math.round((j.total ? j.done / j.total : 0) * 100) : 0;
    const says = j ? [farText(j.done, j.total), j.pace ? `${PACE_WORDS[j.pace]} pace` : '', j.stopped && !waits ? 'stopped' : ''].filter(Boolean).join(' \u00b7 ') : at ? hereNode()?.name ?? 'On the road' : 'On the road';
    const stop = j && isDM() ? stopOf(S()) : null, found = stop ? { fight: 'foes ahead', scene: 'someone on the way', check: 'roll a check' }[stop.kind] : null;
    const html = `<div><span>${esc(found ? says.replace(/stopped$/, `stopped: ${found}`) : says)}</span>${j ? `<div class="at-bar" aria-hidden="true"><i style="width:${f}%"></i></div>` : ''}${waits ? `<b role="status">${esc(STOPPED_SAYS)}</b>` : ''}</div>${at ? `<button type="button">${found ? 'See it' : j && isDM() ? 'Travel on' : 'Atlas'}</button>` : ''}`;
    if (strip.innerHTML !== html) strip.innerHTML = html;
  }

  // ---------- small helpers ----------
  const creature = (id) => S().entities?.[id] ?? S().away?.[id]?.record ?? Object.values(S().parked ?? {}).find((r) => r.entities?.[id])?.entities[id] ?? null;
  const nameOf = (id) => creature(id)?.name ?? 'Someone';
  const names = (ids) => andList(ids.map(nameOf));
  const nodeName = (id) => at.nodes[id]?.name ?? 'a place';
  const hereNode = () => (at.here ? at.nodes[at.here] : null);
  const fight = () => !!S().encounter;
  const present = () => Object.values(S().entities).filter((e) => e.side === 'party' && !e.dead).map((e) => e.id);
  const pinAt = (id) => at.groups.find((g) => g.node === at.here && g.ids.includes(id))?.pin ?? null;
  const goers = (ids) => (who ? ids.filter((id) => who.has(id)) : ids);
  // A player moves their own characters on a navigation map, unless the table's rule leaves it to the DM.
  const mayMove = () => isDM() || (S().settings?.atlasMoves !== 'dm' && hereNode()?.kind === 'nav' && !at.journey && present().some((id) => mine(S().entities[id])));
  // The table follows whoever goes in or out, so a player may do that only when nobody of the party is left behind (the engine refuses it otherwise).
  const alone = () => isDM() || present().every((id) => mine(S().entities[id]));
  const send = (a) => { if (busy() || T()?.readOnly) return false; return !!act(a); };
  // What the engine would say to an action, on a copy: { ok, error, state, events }. Only for a state that holds the world.
  function tryOut(a) {
    if (trial.s !== S()) trial = { s: S(), m: new Map() };
    const key = JSON.stringify(a);
    if (!trial.m.has(key)) {
      let r;
      try { const copy = structuredClone({ ...S(), timeline: [] }); r = { ...apply(copy, a, { role: T().you.role, userId: T().you.userId }), state: copy }; } catch { r = { ok: true, events: [] }; }
      trial.m.set(key, r);
    }
    return trial.m.get(key);
  }
  const btn = (act1, label, { main = false, note = '', off = false, data = {} } = {}) =>
    `<button type="button" data-at="${act1}"${Object.entries(data).map(([k, v]) => ` data-${k}="${esc(String(v))}"`).join('')} class="${main ? 'at-main-btn' : ''}"${off ? ' disabled' : ''}><span>${esc(label)}</span>${note ? `<small>${esc(note)}</small>` : ''}</button>`;
  // What cannot be taken back lightly is asked in the button itself: a second tap within 6 seconds does it.
  function sure(b, words, go) {
    if (b.classList.contains('sure')) { b.classList.remove('sure'); return go(); }
    const was = b.innerHTML; b.classList.add('sure'); b.innerHTML = `<span>${esc(words)}</span>`;
    setTimeout(() => { if (b.isConnected && b.classList.contains('sure')) { b.classList.remove('sure'); b.innerHTML = was; } }, 6000);
  }
  // Who goes: a chip for each, all on; a tap leaves one behind. Only the DM may split the party.
  const whoRow = (ids, label = 'Who goes') => (isDM() && ids.length > 1 ? `<div class="at-who" role="group" aria-label="${label}">${ids.map((id) => `<button type="button" data-at="who" data-id="${esc(id)}" aria-pressed="${!who || who.has(id)}">${esc(nameOf(id))}</button>`).join('')}</div>` : '');

  // ---------- a stale place ----------
  // The engine asks what became of a place left for long; the DM's two answers stand where the button to go there would.
  const stale = (node) => { const r = isDM() ? parkedOf(S(), node) : null; return r && r.stale !== null && r.stale !== undefined ? r : null; };
  // A place made at the table, or gone from the world file, has nothing prepared to go back to.
  const resettable = (node) => !S().world?.nodes?.[node]?.added && !at.nodes[node]?.gone;
  function goButtons(what, node, label, { main = true, note = '', off = false, pin = null } = {}) {
    const to = { node, ...(pin ? { spot: pin } : {}) };      // not `data-pin`: that names a pin on the picture
    const r = stale(node);
    if (!r) return btn(what, label, { main, note, off, data: to });
    return `<p class="note at-stale">${esc(nodeName(node))} was left ${Math.floor(leftFor(S(), r) / 1440)} days ago. Is it as they left it?</p>${btn(what, `${label}: as they left it`, { main, off, data: { ...to, stale: 'keep' } })}${resettable(node) ? btn(what, `${label}: put back as prepared`, { off, data: { ...to, stale: 'reset' } }) : ''}`;
  }

  // ---------- the card ----------
  // Where the players do not know the end of a way, the DM is told before and on the way, and may show them its pin (#2187; nothing is sent by itself, Decision 12).
  function unseenRow(route, dir, end) {
    const u = unseenWay(at, route, dir, end);
    return u ? `<p class="note at-unseen">Your players don't know ${esc(u.name)} yet: they will only see that they travel.</p>${u.pin ? `<div class="at-acts">${btn('show', `Show them ${u.name}`, { data: { node: end.node, spot: u.pin } })}</div>` : ''}` : '';
  }
  function journeyCard() {
    const j = at.journey, r = at.routes.find((x) => x.id === j.route), spot = travellerSpot(at, view, lastSeen), dm = isDM();
    const to = j.to ? wayName(at, r, j.dir, j.to) : spot?.sure ? spot.to.name : null, f = Math.round((j.total ? j.done / j.total : 0) * 100), left = Math.max(0, j.total - j.done);
    const head = `<h3>${to ? `On the way to ${esc(to)}` : 'On the way'}</h3>
      <div class="at-bar" role="progressbar" aria-label="How far they are" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${f}"><i style="width:${f}%"></i></div>
      <p class="at-facts">${esc([r?.name, farText(j.done, j.total), j.pace ? `${PACE_WORDS[j.pace]} pace` : MODE_WORDS[r?.mode]].filter(Boolean).join(' · '))}</p>${dm && r && j.to ? unseenRow(r, j.dir, j.to) : ''}`;
    if (!dm) return `${head}<p class="${j.stopped ? 'at-says' : 'note'}">${j.stopped ? STOPPED_SAYS : 'The DM leads the journey.'}</p>`;
    if (fight()) return `${head}<p class="note">The journey waits while there is a fight.</p>`;
    const stop = stopOf(S());
    if (stop?.kind === 'wayside' || stop?.kind === 'fought') return backCard(head, stop);
    const tired = j.today >= j.limit && j.limit < 1440, day = Math.max(0, j.limit - j.today), arrives = left <= day;
    // An arrival at a place left for long is the DM's to answer for, whichever way they arrive; the engine says so on a copy, also when it goes stale on the way there.
    const ask = (what, label, action) => {
      const days = j.to ? staleDays(tryOut(action)) : null; if (days === null) return null;
      return `<p class="note at-stale">${esc(nodeName(j.to.node))} will have been left for ${days} days. Is it as they left it?</p>${btn(what, `${label}: as they left it`, { main: true, data: { stale: 'keep' } })}${resettable(j.to.node) ? btn(what, `${label}: put back as prepared`, { data: { stale: 'reset' } }) : ''}`;
    };
    if (ending) { const q = ask(ending, 'Arrive', { type: 'journeyEnd', arrive: ending }); if (q) return `${head}<div class="at-acts">${q}${btn('unend', 'Back')}</div>`; ending = null; }
    const onward = stop ? (arrives ? 'Skip it and arrive' : 'Skip it: travel on') : arrives ? 'Travel on and arrive' : 'Travel to the end of the day';
    const step = (!tired && arrives && ask('step', 'Arrive', { type: 'journeyStep' }))
      || btn('step', stop?.kind === 'check' ? (arrives ? 'Nothing: travel on and arrive' : 'Nothing: travel on') : onward, { main: stop?.kind !== 'fight', note: timeText(arrives ? left : day) });
    const says = [tired ? `They have travelled ${timeText(j.today)} since their last Long Rest.` : '', j.stopped === 'dm' ? 'They have stopped on the way. To take them somewhere else, tap a pin or Places.' : ''].filter(Boolean).join(' ');
    const pay = tired ? `Con save DC ${10 + Math.floor((j.today - 480) / 60) + 1} or Exhaustion` : '';
    const mounted = r?.mode === 'mount' && !tired;
    // Asked of the engine before the tap: why the mounts cannot gallop, in its own words.
    const g = mounted ? tryOut({ type: 'journeyStep', gallop: true }) : null, noGallop = g && !g.ok && /gallop/i.test(g.error) ? g.error : null;
    const rest = tired ? btn('camp', 'Make camp', { main: !stop, note: 'a Long Rest' }) + btn('push', stop ? 'Skip it: push on an hour' : 'Push on an hour', { note: j.today >= 480 ? pay : '' }) : null;
    const travel = rest ?? step + (!stop && left > 60 && day > 60 ? btn('hour', 'Travel one hour') : '');
    const acts = !stop ? travel : stop.kind === 'fight' ? btn('fight', 'Fight here', { main: true, note: 'choose the ground' }) + travel : travel + btn('fight', 'Fight here', { note: stop.kind === 'check' ? 'name the foes' : 'choose the ground' });
    return `${head}${stop ? stopText(stop) : ''}${says ? `<p class="at-says">${esc(says)}</p>` : ''}<div class="at-acts">
      ${acts}
      </div>${checksBox(r?.raw.terrain)}${j.pace ? `<div class="at-pace" role="group" aria-label="Pace">${PACES.map((p) => { const t = p === j.pace ? null : tryOut({ type: 'journeyStep', hours: 0.02, pace: p, ...(tired ? { push: true } : {}) }), no = t && !t.ok && /pace at most/.test(t.error); return `<button type="button" data-at="pace" data-pace="${p}" aria-pressed="${p === (pace ?? j.pace)}"${no ? ` disabled title="${esc(t.error)}"` : ''}>${PACE_WORDS[p]}</button>`; }).join('')}</div>${pace && pace !== j.pace ? '<p class="note">From the next stretch on.</p>' : ''}` : ''}
      ${!stop || !tired || mounted ? `<details class="at-more"><summary>More</summary><div class="at-acts">${!stop ? btn('fight', 'Fight here', { note: 'a fight on the way' }) : ''}${!tired ? btn('camp', 'Make camp', { note: 'a Long Rest' }) : ''}${mounted ? btn('gallop', 'Gallop for an hour', { note: noGallop ?? 'twice the distance, once a rest', off: !!noGallop }) : ''}</div></details>` : ''}<details class="at-more at-end"><summary>End the journey</summary><div class="at-acts">${btn('now', 'Arrive now', { note: 'no more time passes' })}${btn('time', 'Skip to the arrival', { note: `${timeText(left)} pass, no camps` })}${j.stopped === 'dm' ? '' : btn('halt', 'Stop on the way', { note: 'then take them to any place' })}</div></details>`;
  }
  // ---------- checks by the terrain's DC (Decision 6). The DM's alone ----------
  // One traveller at a time, the game's own `check` with a private DC, as "Ask for a roll" sends it.
  const rollers = () => (at.journey?.ids ?? []).filter((id) => { const e = S().entities[id]; return e && !e.dead && e.hp > 0; });
  function checksBox(terrain) {
    const list = travelChecks(terrain), ids = rollers();
    if (!list.length || !ids.length) return '';
    const one = ids.includes(roller) ? roller : ids[0];
    return `<details class="at-checks"><summary>Checks: ${esc(terrainWords(terrain))}</summary>
      <div class="at-who" role="group" aria-label="Who rolls">${ids.map((id) => `<button type="button" data-at="roller" data-id="${esc(id)}" aria-pressed="${id === one}">${esc(nameOf(id))}</button>`).join('')}</div>
      <div class="at-acts">${list.map((c) => btn('check', c.label, { note: `${cap(c.skill)}, DC ${c.dc}`, data: { key: c.key } })).join('')}</div>
      ${rolled.length ? `<ul class="at-rolled" aria-label="Rolled">${rolled.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}<p class="note">What comes of it is yours to say. Only you see the DC.</p></details>`;
  }
  // The answer to the check just sent, from the events of the table.
  function heard(events) {
    const hit = asked && (events ?? []).find((ev) => ev.type === 'check' && ev.id === asked.id && ev.skill === asked.skill && ev.dc === asked.dc);
    if (!hit) return;
    rolled = [`${nameOf(hit.id)}, ${asked.label.toLowerCase()}: ${hit.total} against ${hit.dc}, ${hit.success ? 'success' : 'failure'}.`, ...rolled].slice(0, 4);
    asked = null;
  }

  // ---------- Fight here (Decision 7; #2177; fighthere.js). The DM's alone ----------
  // What a check on the way found, at the head of the journey card. With `roll: 'dm'` the rows of the table with foes are the DM's to pick from.
  function stopText(stop) {
    if (stop.kind === 'check') {
      const t = stop.table;
      return `<p class="at-says">Time for an encounter check. Your call.</p>${t ? `<p class="at-facts">${esc(`Roll ${t.die} on "${t.name}", or just decide.`)}</p>` : ''}${stop.rows.length ? `<div class="at-acts">${stop.rows.map((r) => btn('fight', `${r.roll}: ${r.text}`, { note: foesText(r.foes), data: { row: r.row } })).join('')}</div>` : ''}`;
    }
    return `<p class="at-says">${esc(stop.text ?? (stop.kind === 'fight' ? 'An encounter.' : 'Someone is met on the way.'))}</p>${stop.foes.length ? `<p class="at-facts">Foes: ${esc(foesText(stop.foes))}</p>` : ''}${stop.kind === 'scene' ? '<p class="note">Play it in the road\'s scene, then travel on.</p>' : ''}`;
  }
  const keepTick = () => `<label class="check at-keep"><input type="checkbox" data-in="keep"${keep ? ' checked' : ''}> Keep this place for later</label>`;
  // After a fight on the way: back to the road. Off the road, the place of the fight is thrown away unless it is ticked to stay.
  function backCard(head, stop) {
    const off = stop.kind === 'wayside', aged = off && S().journey.from !== ROAD && staleDays(tryOut({ type: 'journeyResume' })) !== null;
    return `${head}<p class="at-says">${off ? 'They are off the road.' : 'The fight was aboard.'}</p>${off ? keepTick() : ''}<div class="at-acts">${btn('resume', 'Travel on', { main: true, note: off ? 'back to the road' : 'the journey goes on', data: aged ? { stale: 'keep' } : {} })}</div>`;
  }
  // Who fights, on a map of the atlas: the group at one pin. A split party starts with the group at `pin`, or the first.
  function openFight({ pin = null, row = null } = {}) {
    pick({ kind: 'fight', foes: null, row, q: '', how: 'start', close: true, wrong: '', ticks: new Map() });
    if (at.journey) return;
    const ids = present(), p = pin ?? pinAt(ids[0]);
    if (ids.some((id) => pinAt(id) !== p)) { who = new Set(ids.filter((id) => pinAt(id) === p)); draw(); }
  }
  const fighters = () => (at.journey ? null : goers(present()));
  // "Call for initiative" where there is no battle map (#2405): the chooser, at once. False where there is none to show: the tap on the map and its refusal are as before.
  function callFight() {
    if (!at || !isDM() || fight() || !S().map?.holding || !fightChoices(S())) return false;
    open(); openFight();
    return true;
  }
  // Those there already, and which of them are ticked: as the DM set it, else as `startsTicked` says.
  const ticked = (choices, g) => sel.ticks.get(g[0].id) ?? startsTicked(S(), choices, g);
  const taken = (choices) => takeable(S(), choices, fighters()).filter((g) => ticked(choices, g));
  function takeBox(choices) {
    const all = takeable(S(), choices, fighters()); if (!all.length) return '';
    return `<div class="at-take" role="group" aria-label="Takes along"><p class="at-facts">${esc(takesText(taken(choices)))}</p>${all.map((g) => `<label class="check at-keep"><input type="checkbox" data-in="take" data-id="${esc(g[0].id)}"${ticked(choices, g) ? ' checked' : ''}> ${esc(takeName(g))}${g.some((e) => e.hidden) ? ` (${g.every((e) => e.hidden) ? 'hidden' : 'one of them hidden'})` : ''}</label>`).join('')}</div>`;
  }
  const foundList = () => searchFoes(sel.q).map((m) => btn('foe-add', `Add ${m.name}`, { data: { monster: m.id } })).join('') || (sel.q.trim() ? '<p class="note">No monster by that name.</p>' : '');
  function foeBox(foes, along = 0) {
    const rows = foes.map((f, i) => `<li><span>${esc(foeName(f.monster))} \u00d7 ${esc(String(f.count ?? 1))}</span><button type="button" data-at="foe-less" data-i="${i}" aria-label="One ${esc(foeName(f.monster))} fewer">&minus;</button>${typeof f.count === 'string' ? '' : `<button type="button" data-at="foe-more" data-i="${i}" aria-label="One more ${esc(foeName(f.monster))}">+</button>`}</li>`).join('');
    const how = [['start', 'Start the fight'], ['talk', 'Let them talk'], ...(foes.length ? [['hidden', 'Keep them hidden']] : [])];
    return `<details class="at-foes"${sel.open ? ' open' : ''}><summary>${esc(foes.length ? `Foes: ${foesText(foes)}` : 'Name the foes (or add them later)')}</summary>
      ${rows ? `<ul class="at-foe-list">${rows}</ul>` : ''}<input type="search" class="at-search" data-in="foe" value="${esc(sel.q)}" placeholder="Monster name" aria-label="Find a monster" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"><div id="at-found" class="at-acts">${foundList()}</div></details>
      ${foes.length || along ? `<div class="at-pace" role="group" aria-label="When they get there">${how.map(([v, t]) => `<button type="button" data-at="how" data-how="${v}" aria-pressed="${sel.how === v}">${t}</button>`).join('')}</div><div class="at-pace" role="group" aria-label="How far off they are">${[[true, 'Close, 30 feet'], [false, at.journey ? 'As far as rolled' : 'Across the map']].map(([v, t]) => `<button type="button" data-at="close" data-close="${v}" aria-pressed="${sel.close === v}">${t}</button>`).join('')}</div>` : ''}`;
  }
  function fightCard(choices) {
    const j = at.journey, go = fighters(), foes = foesShown(S(), sel);
    const split = !!go && new Set(go.map(pinAt)).size > 1, off = !!go && (split || !go.length);
    const along = taken(choices).length, any = foes.length || along;
    const where = j ? 'On the way' : at.nodes[at.here].pins.find((p) => p.id === choices.pin)?.name ?? nodeName(at.here);
    const row = (r, main = false) => {
      const note = [r.mark, r.entry.kind === 'place' && any ? 'they stay there afterwards' : ''].filter(Boolean).join(', ');
      const one = (label, more = {}) => btn('ground', label, { main, note, off, data: { key: r.key, ...more } });
      const st = r.entry.kind === 'place' ? stale(r.entry.node) : null;
      return !st ? one(r.name) : `<p class="note at-stale">${esc(r.name)} was left ${Math.floor(leftFor(S(), st) / 1440)} days ago. Is it as they left it?</p>${one(`${r.name}: as they left it`, { stale: 'keep' })}${resettable(r.entry.node) ? one(`${r.name}: put back as prepared`, { stale: 'reset' }) : ''}`;
    };
    const g = groundRows(choices), block = (title, list, main) => (list.length ? `<h4>${esc(title)}</h4><div class="at-acts at-ground">${list.map((r) => row(r, main)).join('')}</div>` : '');
    const none = !g.fitting.length && choices.terrain;
    return `<h3>Fight here</h3><p class="at-facts">${esc([where, choices.terrain ? terrainWords(choices.terrain) : ''].filter(Boolean).join(' \u00b7 '))}</p>
      ${go ? whoRow(present()) : ''}${split ? '<p class="note">They stand at different pins: choose one group.</p>' : ''}${sel.wrong ? `<p class="at-wrong" role="alert">${esc(sel.wrong)}</p>` : ''}
      ${takeBox(choices)}${foeBox(foes, along)}<p class="note">${any ? 'Tap a map to go there.' : 'Tap a map to go there. Add foes on it, then start the fight.'}</p>
      ${block('Maps for this spot', g.bound, true)}${block(`Ready maps for ${terrainWords(choices.terrain)}`, g.fitting, false)}${none ? `<p class="note">No ready map is made for ${esc(terrainWords(choices.terrain))}. Any will do.</p>` : ''}${block(g.bound.length || g.fitting.length ? 'Other ready maps' : 'Ready maps', g.others, false)}
      ${drawing ? `<h4>Draw one now</h4>${foes.length ? '<p class="note">The fight waits while you paint it.</p>' : ''}<div class="at-acts at-ground">${DRAWN_ROWS.map((r) => btn('ground', r.name, { off, data: { key: r.key } })).join('')}</div>` : ''}
      <div class="at-acts">${btn('back', 'Back')}</div>`;
  }
  const paceNow = (way) => pace ?? (tryOut(startOf(way, 'normal')).ok || !/pace at most/.test(tryOut(startOf(way, 'normal')).error ?? '') ? 'normal' : 'slow');
  const leaving = (way) => { const ids = present(); if (!way.start.pin) return ids; const there = ids.filter((id) => [way.start.pin, null].includes(pinAt(id))); return there.length ? there : ids; };
  function startOf(way, p) {
    const ids = leaving(way), go = goers(ids), h = Number(hours);
    return { type: 'journey', route: way.route.id, dir: way.dir, who: go, ...(paced(way) && p ? { pace: p } : {}), ...(h > 0 ? { hours: h } : {}), ...(against && way.route.raw.aboard ? { wind: 'against' } : {}) };
  }
  function wayCard(way) {
    const r = way.route, ids = leaving(way), p = paced(way) ? paceNow(way) : null, asks = tryOut(startOf(way, p));
    const total = Number(hours) > 0 ? Number(hours) * 60 : asks.ok ? asks.state?.journey?.total ?? wayMinutes(at, way, { pace: p ?? 'normal', against }) : wayMinutes(at, way, { pace: p ?? 'normal', against });
    const need = !asks.ok && HOURS_ASKED.test(asks.error), slow = r.raw.hours || r.raw.minutes;
    const facts = [r.miles && `${about(r.miles)} miles`, MODE_WORDS[r.mode], r.raw.aboard && `aboard ${nodeName(r.raw.aboard)}`].filter(Boolean).join(', ');
    return `<h3>${r.name ? `${esc(r.name)}, to ${esc(way.name)}` : `Journey to ${esc(way.name)}`}</h3><p class="at-facts">${esc(facts)}</p>
      ${p ? `<div class="at-pace" role="group" aria-label="Pace">${PACES.map((x) => { const t = tryOut(startOf(way, x)), no = !t.ok && /pace at most/.test(t.error); const m = no ? null : t.state?.journey?.total ?? null; return `<button type="button" data-at="pace" data-pace="${x}" aria-pressed="${x === p}"${no ? ` disabled title="${esc(t.error)}"` : ''}><span>${PACE_WORDS[x]}</span>${m && !slow ? `<small>${esc(timeText(m))}</small>` : no ? '<small>too fast here</small>' : ''}</button>`; }).join('')}</div><p class="note">${esc(PACE_NOTES[p])}</p>` : ''}
      ${r.raw.aboard ? `<label class="check"><input type="checkbox" data-in="against"${against ? ' checked' : ''}> Against a strong wind (half speed)</label>` : ''}
      ${need || hours ? `<label class="at-num">How many hours does it take? <input type="number" inputmode="decimal" min="0.1" max="10000" step="any" data-in="hours" value="${esc(hours)}"></label>` : ''}
      ${whoRow(ids)}${unseenRow(r, way.dir, way.end)}
      <div class="at-acts">${btn('setout', 'Set out', { main: true, off: need || !goers(ids).length, note: total ? [timeText(total), p && daysText(total)].filter(Boolean).join(', ') : '' })}${btn('back', 'Back')}</div>`;
  }
  function pinCard(pin) {
    const here = hereNode(), dm = isDM(), on = at.here === view, party = present(), there = party.filter((id) => pinAt(id) === pin.id && on), away = on ? party.filter((id) => pinAt(id) !== pin.id) : party;
    const group = markersOn(at, view).find((m) => m.pin?.id === pin.id), kid = pin.to ? at.nodes[pin.to] : null, out = [];
    if (group) out.push(`<p class="at-facts">${esc(names(group.ids))} ${group.ids.length === 1 ? 'is' : 'are'} here.</p>`);
    if (dm && !pin.known) out.push('<p class="note">Only you see this pin: the party has not been here.</p>');
    const done = (more = '') => `<h3>${esc(pin.name)}</h3>${out.join('')}<div class="at-acts">${more}${kid?.kind === 'nav' ? btn('look', `Look at the map of ${kid.name}`, { data: { node: kid.id } }) : ''}${btn('back', 'Back')}</div>`;
    const stopped = halted(at, dm);
    if (at.journey && !stopped) return done();
    if (fight()) { out.push('<p class="note">Nobody can go anywhere in the middle of a fight.</p>'); return done(); }
    if (!mayMove()) { if (!on && !dm) out.push('<p class="note">The DM leads the way from here.</p>'); else if (S().settings?.atlasMoves === 'dm') out.push('<p class="note">The DM moves the party on this map.</p>'); return done(); }
    // Someone of the party kept below this pin while the table is elsewhere: the DM may take the table to them.
    const kept = dm && group && !stopped ? group.nodes.find((x) => x !== at.here && parkedOf(S(), x)) : null;
    let acts = kept ? goButtons('goto', kept, `Go to them at ${nodeName(kept)}`) : '';
    if (on) {
      const ids = dm ? away : away.filter((id) => mine(S().entities[id]));
      // Two ways in one card, each with its own chips just above its button: those elsewhere "Go there", those at the pin "Go in" (#2187).
      let over = '', into = '';
      if (ids.length) {
        const from = [...new Set(ids.map(pinAt))], go = dm ? goers(ids) : ids, split = from.length > 1 && new Set(go.map(pinAt)).size > 1;
        const a = { type: 'jump', pin: pin.id, ...(dm ? { who: go } : {}), ...(dm && minutes !== '' ? { minutes: Number(minutes) } : {}) }, r = dm && go.length && !split ? tryOut(a) : null;
        const need = r && !r.ok && HOURS_ASKED.test(r.error), took = r?.ok ? r.events?.find((e) => e.type === 'jumped')?.minutes : null, known = dm ? null : playerTime(pin, ids).words;
        over = whoRow(ids)
          + (split ? '<p class="note">They stand at different pins: choose one group at a time.</p>' : '')
          + (need || minutes !== '' ? `<label class="at-num">How many minutes does it take? <input type="number" inputmode="numeric" min="0" step="1" data-in="minutes" value="${esc(minutes)}"></label>` : '')
          + btn('jump', 'Go there', { main: !there.length && !acts, off: split || need || !go.length, note: (took !== null && took !== undefined ? (took ? timeText(took) : 'no time passes') : known ?? '') + (dm && waysTo(at, view, pin).some((w) => rolls(w.route)) ? ', no encounter checks' : '') });
      } else if (!there.length) out.push('<p class="note">Your character is not on this map.</p>');
      if (kid && (dm || (there.length && alone()))) into = (there.length ? whoRow(there, 'Who goes in') : '') + goButtons('enter', kid.id, 'Go in', { main: !!there.length || !ids.length, off: dm && !!there.length && !goers(there).length });
      else if (kid && there.some((id) => mine(S().entities[id]))) out.push('<p class="note">Going in takes the whole party along: the DM leads that.</p>');
      acts += there.length ? into + over : over + into;
    } else if (dm) {
      if (!stopped && at.here && here?.parent === view && !pathTo(at, at.here).some((n) => n.id === pin.to)) { if (site()) out.push(keepTick()); acts += btn('leave', `Go out to ${nodeName(view)} first`, { note: 'then choose where to go' }); }
      if (kid && !group?.nodes.includes(at.here) && !kept) acts += cutButton(kid.id);
      // Halted, or not on the atlas yet: a pin that leads to no place is reached through its map (the engine takes travellers to a place, not to a pin).
      if (!kid && (stopped ? view !== at.here : !at.here && !at.journey)) acts += cutButton(view, `Take the party to ${pin.name}`, pin.id);      // to the pin tapped, not to the map at large (#2361)
    }
    if (dm && on && there.length && !at.journey && here?.kind === 'nav') acts += btn('fight', 'Fight here', { note: 'choose the ground', data: { pin: pin.id } });
    if (dm) acts = waysTo(at, view, pin).map((w) => btn('way', `Journey: ${w.route.name ?? w.name}`, { main: !on, note: [w.route.miles && `${about(w.route.miles)} miles`, MODE_WORDS[w.route.mode]].filter(Boolean).join(', '), data: { route: w.route.id, dir: w.dir } })).join('') + acts;
    return done(acts);
  }
  // The table is at a place made for a fight (the DM's alone to know and to keep).
  const site = () => isDM() && !!S().world?.nodes?.[at.here]?.site;
  // Straight to a place, with no time passing. From a map that is no place of the atlas, that map is lost: said, and asked twice.
  const loose = () => !at.here && !at.journey && S().map && !S().map.holding;
  const cutButton = (node, label = 'Take the party there', pin = null) => goButtons('cut', node, label, { main: loose(), note: loose() ? `the map ${S().map.name} is left behind for good` : 'no time passes', pin });
  // What a player may know of how long it takes: a route they were shown. `words` stand under "Go there", `pass` in its second tap. A way given in miles alone takes Normal pace's time
  // or longer on foot, mounted or by wagon (its terrain is not sent to them); by any other mode the miles do not say.
  function playerTime(pin, ids) {
    const from = pinAt(ids[0]), r = at.routes.find((x) => x.ends.to?.[0]?.node === view && [x.ends.to[0].pin, x.ends.to[1]?.pin].includes(from) && [x.ends.to[0].pin, x.ends.to[1]?.pin].includes(pin.id));
    if (!r) return {};
    const given = r.raw.minutes || r.raw.hours * 60;
    if (given) return { words: timeText(given), pass: timeText(given) };
    if (!r.miles) return {};
    const least = routeMinutes(r.raw, null, null, null);
    return { words: `${about(r.miles)} miles`, pass: least ? `at least ${timeText(least)}` : null };
  }
  function homeCard() {
    const here = hereNode(), dm = isDM(), party = present();
    if (!here) {
      if (!dm) { const w = awayWords(S().scene, S().roadStopped); return `<h3>${esc(w.head)}</h3><p class="note">${esc(w.text)}</p>`; }
      const m = S().map;
      return `<h3>${esc(at.name)}</h3><p class="at-facts">The map on the table${m?.name && !m.holding ? `, ${esc(m.name)},` : ''} is not a place of this atlas yet. Tap a pin to take the party there${loose() ? ', or keep this map as a place first' : ''}.</p>
        <div class="at-acts">${loose() ? btn('keep', 'Keep this map as a place', { note: `under ${nodeName(view)}` }) : ''}${view ? cutButton(view, `Go to ${nodeName(view)}`) : ''}</div>`;
    }
    const ways = dm && !fight() ? journeysOut(at) : [], up = here.parent && at.nodes[here.parent] && mayMove() && alone() && !fight() ? here.parent : null;
    const tip = homeTip(here, party.map(pinAt), { onIt: view === at.here, mayMove: mayMove(), dm });
    const fightHere = dm && !fight() && ['nav', 'scene'].includes(here.kind) && party.length ? btn('fight', 'Fight here', { note: 'choose the ground' }) : '';
    return `<h3>${esc(here.name)}</h3><p class="at-facts">${party.length ? `${esc(standText(party, pinAt, here.pins, nameOf))}.` : 'Nobody of the party is here.'}${tip ? ` ${tip}` : ''}</p>
      ${up && site() ? `<p class="note">Made for this fight: it is thrown away when they go out, unless you keep it.</p>${keepTick()}` : ''}<div class="at-acts">${fightHere}${ways.map((w) => btn('way', `Journey to ${w.name}`, { note: [w.route.name, w.route.miles && `${about(w.route.miles)} miles`].filter(Boolean).join(', '), data: { route: w.route.id, dir: w.dir } })).join('')}${up ? goButtons('leave', up, `Go out to ${nodeName(up)}`, { main: false }) : ''}</div>`;
  }
  function placesCard() {
    const dm = isDM(), row = (n, depth) => {
      const g = at.groups.filter((x) => x.node === n.id).flatMap((x) => x.ids), kept = dm ? parkedOf(S(), n.id) : null, st = stale(n.id);
      const says = [n.id === at.here ? 'on the table now' : '', g.length ? names(g) : '', st ? `left ${Math.floor(leftFor(S(), st) / 1440)} days ago` : kept && !g.length ? 'kept as they left it' : '', dm && !n.known ? 'the players do not know it' : ''].filter(Boolean).join(' · ');
      return `<li style="--deep:${Math.min(depth, 5)}"><button type="button" data-at="place" data-node="${esc(n.id)}" aria-expanded="${sel.node === n.id}"><span>${esc(n.name)}</span>${says ? `<small>${esc(says)}</small>` : ''}</button>${sel.node === n.id ? `<div class="at-acts">${placeActs(n, g, kept)}</div>` : ''}</li>`;
    };
    const out = [], seen = new Set(), walk = (n, d) => { if (seen.has(n.id)) return; seen.add(n.id); out.push(row(n, d)); for (const c of Object.values(at.nodes)) if (c.parent === n.id) walk(c, d + 1); };
    for (const n of Object.values(at.nodes)) if (!n.parent) walk(n, 0);
    return `<h3>Places</h3><ul class="at-list">${out.join('')}</ul><div class="at-acts">${btn('back', 'Back to the map')}</div>`;
  }
  function placeActs(n, g, kept) {
    const onIt = isDM() && !T()?.readOnly ? btn('ed-here', 'Put a place on it', { note: 'a pin, and its map', data: { node: n.id } }) : '';
    const look = n.kind === 'nav' ? btn('look', 'Look at its map', { data: { node: n.id } }) + onIt : mapFor(at, n.id) && pinFor(at, mapFor(at, n.id), n.id) ? btn('find', 'Show it on the map', { data: { node: n.id } }) : '';
    const stopped = halted(at, isDM()), made = S().world?.nodes?.[n.id];
    // A battle map or a scene made at this table is renamed and removed here (a navigation map in Edit mode).
    const mine = isDM() && !T()?.readOnly && made?.added && n.kind !== 'nav' ? `<label class="at-field"><span>Name</span><input type="text" maxlength="${WORLD_LIMITS.name}" autocomplete="off" data-in="rename" value="${esc(sel.name ?? n.name)}"></label>${btn('rename', 'Rename', { data: { node: n.id } })}${btn('unmake', 'Remove this place', { data: { node: n.id } })}` : '';
    if (!isDM() || n.id === at.here || (at.journey && !stopped) || fight()) return look + mine;
    if (n.gone && !kept) return `${look}<p class="note">It is not in the world file any more.</p>${mine}`;
    // A battle map made at this table has its only copy in what is kept: there is nothing to start it again from (a site made for a fight goes with it).
    const drop = kept && !g.length && (!made?.added || made.site) ? btn('forget', 'Let its changes go', { note: 'it starts again as prepared', data: { node: n.id } }) : '';
    // Halted: `goTo` and `forgetPlace` wait for the journey's end; `loadMap` ends it and brings the travellers to whoever is there.
    if (stopped) return `${look}${cutButton(n.id)}${mine}`;
    return `${look}${g.length ? goButtons('goto', n.id, 'Go to them') : cutButton(n.id)}${drop}${mine}`;
  }
  let drawn = '';
  function drawCard() {
    let html;
    if (ed) html = editCard();
    else if (sel?.kind === 'fight') { const c = isDM() && !fight() ? fightChoices(S(), fighters()) : null; if (!c) { sel = null; return drawCard(); } html = fightCard(c); }
    else if (sel?.kind === 'places') html = placesCard();
    else if (sel?.kind === 'way') { const w = waysOut(at).find((x) => x.route.id === sel.route && x.dir === sel.dir); if (!w || fight()) { sel = null; return drawCard(); } html = wayCard(w); }
    else if (sel?.kind === 'pin') { const p = at.nodes[view]?.pins.find((x) => x.id === sel.id); if (!p) { sel = null; return drawCard(); } html = pinCard(p); }
    else html = at.journey ? journeyCard() : homeCard();
    if (html === drawn) return fill();
    const f = card.contains(document.activeElement) ? document.activeElement : null, key = f && (f.dataset.in ? `[data-in="${f.dataset.in}"]${f.dataset.in === 'take' ? `[data-id="${CSS.escape(f.dataset.id)}"]` : ''}` : f.dataset.ed ? `[data-ed="${f.dataset.ed}"]` : f.dataset.row ? `[data-row="${f.dataset.row}"][data-col="${f.dataset.col}"]` : f.dataset.at ? `[data-at="${f.dataset.at}"]${['id', 'pace', 'node', 'spot', 'route', 'row', 'monster', 'key', 'how', 'i'].filter((k) => f.dataset[k]).map((k) => `[data-${k}="${CSS.escape(f.dataset[k])}"]`).join('')}` : null);
    const more = !!card.querySelector('.at-more:not(.at-end)')?.open, ends = !!card.querySelector('.at-end')?.open, checks = !!card.querySelector('.at-checks')?.open, top = card.scrollTop;
    drawn = html; card.innerHTML = html; card.scrollTop = top; fill();
    if (more && card.querySelector('.at-more:not(.at-end)')) card.querySelector('.at-more:not(.at-end)').open = true;
    if (ends && card.querySelector('.at-end')) card.querySelector('.at-end').open = true;
    if (checks && card.querySelector('.at-checks')) card.querySelector('.at-checks').open = true;
    const back = key ? card.querySelector(key) : null;
    if (back) { back.focus({ preventScroll: true }); if (back.dataset.in && (back.type === 'number' || back.type === 'text')) { const v = back.value; back.value = ''; back.value = v; } }      // the caret at the end
  }
  const pick = (s) => { ed = grab = null; sel = s; who = null; ending = null; keep = false; pace = null; against = false; hours = minutes = ''; card.scrollTop = 0; draw(); };

  // ---------- the DM's editor (Decision 13; W9b) ----------
  // The card is a form: what is typed is kept in `ed.form`, not in the card's text, so that an update from the table does not draw the box anew under the finger. Every change is one `atlasEdit`, asked of the
  // engine on a copy first, so that a refusal is said on the card and nothing typed is lost.
  const raw = (id = view) => S().world?.nodes?.[id] ?? {};
  const pinOf = (id) => at.nodes[view]?.pins.find((p) => p.id === id) ?? null;
  const tool = (t, more = {}) => { ed = { tool: t, form: null, was: '', wrong: '', note: '', ...more }; if (ed.form) ed.was = JSON.stringify(ed.form); drawn = ''; card.scrollTop = 0; draw(); };
  const unsaved = () => !!ed?.form && ed.was !== JSON.stringify(ed.form);
  const changing = (id) => (ed ? [ed.pin, ed.from, ed.to].includes(id) : sel?.kind === 'pin' && sel.id === id);
  function change(a, then) {
    const wrong = (why) => { if (ed) { ed.wrong = why; draw(); } else toast(why); return false; };
    if (T()?.readOnly) return wrong('This table is only being watched.');
    if (busy()) return wrong('The table was still playing a turn. Tap again.');
    const act1 = { type: 'atlasEdit', ...a }, r = tryOut(act1), ev = r.events?.find((e) => e.type === 'atlasEdited');
    if (!r.ok) return wrong(r.error);
    if (a.op === 'node' && a.do === 'add') ahead = ev?.node ?? null;
    if (!act(act1)) { ahead = null; return wrong('It was not sent. Try again.'); }
    then?.(ev);
    return true;
  }
  const field = (k, label, html) => `<label class="at-field"><span>${esc(label)}</span>${html.replace(/^<(\w+)/, `<$1 data-ed="${k}"`)}</label>`;
  const nameField = (label = 'Name') => field('name', label, `<input type="text" maxlength="${WORLD_LIMITS.name}" autocomplete="off">`);
  const choose = (k, label, list) => field(k, label, `<select>${list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</select>`);
  const amount = (label, units, hint = '') => `<div class="at-two">${field('far', label, `<input type="number" inputmode="decimal" min="0" step="any" placeholder="${esc(hint)}">`)}${choose('unit', 'In', units)}</div>`;
  function fill() {
    if (!ed?.form) return;
    for (const el of card.querySelectorAll('[data-ed]')) { const v = String(ed.form[el.dataset.ed] ?? ''); if (el.value !== v) el.value = v; }
    for (const el of card.querySelectorAll('[data-row]')) {
      const v = ed.form.rows?.[el.dataset.row]?.[el.dataset.col]; if (v === undefined) continue;
      if (el.type === 'checkbox') el.checked = v; else if (el.value !== v) el.value = v;
    }
    if (ed.form.rows) for (const el of card.querySelectorAll('[data-chance]')) el.textContent = chanceText(ed.form, Number(el.dataset.chance));
    fillChecks();
  }
  function fillChecks() {
    const el = card.querySelector('[data-checks]'); if (!el) return;
    const says = checksNow();
    el.textContent = says?.text ?? ''; el.hidden = !says; el.classList.toggle('at-wrong', !!says?.none);
  }
  const pinRaw = (id) => (raw().pins ?? []).find((p) => p.id === id) ?? null;
  const editPin = (id) => { const p = pinOf(id); if (p) tool('pins', { pin: id, form: { name: p.name, to: p.to ?? '', entry: p.entry ?? '', battle: battleChoices(S(), pinRaw(id)).value } }); };
  const newRoute = (from, to) => tool('route', { from, to, form: { name: '', mode: 'foot', far: '', unit: 'miles', terrain: '' } });
  function editRoute(id) {
    const r = at.routes.find((x) => x.id === id)?.raw, l = linesOn(at, view).find((x) => x.route.id === id); if (!r || !l) return;
    const unit = r.scaled ? null : ['miles', 'hours', 'minutes'].find((k) => r[k] !== undefined);
    tool('route', { route: id, from: l.a.id, to: l.b.id, form: { name: r.name ?? '', mode: r.mode, far: unit ? String(r[unit]) : '', unit: unit ?? 'miles', terrain: r.terrain ?? '' } });
  }
  const scaleText = () => { const n = raw(), u = n.miles ? 'miles' : n.feet ? 'feet' : null; return u ? `This map is ${about((n[u] * size[0]) / 100).toLocaleString('en-US')} ${u} across.` : 'This map has no scale yet.'; };
  function editCard() {
    const n = at.nodes[view], f = ed.form, says = (ed.wrong ? `<p class="at-wrong" role="alert">${esc(ed.wrong)}</p>` : '') + (ed.note ? `<p class="note">${esc(ed.note)}</p>` : '');
    const card1 = (title, inside, acts) => `<h3>${esc(title)}</h3>${says}${inside}<div class="at-acts">${acts}${btn('ed-home', 'Back')}</div>`;
    if (ed.tool === 'pins' && f) {
      const p = ed.pin ? pinOf(ed.pin) : null;
      if (ed.pin && !p) { ed.pin = ed.form = null; return editCard(); }      // someone took it away
      const under = (x) => (at.nodes[x.parent] && x.parent !== at.root ? `${x.name} (${nodeName(x.parent)})` : x.name), kid = f.to ? at.nodes[f.to] : null, doors = raw(f.to).entries ?? [];
      const sources = mapSources(S(), { own: ownMap(), stock: STOCK_MAPS });
      if (newPlace(f.to) && !ed.busy && !sources.some(([v]) => v === f.to)) f.to = '';      // the map in play has become a place meanwhile
      const options = (list) => list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
      const to = field('to', 'Leads to', `<select>${options([['', 'Nowhere: a spot on this map'], ...Object.values(at.nodes).filter((x) => x.id !== view && (!x.gone || x.id === p?.to)).map((x) => [x.id, under(x)])])}<optgroup label="A new place, from a map">${options(sources)}</optgroup></select>`);
      const bad = f.to === '@own' ? ownMap().problem : null;
      const more = !newPlace(f.to) ? '' : (f.to === '@file' ? `<div class="at-acts">${btn('ed-mapfile', ed.mapFile ? 'Choose another file' : 'Choose the file', { note: ed.mapFile?.file ?? '' })}</div>` : '')
        + (bad ? `<p class="at-wrong" role="alert">Your map can't be used. ${esc(bad)}</p>` : `<p class="note">${f.to === '@play' ? `The party is there, so the players are told of this place by this name, and of ${esc(n.name)} above it.` : `It becomes a place under ${esc(n.name)}. The players are not told of it until the party goes there or you show them this pin.`}</p>`);
      const maps = battleChoices(S(), p ? pinRaw(p.id) : null, STOCK_MAPS), fightOn = field('battle', 'Fight map at this pin', `<select>${options(maps.options)}</select>`);
      return card1(p ? 'Change a pin' : 'A new pin', nameField() + to + more + fightOn + (doors.length ? choose('entry', 'They arrive at', [['', 'The usual start'], ...doors.map((e) => [e.id, e.name ?? e.id])]) : ''),
        btn('ed-pin', ed.busy ? 'Adding the place...' : p ? 'Save' : 'Put it here', { main: true, off: !!ed.busy || !!bad || (f.to === '@file' && !ed.mapFile) }) + (p ? (p.known ? '' : btn('ed-show', 'Show it to the players', { note: 'they do not see it yet' })) + (kid?.kind === 'nav' && p.to === kid.id ? btn('ed-look', `Edit the map of ${kid.name}`, { data: { node: kid.id } }) : '') + btn('ed-unpin', 'Remove the pin') : ''));
    }
    if (ed.tool === 'route') {
      const a = pinOf(ed.from), b = pinOf(ed.to), old = ed.route ? at.routes.find((r) => r.id === ed.route) : null;
      if (f && (!a || !b || (ed.route && !old))) { ed.from = ed.to = ed.route = ed.form = null; return editCard(); }
      if (!f) return card1('Draw a route', `<p class="at-says">${a ? `From ${esc(a.name)}: now tap the pin it goes to.` : 'Tap the pin it starts at.'}</p>`, '');
      const m = !old || old.raw.node === view ? routeMiles({}, n, a, b) : null;
      return card1(`${a.name} to ${b.name}`, `<div class="at-two at-even">${choose('mode', 'They go', ROUTE_MODES.map((x) => [x, cap(MODE_WORDS[x] || 'some other way')]))}${choose('terrain', 'Terrain', [['', 'As the map has it'], ...TRAVEL_TERRAIN.map((x) => [x, cap(x)])])}</div>
        ${amount('How far or how long', [['miles', 'miles'], ['hours', 'hours'], ['minutes', 'minutes']], m ? String(round(m)) : '')}${m ? `<p class="note">Left empty, it is ${about(m)} miles by the map's scale.</p>` : ''}
        ${nameField('Name, if it has one')}`,
        btn('ed-route', old ? 'Save' : 'Draw the route', { main: true }) + (old ? btn('ed-table', 'Encounters', { note: tableOf(S().world, old.raw.encounters?.table)?.name ?? 'none on this way' }) + btn('ed-unroute', 'Remove the route') : ''));
    }
    if (ed.tool === 'table') return tableCard(card1);
    if (ed.tool === 'scale') return ed.pts.length < 2 ? card1('Set the scale', `<p class="at-says">${ed.pts.length ? 'Now tap the second one.' : 'Tap two places whose distance you know.'}</p><p class="at-facts">${esc(scaleText())}</p>`, '')
      : card1('Set the scale', amount('How far apart are they?', [['miles', 'miles'], ['feet', 'feet']]), btn('ed-scale', 'Set the scale', { main: true }));
    const kind = choose('scale', 'What it shows', NAV_SCALES.map((x) => [x, SCALE_WORDS[x]]));
    if (ed.tool === 'map') return card1('This map', nameField() + kind, btn('ed-map', 'Save', { main: true }) + (raw().added ? btn('ed-unmap', 'Remove this map') : ''));
    if (ed.tool === 'add') return card1('Add a map', `<p class="at-facts">${esc(ed.file.name)}</p>${nameField()}${kind}${choose('parent', 'It is part of', Object.values(at.nodes).filter((x) => !x.gone).map((x) => [x.id, x.name]))}`, btn('ed-add', ed.busy ? 'Adding it...' : 'Add the map', { main: true, off: !!ed.busy }));
    const lines = linesOn(at, view);
    return `<h3>Editing ${esc(n.name)}</h3>${says}<p class="at-facts">Tap the map to put a pin on it. Tap a pin to change it, or drag it to move it. ${esc(scaleText())}</p>
      <div class="at-acts">${btn('ed-draw', 'Draw a route', { off: n.pins.length < 2, note: n.pins.length < 2 ? 'needs two pins' : 'pin to pin' })}${btn('ed-measure', 'Set the scale')}${btn('ed-file', 'Add a map', { note: 'from a picture' })}${btn('ed-this', 'This map', { note: 'its name' })}${btn('ed-save', 'Save the atlas', { note: 'as a world file' })}</div>
      ${lines.length ? `<details class="at-more"><summary>${lines.length === 1 ? 'The route' : `The ${lines.length} routes`} on this map</summary><div class="at-acts">${lines.map((l) => btn('ed-line', l.route.name ?? `${l.a.name} to ${l.b.name}`, { note: [l.route.miles && `${about(l.route.miles)} miles`, MODE_WORDS[l.route.mode]].filter(Boolean).join(', '), data: { route: l.route.id } })).join('')}</div></details>` : ''}`;
  }
  // ---------- a route's encounter table (#2357; atlasedit.js) ----------
  const routeRaw = (id) => at.routes.find((r) => r.id === id)?.raw ?? null;
  const rowField = (i, col, label, type, more = '') => `<label class="at-field"><span>${esc(label)}</span><input type="${type}" data-row="${i}" data-col="${col}" autocomplete="off"${more}></label>`;
  const found = (i) => searchFoes(ed.form.rows[i].q).map((m) => btn('ed-foe', `Add ${m.name}`, { data: { i, monster: m.id } })).join('') || (ed.form.rows[i].q.trim() ? '<p class="note">No monster by that name.</p>' : '');
  // The minutes of a route at the usual pace: Normal, or the most its terrain allows. null where nothing says.
  function usualMinutes(id) {
    const r = at.routes.find((x) => x.id === id); if (!r) return null;
    const most = maxPace(r.raw.terrain, r.raw.road === true);
    return wayMinutes(at, { route: r, dir: 'to' }, { pace: fasterThan('normal', most) ? most : 'normal' });
  }
  const checksNow = () => (ed.form.roll ? checksSay(usualMinutes(ed.route), ed.form.every) : null);
  function tableCard(card1) {
    const r = routeRaw(ed.route), f = ed.form;
    if (!r) { ed = { tool: 'pins', form: null, was: '', wrong: '', note: '' }; return editCard(); }      // someone took the route away
    const tables = tablesFor(S().world, r), shared = f.use ? at.routes.filter((x) => x.id !== r.id && x.raw.encounters?.table === f.use).length : 0;
    const use = tables.length ? choose('use', 'The table', [...(r.encounters ? [] : [['', 'A new one']]), ...tables.map((t) => [t.id, t.name])]) : '';
    const rows = f.rows.map((row, i) => `<fieldset class="at-row"><legend>Row ${i + 1} <small data-chance="${i}"></small></legend>
      <div class="at-two">${rowField(i, 'w', 'Weight', 'number', ' inputmode="numeric" min="1" step="1"')}<button type="button" data-at="ed-unrow" data-i="${i}">Remove row</button></div>
      ${row.foes.length ? `<ul class="at-foe-list">${row.foes.map((x, k) => `<li><span>${esc(foeName(x.monster))} \u00d7 ${esc(String(x.count))}</span><button type="button" data-at="ed-less" data-i="${i}" data-key="${k}" aria-label="One ${esc(foeName(x.monster))} fewer">&minus;</button>${typeof x.count === 'string' ? '' : `<button type="button" data-at="ed-more" data-i="${i}" data-key="${k}" aria-label="One more ${esc(foeName(x.monster))}">+</button>`}</li>`).join('')}</ul>` : '<p class="note">No creatures: with no words either, nothing happens.</p>'}
      ${rowField(i, 'q', 'Add creatures', 'search', ' placeholder="Monster name" spellcheck="false"')}<div class="at-acts" data-found="${i}">${found(i)}</div>
      ${rowField(i, 'text', 'What you are told', 'text', ` maxlength="${WORLD_LIMITS.text}"`)}
      <label class="check"><input type="checkbox" data-row="${i}" data-col="scene"> Someone to meet: stop and play it</label></fieldset>`).join('');
    return card1(`Encounters: ${r.name ?? 'this way'}`, use + (shared ? `<p class="note">${shared === 1 ? 'Another route rolls' : `${shared} other routes roll`} on this table too: a change is theirs as well.</p>` : '')
      + nameField('Table name') + `<div class="at-two">${field('every', 'Check every (minutes)', '<input type="number" inputmode="numeric" min="1" step="1">')}${choose('roll', 'Who rolls', [['engine', 'The game, you are told'], ['open', 'The game, in the open'], ['dm', 'You'], ['', 'No checks']])}</div><p class="note" data-checks role="status"></p>`
      + rows + `<div class="at-acts">${btn('ed-row', 'Add a row')}</div>`, btn('ed-tabled', 'Save the table', { main: true }) + (r.encounters ? btn('ed-untable', 'Remove from route') : ''));
  }
  // A distance or time as the form has it: { miles: 12 }, {} when the box is empty, null when it is no number.
  const measure = () => { const v = ed.form.far; if (v === '') return {}; const n = Number(v); return n > 0 ? { [ed.form.unit]: n } : null; };
  const EDIT = {
    'ed-home': () => tool('pins'),
    'ed-draw': () => tool('route'), 'ed-measure': () => tool('scale', { pts: [] }), 'ed-file': () => mapFile.click(),
    'ed-this': () => tool('map', { form: { name: at.nodes[view].name, scale: raw().scale } }),
    'ed-line': (d) => editRoute(d.route),
    'ed-look': (d) => { if (unsaved()) { ed.wrong = 'Save this pin first, or tap Back.'; return draw(); } view = d.node; tool('pins'); },
    'ed-mapfile': () => placeFile.click(),
    'ed-here': (d) => { view = d.node; sel = null; tool('pins', { note: 'Tap the map where it is, then choose its map under "Leads to".' }); },
    'ed-pin': (d, b) => {
      const f = ed.form, p = ed.pin ? pinOf(ed.pin) : null, name = f.name.trim(), a = { op: 'pin', node: view };
      const ready = f.battle.startsWith('@stock:');
      if (newPlace(f.to)) return void makePlace();
      const had = p ? battleChoices(S(), pinRaw(p.id)).value : '', battle = f.battle === had ? {} : { battle: f.battle || null };
      if (!p) {
        const add = { ...a, do: 'add', at: ed.at, name, ...(f.to ? { to: f.to } : {}), ...(f.to && f.entry ? { entry: f.entry } : {}), ...(f.battle ? battle : {}) };
        return ready ? void makePlace(add) : change(add, () => tool('pins'));
      }
      const led = f.to !== (p.to ?? ''), more = { ...(name !== p.name ? { name } : {}), ...(led ? { to: f.to || null } : {}), ...(led || f.entry !== (p.entry ?? '') ? { entry: f.entry || null } : {}), ...battle };
      if (!Object.keys(more).length) return tool('pins');
      const act1 = { ...a, do: 'change', pin: p.id, ...more };
      const save = () => (ready ? void makePlace(act1) : change(act1, () => tool('pins')));
      // Taken away from a place where something is kept: asked once.
      const kept = keptAt(S(), [led ? p.to : null, battle.battle !== undefined ? had : null]);
      return kept ? sure(b, `Tap again: ${nodeName(kept)} keeps what is there`, save) : save();
    },
    'ed-show': () => { if (unsaved()) { ed.wrong = 'Save this pin first, or tap Back.'; return draw(); } change({ op: 'pin', do: 'show', node: view, pin: ed.pin }, () => tool('pins', { note: 'The players see that pin now.' })); },
    'ed-unpin': (d, b) => { const n = linesOn(at, view).filter((l) => [l.a.id, l.b.id].includes(ed.pin) && l.route.raw.node === view).length; sure(b, n ? `Tap again: ${n === 1 ? 'its route goes' : 'its routes go'} too` : 'Tap again to remove it', () => change({ op: 'pin', do: 'remove', node: view, pin: ed.pin }, () => tool('pins'))); },
    'ed-route': () => {
      const f = ed.form, far = measure(), old = ed.route ? at.routes.find((r) => r.id === ed.route).raw : null, name = f.name.trim();
      if (!far) { ed.wrong = 'Give the distance or the time as a number above 0.'; return draw(); }
      if (!old) return change({ op: 'route', do: 'add', node: view, from: ed.from, to: ed.to, mode: f.mode, ...far, ...(name ? { name } : {}), ...(f.terrain ? { terrain: f.terrain } : {}) }, () => tool('pins'));
      const was = JSON.parse(ed.was), more = {};
      if (f.mode !== was.mode) more.mode = f.mode;
      if (f.name.trim() !== was.name) more.name = name || null;
      if (f.terrain !== was.terrain) more.terrain = f.terrain || null;
      if (f.far !== was.far || (f.far && f.unit !== was.unit)) Object.assign(more, f.far ? far : { [was.unit]: null });
      if (!Object.keys(more).length) return tool('pins');
      change({ op: 'route', do: 'change', route: ed.route, ...more }, () => tool('pins'));
    },
    'ed-table': () => { if (unsaved()) { ed.wrong = 'Save this route first, or tap Back.'; return draw(); } const id = ed.route; tool('table', { route: id, form: tableForm(S().world, routeRaw(id), undefined, usualMinutes(id)) }); },
    'ed-row': () => { ed.form.rows.push(newRow()); draw(); },
    'ed-unrow': (d) => { ed.form.rows.splice(Number(d.i), 1); drawn = ''; draw(); },
    'ed-foe': (d) => { const row = ed.form.rows[d.i]; row.foes = addFoe(row.foes, d.monster); row.q = ''; draw(); },
    'ed-more': (d) => { const row = ed.form.rows[d.i]; row.foes = stepFoe(row.foes, Number(d.key), 1); draw(); },
    'ed-less': (d) => { const row = ed.form.rows[d.i]; row.foes = stepFoe(row.foes, Number(d.key), -1); draw(); },
    'ed-tabled': () => { const a = tableAction(ed.form, S().world, ed.route); if (a.wrong) { ed.wrong = a.wrong; card.scrollTop = 0; return draw(); } const none = a.roll && checksSay(usualMinutes(ed.route), a.every)?.none; if (!change(a, () => tool('pins', { note: `The encounter table is saved.${none ? ' No check falls on this way at the usual pace.' : ''}` }))) card.scrollTop = 0; },
    'ed-untable': (d, b) => sure(b, 'Tap again to take it off', () => change({ op: 'table', do: 'remove', route: ed.route }, () => tool('pins'))),
    'ed-unroute': (d, b) => sure(b, 'Tap again to remove it', () => change({ op: 'route', do: 'remove', route: ed.route }, () => tool('pins'))),
    'ed-scale': () => { const far = measure(); if (!far || ed.form.far === '') { ed.wrong = 'Give the distance as a number above 0.'; return draw(); } change({ op: 'scale', node: view, ...far, points: ed.pts }, () => tool('pins')); },
    'ed-map': () => { const f = ed.form, more = { ...(f.name.trim() !== at.nodes[view].name ? { name: f.name.trim() } : {}), ...(f.scale !== raw().scale ? { scale: f.scale } : {}) }; if (!Object.keys(more).length) return tool('pins'); change({ op: 'node', do: 'change', node: view, ...more }, () => tool('pins')); },
    'ed-unmap': (d, b) => sure(b, 'Tap again to remove it', () => { const up = at.nodes[view].parent; change({ op: 'node', do: 'remove', node: view }, () => { if (up && at.nodes[up]?.kind === 'nav') view = up; tool('pins'); }); }),
    'ed-add': async () => {
      const mine1 = ed, f = ed.form; if (ed.busy) return;
      ed.busy = true; ed.wrong = ''; draw();
      try { await addMap(ed.file, f.name.trim(), f.scale, f.parent); }
      catch (err) { if (ed === mine1) { ed.busy = false; ed.wrong = err.message; draw(); } else toast(err.message); }
    },
    'ed-save': async (d, b) => {
      const mine1 = ed; b.disabled = true;
      const r = await saveAtlas().catch((err) => ({ wrong: err.message }));
      b.disabled = false;
      if (ed === mine1) { ed.wrong = r.wrong ?? ''; ed.note = r.note ?? ''; draw(); } else toast(r.wrong ?? r.note);
    },
  };
  // ---------- a map made a place (#2308) ----------
  // The map kept under Make a map on this device, read once for each form (null: none, or this is that very game).
  const ownMap = () => (ed.own !== undefined ? ed.own : (ed.own = T()?.saveKey === WORKSHOP_KEY ? null : workshopMap(undefined, present().length || 4)));
  const sourceMap = (src) => (src === '@own' ? ownMap()?.map : src === '@file' ? ed.mapFile?.map : STOCK_MAPS.find((m) => `@stock:${m.id}` === src)?.map) ?? null;
  // The name follows the map chosen until the DM types one of their own.
  function autoName() {
    const f = ed.form; if (ed.pin || (f.name && f.name !== ed.auto)) return;
    f.name = ed.auto = placeNameFor(f.to === '@play' ? S().map.name : newPlace(f.to) ? sourceMap(f.to)?.name : '');
  }
  const placeFile = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json', hidden: true, id: 'at-mapfile' });
  placeFile.setAttribute('aria-label', 'Map file for the place'); box.append(placeFile);
  placeFile.onchange = async () => {
    const file = placeFile.files[0], mine1 = ed; placeFile.value = ''; if (!file || !ed?.form) return;
    const r = await readMapFile(file), no = r.error ?? arrivalSpots(r.map, present().length || 4).problem ?? null;
    if (ed !== mine1) return;
    ed.wrong = no ?? '';
    if (!no) { ed.mapFile = { file: file.name, map: cleanOwnMap(r.map) }; ed.form.file = file.name; autoName(); }
    draw();
  };
  // A place made from a map and the pin that leads to it, or takes it as its fight map, are separate actions of the engine. All are asked of it on a copy before any is sent, so that a refusal leaves no place behind.
  // `edit`: the pin's own action where it leads nowhere new and only its fight map is a ready one (#2361); null where "Leads to" is a new place.
  async function makePlace(edit = null) {
    if (ed.busy) return;
    const mine1 = ed, t = T(), src = edit ? null : ed.form.to, fight = ed.form.battle, p = ed.pin ? pinOf(ed.pin) : null, name = ed.form.name.trim(), spot = ed.at, node = view;
    const ready = fight.startsWith('@stock:') && fight !== src ? fightMap(fight.slice(7)) : null;      // with its near and far ends, as "Fight here" fights on it
    const wrong = (why) => { if (ed !== mine1) return toast(why); ed.busy = false; ed.wrong = why; card.scrollTop = 0; draw(); };
    ed.busy = true; ed.wrong = ed.note = ''; draw();
    try {
      let map = !src || src === '@play' ? null : structuredClone(sourceMap(src)), lost = 0;
      if (src && src !== '@play' && !map) return wrong('Choose a map first.');
      // The pictures under a map are files of this device: at a hosted table they go up before the map does.
      if (map && !t.solo) ({ map, lost } = await carryPictures(map, t.assets));
      if (ed !== mine1 || T() !== t) return;      // the DM went elsewhere while they went up: nothing is added
      const adds = [...(src ? [placeAction(name, node, map)] : []), ...(ready ? [placeAction(placeNameFor(ready.name), node, structuredClone(ready))] : [])];
      if (!t.solo && adds.some((a) => new TextEncoder().encode(JSON.stringify(a)).length > OWN_MAP_BYTES)) return wrong('That map is too big for a hosted table.');
      if (t.readOnly) return wrong('This table is only being watched.');
      if (busy()) return wrong('The table was still playing a turn. Tap again.');
      const copy = structuredClone({ ...S(), timeline: [] }), who = { role: t.you.role, userId: t.you.userId }, ids = [];
      for (const a of adds) { const r = apply(copy, a, who); if (!r.ok) return wrong(r.error); ids.push(r.events.find((e) => e.type === 'nodeAdded')?.node); }
      const made = src ? ids[0] : null, had = p ? battleChoices(S(), pinRaw(p.id)).value : '';
      // The map in play may be the new place itself; if not, the engine keeps a copy of it with the pin.
      const battle = ready ? ids.at(-1) : fight.startsWith('@stock:') || (fight === '@play' && src === '@play') ? made : fight || null;
      const pin = edit ? { type: 'atlasEdit', ...edit, battle } : { ...pinToPlace(node, p, spot, name, made), ...(fight !== had ? { battle } : {}) };
      if (!p && pin.battle === null) delete pin.battle;
      const then = apply(copy, pin, who); if (!then.ok) return wrong(then.error);
      for (const a of [...adds, pin]) if (!act(a) && !act(a)) return wrong('It was not sent. Try again.');      // a tap while beats play skips them, and is sent
      const and = lost ? ` ${lost === 1 ? 'A picture' : `${lost} pictures`} under the map could not be sent, so it went without.` : '';
      if (ed === mine1) tool('pins', { note: src ? `${name} is a place of this atlas now, and this pin leads to it.${and}` : `${placeNameFor(ready.name)} is a place of this atlas now, the fight map of this pin.` });
    } catch (err) { wrong(err.message); }
  }
  // The picture is kept as the table's file first, and taken back if the map is then refused.
  async function addMap(file, name, scale, parent, across) {
    const t = T(), { file: kept, size: px } = await fitPicture(file, (await t.assets.list()).limits?.file ?? 2 * 1024 * 1024), rec = await t.assets.upload(kept);
    // `across`: the miles from side to side, where they are known (the ready map): the scale is for each 100 pixels of the picture as kept.
    const a = { op: 'node', do: 'add', name, image: rec.id, size: px, scale, ...(across ? { miles: (across * 100) / px[0] } : {}), ...(parent ? { parent } : {}) }, r = T() === t ? tryOut({ type: 'atlasEdit', ...a }) : { ok: false, error: 'This is another table now.' };
    if (!r.ok || busy() || !change(a, () => { if (ed?.tool === 'add') tool('pins', { note: parent ? `To go there from ${nodeName(parent)}, put a pin on that map that leads to it.` : '' }); })) { t.assets.remove(rec.id).catch(() => {}); throw new Error(r.error ?? 'The table was still playing a turn. Try again.'); }
  }
  // The pack and what was drawn, together as a new world file, from what the table exports.
  async function saveAtlas() {
    const t = await T().export(), files = Object.fromEntries((t.assets ?? []).map((a) => [a.record.id, { data: a.data, name: a.record.name }]));
    const r = writeWorld(t, files);
    if (!r.ok) return { wrong: `The atlas could not be saved. ${r.problems.slice(0, 4).join(' ')}` };
    const url = URL.createObjectURL(new Blob([JSON.stringify(r.pack)], { type: 'application/json' })), a = Object.assign(document.createElement('a'), { href: url, download: `${r.pack.world.id}.hextable-world.json` });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
    return { note: [`Saved as ${a.download}.`, ...r.left].join(' ') };
  }
  const mapFile = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', hidden: true, id: 'at-file' });
  mapFile.setAttribute('aria-label', 'Picture of a map'); box.append(mapFile);
  const mapName = (file) => file.name.replace(/\.[^.]*$/, '').replace(/[-_]+/g, ' ').trim().slice(0, WORLD_LIMITS.name) || 'A map';
  mapFile.onchange = () => { const f = mapFile.files[0]; mapFile.value = ''; if (f && ed) tool('add', { file: f, form: { name: cap(mapName(f)), scale: 'city', parent: view } }); };
  // A tap on the map in Edit mode: `id` the pin under it, `xy` the spot on the picture (null beside it).
  function editTap(id, xy) {
    ed.wrong = ed.note = '';
    const p = id ? pinOf(id) : null;
    if (ed.tool === 'scale') { const s = p ? [...p.at] : xy; if (s && !ed.form) { ed.pts.push(s); if (ed.pts.length === 2) { ed.form = { far: '', unit: raw().feet ? 'feet' : 'miles' }; ed.was = JSON.stringify(ed.form); } } return draw(); }
    if (ed.tool === 'route' && !ed.form) {
      if (!p) ed.wrong = 'A route goes from pin to pin: tap a pin.';
      else if (!ed.from) ed.from = id; else if (ed.from === id) ed.from = null; else return newRoute(ed.from, id);
      return draw();
    }
    // The "This map" card (#2367): a tap puts its pin, unless a name or scale typed there would be lost.
    if (ed.tool === 'map') { if (unsaved()) { ed.wrong = 'Save this map first, or tap Back.'; card.scrollTop = 0; return draw(); } tool('pins'); }
    if (ed.tool !== 'pins') return draw();
    if (ed.form && !ed.pin && !p) { if (xy) ed.at = xy; return draw(); }      // the new pin, put somewhere else
    if (unsaved()) { ed.wrong = 'Save this pin first, or tap Back.'; return draw(); }
    if (p) return ed.pin === id ? tool('pins') : editPin(id);
    if (ed.pin || !xy) return tool('pins');
    tool('pins', { at: xy, form: { name: '', to: '', entry: '', battle: '' } });
    if (matchMedia('(pointer: fine)').matches) card.querySelector('[data-ed="name"]')?.focus({ preventScroll: true });
  }
  card.addEventListener('input', (ev) => {
    const k = ev.target.dataset?.ed; if (!k || !ed?.form) return;
    ed.form[k] = ev.target.value;
    fillChecks();
    if (k === 'to') { ed.form.entry = ''; autoName(); draw(); }
    // Another table taken for the route: its own name and rows.
    if (k === 'use') { const f = tableForm(S().world, routeRaw(ed.route), ev.target.value, usualMinutes(ed.route)); Object.assign(ed.form, { name: f.name, rows: f.rows }); draw(); }
  });
  // A row of a table: what is typed is kept, and only the chances and the monsters found are written again, so that the box keeps the keyboard.
  card.addEventListener('input', (ev) => {
    const { row: i, col } = ev.target.dataset ?? {}; if (i === undefined || !ed?.form?.rows?.[i]) return;
    ed.form.rows[i][col] = ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value;
    if (col === 'q') card.querySelector(`[data-found="${i}"]`).innerHTML = found(Number(i));
    if (col === 'w') for (const el of card.querySelectorAll('[data-chance]')) el.textContent = chanceText(ed.form, Number(el.dataset.chance));
  });
  card.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.matches('input[data-ed]')) { ev.preventDefault(); card.querySelector('.at-main-btn')?.click(); } });

  // ---------- what the card's buttons do ----------
  const DO = {
    back: () => pick(null),
    who: (d) => { who ??= new Set(present()); if (who.has(d.id)) who.delete(d.id); else who.add(d.id); draw(); },
    show: (d) => send({ type: 'atlasEdit', op: 'pin', do: 'show', node: d.node, pin: d.spot }),
    pace: (d) => { pace = d.pace; draw(); },
    roller: (d) => { roller = d.id; draw(); },
    check: (d) => {
      const c = travelChecks(at.routes.find((x) => x.id === at.journey?.route)?.raw.terrain).find((x) => x.key === d.key), ids = rollers(), id = ids.includes(roller) ? roller : ids[0];
      if (!c || !id) return;
      asked = { id, skill: c.skill, dc: c.dc, label: c.label };
      const a = { type: 'check', actor: id, skill: c.skill, dc: c.dc };
      if (!send(a)) send(a);      // a tap while the last roll still plays skips it, and is sent
      draw();
    },
    look: (d) => { view = d.node; pick(null); },
    rename: (d) => change({ op: 'node', do: 'change', node: d.node, name: (sel.name ?? at.nodes[d.node].name).trim() }),
    unmake: (d, b) => sure(b, 'Tap again: its map is lost', () => change({ op: 'node', do: 'remove', node: d.node })),
    find: (d) => { view = mapFor(at, d.node); const p = pinFor(at, view, d.node); pick(p ? { kind: 'pin', id: p.id } : null); if (p) centre(p.at); },
    place: (d) => { sel = { kind: 'places', node: sel?.node === d.node ? null : d.node }; draw(); },
    way: (d) => pick({ kind: 'way', route: d.route, dir: d.dir }),
    // A player's step moves the clock for the whole table, so it is asked twice (#2392); the words come from what the player is sent, and nothing of an encounter table is.
    jump: (d, b) => {
      const pin = sel.id, ids = present().filter((id) => pinAt(id) !== pin);
      const go = () => { send({ type: 'jump', pin, ...(isDM() ? { who: goers(ids) } : {}), ...(isDM() && minutes !== '' ? { minutes: Number(minutes) } : {}) }); who = null; minutes = ''; };
      if (isDM()) return go();
      const mineUp = ids.filter((id) => mine(S().entities[id]) && !(S().entities[id].hp <= 0));
      sure(b, goAgain(mineUp.map(nameOf), playerTime({ id: pin }, mineUp).pass), go);
    },
    enter: (d) => { const ids = isDM() ? goingIn(S().entities, S().world?.at, sel.id, who) : null; return send({ type: 'enter', pin: sel.id, ...(ids ? { who: ids } : {}), ...(d.stale ? { stale: d.stale } : {}) }); },
    leave: (d) => send({ type: 'leave', ...(keep && site() ? { keep: true } : {}), ...(d.stale ? { stale: d.stale } : {}) }) && pick(null),
    fight: (d) => openFight({ pin: d.pin ?? null, row: d.row === undefined ? null : Number(d.row) }),
    'foe-add': (d) => { sel.foes = addFoe(foesShown(S(), sel), d.monster); sel.q = ''; sel.wrong = ''; draw(); },
    'foe-more': (d) => { sel.foes = stepFoe(foesShown(S(), sel), Number(d.i), 1); sel.wrong = ''; draw(); },
    'foe-less': (d) => { sel.foes = stepFoe(foesShown(S(), sel), Number(d.i), -1); sel.wrong = ''; if (!sel.foes.length && sel.how === 'hidden') sel.how = 'start'; draw(); },
    how: (d) => { sel.how = d.how; draw(); },
    close: (d) => { sel.close = d.close === 'true'; draw(); },
    ground: (d) => {
      const c = fightChoices(S(), fighters()), rows = c && groundRows(c), own = DRAWN_ROWS.find((x) => x.key === d.key);
      const r = own ? c && { entry: { kind: 'drawn', map: drawing.blank(own.grid) } } : rows && [...rows.bound, ...rows.fitting, ...rows.others].find((x) => x.key === d.key); if (!r) return;
      const wrong = (why) => { sel.wrong = why; card.scrollTop = 0; draw(); };
      if (busy()) return wrong('The table was still playing a turn. Tap again.');
      const a = { ...fightAction(r.entry, { journey: !!at.journey, who: fighters(), foes: sel.foes, row: sel.row, shown: foesShown(S(), sel).length, how: sel.how, close: sel.close, take: taken(c).flat().map((e) => e.id) }), ...(d.stale ? { stale: d.stale } : {}) };
      // Asked of the engine on a copy, where the copy has the map: the transport alone holds the world file's maps.
      if (r.entry.kind !== 'place' && !a.bound) { const t = tryOut(a); if (!t.ok) return wrong(t.error); }
      // The table goes to the map and the atlas puts itself away; a fight aboard moves nobody, so the card goes back by itself.
      paint = !!own;      // the editor opens when the table has come to the new map (below)
      if (send(a) && r.entry.kind === 'aboard') pick(null);
    },
    resume: (d) => { if (send({ type: 'journeyResume', ...(keep && S().journey.wayside ? { keep: true } : {}), ...(d.stale ? { stale: d.stale } : {}) })) keep = false; },
    goto: (d) => send({ type: 'goTo', node: d.node, ...(d.stale ? { stale: d.stale } : {}) }),
    cut: (d, b) => {
      const p = sel?.kind === 'pin' ? at.nodes[view]?.pins.find((x) => x.id === sel.id) : null, entry = p?.to === d.node ? p.entry : null, battle = ['map', 'vessel'].includes(at.nodes[d.node].kind);
      const go = () => send({ type: 'loadMap', node: d.node, ...(d.spot ? { pin: d.spot } : {}), ...(entry && battle ? { entry } : {}), ...(d.stale ? { stale: d.stale } : {}) });
      if (loose()) sure(b, 'Tap again: this map is lost', go); else go();
    },
    keep: () => send({ type: 'nodeAdd', here: true, node: { name: String(S().map.name ?? 'The map').slice(0, 60) || 'The map', kind: 'map', ...(view ? { parent: view } : {}) } }),
    forget: (d, b) => sure(b, 'Tap again to let them go', () => send({ type: 'forgetPlace', node: d.node })),
    setout: () => { const w = waysOut(at).find((x) => x.route.id === sel.route && x.dir === sel.dir); if (w && send(startOf(w, paced(w) ? paceNow(w) : null))) pick(null); },
    step: (d) => { if (busy()) return; if (d.stale === 'reset') act({ type: 'resetPlace', node: at.journey.to.node }); go({ ...(d.stale === 'keep' ? { stale: 'keep' } : {}) }); },
    hour: () => go({ hours: 1 }),
    push: () => go({ push: true }),
    gallop: () => go({ gallop: true }),
    camp: () => send({ type: 'rest' }),
    now: (d) => end('now', d.stale), halt: () => end(false), unend: () => { ending = null; draw(); },
    // It passes days at once, so it is asked twice; the answer about a stale place is that second tap already.
    time: (d, b) => (d.stale ? end('time', d.stale) : sure(b, `Tap again: ${timeText(at.journey.total - at.journey.done)} pass at once`, () => end('time'))),
  };
  // The next stretch, at the pace chosen on the card.
  const go = (more) => { const p = pace && pace !== at.journey.pace ? { pace } : {}; if (send({ type: 'journeyStep', ...more, ...p })) pace = null; };
  // Arriving is refused with a question at a place gone stale: the card asks it, and only the DM's answer goes with the action.
  function end(arrive, answer) {
    if (busy()) return;
    const a = { type: 'journeyEnd', arrive };
    if (arrive && !answer && staleDays(tryOut(a)) !== null) { ending = arrive; card.scrollTop = 0; return draw(); }
    if (answer === 'reset') act({ type: 'resetPlace', node: at.journey.to.node });
    if (send({ ...a, ...(answer === 'keep' ? { stale: 'keep' } : {}) })) ending = null;
  }
  card.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-at]'); if (!b || b.disabled) return;
    (DO[b.dataset.at] ?? EDIT[b.dataset.at])?.(b.dataset, b);
  });
  card.addEventListener('change', (ev) => { if (ev.target.dataset?.in === 'against') { against = ev.target.checked; draw(); } else if (ev.target.dataset?.in === 'keep') keep = ev.target.checked; else if (ev.target.dataset?.in === 'take' && sel?.kind === 'fight') { sel.ticks.set(ev.target.dataset.id, ev.target.checked); sel.wrong = ''; draw(); } });
  card.addEventListener('input', (ev) => { if (ev.target.dataset?.in === 'rename' && sel?.kind === 'places') sel.name = ev.target.value; });
  // The monster search: only its results are drawn again, so the box keeps the keyboard and the caret.
  card.addEventListener('input', (ev) => { if (ev.target.dataset?.in !== 'foe' || sel?.kind !== 'fight') return; sel.q = ev.target.value; $('at-found').innerHTML = foundList(); });
  card.addEventListener('toggle', (ev) => { if (sel?.kind === 'fight' && ev.target.matches('.at-foes')) sel.open = ev.target.open; }, true);
  // A number counts as it is typed, and the card is not drawn again for it: a card made anew as the box is left would take the button away from under the finger.
  card.addEventListener('input', (ev) => {
    const k = ev.target.dataset?.in, v = ev.target.value; if (k !== 'hours' && k !== 'minutes') return;
    if (k === 'hours') hours = v; else minutes = v;
    const b = card.querySelector('[data-at="setout"], [data-at="jump"]'), n = Number(v), ok = v !== '' && (k === 'hours' ? n > 0 : n >= 0); if (!b) return;
    b.disabled = !ok;
    if (!b.querySelector('small')) b.append(document.createElement('small'));
    b.querySelector('small').textContent = ok ? timeText(k === 'hours' ? n * 60 : n) : '';
  });

  // ---------- the map ----------
  const place = (x, y) => [x * pan.k + pan.x, y * pan.k + pan.y];
  const spotAt = ([x, y]) => [(x - pan.x) / pan.k, (y - pan.y) / pan.k];
  const onPicture = (p) => p.map((v, i) => Math.round(Math.min(size[i], Math.max(0, v)) * 10) / 10);
  const least = () => Math.min(stage.clientWidth / size[0], stage.clientHeight / size[1]);
  function hold() {
    const f = least(), W = stage.clientWidth, H = stage.clientHeight;
    pan.k = Math.min(Math.max(pan.k, f), f * MAX_ZOOM);
    const lim = (v, room, len) => (len <= room ? (room - len) / 2 : Math.min(0, Math.max(room - len, v)));
    pan.x = lim(pan.x, W, size[0] * pan.k); pan.y = lim(pan.y, H, size[1] * pan.k);
  }
  function zoom(by, x = stage.clientWidth / 2, y = stage.clientHeight / 2) {
    const k = pan.k; pan.k = Math.min(Math.max(k * by, least()), least() * MAX_ZOOM);
    pan.x = x - (x - pan.x) * (pan.k / k); pan.y = y - (y - pan.y) * (pan.k / k);
    drawMap();
  }
  function centre([x, y]) { pan.x = stage.clientWidth / 2 - x * pan.k; pan.y = stage.clientHeight / 2 - y * pan.k; drawMap(); }
  // As near as shows every pin and the travellers (the whole picture when `whole`).
  function fit(whole = false) {
    const f = least(), pins = at.nodes[view]?.pins.map((p) => p.at) ?? [], W = stage.clientWidth, H = stage.clientHeight;
    if (whole || !pins.length) { pan.k = f; return centre([size[0] / 2, size[1] / 2]); }
    const [x0, x1] = [Math.min(...pins.map((p) => p[0])), Math.max(...pins.map((p) => p[0]))], [y0, y1] = [Math.min(...pins.map((p) => p[1])), Math.max(...pins.map((p) => p[1]))];
    const fill = Math.max(W / size[0], H / size[1]), room = Math.min((W - 150) / Math.max(1, x1 - x0), (H - 130) / Math.max(1, y1 - y0));
    pan.k = Math.max(f, Math.min(fill, room));
    centre([(x0 + x1) / 2, (y0 + y1) / 2]);
  }
  function drawMap() {
    const n = at.nodes[view]; if (!n || !stage.clientWidth) return;
    hold();
    pic.style.width = `${size[0] * pan.k}px`; pic.style.height = `${size[1] * pan.k}px`; pic.style.transform = `translate(${pan.x}px, ${pan.y}px)`;
    const spot = at.journey ? travellerSpot(at, view, lastSeen) : null;
    $('at-lines').innerHTML = linesOn(at, view).map((l) => { const [x1, y1] = place(...l.a.at), [x2, y2] = place(...l.b.at); return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${l.route.known ? '' : 'secret'}${at.journey?.route === l.route.id || (sel?.kind === 'way' && sel.route === l.route.id) ? ' on' : ''}"/>`; }).join('');
    // What is being drawn in Edit mode: the new pin, the two spots of the scale.
    const spots = ed?.tool === 'scale' ? ed.pts : ed?.form && ed.at ? [ed.at] : [], rule = ed?.tool === 'scale' && spots.length === 2 ? spots.map((q) => place(...q)) : null, half = ed?.tool === 'route' && ed.form && !ed.route ? [pinOf(ed.from), pinOf(ed.to)].map((p) => p && place(...p.at)) : null;
    for (const l of [rule, half]) if (l?.[0] && l[1]) $('at-lines').innerHTML += `<line x1="${l[0][0]}" y1="${l[0][1]}" x2="${l[1][0]}" y2="${l[1][1]}" class="on"/>`;
    const marks = markersOn(at, view), taken = [], W = stage.clientWidth;
    // A label is drawn where it covers no other: first the pin tapped, then where the party is, then the rest.
    const order = [...n.pins].sort((a, b) => rank(b) - rank(a)), labels = new Set();
    function rank(p) { return (changing(p.id) ? 2 : 0) + (marks.some((m) => m.pin?.id === p.id) ? 1 : 0); }
    const pinBox = n.pins.map((p) => { const [x, y] = place(...p.at); return [x - 11, y - 11, x + 11, y + 11, p.id]; });
    for (const p of order) {
      const [x, y] = place(...p.at), w = Math.min(170, p.name.length * 7.4 + 14), r = [x - w / 2, y + 13, x + w / 2, y + 35];
      const clash = (q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1];
      if (rank(p) < 2 && (taken.some(clash) || pinBox.some((q) => q[4] !== p.id && clash(q)))) continue;
      taken.push(r); labels.add(p.id);
    }
    const face = (ids) => ids.slice(0, 4).map((id) => `<i style="--who:${esc(creature(id)?.look?.color ?? 'var(--good)')}">${esc(initials(nameOf(id)))}</i>`).join('') + (ids.length > 4 ? `<i>+${ids.length - 4}</i>` : '');
    const html = n.pins.map((p) => {
      const [x, y] = place(...p.at), m = marks.find((q) => q.pin?.id === p.id), edge = x < 85 ? ' left' : x > W - 85 ? ' right' : '';
      return `<button type="button" class="at-pin${changing(p.id) ? ' on' : ''}${p.known ? '' : ' secret'}${p.to ? '' : ' plain'}${edge}" data-pin="${esc(p.id)}" style="left:${x}px;top:${y}px" aria-label="${esc(p.name)}${m ? `: ${esc(names(m.ids))} here` : ''}"${changing(p.id) ? ' aria-current="true"' : ''}>${m ? `<span class="at-mark" aria-hidden="true">${face(m.ids)}</span>` : ''}<b aria-hidden="true"></b>${labels.has(p.id) ? `<span class="at-label" aria-hidden="true">${esc(p.name)}</span>` : ''}</button>`;
    }).join('') + (spot ? (([x, y]) => `<button type="button" class="at-pin at-trav" data-trav style="left:${x}px;top:${y}px" aria-label="${esc(names(at.journey.ids))}, on the way"><span class="at-mark" aria-hidden="true">${face(at.journey.ids)}</span></button>`)(place(spot.x, spot.y)) : '')
      + spots.map((q) => place(...q)).map(([x, y]) => `<span class="at-pin at-draft on" style="left:${x}px;top:${y}px" aria-hidden="true"><b></b></span>`).join('')
      + marks.filter((m) => !m.pin).map((m) => `<span class="at-mark at-loose" title="${esc(names(m.ids))}">${face(m.ids)}</span>`).join('');
    const pins = $('at-pins');
    if (pins.innerHTML !== html) {
      const f = pins.contains(document.activeElement) ? document.activeElement.dataset.pin : null;
      pins.innerHTML = html;
      if (f) pins.querySelector(`[data-pin="${CSS.escape(f)}"]`)?.focus({ preventScroll: true });
    }
  }
  let asset = null, natural = null;
  function drawPicture() {
    const n = at.nodes[view], img = n?.image ?? null;
    size = n?.size ?? natural ?? boundsOf(n);
    if (asset !== img) {
      asset = img; natural = null; pic.hidden = true; pic.removeAttribute('src');
      if (img) T()?.assets?.url(img).then((u) => { if (asset === img) pic.src = u; }, () => { if (asset === img) blank('The picture of this map could not be loaded. Its pins still work.'); });
    }
    blank(!n ? 'This atlas has no map with pins. Choose a place from Places.' : !img ? '' : null);
  }
  const blank = (text) => { if (text === null) { if (!pic.hidden) $('at-blank').hidden = true; return; } $('at-blank').hidden = !text; $('at-blank').textContent = text; };
  // With no size sent (a player's view) and the picture not loaded yet: room enough for the pins.
  const boundsOf = (n) => { const xs = (n?.pins ?? []).map((p) => p.at[0]), ys = (n?.pins ?? []).map((p) => p.at[1]); return [Math.max(400, ...xs) * 1.15, Math.max(300, ...ys) * 1.15]; };
  pic.onload = () => { pic.hidden = false; $('at-blank').hidden = true; natural = [pic.naturalWidth, pic.naturalHeight]; if (at && !at.nodes[view]?.size) { size = natural; fitted = ''; } draw(); };

  // One finger or the mouse drags, two fingers pinch, the wheel zooms. A press that does not move is a tap on what is under it.
  const downs = new Map(); let moved = false, grip = null;
  const here2 = (ev) => { const r = stage.getBoundingClientRect(), k = r.width / (stage.offsetWidth || 1) || 1; return [(ev.clientX - r.left) / k, (ev.clientY - r.top) / k]; };
  stage.addEventListener('pointerdown', (ev) => { if (ev.target.closest('.at-zoom') || ev.button > 0) return; if (!downs.size) moved = false; downs.set(ev.pointerId, here2(ev)); grip = null;
    // In Edit mode a drag that begins on a pin moves the pin, by as much as the finger moves; a second finger puts it back.
    const p = ed?.tool === 'pins' && downs.size === 1 ? pinOf(ev.target.closest('[data-pin]')?.dataset.pin) : null, [x, y] = here2(ev);
    if (p) { const q = place(...p.at); grab = { id: p.id, off: [q[0] - x, q[1] - y], at: p.at }; } else letGo();
  });
  function letGo() { if (!grab) return; const p = pinOf(grab.id); if (p && moved) p.at = grab.at; grab = null; }
  stage.addEventListener('pointermove', (ev) => {
    if (!downs.has(ev.pointerId)) return;
    const was = downs.get(ev.pointerId), now = here2(ev);
    if (downs.size === 1) {
      if (!moved && Math.hypot(now[0] - was[0], now[1] - was[1]) < 7) return;
      if (!moved) { moved = true; stage.setPointerCapture?.(ev.pointerId); }
      downs.set(ev.pointerId, now);
      const p = grab ? pinOf(grab.id) : null;
      if (p) p.at = onPicture(spotAt([now[0] + grab.off[0], now[1] + grab.off[1]])); else { pan.x += now[0] - was[0]; pan.y += now[1] - was[1]; }
      drawMap();
    } else {
      downs.set(ev.pointerId, now); moved = true;
      const [a, b] = [...downs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (grip) { pan.x += mid[0] - grip.mid[0]; pan.y += mid[1] - grip.mid[1]; zoom(d / (grip.d || d), ...mid); }
      grip = { d, mid };
    }
  });
  for (const t of ['pointerup', 'pointercancel']) stage.addEventListener(t, (ev) => {
    downs.delete(ev.pointerId); grip = null;
    if (!grab) return;
    const p = pinOf(grab.id), { at: from } = grab;
    if (!p || !moved || t === 'pointercancel') { letGo(); return void (moved && drawMap()); }
    grab = null;
    if (!change({ op: 'pin', do: 'change', node: view, pin: p.id, at: [...p.at] })) { const q = pinOf(p.id); if (q) q.at = from; drawMap(); }
  });
  stage.addEventListener('wheel', (ev) => { ev.preventDefault(); zoom(Math.exp(-ev.deltaY * (ev.deltaMode ? 0.05 : 0.0016)), ...here2(ev)); }, { passive: false });
  stage.addEventListener('click', (ev) => {
    const z = ev.target.closest('[data-zoom]')?.dataset.zoom;
    if (z) return z === 'fit' ? fit(true) : zoom(z === 'in' ? 1.5 : 1 / 1.5);
    if (moved) { moved = false; return; }
    const p = ev.target.closest('[data-pin]')?.dataset.pin;
    if (ed) { const s = spotAt(here2(ev)), q = onPicture(s); return editTap(p ?? null, s.every((v, i) => Math.abs(v - q[i]) < 1) ? q : null); }
    pick(p && !(sel?.kind === 'pin' && sel.id === p) ? { kind: 'pin', id: p } : null);
    if (p) { const pin = at.nodes[view].pins.find((x) => x.id === p), [x, y] = place(...pin.at); if (x < 30 || y < 30 || x > stage.clientWidth - 30 || y > stage.clientHeight - 50) centre(pin.at); }
  });
  new ResizeObserver(() => { if (!shown || !at) return;
    if (!ed || fitted !== view) { fitted = ''; return draw(); }
    // In Edit mode the map stays where it is when the card grows, but the spot worked on is kept in sight.
    drawMap(); const s = ed.at ?? pinOf(ed.pin)?.at; if (s) { const [x, y] = place(...s); if (x < 25 || y < 25 || x > stage.clientWidth - 25 || y > stage.clientHeight - 40) centre(s); }
  }).observe(stage);

  // ---------- the screen ----------
  $('at-crumbs').addEventListener('click', (ev) => { const id = ev.target.closest('[data-node]')?.dataset.node; if (!id) return; if (ed && at.nodes[id]?.kind === 'nav') { view = id; tool('pins'); } else { view = id; pick(null); } });
  $('at-edit').onclick = () => { if (ed) return pick(null); sel = null; tool('pins'); };
  $('at-places').onclick = () => pick(sel?.kind === 'places' ? null : { kind: 'places', node: null });
  $('at-close').onclick = () => close();
  chip.onclick = () => open();
  box.addEventListener('keydown', (ev) => { if (ev.key !== 'Escape') return; ev.preventDefault(); ev.stopPropagation(); if (ed && (ed.form || ed.tool !== 'pins')) tool('pins'); else if (sel || ed) pick(null); else close(); });
  function draw() {
    if (!at || !shown) return;
    if (!at.nodes[view]) { view = mapFor(at, at.here ?? at.root); if (ed) ed = { tool: 'pins', form: null, was: '', wrong: '', note: '' }; }
    const may = isDM() && at.nodes[view]?.kind === 'nav' && !T()?.readOnly; if (!may) ed = grab = null;
    $('at-edit').hidden = !may; $('at-edit').textContent = ed ? 'Done' : 'Edit'; box.classList.toggle('at-editing', !!ed);
    drawPicture();
    // The breadcrumb: the maps above this one, this one, and the place in play when it is below it.
    const path = pathTo(at, view), under = at.here && at.here !== view && pathTo(at, at.here).some((n) => n.id === view) ? at.nodes[at.here] : null;
    const crumbs = path.map((n, i) => (n.id === view ? `<b aria-current="page">${esc(n.name)}</b>` : n.kind === 'nav' ? `<button type="button" data-node="${esc(n.id)}">${esc(n.name)}</button>` : `<span>${esc(n.name)}</span>`)).join('<i aria-hidden="true">&rsaquo;</i>') + (under ? `<i aria-hidden="true">&rsaquo;</i>${under.kind === 'nav' ? `<button type="button" data-node="${esc(under.id)}">${esc(under.name)}</button>` : `<span class="at-under">${esc(under.name)}</span>`}` : '');
    if ($('at-crumbs').innerHTML !== crumbs) { $('at-crumbs').innerHTML = crumbs; $('at-crumbs').scrollLeft = 1e4; }
    $('at-places').setAttribute('aria-expanded', String(sel?.kind === 'places'));
    drawCard();
    box.classList.toggle('at-choosing', sel?.kind === 'fight');
    if (stage.clientWidth && fitted !== view) { fitted = view; fit(); } else drawMap();
  }
  function show(on) {
    shown = on; box.hidden = !on; document.body.classList.toggle('in-atlas', on); chipNow();
    if (on) { drawn = ''; fitted = ''; draw(); }
  }
  function open({ keepMenu = false } = {}) {
    if (!at) return toast('This table has no atlas yet.');
    if (!keepMenu) closeMenu(); view = at.journey ? journeyMap() : mapFor(at, at.here ?? at.root); sel = null; who = null; ed = grab = null; show(true); $('at-close').focus({ preventScroll: true });
  }
  function close() { ed = grab = null; if (shown) show(false); }
  const journeyMap = () => { const r = at.routes.find((x) => x.id === at.journey?.route); return Object.values(at.nodes).find((n) => n.kind === 'nav' && r && linesOn(at, n.id).some((l) => l.route.id === r.id))?.id ?? mapFor(at, r?.ends.to?.[0]?.node ?? at.root); };
  // Off the road with the fight over, the DM's button says what is left to do.
  const chipNow = () => { drawStrip(); chip.hidden = !at || shown; chip.textContent = at?.journey ? (isDM() && S().journey?.wayside && !fight() ? 'Travel on' : 'Journey') : 'Atlas'; };

  function sync() {
    const s = S(); if (!s || !T()?.you) return;
    const held = grab && moved ? pinOf(grab.id)?.at : null;      // a pin being dragged stays under the finger
    at = atlasOf(s, isDM());
    if (held && pinOf(grab.id)) pinOf(grab.id).at = held;
    settings();
    const watch = isDM() ? '' : watchingText(s) || (s.roadStopped && !s.scene?.open ? STOPPED_SAYS : '');      // aboard a vessel there is no road scene to say it
    if (band.textContent !== watch) band.textContent = watch;
    band.hidden = !watch;
    const now = isDM() ? s.place ?? null : at?.here ?? (s.journey ? '@road' : null), first = lastPlace === undefined, went = now !== lastPlace && !(isDM() && lastPlace === null && !s.map?.holding && s.map?.id === lastMap);      // the map in play made a place of the atlas (`keep`) is no move
    lastPlace = now; lastMap = s.map?.id ?? null;
    if (at?.here && !at.journey) { const g = at.groups.find((x) => x.node === at.here); lastSeen = { node: at.here, ...(g?.pin ? { pin: g.pin } : {}) }; }
    if (!at?.journey) { rolled = []; asked = null; }
    if (!at) { if (shown) show(false); return chipNow(); }
    // A navigation map has no floor to look at: the table is on the atlas whenever it comes to one. A battle map, a scene on the road and a fight are looked at themselves.
    if (ahead && isDM() && at.nodes[ahead]) { view = ahead; ahead = null; fitted = ''; if (begin) { begin = false; lastPlace = s.place ?? null; closeMenu(); show(true); return tool('map', { form: { name: at.nodes[view].name, scale: raw().scale }, note: `The first map of your atlas. ${raw().miles ? `Its scale is set: ${scaleText().replace('This map is', 'it is')} A route between two pins gets its length from that. ` : ''}Name it, then tap it to put pins on it.` }); } }
    if (went) {
      sel = null; ed = grab = null; who = null; ending = null; keep = false; minutes = hours = '';
      const kind = at.nodes[now]?.kind;
      if (kind === 'nav' || (kind === 'scene' && !s.scene?.open)) { view = mapFor(at, now); fitted = ''; if (!shown) show(true); }
      else if (!first && shown) show(false);
      if (paint && s.world?.nodes?.[now]?.site) queueMicrotask(() => drawing.open());
      paint = false;
    } else if (shown && s.encounter && at.nodes[at.here]?.kind !== 'nav' && !fought) show(false);
    fought = !!s.encounter;
    chipNow();
    if (shown) { trial = { s: null, m: new Map() }; draw(); }
  }
  let fought = false, begin = false, paint = false;
  function fresh() { at = null; ahead = grab = ed = null; view = sel = who = ending = null; lastPlace = undefined; lastSeen = null; fitted = drawn = ''; asset = natural = null; pic.removeAttribute('src'); pic.hidden = true; fought = paint = false; roller = asked = null; rolled = []; if (shown) show(false); chip.hidden = band.hidden = strip.hidden = true; }

  // ---------- DM tools: the world file and who may move ----------
  const dmBox = $('dm-atlas');
  dmBox.innerHTML = `<h3>World atlas</h3><p class="note" id="dm-atlas-says"></p>
    <div class="row"><button type="button" id="dm-atlas-open" hidden>Open the atlas</button><button type="button" id="dm-atlas-save" hidden>Save the atlas</button><button type="button" id="dm-atlas-begin">Begin one from a picture</button><button type="button" id="dm-atlas-ready">Begin with a ready map</button><button type="button" id="dm-atlas-load">Load a world file</button><input type="file" id="dm-atlas-picture" accept="image/*" hidden aria-label="Picture of a map"><input type="file" id="dm-atlas-file" accept="application/json,.json" hidden aria-label="World file"></div>
    <ul id="dm-atlas-problems" class="at-problems" hidden></ul>
    <label class="assign" id="dm-atlas-moves-row" hidden>On its maps, the party is moved by <select id="dm-atlas-moves"><option value="players">You and the players, each their own character</option><option value="dm">You alone</option></select></label>`;
  function settings() {
    const w = S().world, has = !!at && isDM();
    $('dm-atlas-open').hidden = $('dm-atlas-moves-row').hidden = $('dm-atlas-save').hidden = !has; $('dm-atlas-begin').hidden = $('dm-atlas-ready').hidden = has;
    $('dm-atlas-says').textContent = has && w?.name ? `${w.name}: ${Object.keys(w.nodes).length} places and ${w.routes?.length ?? 0} routes.` : `Maps with pins and roads, so the party can go from place to place and on journeys. Load a world file, begin with a picture of a map, or begin with a ready map: a drawn countryside ${READY_MAP.across} miles across, its scale set.`;
    $('dm-atlas-load').textContent = w?.id ? 'Load a newer world file' : 'Load a world file';
    $('dm-atlas-moves').value = S().settings?.atlasMoves ?? 'players';
  }
  $('dm-atlas-open').onclick = () => open();
  $('dm-travel').onclick = () => (at ? open() : toStart());      // DM tools' own row (#2187): the atlas, or where one is begun
  $('dm-atlas-moves').onchange = (ev) => setting('atlasMoves', ev.target.value);
  const tell = (list) => { const ul = $('dm-atlas-problems'); ul.hidden = !list.length; ul.innerHTML = list.map((x) => `<li>${esc(x)}</li>`).join(''); };
  $('dm-atlas-save').onclick = async (ev) => { const b = ev.currentTarget; b.disabled = true; tell([]); const r = await saveAtlas().catch((err) => ({ wrong: err.message })); b.disabled = false; if (r.wrong) tell([r.wrong]); else toast(r.note, true); };
  // The first map of a table with no world: it is the top of its atlas, and the atlas opens at it to be drawn on.
  // `picture` makes the file: the one the DM picked, or the ready map drawn here (readymap.js, #2369), kept and sent like any other.
  async function beginWith(picture, name, scale, across) {
    const both = [$('dm-atlas-begin'), $('dm-atlas-ready')];
    tell([]); for (const b of both) b.disabled = true;
    try { const f = await picture(); begin = true; await addMap(f, name, scale, null, across); closeMenu(); } catch (err) { begin = false; tell([err.message]); } finally { for (const b of both) b.disabled = false; }
  }
  $('dm-atlas-begin').onclick = () => $('dm-atlas-picture').click();
  $('dm-atlas-picture').onchange = (ev) => { const f = ev.target.files[0]; ev.target.value = ''; if (f) beginWith(() => f, cap(mapName(f)), 'world'); };
  $('dm-atlas-ready').onclick = () => beginWith(readyPicture, READY_MAP.name, READY_MAP.scale, READY_MAP.across);
  $('dm-atlas-load').onclick = () => $('dm-atlas-file').click();
  $('dm-atlas-file').onchange = async (ev) => {
    const f = ev.target.files[0], b = $('dm-atlas-load');
    ev.target.value = ''; if (!f) return;
    tell([]); b.disabled = true;
    const wrong = await loadWorldFile(T(), f);
    b.disabled = false;
    if (wrong.length) tell(wrong); else open();
  };
  return { sync, open, close, isOpen: () => shown, fresh, heard, callFight };
}
