import { sleep, scenario, wait, shown, waitShown, open, closeMenu, openTab, openMenu } from './lib.mjs';

// ---------- the connection dot (issue #246) ----------
// A DM on a desktop and a phone player at one table. The address says ?link=fast, which shortens the link thresholds (linkquality.js,
// LINK_FAST) so the pass does not sleep for long; the rules of the judgement are the same. Every wait below is on a real condition.
const dotState = (page) => page.evaluate(() => { const b = document.querySelector('#link-dot'); return b && !b.hidden ? b.dataset.state : null; });
const waitDot = (page, want, timeout = 15000) => wait(page, (w) => { const b = document.querySelector('#link-dot'); return !!b && !b.hidden && b.dataset.state === w; }, want, timeout);
// What the DM's tracker row for the phone's character shows: the state class of its dot, or null.
const rowDot = (page, id) => page.evaluate((i) => { const d = document.querySelector(`#tr-list li[data-id="${i}"] .tr-link .ld`); return d ? ['good', 'shaky', 'lost'].find((s) => d.classList.contains(`ld-${s}`)) : null; }, id);
const waitRow = (page, id, want, timeout = 15000) => wait(page, ([i, w]) => { const d = document.querySelector(`#tr-list li[data-id="${i}"] .tr-link .ld`); return !!d && d.classList.contains(`ld-${w}`); }, [id, want], timeout);
// Screenshots for a person to look at: written where SMOKE_SHOTS says (the workflow uploads them on failure), else nowhere.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }) : null);
// The open note is whole on the screen (#2062): the dot is beside the die, so the note has no room under it.
const noteWhole = async (page) => {
  const bad = await page.evaluate(() => { const r = document.getElementById('link-note').getBoundingClientRect(); return r.width && r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight ? null : { l: r.left, t: r.top, r: r.right, b: r.bottom, vw: innerWidth, vh: innerHeight }; });
  if (bad) throw new Error(`the open note is not whole on the screen: ${JSON.stringify(bad)}`);
};
// Does the dot keep clear of the order strip, the note over the die (#2020: the turn line is gone), the menu token and the DM's undo and redo chips?
const overlaps = (page) => page.evaluate(() => {
  const r = (s) => document.querySelector(s)?.getBoundingClientRect(), dot = r('#link-dot');
  const hit = (a, b) => a && b && a.width && b.width && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  return ['#order', '#wait-note', '#btn-menu', '#btn-undo', '#btn-redo'].filter((s) => hit(dot, r(s)));
});

async function link(browser, url) {
  await scenario('link: the dots at a table show good, change when the phone is cut off, and recover', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      const at = `${url}?link=fast`;
      let code, id;

      await run.do('a solo game has no dot', async () => {
        const solo = await hostCtx.newPage();
        run.watch(solo, ' (solo)');
        await open(solo, at);
        await solo.click('#lobby-solo');
        await wait(solo, () => window.hextable?.state?.entities);
        await sleep(1500);                                      // several ping intervals at the fast setting
        if (await shown(solo, '#link-dot')) throw new Error('a dot was shown in a solo game');
        await solo.close();
      });

      await run.do('host a table; the phone joins, is let in and plays a character', async () => {
        await open(host, at);
        await host.fill('#lobby-name', 'Smoke DM');
        await host.click('#lobby-host');
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, at);
        await phone.fill('#lobby-name', 'Smoke Player');
        await phone.fill('#lobby-code', code);
        await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm');
        await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false);
        await closeMenu(host);
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await openMenu(phone, []); const b = phone.locator('#arc .arc-b:has-text("Play as")').first();
        const name = (await b.locator('.ab-label').textContent()).replace('Play as ', '').trim();
        id = await phone.evaluate((n) => Object.values(window.hextable.state.entities).find((e) => e.name === n).id, name);
        await b.click(); await closeMenu(phone);
        await wait(host, (i) => !!window.hextable.state.entities[i].owner, id);
      });

      await run.do('both top bars show a good dot, and the DM sees the phone\'s as good in the tracker', async () => {
        await waitDot(host, 'good'); await waitDot(phone, 'good');
        await wait(host, () => !!window.hextable.links?.size);   // the phone has reported
        await openTab(host, 'turns');
        await waitRow(host, id, 'good');
        const label = await host.locator('#link-dot').getAttribute('aria-label');
        if (!/^Connection good/.test(label)) throw new Error(`the dot's label is "${label}"`);
        if (!(await host.locator(`#tr-list li[data-id="${id}"] .tr-link .ld`).getAttribute('aria-label')).includes('Smoke Player')) throw new Error("the tracker's dot does not name the player");
        await closeMenu(host);
      });

      await run.do('at 390x844 the dot covers neither the round card, the menu button nor the strip; a tap says why in words', async () => {
        const bad = await overlaps(phone);
        if (bad.length) throw new Error(`the dot overlaps ${bad.join(', ')}`);
        await phone.tap('#link-dot');
        await waitShown(phone, '#link-note');
        const said = await phone.locator('#link-note').textContent();
        if (!/Connected/.test(said)) throw new Error(`the note says "${said}"`);
        await noteWhole(phone);
        await shot(phone, 'link-good-note');
        await phone.tap('#link-dot');
        await waitShown(phone, '#link-note', false);
        await host.click('#link-dot');       // and at 1280x800
        await waitShown(host, '#link-note');
        await noteWhole(host);
        await shot(host, 'link-good-note-wide');
        await host.click('#link-dot');
        await waitShown(host, '#link-note', false);
      });

      // While the phone is cut off the browser logs each failed reconnect as a console error. Those are
      // the point of the step, not a fault: they are let through from the cut until the connection is back.
      const EXPECTED = /WebSocket connection to .* failed|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_CONNECTION/;
      let cut = false;
      const pushProblem = run.problems.push.bind(run.problems);
      run.problems.push = (p) => (cut && /\(phone\)/.test(p) && EXPECTED.test(p) ? run.problems.length : pushProblem(p));

      await run.do('cut the phone off: its own dot goes lost and says it is reconnecting or offline', async () => {
        if ((await dotState(phone)) !== 'good') throw new Error('the phone was not good before being cut off');
        cut = true;
        await phoneCtx.setOffline(true);
        await phone.evaluate(() => window.hextable.dropSocket());          // an offline browser may keep an open socket for a while: drop it
        await waitDot(phone, 'lost');
        await phone.tap('#link-dot');
        await wait(phone, () => /offline|Reconnecting, attempt \d/.test(document.querySelector('#link-note').textContent));
        await shot(phone, 'link-lost-note');
        await phone.tap('#link-dot');
      });

      // M6 (docs/specs/one-token-menu.md, Decision 7, Offline): the bar on top, the token greyed and crossed, and the character's page says why nothing can be done.
      await run.do('offline: the bar is across the top, the token is greyed and crossed and says so, and an action is said, not sent', async () => {
        await waitShown(phone, '#offline-bar');
        if (!/Connection lost\. Trying again/.test(await phone.textContent('#offline-bar')) || !/Nothing you do is sent until the table is back\./.test(await phone.textContent('#offline-bar'))) throw new Error(`the bar says "${await phone.textContent('#offline-bar')}"`);
        const tk = await phone.evaluate(() => { const b = document.getElementById('btn-menu'); return { cls: b.className, label: `${b.getAttribute('aria-label')}. ${document.getElementById(b.getAttribute('aria-describedby'))?.textContent}`, x: getComputedStyle(b.querySelector('.tk-x')).display, hit: document.elementFromPoint(b.getBoundingClientRect().left + 32, b.getBoundingClientRect().top + 32)?.closest('#btn-menu') !== null }; });
        if (!/\boffline\b/.test(tk.cls) || tk.x === 'none' || !/^Menu\. .*The link to the table is lost/.test(tk.label) || !tk.hit) throw new Error(`the token: ${JSON.stringify(tk)}`);
        await openMenu(phone, 'sheet'); await waitShown(phone, '#offline-why');
        if ((await phone.textContent('#offline-why')) !== 'Nothing you do is sent until the table is back.') throw new Error('the character\'s page does not say why');
        const dim = await phone.evaluate(() => [...document.querySelectorAll('#ap-body .ap-bar')].map((b) => Number(getComputedStyle(b).opacity)));
        if (!dim.length || dim.some((o) => o > 0.5)) throw new Error(`the rows are not greyed: ${dim}`);
        await phone.evaluate(() => window.hextable.act({ type: 'search', actor: Object.values(window.hextable.state.entities).find((e) => e.owner)?.id }));
        await wait(phone, () => /Nothing you do is sent until the table is back\./.test(document.getElementById('toast').textContent) && !document.getElementById('toast').hidden);
        await shot(phone, 'link-offline-phone');
        await closeMenu(phone);
      });

      await run.do("the DM's view of the phone changes to lost", async () => {
        await openTab(host, 'turns');
        await waitRow(host, id, 'lost');
        if (!(await host.locator(`#tr-list li[data-id="${id}"] .tr-link .ld-word`).textContent()).includes('Lost')) throw new Error('no word beside the lost dot');
        await shot(host, 'link-dm-lost');
        if ((await dotState(host)) !== 'good') throw new Error("the DM's own dot should still be good");
      });

      await run.do('restore the connection: the phone recovers and so does the DM\'s view of it', async () => {
        await phoneCtx.setOffline(false);
        await waitDot(phone, 'good', 30000);
        await waitRow(host, id, 'good', 30000);
        await waitShown(phone, '#offline-bar', false);
        if (await phone.evaluate(() => document.getElementById('btn-menu').classList.contains('offline') || document.body.classList.contains('offline'))) throw new Error('the token stayed greyed after the link came back');
        cut = false;
        await closeMenu(host);
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=link.
export default link;
