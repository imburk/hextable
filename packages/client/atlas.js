// The atlas (docs/specs/travel.md, "The screens"; stage W9): the picture of the navigation map with its pins, routes and the party's markers, going from place to place, and journeys.
// It draws the state it is given and sends actions (`jump`, `enter`, `leave`, `goTo`, `loadMap { node }`, `journey`, `journeyStep`, `journeyEnd`, `rest`); what it reads and says is travel.js.
//
//   const AT = initAtlas({ state, isDM, act, busy, toast, transport, mine, setting, closeMenu });
//   AT.sync()      after every update: opens itself when the table comes to a navigation map, puts itself away when it comes to a battle map
//   AT.open()      the button beside the die, and "Open the atlas" in DM tools;   AT.close();   AT.isOpen();   AT.fresh() at a new table
// One screen, one card: the map, and a card (a sheet at the bottom of a phone, a column on a wide screen) for the pin, the group or the way tapped. With nothing tapped the card says where the party is and what can be done from there.
import { apply } from './shared/engine.js';
import { leftFor, parkedOf } from './shared/places.js';
import { escStrict as esc } from './esc.js';
import { andList, atlasOf, awayWords, halted, daysText, farText, journeysOut, linesOn, mapFor, markersOn, MODE_WORDS, PACE_NOTES, PACE_WORDS, paced, pathTo, pinFor, staleDays, standText, timeText, travellerSpot, watchingText, waysOut, waysTo, wayMinutes } from './travel.js';

const $ = (id) => document.getElementById(id);
const PACES = ['slow', 'normal', 'fast'];
const HOURS_ASKED = /give the (hours|minutes)/i;
const initials = (name) => String(name).split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
const MAX_ZOOM = 8;

export function initAtlas({ state, isDM, act, busy = () => false, toast, transport, mine, setting, closeMenu = () => {} }) {
  const S = () => state(), T = () => transport();
  let shown = false, at = null, view = null;                 // the screen is up; the atlas as last read; the navigation map looked at
  let sel = null;                                            // what the card is about: { kind: 'pin' | 'way' | 'places', ... } or null
  let lastPlace, lastMap = null, lastSeen = null;                            // the place in play at the last update; where the party was last seen on the atlas ({ node, pin })
  let who = null;                                            // the DM's choice of who goes (a Set of ids), or null for everyone it applies to
  let pace = null, against = false, hours = '', minutes = '';      // the DM's choices for the way on the card
  let pan = { x: 0, y: 0, k: 1 }, fitted = '', size = [1000, 750];      // the picture's place on the stage
  let ending = null;                                         // 'now' or 'time': an arrival the DM chose at a place gone stale, waiting for their answer
  let trial = { s: null, m: new Map() };

  const box = document.createElement('section');
  box.id = 'atlas'; box.hidden = true; box.setAttribute('aria-label', 'Atlas');
  box.innerHTML = `
    <header class="at-head"><nav id="at-crumbs" aria-label="Where this map is"></nav><button type="button" id="at-places" aria-expanded="false">Places</button><button type="button" id="at-close">Close</button></header>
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
  function drawStrip() {
    const j = at?.journey ?? null;
    strip.hidden = !at; if (!at) return;
    const f = j ? Math.round((j.total ? j.done / j.total : 0) * 100) : 0;
    const says = j ? [farText(j.done, j.total), j.pace ? `${PACE_WORDS[j.pace]} pace` : '', j.stopped ? 'stopped' : ''].filter(Boolean).join(' \u00b7 ') : hereNode()?.name ?? 'On the road';
    const html = `<div><span>${esc(says)}</span>${j ? `<div class="at-bar" aria-hidden="true"><i style="width:${f}%"></i></div>` : ''}</div><button type="button">${j && isDM() ? 'Travel on' : 'Atlas'}</button>`;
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
  const send = (a) => { if (busy() || T()?.readOnly) return false; act(a); return true; };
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
  const whoRow = (ids) => (isDM() && ids.length > 1 ? `<div class="at-who" role="group" aria-label="Who goes">${ids.map((id) => `<button type="button" data-at="who" data-id="${esc(id)}" aria-pressed="${!who || who.has(id)}">${esc(nameOf(id))}</button>`).join('')}</div>` : '');

  // ---------- a stale place ----------
  // The engine asks what became of a place left for long; the DM's two answers stand where the button to go there would.
  const stale = (node) => { const r = isDM() ? parkedOf(S(), node) : null; return r && r.stale !== null && r.stale !== undefined ? r : null; };
  // A place made at the table, or gone from the world file, has nothing prepared to go back to.
  const resettable = (node) => !S().world?.nodes?.[node]?.added && !at.nodes[node]?.gone;
  function goButtons(what, node, label, { main = true, note = '' } = {}) {
    const r = stale(node);
    if (!r) return btn(what, label, { main, note, data: { node } });
    return `<p class="note at-stale">${esc(nodeName(node))} was left ${Math.floor(leftFor(S(), r) / 1440)} days ago. Is it as they left it?</p>${btn(what, `${label}: as they left it`, { main, data: { node, stale: 'keep' } })}${resettable(node) ? btn(what, `${label}: put back as prepared`, { data: { node, stale: 'reset' } }) : ''}`;
  }

  // ---------- the card ----------
  function journeyCard() {
    const j = at.journey, r = at.routes.find((x) => x.id === j.route), spot = travellerSpot(at, view, lastSeen), dm = isDM();
    const to = j.to ? nodeName(j.to.node) : spot?.sure ? spot.to.name : null, f = Math.round((j.total ? j.done / j.total : 0) * 100), left = Math.max(0, j.total - j.done);
    const head = `<h3>${to ? `On the way to ${esc(to)}` : 'On the way'}</h3>
      <div class="at-bar" role="progressbar" aria-label="How far they are" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${f}"><i style="width:${f}%"></i></div>
      <p class="at-facts">${esc([r?.name, farText(j.done, j.total), j.pace ? `${PACE_WORDS[j.pace]} pace` : MODE_WORDS[r?.mode]].filter(Boolean).join(' · '))}</p>`;
    if (!dm) return `${head}<p class="note">${j.stopped ? 'They have stopped on the way.' : 'The DM leads the journey.'}</p>`;
    if (fight()) return `${head}<p class="note">The journey waits while there is a fight.</p>`;
    const tired = j.today >= j.limit && j.limit < 1440, day = Math.max(0, j.limit - j.today), arrives = left <= day;
    // An arrival at a place left for long is the DM's to answer for, whichever way they arrive; the engine says so on a copy, also when it goes stale on the way there.
    const ask = (what, label, action) => {
      const days = j.to ? staleDays(tryOut(action)) : null; if (days === null) return null;
      return `<p class="note at-stale">${esc(to)} will have been left for ${days} days. Is it as they left it?</p>${btn(what, `${label}: as they left it`, { main: true, data: { stale: 'keep' } })}${resettable(j.to.node) ? btn(what, `${label}: put back as prepared`, { data: { stale: 'reset' } }) : ''}`;
    };
    if (ending) { const q = ask(ending, 'Arrive', { type: 'journeyEnd', arrive: ending }); if (q) return `${head}<div class="at-acts">${q}${btn('unend', 'Back')}</div>`; ending = null; }
    const step = (!tired && arrives && ask('step', 'Arrive', { type: 'journeyStep' }))
      || btn('step', arrives ? 'Travel on and arrive' : 'Travel to the end of the day', { main: true, note: timeText(arrives ? left : day) });
    const says = [tired ? `They have travelled ${timeText(j.today)} since their last Long Rest.` : '', j.stopped === 'dm' ? 'They have stopped on the way. To take them somewhere else, tap a pin or Places.' : ''].filter(Boolean).join(' ');
    const pay = tired ? `Con save DC ${10 + Math.floor((j.today - 480) / 60) + 1} or Exhaustion` : '';
    const mounted = r?.mode === 'mount' && !tired;
    // Asked of the engine before the tap: why the mounts cannot gallop, in its own words.
    const g = mounted ? tryOut({ type: 'journeyStep', gallop: true }) : null, noGallop = g && !g.ok && /gallop/i.test(g.error) ? g.error : null;
    return `${head}${says ? `<p class="at-says">${esc(says)}</p>` : ''}<div class="at-acts">
      ${tired ? btn('camp', 'Make camp', { main: true, note: 'a Long Rest' }) + btn('push', 'Push on an hour', { note: j.today >= 480 ? pay : '' }) : step + (left > 60 && day > 60 ? btn('hour', 'Travel one hour') : '')}
      </div>${j.pace ? `<div class="at-pace" role="group" aria-label="Pace">${PACES.map((p) => { const t = p === j.pace ? null : tryOut({ type: 'journeyStep', hours: 0.02, pace: p, ...(tired ? { push: true } : {}) }), no = t && !t.ok && /pace at most/.test(t.error); return `<button type="button" data-at="pace" data-pace="${p}" aria-pressed="${p === (pace ?? j.pace)}"${no ? ` disabled title="${esc(t.error)}"` : ''}>${PACE_WORDS[p]}</button>`; }).join('')}</div>${pace && pace !== j.pace ? '<p class="note">From the next stretch on.</p>' : ''}` : ''}
      <details class="at-more"><summary>More</summary><div class="at-acts">${!tired ? btn('camp', 'Make camp', { note: 'a Long Rest' }) : ''}${mounted ? btn('gallop', 'Gallop for an hour', { note: noGallop ?? 'twice the distance, once a rest', off: !!noGallop }) : ''}${btn('now', 'Arrive now', { note: 'no more time passes' })}${btn('time', 'Skip to the arrival', { note: `${timeText(left)} pass, no camps` })}${j.stopped === 'dm' ? '' : btn('halt', 'Stop on the way', { note: 'then take them to any place' })}</div></details>`;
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
    const facts = [r.miles && `${r.miles} miles`, MODE_WORDS[r.mode], r.raw.aboard && `aboard ${nodeName(r.raw.aboard)}`].filter(Boolean).join(', ');
    return `<h3>${r.name ? `${esc(r.name)}, to ${esc(way.name)}` : `Journey to ${esc(way.name)}`}</h3><p class="at-facts">${esc(facts)}</p>
      ${p ? `<div class="at-pace" role="group" aria-label="Pace">${PACES.map((x) => { const t = tryOut(startOf(way, x)), no = !t.ok && /pace at most/.test(t.error); const m = no ? null : t.state?.journey?.total ?? null; return `<button type="button" data-at="pace" data-pace="${x}" aria-pressed="${x === p}"${no ? ` disabled title="${esc(t.error)}"` : ''}><span>${PACE_WORDS[x]}</span>${m && !slow ? `<small>${esc(timeText(m))}</small>` : no ? '<small>too fast here</small>' : ''}</button>`; }).join('')}</div><p class="note">${esc(PACE_NOTES[p])}</p>` : ''}
      ${r.raw.aboard ? `<label class="check"><input type="checkbox" data-in="against"${against ? ' checked' : ''}> Against a strong wind (half speed)</label>` : ''}
      ${need || hours ? `<label class="at-num">How many hours does it take? <input type="number" inputmode="decimal" min="0.1" max="10000" step="any" data-in="hours" value="${esc(hours)}"></label>` : ''}
      ${whoRow(ids)}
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
      if (ids.length) {
        const from = [...new Set(ids.map(pinAt))], go = dm ? goers(ids) : ids, split = from.length > 1 && new Set(go.map(pinAt)).size > 1;
        const a = { type: 'jump', pin: pin.id, ...(dm ? { who: go } : {}), ...(dm && minutes !== '' ? { minutes: Number(minutes) } : {}) }, r = dm && go.length && !split ? tryOut(a) : null;
        const need = r && !r.ok && HOURS_ASKED.test(r.error), took = r?.ok ? r.events?.find((e) => e.type === 'jumped')?.minutes : null, known = dm ? null : playerTime(pin, ids);
        out.push(whoRow(ids));
        if (split) out.push('<p class="note">They stand at different pins: choose one group at a time.</p>');
        if (need || minutes !== '') out.push(`<label class="at-num">How many minutes does it take? <input type="number" inputmode="numeric" min="0" step="1" data-in="minutes" value="${esc(minutes)}"></label>`);
        acts += btn('jump', 'Go there', { main: !there.length && !acts, off: split || need || !go.length, note: took !== null && took !== undefined ? (took ? timeText(took) : 'no time passes') : known ?? '' });
      } else if (!there.length) out.push('<p class="note">Your character is not on this map.</p>');
      if (kid && (dm || (there.length && alone()))) acts += goButtons('enter', kid.id, 'Go in', { main: !!there.length || !ids.length });
      else if (kid && there.some((id) => mine(S().entities[id]))) out.push('<p class="note">Going in takes the whole party along: the DM leads that.</p>');
    } else if (dm) {
      if (!stopped && at.here && here?.parent === view && !pathTo(at, at.here).some((n) => n.id === pin.to)) acts += btn('leave', `Go out to ${nodeName(view)} first`, { note: 'then choose where to go' });
      if (kid && !group?.nodes.includes(at.here) && !kept) acts += cutButton(kid.id);
      // Halted: a pin that leads to no place is reached through its map (the engine takes travellers to a place, not to a pin).
      if (stopped && !kid && view !== at.here) acts += cutButton(view, `Take the party to ${nodeName(view)}`);
    }
    if (dm) acts = waysTo(at, view, pin).map((w) => btn('way', `Journey: ${w.route.name ?? w.name}`, { main: !on, note: [w.route.miles && `${w.route.miles} miles`, MODE_WORDS[w.route.mode]].filter(Boolean).join(', '), data: { route: w.route.id, dir: w.dir } })).join('') + acts;
    return done(acts);
  }
  // Straight to a place, with no time passing. From a map that is no place of the atlas, that map is lost: said, and asked twice.
  const loose = () => !at.here && !at.journey && S().map && !S().map.holding;
  const cutButton = (node, label = 'Take the party there') => goButtons('cut', node, label, { main: loose(), note: loose() ? `the map ${S().map.name} is left behind for good` : 'no time passes' });
  // What a player may know of how long it takes: a route they were shown.
  function playerTime(pin, ids) {
    const from = pinAt(ids[0]), r = at.routes.find((x) => x.ends.to?.[0]?.node === view && [x.ends.to[0].pin, x.ends.to[1]?.pin].includes(from) && [x.ends.to[0].pin, x.ends.to[1]?.pin].includes(pin.id));
    if (!r) return null;
    return r.raw.minutes ? timeText(r.raw.minutes) : r.raw.hours ? timeText(r.raw.hours * 60) : r.miles ? `${r.miles} miles` : null;
  }
  function homeCard() {
    const here = hereNode(), dm = isDM(), party = present();
    if (!here) {
      if (!dm) { const w = awayWords(S().scene); return `<h3>${esc(w.head)}</h3><p class="note">${esc(w.text)}</p>`; }
      const m = S().map;
      return `<h3>${esc(at.name)}</h3><p class="at-facts">The map on the table${m?.name && !m.holding ? `, ${esc(m.name)},` : ''} is not a place of this atlas yet. Tap a pin to take the party there${loose() ? ', or keep this map as a place first' : ''}.</p>
        <div class="at-acts">${loose() ? btn('keep', 'Keep this map as a place', { note: `under ${nodeName(view)}` }) : ''}${view ? cutButton(view, `Go to ${nodeName(view)}`) : ''}</div>`;
    }
    const ways = dm && !fight() ? journeysOut(at) : [], up = here.parent && at.nodes[here.parent] && mayMove() && alone() && !fight() ? here.parent : null;
    const tip = here.kind === 'nav' && view === at.here ? (mayMove() ? 'Tap a pin to go there.' : 'The DM leads the way.') : dm ? '' : 'The DM leads the way.';
    return `<h3>${esc(here.name)}</h3><p class="at-facts">${party.length ? `${esc(standText(party, pinAt, here.pins, nameOf))}.` : 'Nobody of the party is here.'}${tip ? ` ${tip}` : ''}</p>
      <div class="at-acts">${ways.map((w) => btn('way', `Journey to ${w.name}`, { note: [w.route.name, w.route.miles && `${w.route.miles} miles`].filter(Boolean).join(', '), data: { route: w.route.id, dir: w.dir } })).join('')}${up ? goButtons('leave', up, `Go out to ${nodeName(up)}`, { main: false }) : ''}</div>`;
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
    const look = n.kind === 'nav' ? btn('look', 'Look at its map', { data: { node: n.id } }) : mapFor(at, n.id) && pinFor(at, mapFor(at, n.id), n.id) ? btn('find', 'Show it on the map', { data: { node: n.id } }) : '';
    const stopped = halted(at, isDM());
    if (!isDM() || n.id === at.here || (at.journey && !stopped) || fight()) return look;
    if (n.gone && !kept) return `${look}<p class="note">It is not in the world file any more.</p>`;
    const drop = kept && !g.length ? btn('forget', 'Let its changes go', { note: 'it starts again as prepared', data: { node: n.id } }) : '';
    // Halted: `goTo` and `forgetPlace` wait for the journey's end; `loadMap` ends it and brings the travellers to whoever is there.
    if (stopped) return `${look}${cutButton(n.id)}`;
    return `${look}${g.length ? goButtons('goto', n.id, 'Go to them') : cutButton(n.id)}${drop}`;
  }
  let drawn = '';
  function drawCard() {
    let html;
    if (sel?.kind === 'places') html = placesCard();
    else if (sel?.kind === 'way') { const w = waysOut(at).find((x) => x.route.id === sel.route && x.dir === sel.dir); if (!w || fight()) { sel = null; return drawCard(); } html = wayCard(w); }
    else if (sel?.kind === 'pin') { const p = at.nodes[view]?.pins.find((x) => x.id === sel.id); if (!p) { sel = null; return drawCard(); } html = pinCard(p); }
    else html = at.journey ? journeyCard() : homeCard();
    if (html === drawn) return;
    const f = card.contains(document.activeElement) ? document.activeElement : null, key = f && (f.dataset.in ? `[data-in="${f.dataset.in}"]` : f.dataset.at ? `[data-at="${f.dataset.at}"]${['id', 'pace', 'node', 'route'].filter((k) => f.dataset[k]).map((k) => `[data-${k}="${CSS.escape(f.dataset[k])}"]`).join('')}` : null);
    const more = !!card.querySelector('.at-more')?.open, top = card.scrollTop;
    drawn = html; card.innerHTML = html; card.scrollTop = top;
    if (more && card.querySelector('.at-more')) card.querySelector('.at-more').open = true;
    const back = key ? card.querySelector(key) : null;
    if (back) { back.focus({ preventScroll: true }); if (back.dataset.in && back.type === 'number') { const v = back.value; back.value = ''; back.value = v; } }      // the caret at the end
  }
  const pick = (s) => { sel = s; who = null; ending = null; pace = null; against = false; hours = minutes = ''; card.scrollTop = 0; draw(); };

  // ---------- what the card's buttons do ----------
  const DO = {
    back: () => pick(null),
    who: (d) => { const ids = [...card.querySelectorAll('.at-who [data-id]')].map((b) => b.dataset.id); who ??= new Set(ids); if (who.has(d.id)) who.delete(d.id); else who.add(d.id); draw(); },
    pace: (d) => { pace = d.pace; draw(); },
    look: (d) => { view = d.node; pick(null); },
    find: (d) => { view = mapFor(at, d.node); const p = pinFor(at, view, d.node); pick(p ? { kind: 'pin', id: p.id } : null); if (p) centre(p.at); },
    place: (d) => { sel = { kind: 'places', node: sel?.node === d.node ? null : d.node }; draw(); },
    way: (d) => pick({ kind: 'way', route: d.route, dir: d.dir }),
    jump: () => { const pin = sel.id, ids = present().filter((id) => pinAt(id) !== pin); send({ type: 'jump', pin, ...(isDM() ? { who: goers(ids) } : {}), ...(isDM() && minutes !== '' ? { minutes: Number(minutes) } : {}) }); who = null; minutes = ''; },
    enter: (d) => send({ type: 'enter', pin: sel.id, ...(isDM() && who ? { who: present().filter((id) => who.has(id) || pinAt(id) === sel.id) } : {}), ...(d.stale ? { stale: d.stale } : {}) }),
    leave: (d) => send({ type: 'leave', ...(d.stale ? { stale: d.stale } : {}) }) && pick(null),
    goto: (d) => send({ type: 'goTo', node: d.node, ...(d.stale ? { stale: d.stale } : {}) }),
    cut: (d, b) => {
      const p = sel?.kind === 'pin' ? at.nodes[view]?.pins.find((x) => x.id === sel.id) : null, entry = p?.to === d.node ? p.entry : null, battle = ['map', 'vessel'].includes(at.nodes[d.node].kind);
      const go = () => send({ type: 'loadMap', node: d.node, ...(entry && battle ? { entry } : {}), ...(d.stale ? { stale: d.stale } : {}) });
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
    now: (d) => end('now', d.stale), time: (d) => end('time', d.stale), halt: () => end(false), unend: () => { ending = null; draw(); },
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
    DO[b.dataset.at]?.(b.dataset, b);
  });
  card.addEventListener('change', (ev) => { if (ev.target.dataset?.in === 'against') { against = ev.target.checked; draw(); } });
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
    const marks = markersOn(at, view), taken = [], W = stage.clientWidth;
    // A label is drawn where it covers no other: first the pin tapped, then where the party is, then the rest.
    const order = [...n.pins].sort((a, b) => rank(b) - rank(a)), labels = new Set();
    function rank(p) { return (sel?.kind === 'pin' && sel.id === p.id ? 2 : 0) + (marks.some((m) => m.pin?.id === p.id) ? 1 : 0); }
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
      return `<button type="button" class="at-pin${sel?.kind === 'pin' && sel.id === p.id ? ' on' : ''}${p.known ? '' : ' secret'}${p.to ? '' : ' plain'}${edge}" data-pin="${esc(p.id)}" style="left:${x}px;top:${y}px" aria-label="${esc(p.name)}${m ? `: ${esc(names(m.ids))} here` : ''}"${sel?.kind === 'pin' && sel.id === p.id ? ' aria-current="true"' : ''}>${m ? `<span class="at-mark" aria-hidden="true">${face(m.ids)}</span>` : ''}<b aria-hidden="true"></b>${labels.has(p.id) ? `<span class="at-label" aria-hidden="true">${esc(p.name)}</span>` : ''}</button>`;
    }).join('') + (spot ? (([x, y]) => `<button type="button" class="at-pin at-trav" data-trav style="left:${x}px;top:${y}px" aria-label="${esc(names(at.journey.ids))}, on the way"><span class="at-mark" aria-hidden="true">${face(at.journey.ids)}</span></button>`)(place(spot.x, spot.y)) : '')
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
  stage.addEventListener('pointerdown', (ev) => { if (ev.target.closest('.at-zoom') || ev.button > 0) return; if (!downs.size) moved = false; downs.set(ev.pointerId, here2(ev)); grip = null; });
  stage.addEventListener('pointermove', (ev) => {
    if (!downs.has(ev.pointerId)) return;
    const was = downs.get(ev.pointerId), now = here2(ev);
    if (downs.size === 1) {
      if (!moved && Math.hypot(now[0] - was[0], now[1] - was[1]) < 7) return;
      if (!moved) { moved = true; stage.setPointerCapture?.(ev.pointerId); }
      pan.x += now[0] - was[0]; pan.y += now[1] - was[1]; downs.set(ev.pointerId, now); drawMap();
    } else {
      downs.set(ev.pointerId, now); moved = true;
      const [a, b] = [...downs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (grip) { pan.x += mid[0] - grip.mid[0]; pan.y += mid[1] - grip.mid[1]; zoom(d / (grip.d || d), ...mid); }
      grip = { d, mid };
    }
  });
  for (const t of ['pointerup', 'pointercancel']) stage.addEventListener(t, (ev) => { downs.delete(ev.pointerId); grip = null; });
  stage.addEventListener('wheel', (ev) => { ev.preventDefault(); zoom(Math.exp(-ev.deltaY * (ev.deltaMode ? 0.05 : 0.0016)), ...here2(ev)); }, { passive: false });
  stage.addEventListener('click', (ev) => {
    const z = ev.target.closest('[data-zoom]')?.dataset.zoom;
    if (z) return z === 'fit' ? fit(true) : zoom(z === 'in' ? 1.5 : 1 / 1.5);
    if (moved) { moved = false; return; }
    const p = ev.target.closest('[data-pin]')?.dataset.pin;
    pick(p && !(sel?.kind === 'pin' && sel.id === p) ? { kind: 'pin', id: p } : null);
    if (p) { const pin = at.nodes[view].pins.find((x) => x.id === p), [x, y] = place(...pin.at); if (x < 30 || y < 30 || x > stage.clientWidth - 30 || y > stage.clientHeight - 50) centre(pin.at); }
  });
  new ResizeObserver(() => { if (shown && at) { fitted = ''; draw(); } }).observe(stage);

  // ---------- the screen ----------
  $('at-crumbs').addEventListener('click', (ev) => { const id = ev.target.closest('[data-node]')?.dataset.node; if (id) { view = id; pick(null); } });
  $('at-places').onclick = () => pick(sel?.kind === 'places' ? null : { kind: 'places', node: null });
  $('at-close').onclick = () => close();
  chip.onclick = () => open();
  box.addEventListener('keydown', (ev) => { if (ev.key !== 'Escape') return; ev.preventDefault(); ev.stopPropagation(); if (sel) pick(null); else close(); });
  function draw() {
    if (!at || !shown) return;
    if (!at.nodes[view]) view = mapFor(at, at.here ?? at.root);
    drawPicture();
    // The breadcrumb: the maps above this one, this one, and the place in play when it is below it.
    const path = pathTo(at, view), under = at.here && at.here !== view && pathTo(at, at.here).some((n) => n.id === view) ? at.nodes[at.here] : null;
    const crumbs = path.map((n, i) => (n.id === view ? `<b aria-current="page">${esc(n.name)}</b>` : n.kind === 'nav' ? `<button type="button" data-node="${esc(n.id)}">${esc(n.name)}</button>` : `<span>${esc(n.name)}</span>`)).join('<i aria-hidden="true">&rsaquo;</i>') + (under ? `<i aria-hidden="true">&rsaquo;</i>${under.kind === 'nav' ? `<button type="button" data-node="${esc(under.id)}">${esc(under.name)}</button>` : `<span class="at-under">${esc(under.name)}</span>`}` : '');
    if ($('at-crumbs').innerHTML !== crumbs) { $('at-crumbs').innerHTML = crumbs; $('at-crumbs').scrollLeft = 1e4; }
    $('at-places').setAttribute('aria-expanded', String(sel?.kind === 'places'));
    drawCard();
    if (stage.clientWidth && fitted !== view) { fitted = view; fit(); } else drawMap();
  }
  function show(on) {
    shown = on; box.hidden = !on; document.body.classList.toggle('in-atlas', on); chipNow();
    if (on) { drawn = ''; fitted = ''; draw(); }
  }
  function open() {
    if (!at) return toast('This table has no atlas yet.');
    closeMenu(); view = at.journey ? journeyMap() : mapFor(at, at.here ?? at.root); sel = null; who = null; show(true); $('at-close').focus({ preventScroll: true });
  }
  function close() { if (shown) show(false); }
  const journeyMap = () => { const r = at.routes.find((x) => x.id === at.journey?.route); return Object.values(at.nodes).find((n) => n.kind === 'nav' && r && linesOn(at, n.id).some((l) => l.route.id === r.id))?.id ?? mapFor(at, r?.ends.to?.[0]?.node ?? at.root); };
  const chipNow = () => { drawStrip(); chip.hidden = !at || shown; chip.textContent = at?.journey ? 'Journey' : 'Atlas'; };

  function sync() {
    const s = S(); if (!s || !T()?.you) return;
    at = atlasOf(s, isDM());
    settings();
    const watch = isDM() ? '' : watchingText(s);
    if (band.textContent !== watch) band.textContent = watch;
    band.hidden = !watch;
    const now = isDM() ? s.place ?? null : at?.here ?? (s.journey ? '@road' : null), first = lastPlace === undefined, went = now !== lastPlace && !(isDM() && lastPlace === null && !s.map?.holding && s.map?.id === lastMap);      // the map in play made a place of the atlas (`keep`) is no move
    lastPlace = now; lastMap = s.map?.id ?? null;
    if (at?.here && !at.journey) { const g = at.groups.find((x) => x.node === at.here); lastSeen = { node: at.here, ...(g?.pin ? { pin: g.pin } : {}) }; }
    if (!at) { if (shown) show(false); return chipNow(); }
    // A navigation map has no floor to look at: the table is on the atlas whenever it comes to one. A battle map, a scene on the road and a fight are looked at themselves.
    if (went) {
      sel = null; who = null; ending = null; minutes = hours = '';
      const kind = at.nodes[now]?.kind;
      if (kind === 'nav' || (kind === 'scene' && !s.scene?.open)) { view = mapFor(at, now); fitted = ''; if (!shown) show(true); }
      else if (!first && shown) show(false);
    } else if (shown && s.encounter && at.nodes[at.here]?.kind !== 'nav' && !fought) show(false);
    fought = !!s.encounter;
    chipNow();
    if (shown) { trial = { s: null, m: new Map() }; draw(); }
  }
  let fought = false;
  function fresh() { at = null; view = sel = who = ending = null; lastPlace = undefined; lastSeen = null; fitted = drawn = ''; asset = natural = null; pic.removeAttribute('src'); pic.hidden = true; fought = false; if (shown) show(false); chip.hidden = band.hidden = strip.hidden = true; }

  // ---------- DM tools: the world file and who may move ----------
  const dmBox = $('dm-atlas');
  dmBox.innerHTML = `<h3>World atlas</h3><p class="note" id="dm-atlas-says"></p>
    <div class="row"><button type="button" id="dm-atlas-open" hidden>Open the atlas</button><button type="button" id="dm-atlas-load">Load a world file</button><input type="file" id="dm-atlas-file" accept="application/json,.json" hidden aria-label="World file"></div>
    <ul id="dm-atlas-problems" class="at-problems" hidden></ul>
    <label class="assign" id="dm-atlas-moves-row" hidden>On its maps, the party is moved by <select id="dm-atlas-moves"><option value="players">You and the players, each their own character</option><option value="dm">You alone</option></select></label>`;
  function settings() {
    const w = S().world, has = !!at && isDM();
    $('dm-atlas-open').hidden = $('dm-atlas-moves-row').hidden = !has;
    $('dm-atlas-says').textContent = has && w?.name ? `${w.name}: ${Object.keys(w.nodes).length} places and ${w.routes?.length ?? 0} routes.` : 'Maps with pins and roads, so the party can go from place to place and on journeys. Load a world file to begin.';
    $('dm-atlas-load').textContent = w?.id ? 'Load a newer world file' : 'Load a world file';
    $('dm-atlas-moves').value = S().settings?.atlasMoves ?? 'players';
  }
  $('dm-atlas-open').onclick = () => open();
  $('dm-atlas-moves').onchange = (ev) => setting('atlasMoves', ev.target.value);
  $('dm-atlas-load').onclick = () => $('dm-atlas-file').click();
  $('dm-atlas-file').onchange = async (ev) => {
    const f = ev.target.files[0], b = $('dm-atlas-load'), ul = $('dm-atlas-problems');
    ev.target.value = ''; if (!f) return;
    const say = (list) => { ul.hidden = !list.length; ul.innerHTML = list.map((x) => `<li>${esc(x)}</li>`).join(''); };
    say([]); b.disabled = true;
    try {
      let pack;
      try { pack = JSON.parse(await f.text()); } catch { throw { error: `${f.name} is not a world file: it is not JSON.` }; }
      await T().worldOp(pack);
      open();
    } catch (err) { const why = err?.problems ?? []; say(why.length ? ['This world file can\'t be used as it is.', ...why.slice(0, 12)] : [err?.error ?? err?.message ?? 'The world could not be loaded.']); }
    finally { b.disabled = false; }
  };
  return { sync, open, close, isOpen: () => shown, fresh };
}
