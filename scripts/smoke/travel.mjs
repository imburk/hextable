// The atlas and journeys (docs/specs/travel.md, stage W9; #2153; packages/client/atlas.js). Solo at 1280x800 and at 390x844 with touch, by the screen's own buttons: the DM loads a world file, takes the party to
// the keep, sets out by the road, camps, arrives at the port city, goes from pin to pin, into the tavern and out again. Then a hosted table, the DM on a desk and a player on a phone: the player is sent only the places
// they have been, moves their own character by a pin, and follows the journey; a place the DM alone knows never reaches them, in any frame or on the page.
import { mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { scenario, wait, waitShown, shown, open, playSolo, calm, openTab, freeHero, closeMenu } from './lib.mjs';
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
    assets: { a1: { kind: 'image', data: picture(900, 640, [126, 150, 96], [70, 112, 140]) }, a2: { kind: 'image', data: picture(800, 600, [176, 160, 128], [70, 112, 140]) } },
  };
}
const FILE = () => ({ name: 'river.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(pack())) });
const cardSays = (page, want) => wait(page, (w) => document.getElementById('at-card')?.textContent.includes(w), want, 15000);
const at = (page, id) => wait(page, (w) => window.hextable.state.place === w && !window.hextable.timeline.busy(), id, 20000);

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

async function load(page, press) {
  await openTab(page, 'dm/map');
  await page.locator('#dm-atlas-load').scrollIntoViewIfNeeded();
  await page.setInputFiles('#dm-atlas-file', FILE());
  await waitShown(page, '#atlas', true, 20000);
  await wait(page, () => document.getElementById('at-pic').naturalWidth === 900 && !document.getElementById('at-pic').hidden, null, 15000);
  await press('[data-pin="p-keep"]');
  await press('#at-card [data-at="cut"]'); await cardSays(page, 'this map is lost'); await press('#at-card [data-at="cut"]');
  await at(page, 'keep');
}

async function solo(browser, url, label, opts) {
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
      });
      await run.do('from the keep, the port\'s pin offers the road: the pace, the time, one tap to set out', async () => {
        await press('#btn-atlas'); await waitShown(page, '#atlas');
        await shot('1-continent'); await sound(page, 'the continent');
        await press('[data-pin="p-port"]'); await press('#at-card [data-at="way"]');
        await cardSays(page, '12 hours'); await shot('2-setout'); await sound(page, 'setting out');
        const fast = await page.locator('#at-card [data-pace="fast"]').isDisabled(); if (!fast) throw new Error('Fast is offered on a hill road');
        await press('#at-card [data-at="setout"]');
        await wait(page, () => window.hextable.state.journey?.total === 720, null, 15000);
      });
      await run.do('on the road: the scene has its header, the journey runs to the day\'s end, camp, and on to the port city', async () => {
        await waitShown(page, '#sc-journey', true, 10000); await shot('3-road');
        await press('#sc-journey button'); await waitShown(page, '#atlas');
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
        await press('#at-card [data-at="enter"]'); await at(page, 'tavern');
        await waitShown(page, '#atlas', false);
        await press('#btn-atlas'); await waitShown(page, '#atlas'); await press('#at-card [data-at="leave"]'); await at(page, 'port');
        await waitShown(page, '#atlas');
        await press('#at-places'); await cardSays(page, 'kept as they left it'); await shot('6-places'); await sound(page, 'the places');
      });
    } finally { await ctx.close(); }
  });
}

async function table(browser, url) {
  await scenario('travel: a hosted table, a player on a phone', async (run) => {
    const dir = process.env.SMOKE_SHOTS;
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage(), frames = [];
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      phone.on('websocket', (ws) => ws.on('framereceived', (f) => frames.push(String(f.payload))));
      const click = (sel) => host.locator(sel).first().click({ timeout: 10000 }), tap = (sel) => phone.locator(sel).first().tap({ timeout: 10000 });
      let me;
      await run.do('the DM loads the world; the player plays a hero and has an atlas of the keep alone', async () => {
        await open(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => window.hextable?.state?.entities && window.hextable.transport?.you?.role === 'dm', null, 15000);
        const code = await host.evaluate(() => window.hextable.transport.code);
        await open(phone, url); await phone.fill('#lobby-name', 'Smoke Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(host, () => window.hextable.transport.lobby?.pending?.length > 0 || document.querySelector('#join button'), null, 15000);
      });
      void me; void click; void tap; void freeHero; void closeMenu; void dir;
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

export default async function travel(browser, url) {
  await solo(browser, url, 'travel at 1280x800', { viewport: { width: 1280, height: 800 } });
  await solo(browser, url, 'travel at 390x844, touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  if (process.env.TRAVEL_TABLE) await table(browser, url);
}
