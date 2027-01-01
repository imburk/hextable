// The atlas and journeys (docs/specs/travel.md, stage W9; #2153; packages/client/atlas.js). Solo at 1280x800 and at 390x844 with touch, by the screen's own buttons: the DM loads a world file, takes the party to
// the keep, sets out by the road, camps, arrives at the port city, goes from pin to pin, into the tavern and out again. Then a hosted table, the DM on a desk and a player on a phone: the player is sent only the places
// they have been, moves their own character by a pin, and follows the journey; a place the DM alone knows never reaches them, in any frame or on the page.
// #2183: checks by the terrain's DC, the characters elsewhere in the party bar with a sheet to read, the Packs screen's world, the DM's mark of who watches, and a player who joins on the way.
// "Fight here" (#2177), at both sizes: a fight on the city plan from its bound map and from a ready map, back out to the pin, a journey stopped by a check, fought and travelled on; the player is offered none of it.
import { mkdirSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { scenario, wait, waitShown, shown, open, playSolo, calm, openTab, openArc, freeHero, closeMenu } from './lib.mjs';
import keep from '../../packages/rules/src/content/maps/keep.js';
import tavern from '../../packages/rules/src/content/maps/tavern.js';

// A picture of `w` by `h` pixels as a PNG: land, a coast and a river, so that the pins stand on something.
function picture(w, h, land, sea) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const coast = w * 0.82 + 30 * Math.sin(y / 40) + 14 * Math.sin(y / 13), river = h * 0.55 + 40 * Math.sin(x / 90);
    const c = x > coast || Math.abs(y - river) < 5 ? sea : land, t = Math.sin(x / 31) * Math.cos(y / 27) * 8, o = y * (w * 3 + 1) + 1 + x * 3;
    for (let i = 0; i < 3; i++) raw[o + i] = Math.max(0, Math.min(255, c[i] + t));
  }
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const part = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(raw)), part('IEND', Buffer.alloc(0))]).toString('base64');
}
const CANARY = 'Hollow of the Smoke Canary';
export function pack() {
  const k = structuredClone(keep), t = structuredClone(tavern);
  k.entries = [{ id: 'gate', name: 'The gatehouse', kind: 'gate' }]; k.starts = [...k.starts, { level: 'ground', q: -13, r: 1, entry: 'gate' }, { level: 'ground', q: -12, r: 1, entry: 'gate' }];
  t.entries = [{ id: 'door', name: 'The front door', kind: 'gate' }]; t.starts = [...t.starts, { level: 'ground', q: 0, r: 1, entry: 'door' }];
  return {
    format: 'hextable-world', v: 1, world: { id: 'smoke-country', name: 'The river country', version: 1, root: 'continent' },
    nodes: [
      { id: 'continent', kind: 'nav', scale: 'world', name: 'The river country', image: 'a1', size: [900, 640], miles: 10,
        pins: [{ id: 'p-keep', at: [210, 160], name: 'The keep', to: 'keep', entry: 'gate' }, { id: 'p-port', at: [690, 420], name: 'The port city', to: 'port' }, { id: 'p-cult', at: [420, 120], name: CANARY, to: 'cult' }] },
      { id: 'keep', kind: 'map', scale: 'tactical', parent: 'continent', name: 'The keep', map: 'keep-map' },
      { id: 'port', kind: 'nav', scale: 'city', parent: 'continent', name: 'The port city', image: 'a2', size: [800, 600], feet: 300,
        pins: [{ id: 'p-gate', at: [120, 200], name: 'The town gate' }, { id: 'p-tavern', at: [420, 260], name: 'The harbour tavern', to: 'tavern', entry: 'door' }, { id: 'p-quay', at: [600, 440], name: 'The quay' }] },
      { id: 'tavern', kind: 'map', scale: 'tactical', parent: 'port', name: 'The harbour tavern', map: 'tavern-map' },
      { id: 'cult', kind: 'scene', parent: 'continent', name: CANARY },
    ],
    routes: [
      { id: 'road', name: 'The old road', from: 'keep', to: { node: 'port', pin: 'p-gate' }, back: { node: 'keep', entry: 'gate' }, mode: 'foot', miles: 36, terrain: 'hill' },
      { id: 'ferry', name: 'The ferry', node: 'port', from: 'p-gate', to: 'p-quay', mode: 'boat', minutes: 20 },
    ],
    tables: [], maps: { 'keep-map': k, 'tavern-map': t },
    // The continent's picture is half the size its pins are counted in, as a DM who shrinks a picture leaves it.
    assets: { a1: { kind: 'image', data: picture(450, 320, [126, 150, 96], [70, 112, 140]) }, a2: { kind: 'image', data: picture(800, 600, [176, 160, 128], [70, 112, 140]) } },
  };
}
// The same country with fights to be had: a map bound to the city plan, a road whose check always finds wolves, and a track back where the DM rolls the check.
export function fightPack() {
  const p = pack(), port = p.nodes.find((n) => n.id === 'port'), road = p.routes.find((r) => r.id === 'road');
  port.terrain = 'urban'; port.battle = ['market-yard']; p.maps['market-yard'] = structuredClone(keep);
  road.encounters = { table: 'road-table', every: 240, roll: 'engine' };
  p.routes.push({ id: 'track', name: 'The goat track', from: 'port', to: 'keep', mode: 'foot', miles: 30, terrain: 'forest', encounters: { table: 'road-table', every: 240, roll: 'dm' } });
  p.tables = [{ id: 'road-table', name: 'On the road', die: '1d20', rows: [{ range: [1, 20], text: 'Wolves on the road.', foes: [{ monster: 'wolf', count: 2 }] }] }];
  return p;
}
const FILE = (of = pack) => ({ name: 'river.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(of())) });
const cardSays = (page, want) => wait(page, (w) => document.getElementById('at-card')?.textContent.includes(w), want, 15000);
const at = (page, id) => wait(page, (w) => window.hextable.state.place === w && !window.hextable.timeline.busy(), id, 20000);
// Where the travellers are drawn, as parts of the picture's width and height.
const traveller = () => { const q = document.getElementById('at-pic').getBoundingClientRect(), p = document.querySelector('#at-pins [data-trav]').getBoundingClientRect(); return [(p.left + p.width / 2 - q.left) / q.width, (p.top + p.height / 2 - q.top) / q.height]; };
// The sheet of a character elsewhere: on the screen, nothing on it to press but Close.
async function awaySheet(page, where) {
  await waitShown(page, '#away-sheet');
  const bad = await page.evaluate(() => {
    const d = document.getElementById('away-sheet'), r = d.getBoundingClientRect(), b = document.getElementById('away-body'), c = document.getElementById('away-close').getBoundingClientRect(), out = [];
    if (!d.open) out.push('not open');
    if (r.left < 0 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > innerHeight + 1) out.push('off the screen');
    if (b.scrollWidth > b.clientWidth + 1) out.push('it scrolls sideways');
    if (c.height < 43 || c.width < 43) out.push('Close is too small');
    if (d.querySelectorAll('button, input, select').length !== 1) out.push('there is something to press besides Close');
    if (!/can be read, not changed/.test(d.textContent) || !/HP \d+ \/ \d+/.test(d.textContent)) out.push(`it reads: ${d.textContent.slice(0, 200)}`);
    return out;
  });
  if (bad.length) throw new Error(`${where}: ${bad.join('; ')}`);
}

// Everything on the card and every pin whole on the screen, big enough for a thumb, nothing wider than its box.
async function sound(page, where) {
  const bad = await page.evaluate(() => {
    const out = [], a = document.getElementById('atlas'), r = a.getBoundingClientRect();
    if (r.left < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push('the atlas is off the screen');
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push('the page scrolls sideways');
    const c = document.getElementById('at-card'); if (c.scrollWidth > c.clientWidth + 1) out.push('the card scrolls sideways');
    for (const b of a.querySelectorAll('button')) { const q = b.getBoundingClientRect(); if (q.width && (q.height < 43 || q.width < 43)) out.push(`"${b.textContent.trim() || b.ariaLabel}" is ${Math.round(q.width)}x${Math.round(q.height)}`); }
    const pins = [...a.querySelectorAll('[data-pin]')].filter((p) => { const q = p.getBoundingClientRect(), s = document.getElementById('at-stage').getBoundingClientRect(); return q.left > s.left && q.right < s.right && q.top > s.top && q.bottom < s.bottom; });
    if (!pins.length) out.push('no pin is in view');
    return out;
  });
  if (bad.length) throw new Error(`${where}: ${bad.join('; ')}`);
}

async function load(page, press, of = pack) {
  await openTab(page, 'dm/map');
  await page.locator('#dm-atlas-load').scrollIntoViewIfNeeded();
  await page.setInputFiles('#dm-atlas-file', FILE(of));
  await waitShown(page, '#atlas', true, 20000);
  await wait(page, () => document.getElementById('at-pic').naturalWidth === 450 && !document.getElementById('at-pic').hidden, null, 15000);
  await press('[data-pin="p-keep"]');
  await press('#at-card [data-at="cut"]'); await cardSays(page, 'this map is lost'); await press('#at-card [data-at="cut"]');
  await at(page, 'keep');
}

export async function solo(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide', dir = process.env.SMOKE_SHOTS;
    if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = (n) => (dir ? page.screenshot({ path: `${dir}/travel-${n}-${tag}.png` }) : null);
      const press = async (sel) => { const l = page.locator(sel).first(); await (touch ? l.tap({ timeout: 10000 }) : l.click({ timeout: 10000 })); };
      await run.do('a file that is no world is refused in words; a world file loads, the atlas opens, and the party is taken to the keep (the old map asked about first)', async () => {
        await open(page, url); await playSolo(page); await calm(page);
        await openTab(page, 'dm/map');
        await page.setInputFiles('#dm-atlas-file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{ no') });
        await wait(page, () => /not a world file/.test(document.getElementById('dm-atlas-problems').textContent));
        await shot('0-tools');
        await load(page, press);
        if (await shown(page, '#atlas')) throw new Error('the atlas covers the battle map');
        await waitShown(page, '#btn-atlas');
        await openTab(page, 'dm'); await press('#dm-travel'); await waitShown(page, '#atlas'); await press('#at-close'); await waitShown(page, '#atlas', false);
      });
      await run.do('from the keep, the port\'s pin offers the road: the pace, the time, one tap to set out', async () => {
        await press('#btn-atlas'); await waitShown(page, '#atlas');
        await shot('1-continent'); await sound(page, 'the continent');
        await press('[data-pin="p-port"]'); await press('#at-card [data-at="way"]');
        await cardSays(page, '12 hours'); await cardSays(page, '18 hours'); await shot('2-setout'); await sound(page, 'setting out');
        const fast = await page.locator('#at-card [data-pace="fast"]').isDisabled(); if (!fast) throw new Error('Fast is offered on a hill road');
        await press('#at-card [data-at="setout"]');
        await wait(page, () => window.hextable.state.journey?.total === 720, null, 15000);
      });
      await run.do('on the road: the scene has its header, the journey runs to the day\'s end, camp, and on to the port city', async () => {
        await waitShown(page, '#sc-journey', true, 10000); await shot('3-road');
        await press('#sc-journey button'); await waitShown(page, '#atlas');
        await press('#at-card .at-checks summary'); await cardSays(page, 'Survival, DC 10'); await cardSays(page, 'Survival, DC 15'); await cardSays(page, 'Perception, DC 15');
        await press('#at-card [data-at="check"][data-key="navigate"]'); await cardSays(page, 'against 10,');
        await shot('3b-checks'); await sound(page, 'the checks');
        await press('#at-card [data-at="step"]'); await cardSays(page, 'Make camp'); await cardSays(page, 'Push on an hour');
        await shot('4-evening'); await sound(page, 'the evening');
        await press('#at-card [data-at="camp"]'); await cardSays(page, 'Travel on and arrive');
        await press('#at-card [data-at="step"]'); await at(page, 'port');
        await waitShown(page, '#atlas'); await cardSays(page, 'The town gate');
      });
      await run.do('in the city: from pin to pin with the time it takes, into the tavern, and out again', async () => {
        await wait(page, () => document.getElementById('at-pic').naturalWidth === 800, null, 15000);
        await press('[data-pin="p-quay"]'); await cardSays(page, '20 min'); await shot('5-city'); await sound(page, 'the city');
        const t0 = await page.evaluate(() => window.hextable.state.clock);
        await press('#at-card [data-at="jump"]');
        await wait(page, (t) => window.hextable.state.clock === t + 20 && Object.values(window.hextable.state.world.at).every((p) => p === 'p-quay'), t0, 15000);
        await press('[data-pin="p-tavern"]'); await press('#at-card [data-at="jump"]');
        await wait(page, () => Object.values(window.hextable.state.world.at).every((p) => p === 'p-tavern'), null, 15000);
        const in_ = page.locator('#at-card [aria-label="Who goes in"] button');      // #2187: who goes in is chosen at the door, all at first
        if (await in_.count() !== 4) throw new Error(`Go in has ${await in_.count()} chips`);
        for (const id of ['cleric', 'wizard']) await press(`#at-card [aria-label="Who goes in"] [data-id="${id}"]`);
        await press('#at-card [data-at="enter"]'); await at(page, 'tavern');
        const inside = await page.evaluate(() => Object.values(window.hextable.state.entities).filter((e) => e.side === 'party').map((e) => e.id).sort().join());
        if (inside !== 'fighter,rogue') throw new Error(`inside: ${inside}`);
        await waitShown(page, '#atlas', false);
        await press('#btn-atlas'); await waitShown(page, '#atlas'); await press('#at-card [data-at="leave"]'); await at(page, 'port');
        await waitShown(page, '#atlas');
        await press('#at-places'); await cardSays(page, 'kept as they left it'); await shot('6-places'); await sound(page, 'the places');
      });
      await run.do('back to the keep after twelve days: "Arrive now" asks what became of it, and arrives with the DM\'s answer', async () => {
        for (let i = 0; i < 12; i++) { const t = await page.evaluate(() => window.hextable.state.clock); await page.evaluate(() => window.hextable.act({ type: 'advanceTime', minutes: 1440 })); await wait(page, (x) => window.hextable.state.clock === x + 1440, t, 10000); }
        await press('#at-card [data-at="back"]'); await press('#at-card [data-at="way"][data-route="road"]'); await press('#at-card [data-at="setout"]');
        await wait(page, () => !!window.hextable.state.journey && !window.hextable.timeline.busy(), null, 15000);
        await press('#sc-journey button'); await press('#at-card .at-end summary'); await press('#at-card [data-at="now"]');
        await cardSays(page, 'Is it as they left it?'); await shot('7-stale'); await sound(page, 'the question');
        if (!(await page.evaluate(() => !!window.hextable.state.journey && window.hextable.state.parked.keep.stale !== null))) throw new Error('it was answered for the DM');
        await press('#at-card [data-at="now"][data-stale="reset"]'); await at(page, 'keep');
      });
      await run.do('stopped on the way, the DM takes them anywhere: a place\'s row and its pin both offer it, and it works (#2158)', async () => {
        await waitShown(page, '#atlas', false); await press('#btn-atlas'); await waitShown(page, '#atlas');
        await press('#at-card [data-at="way"][data-route="road"]'); await press('#at-card [data-at="setout"]');
        await wait(page, () => !!window.hextable.state.journey && !window.hextable.timeline.busy(), null, 15000);
        await press('#sc-journey button'); await press('#at-card .at-end summary'); await press('#at-card [data-at="halt"]');
        await cardSays(page, 'tap a pin or Places');
        await press('#at-places'); await press('#at-card [data-at="place"][data-node="port"]');
        await page.locator('#at-card [data-at="cut"][data-node="port"]').waitFor({ timeout: 10000 });
        await press('#at-card [data-at="back"]'); await press('[data-pin="p-port"]'); await shot('8-halted'); await sound(page, 'stopped on the way');
        await press('#at-card [data-at="cut"]'); await at(page, 'port');
        if (await page.evaluate(() => !!window.hextable.state.journey)) throw new Error('the journey goes on');
      });
      await run.do('a split party: those elsewhere are in the party bar, by their place, with a sheet that is read and not changed', async () => {
        const two = await page.evaluate(() => Object.values(window.hextable.state.entities).filter((e) => e.side === 'party').map((e) => e.id).slice(0, 2));
        await page.evaluate((who) => window.hextable.act({ type: 'loadMap', node: 'tavern', who, stale: 'keep' }), two); await at(page, 'tavern');
        await openArc(page);
        const rows = page.locator('#menu-root #party .pr.away');
        await rows.first().waitFor({ timeout: 10000 });
        if (await rows.count() !== 2 || !/At the port city/.test(await rows.first().textContent())) throw new Error(`the party bar: ${await page.locator('#party').textContent()}`);
        await rows.first().scrollIntoViewIfNeeded(); await shot('9-party-bar');
        await press('#menu-root #party .pr.away'); await awaySheet(page, 'the away sheet'); await shot('10-away-sheet');
        await press('#away-close'); await waitShown(page, '#away-sheet', false); await closeMenu(page);
      });
      await run.do('the Packs screen lists the world that is loaded, and says what is wrong with a file that is none', async () => {
        await openTab(page, 'dm/file'); await press('#pm-open');
        await wait(page, () => /The river country, version 1/.test(document.getElementById('pm-world')?.textContent ?? ''));
        await page.setInputFiles('#pm-world-file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{ no') });
        await wait(page, () => /not a world file/.test(document.getElementById('pm-world-wrong')?.textContent ?? ''));
        await page.locator('#pm-world').scrollIntoViewIfNeeded(); await shot('11-packs');
      });
      await run.do('and a fresh table loads a world from the Packs screen', async () => {
        const ctx2 = await browser.newContext(opts);
        try {
          const two = await ctx2.newPage(); run.watch(two, ' (fresh table)');
          await open(two, url); await playSolo(two); await calm(two); await openTab(two, 'dm/file');
          await two.locator('#pm-open').click();
          await wait(two, () => /No world is loaded/.test(document.getElementById('pm-world')?.textContent ?? ''));
          await two.setInputFiles('#pm-world-file', FILE());
          await wait(two, () => /The river country, version 1.*5 places, 2 battle maps, 2 routes/.test(document.getElementById('pm-world')?.textContent ?? ''), null, 20000);
          if (dir) await two.screenshot({ path: `${dir}/travel-12-packs-loaded-${tag}.png` });
        } finally { await ctx2.close(); }
      });
    } finally { await ctx.close(); }
  });
}

// "Fight here" (Decision 7; #2177), by the screen's own buttons. The fight itself is ended by the engine's action: how a fight is played is other passes' business.
export async function fights(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide', dir = process.env.SMOKE_SHOTS;
    if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = (n) => (dir ? page.screenshot({ path: `${dir}/fight-${n}-${tag}.png` }) : null);
      const press = async (sel) => { const l = page.locator(sel).first(); await (touch ? l.tap({ timeout: 10000 }) : l.click({ timeout: 10000 })); };
      const S = (f, a) => page.evaluate(f, a);
      const still = () => wait(page, () => !window.hextable.timeline.busy(), null, 30000);
      const fighting = () => wait(page, () => !!window.hextable.state.encounter && !window.hextable.timeline.busy(), null, 30000);
      const over = async () => { await S(() => window.hextable.act({ type: 'endEncounter' })); await wait(page, () => !window.hextable.state.encounter && !window.hextable.timeline.busy(), null, 30000); };
      const wolves = () => S(() => Object.values(window.hextable.state.entities).filter((e) => e.tpl === 'wolf').length);
      const sites = () => S(() => Object.values(window.hextable.state.world.nodes).filter((n) => n.site).length);
      const onSite = () => wait(page, () => window.hextable.state.world.nodes[window.hextable.state.place]?.site === true && !window.hextable.timeline.busy(), null, 30000);
      const openAtlas = async () => { await still(); await waitShown(page, '#btn-atlas'); await press('#btn-atlas'); await waitShown(page, '#atlas'); };
      await run.do('the city plan: "Fight here" lists the map bound to it first, then the ready maps that fit, each marked', async () => {
        await open(page, url); await playSolo(page); await calm(page); await load(page, press, fightPack);
        await openAtlas(); await press('#at-places'); await press('#at-card [data-at="place"][data-node="port"]'); await press('#at-card [data-at="cut"][data-node="port"]'); await at(page, 'port');
        await wait(page, () => document.getElementById('at-pic').naturalWidth === 800, null, 15000);
        await press('[data-pin="p-quay"]'); await press('#at-card [data-at="jump"]');
        await wait(page, () => Object.values(window.hextable.state.world.at).every((p) => p === 'p-quay'), null, 15000);
        await shot('1-city');
        await press('#at-card [data-at="fight"]'); await cardSays(page, 'fits town streets');
        const keys = await S(() => [...document.querySelectorAll('#at-card [data-at="ground"]')].map((b) => b.dataset.key));
        if (keys[0] !== 'map:market-yard' || keys.length < 7) throw new Error(`the maps offered: ${keys}`);
        await shot('2-chooser'); await sound(page, 'the chooser');
      });
      await run.do('two wolves are named, the bound map tapped: the party is on it and the fight is on', async () => {
        await press('#at-card .at-foes summary'); await page.fill('#at-card [data-in="foe"]', 'wolf');
        await press('#at-card [data-at="foe-add"][data-monster="wolf"]'); await page.fill('#at-card [data-in="foe"]', 'wolf'); await press('#at-card [data-at="foe-add"][data-monster="wolf"]');
        await cardSays(page, 'Foes: Wolf \u00d7 2'); await shot('3-foes'); await sound(page, 'naming the foes');
        await press('#at-card [data-at="ground"][data-key="map:market-yard"]'); await onSite(); await fighting(); await waitShown(page, '#atlas', false);
        if (await wolves() !== 2) throw new Error(`${await wolves()} wolves`);
        await shot('4-fight');
      });
      await run.do('after the fight, "Go out" returns to the pin, and the place is gone', async () => {
        await over(); await openAtlas(); await cardSays(page, 'Keep this place'); await shot('5-go-out'); await sound(page, 'going out');
        await press('#at-card [data-at="leave"]'); await at(page, 'port');
        if (await sites() || !(await S(() => Object.values(window.hextable.state.world.at).every((p) => p === 'p-quay')))) throw new Error('not back at the quay, or the place is still there');
      });
      await run.do('"Draw one now": a blank square map at the quay, and the editor opens on it (#2229)', async () => {
        await waitShown(page, '#atlas'); await press('[data-pin="p-quay"]'); await press('#at-card [data-at="fight"]');
        await press('#at-card [data-at="ground"][data-key="drawn:square"]'); await onSite(); await waitShown(page, '#editor');
        if (await S(() => !!window.hextable.state.encounter || window.hextable.state.map.grid !== 'square')) throw new Error('not a blank square map with no fight');
        await shot('10-drawn'); await press('#ed-done'); await openAtlas(); await press('#at-card [data-at="leave"]'); await at(page, 'port');
      });
      await run.do('a ready map from the pin, no foes named: they go there with no fight; the tick keeps the place, with a pin of its own', async () => {
        await waitShown(page, '#atlas'); await press('[data-pin="p-quay"]'); await press('#at-card [data-at="fight"]');
        await press('#at-card [data-at="ground"][data-key="stock:undercroft"]'); await onSite(); await waitShown(page, '#atlas', false);
        if (await S(() => !!window.hextable.state.encounter)) throw new Error('a fight with nobody to fight');
        await openAtlas(); await press('#at-card .at-keep'); await press('#at-card [data-at="leave"]'); await at(page, 'port');
        const kept = await S(() => Object.values(window.hextable.state.world.nodes).filter((n) => n.added && !n.site).length);
        if (kept !== 1) throw new Error(`${kept} places kept`);
      });
      await run.do('a scene offers "Fight here" (#2229)', async () => {
        await S(() => window.hextable.act({ type: 'nodeAdd', node: { name: 'The council', kind: 'scene', parent: 'port' } })); await still();
        await S(() => window.hextable.act({ type: 'loadMap', node: Object.values(window.hextable.state.world.nodes).find((n) => n.name === 'The council').id })); await still();
        if (!(await shown(page, '#atlas'))) await openAtlas();
        await press('#at-card [data-at="fight"]'); await cardSays(page, 'Ready maps'); await shot('11-scene'); await press('#at-card [data-at="back"]');
        await press('#at-places'); await press('#at-card [data-at="place"][data-node="port"]'); await press('#at-card [data-at="cut"][data-node="port"]'); await at(page, 'port');
      });
      await run.do('on the road the check finds wolves: the journey bar says so, with Fight here and Skip', async () => {
        await waitShown(page, '#atlas'); await press('#at-card [data-at="back"]').catch(() => {});
        await press('#at-card [data-at="way"][data-route="road"]'); await press('#at-card [data-at="setout"]');
        await wait(page, () => !!window.hextable.state.journey && !window.hextable.timeline.busy(), null, 15000);
        await press('#sc-journey button'); await press('#at-card [data-at="step"]');
        await cardSays(page, 'Wolves on the road.'); await cardSays(page, 'Skip it');
        await shot('6-stopped'); await sound(page, 'stopped by wolves');
        await press('#at-close'); await wait(page, () => /foes ahead/.test(document.getElementById('sc-journey').textContent)); await shot('6b-strip'); await press('#sc-journey button');
      });
      await run.do('Fight here takes the wolves as found; after the fight "Travel on" goes back to the road', async () => {
        await press('#at-card [data-at="fight"]'); await cardSays(page, 'Foes: Wolf \u00d7 2'); await shot('7-road-chooser'); await sound(page, 'the chooser on the road');
        await press('#at-card [data-at="ground"][data-key="stock:forest-road"]'); await onSite(); await fighting();
        if (await wolves() !== 2) throw new Error(`${await wolves()} wolves`);
        await over();
        await wait(page, () => document.getElementById('btn-atlas').textContent === 'Travel on', null, 10000);
        await openAtlas(); await cardSays(page, 'off the road'); await shot('8-resume'); await sound(page, 'back to the road');
        await press('#at-card [data-at="resume"]');
        await wait(page, () => window.hextable.state.place === '@road' && window.hextable.state.journey.done === 240 && !window.hextable.timeline.busy(), null, 20000);
        if (await sites()) throw new Error('the place beside the road is still there');
      });
      await run.do('"Skip to the arrival" asks first: one tap passes no time, the second arrives', async () => {
        await press('#sc-journey button'); await press('#at-card .at-end summary');
        const t0 = await S(() => window.hextable.state.clock);
        await press('#at-card [data-at="time"]'); await cardSays(page, 'Tap again'); await shot('9-skip'); await sound(page, 'skipping');
        await page.waitForTimeout(400);
        if (await S((t) => !window.hextable.state.journey || window.hextable.state.clock !== t, t0)) throw new Error('one tap passed the time');
        await press('#at-card [data-at="time"]'); await at(page, 'keep');
      });
      await run.do('where the DM rolls the check: the table\'s rows are offered, and "Nothing" travels on', async () => {
        await openAtlas(); await press('#at-places'); await press('#at-card [data-at="place"][data-node="port"]'); await press('#at-card [data-at="goto"], #at-card [data-at="cut"][data-node="port"]'); await at(page, 'port');
        await press('#at-card [data-at="way"][data-route="track"]'); await press('#at-card [data-at="setout"]');
        await wait(page, () => !!window.hextable.state.journey && !window.hextable.timeline.busy(), null, 15000);
        // They have walked a day already: a Long Rest first, or the card offers only camp and pushing on.
        await press('#sc-journey button'); await press('#at-card [data-at="camp"]'); await press('#at-card [data-at="step"]');
        await cardSays(page, 'Your call'); await cardSays(page, '1 to 20: Wolves on the road.'); await shot('10-own-roll'); await sound(page, 'the DM\'s own roll');
        await press('#at-card [data-at="fight"][data-row="0"]'); await cardSays(page, 'Foes: Wolf \u00d7 2'); await press('#at-card [data-at="back"]');
        await press('#at-card [data-at="step"]');
        await wait(page, () => window.hextable.state.journey.done > 240 && !window.hextable.timeline.busy(), null, 15000);
      });
    } finally { await ctx.close(); }
  });
}

// The atlas editor (W9b, #2163): the DM's Edit mode, by the screen's own taps and a real drag. `spot` is the place on the page of a point of the picture.
const spot = (page, x, y) => page.evaluate(([a, b]) => { const q = document.getElementById('at-pic').getBoundingClientRect(), n = window.hextable.state.world.nodes, name = document.querySelector('#at-crumbs [aria-current]').textContent, size = Object.values(n).find((z) => z.name === name).size; return { x: q.left + (a * q.width) / size[0], y: q.top + (b * q.height) / size[1] }; }, [x, y]);
const PNG = (name, w, h) => ({ name, mimeType: 'image/png', buffer: Buffer.from(picture(w, h, [150, 140, 110], [70, 112, 140]), 'base64') });
const nodeNamed = (page, name) => page.evaluate((w) => Object.values(window.hextable.state.world.nodes).find((n) => n.name === w) ?? null, name);
async function solidEdit(page, where) {
  await sound(page, where);
  const bad = await page.evaluate(() => [...document.querySelectorAll('#at-card :is(input:not([type=checkbox]), select)')].filter((e) => { const q = e.getBoundingClientRect(); return q.height < 43 || q.right > innerWidth; }).map((e) => e.dataset.ed));
  if (bad.length) throw new Error(`${where}: too small or off the screen: ${bad.join(', ')}`);
}

export async function editor(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide', dir = process.env.SMOKE_SHOTS;
    if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext({ ...opts, acceptDownloads: true });
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = (n) => (dir ? page.screenshot({ path: `${dir}/atlas-edit-${n}-${tag}.png` }) : null);
      const press = async (sel) => { const l = page.locator(sel).first(); await (touch ? l.tap({ timeout: 10000 }) : l.click({ timeout: 10000 })); };
      const tapAt = async (x, y) => { const q = await spot(page, x, y); await (touch ? page.touchscreen.tap(q.x, q.y) : page.mouse.click(q.x, q.y)); };
      const drop = async (x, y, name, to) => { await tapAt(x, y); await page.fill('#at-card [data-ed="name"]', name); if (to) await page.selectOption('#at-card [data-ed="to"]', { label: to }); };
      let file;
      await run.do('Edit, and a map added from a picture under the continent, looked at as soon as it is there', async () => {
        await open(page, url); await playSolo(page); await calm(page); await load(page, press);
        await press('#btn-atlas'); await waitShown(page, '#atlas'); await press('#at-edit'); await cardSays(page, 'Editing The river country');
        await shot('1-edit'); await solidEdit(page, 'the editor');
        await page.setInputFiles('#at-file', PNG('salt-marsh.png', 500, 400));
        await wait(page, () => document.querySelector('#at-card [data-ed="name"]')?.value === 'Salt marsh'); await shot('2-add'); await solidEdit(page, 'adding a map');
        await page.selectOption('#at-card [data-ed="scale"]', 'region'); await press('#at-card [data-at="ed-add"]');
        await wait(page, () => /Salt marsh/.test(document.querySelector('#at-crumbs [aria-current]').textContent) && document.getElementById('at-pic').naturalWidth === 500 && !document.getElementById('at-pic').hidden, null, 15000);
        const n = await nodeNamed(page, 'Salt marsh'); if (n.parent !== 'continent' || n.scale !== 'region' || n.size.join() !== '500,400') throw new Error(JSON.stringify(n));
      });
      await run.do('three pins dropped by a tap, one led to a battle map by its front door; a pin with no name is refused on the card', async () => {
        await tapAt(120, 100); await press('#at-card [data-at="ed-pin"]'); await cardSays(page, 'needs a name'); await press('#at-card [data-at="ed-home"]');
        await drop(120, 100, 'The causeway'); await shot('3-pin'); await press('#at-card [data-at="ed-pin"]');
        await wait(page, () => document.querySelectorAll('#at-pins [data-pin]').length === 1);
        await drop(380, 120, 'The heron inn', 'The harbour tavern (The port city)'); await page.selectOption('#at-card [data-ed="entry"]', 'door'); await shot('4-lead'); await solidEdit(page, 'a new pin'); await press('#at-card [data-at="ed-pin"]');
        await wait(page, () => document.querySelectorAll('#at-pins [data-pin]').length === 2);
        await drop(250, 300, 'The old mere'); await press('#at-card [data-at="ed-pin"]');
        await wait(page, () => document.querySelectorAll('#at-pins [data-pin]').length === 3);
        const p = (await nodeNamed(page, 'Salt marsh')).pins; if (p[1].to !== 'tavern' || p[1].entry !== 'door' || Math.hypot(p[0].at[0] - 120, p[0].at[1] - 100) > 2) throw new Error(JSON.stringify(p));
      });
      await run.do('a pin dragged goes where it is let go, the map does not move under it, and one Undo puts it back', async () => {
        const a = await spot(page, 250, 300), b = await spot(page, 200, 330), before = await spot(page, 0, 0);
        if (touch) {
          const cdp = await ctx.newCDPSession(page), send = (type, q) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: q ? [{ x: q.x, y: q.y }] : [] });
          await send('touchStart', a); for (let i = 1; i <= 6; i++) await send('touchMove', { x: a.x + ((b.x - a.x) * i) / 6, y: a.y + ((b.y - a.y) * i) / 6 }); await page.waitForTimeout(200); await send('touchMove', b); await send('touchEnd');   // held still first: a fling ate the next tap's click (Chrome 159)
        } else { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up(); }
        const mere = (x, y) => wait(page, ([u, v]) => { const p = Object.values(window.hextable.state.world.nodes).find((n) => n.name === 'Salt marsh').pins.find((q) => q.name === 'The old mere').at; return Math.hypot(p[0] - u, p[1] - v) < 3; }, [x, y], 10000);
        await mere(200, 330);
        const after = await spot(page, 0, 0); if (Math.hypot(after.x - before.x, after.y - before.y) > 1) throw new Error('the map moved with the pin');
        await page.evaluate(() => document.getElementById('dm-undo').click()); await mere(250, 300);
      });
      await run.do('the scale by two taps and a distance; a route by two taps takes its miles from it', async () => {
        await press('#at-card [data-at="ed-measure"]'); await tapAt(50, 200); await cardSays(page, 'the second one'); await tapAt(450, 200);
        await page.fill('#at-card [data-ed="far"]', '40'); await shot('5-scale'); await solidEdit(page, 'the scale'); await press('#at-card [data-at="ed-scale"]');
        await cardSays(page, '50 miles across');
        await press('#at-card [data-at="ed-draw"]'); await cardSays(page, 'starts at'); await tapAt(120, 100); await cardSays(page, 'From The causeway'); await tapAt(380, 120);
        await cardSays(page, 'miles by the map'); await page.fill('#at-card [data-ed="name"]', 'The plank road'); await shot('6-route'); await solidEdit(page, 'a route'); await press('#at-card [data-at="ed-route"]');
        await wait(page, () => window.hextable.state.world.routes.some((r) => r.name === 'The plank road' && r.scaled && Math.abs(r.miles - 26.1) < 0.4), null, 10000);
        await press('#at-card .at-more summary'); await press('#at-card [data-at="ed-line"]');
        await page.fill('#at-card [data-ed="far"]', '3'); await page.selectOption('#at-card [data-ed="unit"]', 'hours'); await press('#at-card [data-at="ed-route"]');
        await wait(page, () => window.hextable.state.world.routes.some((r) => r.name === 'The plank road' && r.hours === 3 && r.miles === undefined), null, 10000);
      });
      await run.do('a route takes an encounter table, its creatures found by name, and a pin a fight map (#2357)', async () => {
        await press('#at-card .at-more summary'); await press('#at-card [data-at="ed-line"]'); await press('#at-card [data-at="ed-table"]'); await cardSays(page, 'Encounters: The plank road');
        await page.fill('#at-card [data-row="1"][data-col="q"]', 'wolf'); await press('#at-card [data-found="1"] [data-monster="wolf"]'); await press('#at-card [data-row="1"] ~ * [data-at="ed-more"], #at-card [data-at="ed-more"]');
        await page.fill('#at-card [data-row="1"][data-col="text"]', 'Wolves in the reeds.'); await cardSays(page, '1 in 4'); await shot('6b-table'); await solidEdit(page, 'an encounter table');
        await press('#at-card [data-at="ed-tabled"]');
        // The way takes 3 hours, so a new table starts at half of it: every 4 hours would never roll (#2361).
        await wait(page, () => { const w = window.hextable.state.world, r = w.routes.find((x) => x.name === 'The plank road'), t = w.tables.find((x) => x.id === r.encounters?.table); return r.encounters?.every === 90 && t?.die === '1d4' && t.rows[1].foes[0].monster === 'wolf' && t.rows[1].foes[0].count === 2; }, null, 10000);
        await tapAt(250, 300); await page.selectOption('#at-card [data-ed="battle"]', 'tavern'); await shot('6c-fight-map'); await solidEdit(page, 'a fight map'); await press('#at-card [data-at="ed-pin"]');
        await wait(page, () => Object.values(window.hextable.state.world.nodes).find((n) => n.name === 'Salt marsh').pins.find((q) => q.name === 'The old mere').battle?.join() === 'tavern-map', null, 10000);
      });
      await run.do('what is typed is not lost by a tap elsewhere; a pin is removed with its route by two taps, and put back by Undo', async () => {
        await tapAt(250, 300); await page.fill('#at-card [data-ed="name"]', 'The black mere'); await tapAt(60, 350); await cardSays(page, 'Save this pin first');
        if (await page.inputValue('#at-card [data-ed="name"]') !== 'The black mere') throw new Error('the name typed is gone');
        await press('#at-card [data-at="ed-pin"]'); await wait(page, () => /The black mere/.test(document.getElementById('at-pins').innerHTML));
        await tapAt(120, 100); await press('#at-card [data-at="ed-unpin"]'); await cardSays(page, 'its route goes too'); await press('#at-card [data-at="ed-unpin"]');
        await wait(page, () => !window.hextable.state.world.routes.some((r) => r.name === 'The plank road'), null, 10000);
        await page.evaluate(() => document.getElementById('dm-undo').click());
        await wait(page, () => window.hextable.state.world.routes.some((r) => r.name === 'The plank road'), null, 10000);
      });
      await run.do('Save the atlas writes a world file', async () => {
        const got = page.waitForEvent('download', { timeout: 20000 }); await press('#at-card [data-at="ed-save"]');
        const d = await got; if (d.suggestedFilename() !== 'smoke-country.hextable-world.json') throw new Error(d.suggestedFilename());
        file = readFileSync(await d.path()); await cardSays(page, 'Saved as'); await shot('7-saved');
        await press('#at-edit'); if (await shown(page, '#at-card [data-at^="ed-"]')) throw new Error('Done did not end Edit');
      });
      await run.do('and a fresh table takes the file, with the map, its pins and its route', async () => {
        const ctx2 = await browser.newContext(opts);
        try {
          const two = await ctx2.newPage(); run.watch(two, ' (fresh table)');
          await open(two, url); await playSolo(two); await calm(two); await openTab(two, 'dm/map');
          await two.setInputFiles('#dm-atlas-file', { name: 'saved.json', mimeType: 'application/json', buffer: file }); await waitShown(two, '#atlas', true, 20000);
          const n = await nodeNamed(two, 'Salt marsh'), r = await two.evaluate(() => window.hextable.state.world.routes.find((x) => x.name === 'The plank road'));
          if (n?.pins.map((p) => p.name).join() !== 'The causeway,The heron inn,The black mere' || n.pins[1].to !== 'tavern' || n.miles !== 10 || r?.hours !== 3) throw new Error(JSON.stringify([n, r]));
        } finally { await ctx2.close(); }
      });
      await run.do('a table with no world begins one from a picture', async () => {
        const ctx3 = await browser.newContext(opts);
        try {
          const three = await ctx3.newPage(); run.watch(three, ' (no world)');
          await open(three, url); await playSolo(three); await calm(three); await openTab(three, 'dm/map');
          await three.setInputFiles('#dm-atlas-picture', PNG('my-land.png', 300, 200)); await waitShown(three, '#atlas', true, 20000);
          await cardSays(three, 'The first map of your atlas'); if (dir) await three.screenshot({ path: `${dir}/atlas-edit-8-begin-${tag}.png` });
          if ((await nodeNamed(three, 'My land'))?.parent !== undefined) throw new Error('it has a place above it');
        } finally { await ctx3.close(); }
      });
      await run.do('a pin leads to the map in play, which becomes the place in play, and to a ready map; going out parks the first (#2308)', async () => {
        const ctx4 = await browser.newContext(opts);
        try {
          const four = await ctx4.newPage(); run.watch(four, ' (own maps)');
          const hit = async (sel) => { const l = four.locator(sel).first(); await (touch ? l.tap({ timeout: 10000 }) : l.click({ timeout: 10000 })); };
          const pinTo = async (x, y, to, name) => { const q = await spot(four, x, y); await (touch ? four.touchscreen.tap(q.x, q.y) : four.mouse.click(q.x, q.y)); await four.selectOption('#at-card [data-ed="to"]', to); if (name) await four.fill('#at-card [data-ed="name"]', name); if (await four.locator('#at-pins [data-pin]').count()) await solidEdit(four, `a pin to ${to}`); await hit('#at-card [data-at="ed-pin"]'); };
          await open(four, url); await playSolo(four); await calm(four); await openTab(four, 'dm/map');
          await four.setInputFiles('#dm-atlas-picture', PNG('my-land.png', 300, 200)); await waitShown(four, '#atlas', true, 20000);
          await cardSays(four, 'The first map of your atlas'); await hit('#at-card [data-at="ed-home"]');
          await wait(four, () => document.getElementById('at-pic').naturalWidth === 300 && !document.getElementById('at-pic').hidden, null, 15000);
          await pinTo(80, 80, '@play', 'Goblin Hollow');
          await wait(four, () => window.hextable.state.place === 'goblin-hollow', null, 10000);
          await pinTo(220, 130, '@stock:cave');
          await wait(four, () => !!window.hextable.state.parked?.['hollow-deep-cave']?.map, null, 10000);
          const led = (await nodeNamed(four, 'My land')).pins.map((p) => p.to).join();
          if (led !== 'goblin-hollow,hollow-deep-cave') throw new Error(`the pins lead to ${led}`);
          await cardSays(four, 'this pin leads to it'); if (dir) await four.screenshot({ path: `${dir}/atlas-edit-9-own-maps-${tag}.png` });
          await hit('#at-edit'); await hit('#at-card [data-at="leave"]');
          await wait(four, () => !!window.hextable.state.parked?.['goblin-hollow'] && window.hextable.state.place === 'my-land', null, 10000);
          await hit('#at-places'); await hit('#at-card [data-at="place"][data-node="my-land"]'); await hit('#at-card [data-at="ed-here"]'); await cardSays(four, 'Tap the map where it is');
          // #2318: a place made at the table is renamed, and removed by two taps.
          await hit('#at-edit'); await hit('#at-places'); await hit('#at-card [data-at="place"][data-node="hollow-deep-cave"]');
          await four.fill('#at-card [data-in="rename"]', 'The wet cave'); if (dir) await four.screenshot({ path: `${dir}/atlas-edit-10-made-place-${tag}.png` }); await solidEdit(four, 'a made place');
          await hit('#at-card [data-at="rename"]'); await wait(four, () => window.hextable.state.world.nodes['hollow-deep-cave'].name === 'The wet cave', null, 10000);
          await hit('#at-card [data-at="unmake"]'); await cardSays(four, 'its map is lost'); await hit('#at-card [data-at="unmake"]');
          await wait(four, () => !window.hextable.state.world.nodes['hollow-deep-cave'] && !window.hextable.state.parked?.['hollow-deep-cave'], null, 10000);
        } finally { await ctx4.close(); }
      });
    } finally { await ctx.close(); }
  });
}

export async function table(browser, url) {
  await scenario('travel: a hosted table, a player on a phone', async (run) => {
    const dir = process.env.SMOKE_SHOTS;
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage(), frames = [];
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      phone.on('websocket', (ws) => ws.on('framereceived', (f) => frames.push(String(f.payload))));
      const click = (sel) => host.locator(sel).first().click({ timeout: 10000 }), tap = (sel) => phone.locator(sel).first().tap({ timeout: 10000 });
      const shot = (n) => (dir ? phone.screenshot({ path: `${dir}/travel-${n}-player.png` }) : null);
      const leaked = () => phone.evaluate((c) => document.documentElement.innerHTML.includes(c) || JSON.stringify(window.hextable.state).includes(c), CANARY);
      let me;
      await run.do('a table is hosted, and the phone sits down with a hero', async () => {
        await open(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url); await phone.fill('#lobby-name', 'Smoke Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await openTab(host, 'dm'); await waitShown(host, '#dm'); await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false); await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        const b = await freeHero(phone); me = b.id; await b.claim('tap'); await closeMenu(phone);
        await wait(phone, (i) => !!window.hextable.state.entities[i].owner, me);
        if (await shown(phone, '#btn-atlas')) throw new Error('an atlas button with no atlas');
      });
      await run.do('the DM loads the world and goes to the keep: the player has the keep\'s pin, and no other', async () => {
        await load(host, click, fightPack); await at(host, 'keep');
        await waitShown(phone, '#btn-atlas', true, 15000); await tap('#btn-atlas'); await waitShown(phone, '#atlas');
        const pins = await phone.$$eval('#at-pins [data-pin]', (l) => l.map((p) => p.getAttribute('aria-label')));
        if (pins.length !== 1 || !pins[0].startsWith('The keep')) throw new Error(`the player's pins: ${pins.join(' | ')}`);
        if (await phone.locator('#at-card [data-at="way"], #at-card [data-at="leave"], #at-card [data-at="cut"]').count()) throw new Error('the player is offered what is the DM\'s');
        await wait(phone, () => document.getElementById('at-pic').naturalWidth === 450, null, 15000);
        const spot = () => { const q = document.getElementById('at-pic').getBoundingClientRect(), p = [...document.querySelectorAll('#at-pins [data-pin]')].find((x) => x.getAttribute('aria-label').startsWith('The keep')).getBoundingClientRect(); return [(p.left + p.width / 2 - q.left) / q.width, (p.top + p.height / 2 - q.top) / q.height]; };
        await click('#btn-atlas'); await wait(host, () => !document.getElementById('at-pic').hidden);
        const [a, b] = [await host.evaluate(spot), await phone.evaluate(spot)];
        if (Math.hypot(a[0] - 210 / 900, a[1] - 160 / 640) > 0.01 || Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.01) throw new Error(`the keep's pin on the picture: the DM's ${a}, the player's ${b}`);
        await click('#at-close');
        await shot('1-atlas'); await sound(phone, 'the player\'s atlas');
      });
      await run.do('a pin the DM draws, though it leads to the keep they know, is not the player\'s until it is shown (W9b)', async () => {
        const pins = () => phone.$$eval('#at-pins [data-pin]', (l) => l.map((p) => p.getAttribute('aria-label')).join('|'));
        if (await shown(phone, '#at-edit')) throw new Error('the player is offered Edit');
        await click('#btn-atlas'); await waitShown(host, '#atlas'); await click('#at-edit');
        const q = await spot(host, 500, 300); await host.mouse.click(q.x, q.y);
        await host.fill('#at-card [data-ed="name"]', 'The back stair'); await host.selectOption('#at-card [data-ed="to"]', 'keep'); await click('#at-card [data-at="ed-pin"]');
        await wait(host, () => /The back stair/.test(document.getElementById('at-pins').innerHTML), null, 10000); await phone.waitForTimeout(800);
        if (/back stair/.test(await pins()) || frames.some((f) => f.includes('back stair'))) throw new Error('the player was sent a pin not shown');
        await host.locator('#at-pins [data-pin]', { hasText: 'The back stair' }).first().click(); await click('#at-card [data-at="ed-show"]');
        await wait(phone, () => /The back stair/.test(document.getElementById('at-pins').innerHTML), null, 10000);
        await host.locator('#at-pins [data-pin]', { hasText: 'The back stair' }).first().click(); await click('#at-card [data-at="ed-unpin"]'); await click('#at-card [data-at="ed-unpin"]');
        await wait(phone, () => !/The back stair/.test(document.getElementById('at-pins').innerHTML), null, 10000);
        // A map added at a hosted table is the table's file, is in the atlas saved from it, and is nothing the player is sent.
        await host.setInputFiles('#at-file', PNG('salt-marsh.png', 500, 400)); await click('#at-card [data-at="ed-add"]');
        await wait(host, () => document.getElementById('at-pic').naturalWidth === 500 && !document.getElementById('at-pic').hidden, null, 15000);
        const got = host.waitForEvent('download', { timeout: 20000 }); await click('#at-card [data-at="ed-save"]');
        const file = JSON.parse(readFileSync(await (await got).path(), 'utf8')), n = file.nodes.find((x) => x.name === 'Salt marsh');
        if (!n || !file.assets[n.image]?.data) throw new Error('the saved atlas has not the new map with its picture');
        if (frames.some((f) => /salt.marsh/i.test(f))) throw new Error('the player was sent the map just added');
        await click('#at-close');
      });
      await run.do('a journey: the player follows it, with none of the DM\'s buttons; at the port their atlas opens itself', async () => {
        await click('#btn-atlas'); await click('[data-pin="p-port"]'); await click('#at-card [data-at="way"]'); await click('#at-card [data-at="setout"]');
        await wait(phone, () => window.hextable.state.scene?.open, null, 15000);
        await wait(host, () => !!window.hextable.state.journey); await waitShown(host, '#sc-journey');
        await shot('2-road');
        // The port is a place they have not been: their atlas says they are on the road, and names nowhere (#2158).
        await tap('#sc-journey button'); await waitShown(phone, '#atlas'); await cardSays(phone, 'on the road');
        const says = await phone.locator('#at-card').textContent();
        if (/not on this map|port/i.test(says)) throw new Error(`the player on the road reads: ${says}`);
        await shot('2b-road-atlas');
        // A check finds wolves (#2177): the DM's card says so and offers the fight; the player's screen says nothing of it, and offers nothing.
        const before = frames.length;      // the starter valley they sat down in has a wolf of its own: only what comes from here on is read
        await host.locator('#sc-journey button').click(); await click('#at-card [data-at="step"]'); await cardSays(host, 'Wolves on the road.');
        await phone.waitForTimeout(1200);
        const seen = await phone.evaluate(() => document.body.innerText + JSON.stringify(window.hextable.state));
        const told = /wolves|wolf|foes ahead|encounter check|encounterCheck|road-table/i.exec(seen) ?? /wolves|wolf|encounterCheck|road-table/i.exec(frames.slice(before).join('\n'));
        if (told) throw new Error(`the player was told of the check: ${told[0]}`);
        if (await phone.locator('[data-at="fight"], [data-at="resume"], [data-at="ground"]').count()) throw new Error('the player is offered the fight');
        await shot('2c-road-checked'); await tap('#at-close');
        await host.locator('#at-card .at-end summary').click(); await click('#at-card [data-at="now"]');
        await at(host, 'port');
        await waitShown(phone, '#atlas', true, 15000); await wait(phone, () => document.getElementById('at-pic').naturalWidth === 800, null, 15000);
        await shot('3-city');
      });
      await run.do('the DM takes the party to the tavern\'s pin; the player walks their own hero back to the gate, and no more once the rule says the DM alone moves them', async () => {
        await click('[data-pin="p-tavern"]'); await click('#at-card [data-at="jump"]');
        const gate = () => phone.locator('#at-pins [data-pin]', { hasText: 'The town gate' }).first();
        await wait(phone, () => [...document.querySelectorAll('#at-pins [data-pin]')].some((p) => /harbour tavern: /.test(p.getAttribute('aria-label'))), null, 15000);
        await gate().tap(); await tap('#at-card [data-at="jump"]');
        await cardSays(phone, 'Tap again: '); await cardSays(phone, 'for the whole table'); await shot('3c-tap-again'); await tap('#at-card [data-at="jump"]');      // #2392: a player's step is asked twice
        await wait(host, (i) => window.hextable.state.world.at[i] === 'p-gate' && window.hextable.state.world.at.fighter !== undefined, me, 15000);
        await wait(phone, () => [...document.querySelectorAll('#at-pins [data-pin]')].filter((p) => / here$/.test(p.getAttribute('aria-label'))).length === 2, null, 15000);
        await click('#at-card [data-at="back"]').catch(() => {}); await wait(host, () => / is at The town gate; .* are at The harbour tavern\.|are at The harbour tavern; .* is at The town gate\./.test(document.getElementById('at-card').textContent), null, 10000);
        await shot('4-split'); await sound(phone, 'the split party');
        if (await shown(phone, '#at-card [data-at="leave"]')) throw new Error('one player is offered to take the table out of the city');
        const rule = (v) => host.evaluate((x) => { const e = document.getElementById('dm-atlas-moves'); e.value = x; e.dispatchEvent(new Event('change')); }, v);
        await rule('dm'); await wait(phone, () => window.hextable.state.settings.atlasMoves === 'dm');
        await phone.locator('#at-pins [data-pin]', { hasText: 'The harbour tavern' }).first().tap(); await cardSays(phone, 'The DM moves the party on this map');
        if (await shown(phone, '#at-card [data-at="jump"]')) throw new Error('Go there is offered to a player under the rule "you alone"');
      });
      await run.do('the others go into the tavern: the player watches under a band that says where their own hero is', async () => {
        await click('[data-pin="p-gate"]'); await click('[data-pin="p-tavern"]'); await click('#at-card [data-at="enter"]'); await at(host, 'tavern');
        await waitShown(phone, '#watch-band', true, 15000);
        await wait(phone, () => /^Watching .* at The harbour tavern\. Your characters are at The town gate\./.test(document.getElementById('watch-band').textContent));
        await shot('5-watching');
      });
      await run.do('the player\'s hero is in their party bar at the port city, to read; the DM\'s bar says who is watching', async () => {
        await openArc(phone);
        const mine = phone.locator(`#menu-root #party .pr.away[data-away="${me}"]`);
        await mine.waitFor({ timeout: 10000 });
        if (!/At the town gate/.test(await mine.textContent()) || await phone.locator('#menu-root #party .pr-watch').count()) throw new Error(`the player's bar: ${await phone.locator('#party').textContent()}`);
        await shot('6-party-bar');
        await mine.tap(); await awaySheet(phone, 'the player\'s away sheet'); await shot('7-away-sheet');
        await tap('#away-close'); await closeMenu(phone);
        await openArc(host);
        await wait(host, (i) => /At the town gate\s*Smoke Player is watching/.test(document.querySelector(`#menu-root #party .pr.away[data-away="${i}"]`)?.textContent ?? ''), me, 10000);
        await host.locator(`#menu-root #party .pr.away[data-away="${me}"]`).scrollIntoViewIfNeeded();
        if (dir) await host.screenshot({ path: `${dir}/travel-7b-watching-dm.png` });
        await closeMenu(host);
      });
      await run.do('back by the road they know: a player who joins on the way sees the marker where the DM does', async () => {
        const send = (a) => host.evaluate((x) => window.hextable.act(x), a), away = async () => { if (await shown(host, '#atlas')) await click('#at-close'); };
        await send({ type: 'leave' }); await at(host, 'port');
        await send({ type: 'jump', pin: 'p-gate' }); await wait(host, () => Object.values(window.hextable.state.world.at).every((p) => p === 'p-gate'), null, 15000);
        await send({ type: 'journey', route: 'road' }); await wait(host, () => window.hextable.state.journey?.dir === 'back' && !window.hextable.timeline.busy(), null, 15000);
        await send({ type: 'journeyStep', hours: 3 }); await wait(host, () => window.hextable.state.journey?.done === 180 && !window.hextable.timeline.busy(), null, 15000);
        const lateCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
        try {
          const late = await lateCtx.newPage(); run.watch(late, ' (joins on the way)');
          const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
          await open(late, url); await late.fill('#lobby-name', 'Late Player'); await late.fill('#lobby-code', code); await late.click('#lobby-join');
          await away(); await openTab(host, 'dm'); await click('#dm-table button:has-text("Let in")'); await closeMenu(host);
          await waitShown(late, '#lobby', false); await wait(late, () => !!window.hextable.state?.journey);
          await late.waitForTimeout(500); await closeMenu(late);
          await late.locator('#sc-journey button').tap(); await waitShown(late, '#atlas');
          await wait(late, () => !document.getElementById('at-pic').hidden && !!document.querySelector('#at-pins [data-trav]'), null, 15000);
          await away(); await click('#sc-journey button'); await wait(host, () => !!document.querySelector('#at-pins [data-trav]'), null, 15000);
          await late.waitForTimeout(500);
          const [a, b] = [await host.evaluate(traveller), await late.evaluate(traveller)];
          if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.02) throw new Error(`the marker: the DM's ${a}, the late player's ${b}`);
          // A quarter of the way from the port's pin (690, 420) to the keep's (210, 160).
          if (Math.hypot(b[0] - 570 / 900, b[1] - 355 / 640) > 0.04) throw new Error(`the marker is at ${b}`);
          if (dir) await late.screenshot({ path: `${dir}/travel-8-joined-on-the-way-player.png` });
          await click('#at-close');
        } finally { await lateCtx.close(); }
      });
      await run.do('the place the DM alone knows reached the player in no frame, state or page', async () => {
        if (await leaked()) throw new Error('the canary is on the player\'s page');
        if (!frames.length) throw new Error('no frames were read');
        const f = frames.find((x) => x.includes(CANARY) || x.includes('p-cult')); if (f) throw new Error(`a frame holds the canary: ${f.slice(0, 200)}`);
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

// The map in play as a pin's fight map at a hosted table (#2357): the DM's own screen, one action, and nothing of it in the player's atlas.
export async function fightCopy(browser, url) {
  await scenario('travel: a hosted table keeps the map in play as a pin\'s fight map', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      const click = (sel) => host.locator(sel).first().click({ timeout: 10000 });
      const places = () => host.evaluate(() => Object.keys(window.hextable.state.world.nodes).join());
      const atlas = () => phone.evaluate(() => JSON.stringify(window.hextable.state.atlas));
      await run.do('a world, a player, and a map on the table that is no place of the atlas', async () => {
        await open(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url); await phone.fill('#lobby-name', 'Smoke Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await openTab(host, 'dm'); await waitShown(host, '#dm'); await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false); await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        await load(host, click, fightPack); await at(host, 'keep');
        await host.evaluate(async () => { const { STOCK_MAPS } = await import('./shared/content/maps/index.js'); window.hextable.act({ type: 'loadMap', map: { ...structuredClone(STOCK_MAPS[0].map), name: 'Old ford' } }); });
        await wait(host, () => !window.hextable.state.place && window.hextable.state.map.name === 'Old ford' && !window.hextable.timeline.busy(), null, 20000);
      });
      await run.do('a refused pin leaves no place behind; a good one keeps a copy, the table does not move and the player\'s atlas is as it was', async () => {
        await click('#btn-atlas'); await waitShown(host, '#atlas'); await click('#at-edit');
        await wait(host, () => !document.getElementById('at-pic').hidden && !!document.querySelector('#at-pins [data-pin="p-keep"]'), null, 15000);
        await click('#at-pins [data-pin="p-keep"]'); await host.waitForTimeout(800);
        const before = await places(), seen = await atlas();
        await host.fill('#at-card [data-ed="name"]', ''); await host.selectOption('#at-card [data-ed="battle"]', '@play'); await click('#at-card [data-at="ed-pin"]');
        await cardSays(host, 'needs a name'); await host.waitForTimeout(500);
        if (await places() !== before) throw new Error('a refused pin left a place');
        await host.fill('#at-card [data-ed="name"]', 'The keep'); await click('#at-card [data-at="ed-pin"]');
        await wait(host, () => window.hextable.state.world.nodes.continent.pins.find((p) => p.id === 'p-keep').battle?.join() === 'made-old-ford', null, 15000);
        await phone.waitForTimeout(1200);
        const s = await host.evaluate(() => { const x = window.hextable.state; return { place: x.place ?? null, parked: x.parked?.['old-ford']?.map?.name, wrong: document.querySelector('#at-card .at-wrong')?.textContent ?? '' }; });
        if (s.place !== null || s.parked !== 'Old ford' || s.wrong) throw new Error(JSON.stringify(s));
        if (await atlas() !== seen) throw new Error(`the player's atlas changed: ${await atlas()}`);
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

// The ready map (#2369): a DM with no picture and no world file. Solo at both sizes: one tap, the picture is there with its scale, and a route on it has its length.
// Then a hosted table: the DM's drawn map reaches a player on a phone once the party is on it.
const beginReady = async (page, press) => {
  await openTab(page, 'dm/map');
  await page.locator('#dm-atlas-ready').scrollIntoViewIfNeeded();
  await press('#dm-atlas-ready');
  await waitShown(page, '#atlas', true, 30000);
  await wait(page, () => document.getElementById('at-pic').naturalWidth === 2000 && !document.getElementById('at-pic').hidden, null, 30000);
  await cardSays(page, 'it is 60 miles across');
};

export async function ready(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide', dir = process.env.SMOKE_SHOTS;
    if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = (n) => (dir ? page.screenshot({ path: `${dir}/atlas-ready-${n}-${tag}.png` }) : null);
      const press = async (sel) => { const l = page.locator(sel).first(); await (touch ? l.tap({ timeout: 10000 }) : l.click({ timeout: 10000 })); };
      const tapAt = async (x, y) => { const q = await spot(page, x, y); await (touch ? page.touchscreen.tap(q.x, q.y) : page.mouse.click(q.x, q.y)); };
      await run.do('"Begin with a ready map": the atlas opens on the drawn country, its scale said on the card', async () => {
        await open(page, url); await playSolo(page); await calm(page);
        await beginReady(page, press); await page.waitForTimeout(600); await shot('1-begun');     // the DM tools have slid away
        const n = await nodeNamed(page, 'The countryside'); if (n.scale !== 'region' || n.miles !== 3 || n.size.join() !== '2000,1500') throw new Error(JSON.stringify(n));
      });
      await run.do('it is renamed, two places are pinned, and the route between them takes its miles from the scale', async () => {
        await page.fill('#at-card [data-ed="name"]', 'The March'); await press('#at-card [data-at="ed-map"]'); await cardSays(page, 'Editing The March');
        for (const [x, y, name, count] of [[588, 969, 'Saltquay', 1], [1300, 1078, 'Towerfoot', 2]]) {
          await tapAt(x, y); await page.fill('#at-card [data-ed="name"]', name); await press('#at-card [data-at="ed-pin"]');
          await wait(page, (c) => document.querySelectorAll('#at-pins [data-pin]').length === c, count);
        }
        await press('#at-card [data-at="ed-draw"]'); await cardSays(page, 'starts at'); await tapAt(588, 969); await cardSays(page, 'From Saltquay'); await tapAt(1300, 1078);
        await cardSays(page, "miles by the map's scale"); await press('#at-card [data-at="ed-route"]');
        await wait(page, () => window.hextable.state.world.routes.some((r) => r.scaled && Math.abs(r.miles - 21.6) < 0.5), null, 10000);
        await shot('2-pins'); await sound(page, 'the ready map with pins');
      });
    } finally { await ctx.close(); }
  });
}

export async function readyTable(browser, url) {
  await scenario('travel: the ready map at a hosted table, a player on a phone', async (run) => {
    const dir = process.env.SMOKE_SHOTS;
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      const click = (sel) => host.locator(sel).first().click({ timeout: 10000 });
      await run.do('the DM begins with a ready map and makes the map in play a place on it: the player is sent the picture', async () => {
        await open(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url); await phone.fill('#lobby-name', 'Smoke Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await openTab(host, 'dm'); await waitShown(host, '#dm'); await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false); await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        await beginReady(host, click);
        if (await shown(phone, '#btn-atlas')) throw new Error('the player has the atlas before the party is on it');
        await click('#at-card [data-at="ed-map"]'); await cardSays(host, 'Editing The countryside');
        const q = await spot(host, 588, 969); await host.mouse.click(q.x, q.y);
        await host.selectOption('#at-card [data-ed="to"]', '@play'); await click('#at-card [data-at="ed-pin"]');
        await waitShown(phone, '#btn-atlas', true, 20000);
        // #2419: a player who has just joined has the page to choose a hero open, and on a phone no button floats over an open page: Atlas is there once it is shut.
        if (!(await phone.evaluate(() => window.hextable.drawer.isOpen))) throw new Error('the phone has no page open, so what hid the Atlas button?');
        await closeMenu(phone); await phone.locator('#btn-atlas').tap(); await waitShown(phone, '#atlas');
        await wait(phone, () => document.getElementById('at-crumbs').textContent.includes('The countryside'));
        const up = phone.locator('#at-crumbs button', { hasText: 'The countryside' }); if (await up.count()) await up.first().tap();
        await wait(phone, () => document.getElementById('at-pic').naturalWidth === 2000 && !document.getElementById('at-pic').hidden, null, 30000);
        // A pin drawn at the table is theirs once shown (W9b); the picture is theirs already.
        if (await phone.locator('#at-pins [data-pin]').count()) throw new Error('the player was sent a pin not shown');
        await host.locator('#at-pins [data-pin]').first().click(); await click('#at-card [data-at="ed-show"]');
        await wait(phone, () => document.querySelectorAll('#at-pins [data-pin]').length === 1, null, 15000);
        if (dir) { mkdirSync(dir, { recursive: true }); await phone.screenshot({ path: `${dir}/atlas-ready-3-player.png` }); }
        await sound(phone, 'the player\'s ready map');
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

export default async function travel(browser, url) {
  await solo(browser, url, 'travel at 1280x800', { viewport: { width: 1280, height: 800 } });
  await solo(browser, url, 'travel at 390x844, touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await fights(browser, url, 'fight here at 1280x800', { viewport: { width: 1280, height: 800 } });
  await fights(browser, url, 'fight here at 390x844, touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await editor(browser, url, 'the atlas editor at 1280x800', { viewport: { width: 1280, height: 800 } });
  await editor(browser, url, 'the atlas editor at 390x844, touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await table(browser, url);
  await fightCopy(browser, url);
  await ready(browser, url, 'a ready map at 1280x800', { viewport: { width: 1280, height: 800 } });
  await ready(browser, url, 'a ready map at 390x844, touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await readyTable(browser, url);
}
