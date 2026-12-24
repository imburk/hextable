import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, sleep, freePort, scenario, wait, shown, waitShown, open, closeMenu, openTab, openMenu, lobbyPanel } from './lib.mjs';

// ---------- the server restarts under a table (#2104; #2085 item 8) ----------
// This pass has a server of its own, on its own port, so it can stop it: the runner has built dist already. A DM at 1280x800 and a player at 390x844 sit at a
// table in a fight. Then the server is restarted with the table kept; then it answers "no such table" for a moment (an empty data folder, as a slow load or a
// deploy would); then for long enough that both pages give up. In no case may a seat be lost. RESTART_PORT=<n> fixes the port.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }) : null);

async function table(port) {
  const url = `http://127.0.0.1:${port}/`;
  let child = null;
  return {
    url,
    async start(dir) {
      child = spawn(process.execPath, ['packages/server/src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: dir, LIMIT_HOSTS: '1000' }, stdio: 'ignore' });
      for (let i = 0; i < 100; i++) {
        if (child.exitCode !== null) throw new Error('the restart pass\'s table server exited at start');
        try { if ((await fetch(url + 'api/ping')).ok) return; } catch { /* not listening yet */ }
        await sleep(100);
      }
      throw new Error('the restart pass\'s table server did not answer');
    },
    // SIGTERM: the server saves its tables on the way out. Waits until the port is free again.
    async stop() {
      const c = child; child = null;
      if (!c || c.exitCode !== null) return;
      const gone = new Promise((ok) => c.once('exit', ok));
      c.kill('SIGTERM');
      await gone;
    },
  };
}

// The seated page, at the table with the fight on and no "Lost" mark (several reconnects close together leave it "shaky", which is right).
const back = (page, timeout = 30000) => wait(page, () => {
  const lobby = document.getElementById('lobby'), mark = document.getElementById('menu-link');
  return lobby.hidden && !!window.hextable.state?.encounter && (mark.hidden || mark.dataset.state !== 'lost');
}, null, timeout);
const refusedToLobby = (page) => wait(page, () => !document.getElementById('lobby').hidden && !document.getElementById('lobby-remember').hidden && /no longer available/i.test(document.getElementById('lobby-msg').textContent), null, 40000);
const seatOf = (page) => page.evaluate(() => { try { return JSON.parse(sessionStorage.getItem('hextable.session')); } catch { return null; } });

async function restart(browser) {
  await scenario('restart: a table comes through a server restart, and a "no such table" answer loses no seat', async (run) => {
    const dirs = [mkdtempSync(join(tmpdir(), 'hextable-restart-')), mkdtempSync(join(tmpdir(), 'hextable-restart-empty-'))];
    const [kept, empty] = dirs;
    const srv = await table(Number(process.env.RESTART_PORT) || await freePort());
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      await srv.start(kept);
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      // While the server is down the browser logs each failed connection: that is the point of the pass, not a fault.
      const EXPECTED = /WebSocket connection to .* failed|ERR_CONNECTION|ERR_EMPTY_RESPONSE|ERR_INCOMPLETE/;
      const push = run.problems.push.bind(run.problems);
      run.problems.push = (p) => (EXPECTED.test(p) ? run.problems.length : push(p));
      // How many times each page was told "no longer available", counted on the wire.
      const told = new Map([[host, 0], [phone, 0]]);
      for (const p of [host, phone]) p.on('websocket', (ws) => ws.on('framereceived', (f) => { if (/no longer available/i.test(String(f.payload))) told.set(p, told.get(p) + 1); }));
      let code, hostSeat, phoneSeat;

      await run.do('host a table; the phone joins and plays a character; a fight starts', async () => {
        await open(host, srv.url);
        await host.fill('#lobby-name', 'Smoke DM');
        await host.click('#lobby-host');
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, srv.url);
        await phone.fill('#lobby-name', 'Smoke Player');
        await phone.fill('#lobby-code', code);
        await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm');
        await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false);
        await closeMenu(host);
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await openMenu(phone, []); await phone.locator('#menu-root #party .pr:has-text("Play as")').first().click(); await closeMenu(phone);
        await host.evaluate(() => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities.fighter.pos, radius: 14 }); });
        await back(host); await back(phone);
        hostSeat = await seatOf(host); phoneSeat = await seatOf(phone);
      });

      await run.do('the server restarts with the table kept: the DM and the phone come back to the fight by themselves, with no "Lost"', async () => {
        await srv.stop();
        await wait(phone, () => document.getElementById('menu-link').dataset.state === 'lost' && !document.getElementById('menu-link').hidden, null, 30000);
        await srv.start(kept);
        await back(host); await back(phone);
        if (told.get(host) || told.get(phone)) throw new Error('a kept table was refused');
      });

      await run.do('the server answers "no such table" for a moment: a page tries once more by itself and both are back, never in the lobby', async () => {
        await srv.stop();
        await srv.start(empty);
        // The two pages reconnect after their own delays: the table is served again at the first refusal, well inside that page's second try.
        for (let i = 0; told.get(host) + told.get(phone) < 1; i++) { if (i > 600) throw new Error('never refused'); await sleep(50); }
        await srv.stop();
        await srv.start(kept);
        for (const [p, who] of [[host, 'DM'], [phone, 'phone']]) {
          if (await shown(p, '#lobby')) throw new Error(`the ${who} went to the lobby on the first refusal`);
          await back(p);
          if (told.get(p) > 1) throw new Error(`the ${who} was refused ${told.get(p)} times`);
        }
      });

      await run.do('it goes on answering so: both pages reach the lobby and keep their seats; the DM is offered his table again', async () => {
        told.set(host, 0); told.set(phone, 0);
        await srv.stop();
        await srv.start(empty);
        await refusedToLobby(host); await refusedToLobby(phone);
        if (told.get(host) !== 2 || told.get(phone) !== 2) throw new Error(`each should be refused twice: ${told.get(host)}, ${told.get(phone)}`);
        for (const [p, was] of [[host, hostSeat], [phone, phoneSeat]]) {
          const now = await seatOf(p);
          if (now?.code !== code || now.token !== was.token) throw new Error(`the seat was not kept: ${JSON.stringify(now)}`);
          if (!(await shown(p, '#lobby-rejoin'))) throw new Error('no Rejoin button');
        }
        await lobbyPanel(host, '#host-tryagain');
        await waitShown(host, '#host-tryagain');
        await shot(host, 'refused-host-1280');
        await host.setViewportSize({ width: 390, height: 844 });
        const fits = await host.evaluate(() => { const b = document.getElementById('host-tryagain'); b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.height >= 40 && document.documentElement.scrollWidth <= innerWidth; });
        if (!fits) throw new Error('the button does not fit a phone, or is under 40 px high');
        await shot(host, 'refused-host-390');
        await host.setViewportSize({ width: 1280, height: 800 });
        await phone.click('#start-host');                       // a player's device is not offered a table to host again
        if (await shown(phone, '#host-tryagain')) throw new Error('a player was offered "Try my table again"');
        await shot(phone, 'refused-phone-390');
      });

      await run.do('after a reload, and with the suggestion only (a new window), the DM\'s device still has the table', async () => {
        await host.reload();
        await refusedToLobby(host);
        if ((await seatOf(host))?.token !== hostSeat.token) throw new Error('the reload lost the seat');
        const other = await hostCtx.newPage();
        run.watch(other, ' (new window)');
        await open(other, srv.url);
        await other.click('#lobby-rejoin');
        await refusedToLobby(other);
        const last = await other.evaluate(() => localStorage.getItem('hextable.lastSession'));
        if (!last?.includes(code)) throw new Error('a refused Rejoin dropped the device\'s table');
        await lobbyPanel(other, '#host-tryagain');
        await waitShown(other, '#host-tryagain');
        await other.close();
      });

      await run.do('the table is served again: "Try my table again" seats the DM, and Rejoin seats the player, in the same fight', async () => {
        await srv.stop();
        await srv.start(kept);
        await lobbyPanel(host, '#host-tryagain');
        await host.click('#host-tryagain');
        await back(host);
        await phone.click('#lobby-rejoin');
        await back(phone);
        await shot(host, 'back-host-1280'); await shot(phone, 'back-phone-390');
        const seats = [await seatOf(host), await seatOf(phone)];
        if (seats[0].token !== hostSeat.token || seats[1].token !== phoneSeat.token) throw new Error('a seat changed');
      });
    } finally {
      await hostCtx.close(); await phoneCtx.close();
      await srv.stop();
      for (const d of dirs) rmSync(d, { recursive: true, force: true });
    }
  });
}

export default restart;
