// A server restart under a seated table (#2085, the 20 Dec rehearsal): the client's own transport against the real server. Back at the table, the player's link
// is good at once (it stayed "offline" for about 12 s, with nothing sent), and the DM hears from the seat without waiting for the next heartbeat.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '../../..');
const tmp = mkdtempSync(join(tmpdir(), 'reconnect-')), data = join(tmp, 'data');
cpSync(join(root, 'packages/rules/src'), join(tmp, 'client/shared'), { recursive: true });
cpSync(join(root, 'packages/client'), join(tmp, 'client'), { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });

const port = await new Promise((resolve) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => resolve(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error(`timed out: ${fn}`); await sleep(20); } };
let server = null;
async function start() {
  server = spawn(process.execPath, [join(root, 'packages/server/src/index.js')], { env: { ...process.env, PORT: String(port), DATA_DIR: data }, stdio: 'ignore' });
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/ping`)).ok) return; } catch { /* not yet */ } await sleep(50); }
  throw new Error('the server did not answer');
}
const stop = () => new Promise((resolve) => { if (!server || server.exitCode !== null) return resolve(); server.once('exit', resolve); server.kill('SIGTERM'); });
const transports = [];
after(async () => { for (const t of transports) t.close(); await stop(); rmSync(tmp, { recursive: true, force: true }); });

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
for (const [k, v] of Object.entries({ localStorage: mem(), sessionStorage: mem(), location: { protocol: 'http:', host: `127.0.0.1:${port}`, search: '' }, window: { addEventListener() {}, removeEventListener() {} } })) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const { serverTransport } = await import(pathToFileURL(join(tmp, 'client/transport.js')));
const { LINK } = await import(pathToFileURL(join(tmp, 'client/linkquality.js')));

// Pings far apart: what is good here is good because of the welcome, not because pings have come back.
const cfg = { ...LINK, pingMs: 1500 };
function seat(first) {
  const t = serverTransport(first, { link: cfg });
  t.on.error = () => {}; t.on.update = (s) => { t.state = s; }; t.on.welcome = () => { t.welcomes = (t.welcomes ?? 0) + 1; };
  transports.push(t); t.start();
  return t;
}

test('after a server restart a seated player is good at the welcome and the DM hears from the seat at once', async () => {
  await start();
  const dm = seat({ t: 'host', name: 'Dee' });
  await until(() => dm.you);
  const player = seat({ t: 'join', code: dm.you.code, name: 'Cal' });
  await until(() => dm.lobby.pending.length === 1);
  dm.approve(dm.lobby.pending[0].id, true);
  await until(() => player.state);
  await until(() => dm.links.get(player.you.userId)?.state === 'good');

  await stop();
  await until(() => player.link.state === 'lost');
  dm.links.clear();
  const before = player.welcomes;
  await start();
  await until(() => player.welcomes > before);
  assert.equal(player.link.state, 'good', 'no waiting for three pings');
  const welcomed = Date.now();
  await until(() => dm.links.get(player.you.userId)?.state === 'good', 20000);
  // The DM may be back after the player: then the server hands it the player's last report (catchUp), so this needs no heartbeat.
  assert.ok(Date.now() - welcomed < 10000, `the DM heard in ${Date.now() - welcomed} ms`);
});
