import { sleep, scenario, wait, shown, waitShown, open, closeMenu, openTab, openMenu, freeHero } from './lib.mjs';

// ---------- the connection (issue #246; docs/specs/menu.md, Decision 5: a line at the foot of the menu, a mark on the menu button when it is not good) ----------
// A DM on a desktop and a phone player at one table. The address says ?link=fast, which shortens the link thresholds (linkquality.js,
// LINK_FAST) so the pass does not sleep for long; the rules of the judgement are the same. Every wait below is on a real condition.
// The state of this page's own link as the page shows it: the line at the foot of the menu carries it, and the mark on the menu button is there exactly when it is not good.
const dotState = (page) => page.evaluate(() => { const l = document.getElementById('link-line'); return l && l.dataset.state && l.innerHTML ? l.dataset.state : null; });
const waitDot = (page, want, timeout = 15000) => wait(page, (w) => { const l = document.getElementById('link-line'), m = document.getElementById('menu-link'); return !!l && l.dataset.state === w && !!l.innerHTML && m.hidden === (w === 'good') && (w === 'good' || m.dataset.state === w); }, want, timeout);
// What the DM's tracker row for the phone's character shows: the state class of its dot, or null.
const rowDot = (page, id) => page.evaluate((i) => { const d = document.querySelector(`#tr-list li[data-id="${i}"] .tr-link .ld`); return d ? ['good', 'shaky', 'lost'].find((s) => d.classList.contains(`ld-${s}`)) : null; }, id);
const waitRow = (page, id, want, timeout = 15000) => wait(page, ([i, w]) => { const d = document.querySelector(`#tr-list li[data-id="${i}"] .tr-link .ld`); return !!d && d.classList.contains(`ld-${w}`); }, [id, want], timeout);
// Screenshots for a person to look at: written where SMOKE_SHOTS says (the workflow uploads them on failure), else nowhere.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }) : null);
// The mark on the menu button (a link that is not good): its words, and whether the button keeps clear of the turn chip, the note over the die, the die and the DM's undo and redo.
const overlaps = (page) => page.evaluate(() => {
  const r = (s) => { const e = document.querySelector(s); return e && !e.hidden && e.getClientRects().length ? e.getBoundingClientRect() : null; }, dot = r('#menu-open');
  const hit = (a, b) => a && b && a.width && b.width && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  return ['#turn-chip', '#wait-note', '#btn-menu', '#btn-undo', '#btn-redo'].filter((s) => hit(dot, r(s)));
});
const gone = (page, who) => page.evaluate(() => ['link-dot', 'link-note'].filter((i) => document.getElementById(i))).then((left) => { if (left.length) throw new Error(`still in the page (${who}): ${left.join(', ')}`); });

async function link(browser, url) {
  await scenario('link: the dots at a table show good, change when the phone is cut off, and recover', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      const at = `${url}?link=fast`;
      let code, id;

      await run.do('a solo game has no connection line and no mark', async () => {
        const solo = await hostCtx.newPage();
        run.watch(solo, ' (solo)');
        await open(solo, at);
        await solo.click('#lobby-solo');
        await wait(solo, () => window.hextable?.state?.entities);
        await sleep(1500);                                      // several ping intervals at the fast setting
        await gone(solo, 'solo');
        await openMenu(solo, []);
        if (await shown(solo, '#link-line') || await shown(solo, '#menu-link')) throw new Error('a connection line or mark was shown in a solo game');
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
        const b = await freeHero(phone);
        id = b.id;
        await b.claim(); await closeMenu(phone);
        await wait(host, (i) => !!window.hextable.state.entities[i].owner, id);
      });

      await run.do('both links are good: nothing of it stands on the map, the line at the foot of the menu says so, and the DM sees the phone\'s as good in the tracker', async () => {
        await waitDot(host, 'good'); await waitDot(phone, 'good');
        await gone(host, 'host'); await gone(phone, 'phone');
        if (await shown(host, '#menu-link') || await shown(phone, '#menu-link')) throw new Error('a good link marks the menu button');
        await wait(host, () => !!window.hextable.links?.size);   // the phone has reported
        await openMenu(host, []); await waitShown(host, '#link-line');
        const label = (await host.textContent('#link-line')).trim();
        if (!/^Connection: Good/.test(label) || /The DM's connection/.test(label)) throw new Error(`the DM's line says "${label}"`);
        await openTab(host, 'turns');
        await waitRow(host, id, 'good');
        if (!(await host.locator(`#tr-list li[data-id="${id}"] .tr-link .ld`).getAttribute('aria-label')).includes('Smoke Player')) throw new Error("the tracker's dot does not name the player");
        await closeMenu(host);
      });

      await run.do('at 390x844 the line at the foot of the menu says why in words, with the DM\'s; it is not a button and nothing pops up', async () => {
        await openMenu(phone, []); await waitShown(phone, '#link-line');
        const said = (await phone.textContent('#link-line')).trim();
        if (!/^Connection: Good/.test(said) || !/Connected/.test(said) || !/The DM's connection: good/.test(said)) throw new Error(`the line says "${said}"`);
        const line = await phone.evaluate(() => { const l = document.getElementById('link-line'), r = l.getBoundingClientRect(), die = document.getElementById('btn-menu'), foot = getComputedStyle(die).visibility === 'hidden' ? innerHeight : die.getBoundingClientRect().top; return { button: l.matches('button') || !!l.querySelector('button'), shape: !!l.querySelector('.ld-good svg'), whole: r.left >= 0 && r.right <= innerWidth && r.bottom <= foot + 1,       /* #2419: on a phone the die is out of an open page's way */ sw: document.documentElement.scrollWidth, iw: innerWidth }; });
        if (line.button || !line.shape || !line.whole || line.sw > line.iw) throw new Error(`the line: ${JSON.stringify(line)}`);
        await shot(phone, 'link-good-note');
        await closeMenu(phone);
      });

      // While the phone is cut off the browser logs each failed reconnect as a console error. Those are
      // the point of the step, not a fault: they are let through from the cut until the connection is back.
      const EXPECTED = /WebSocket connection to .* failed|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_CONNECTION/;
      let cut = false;
      const pushProblem = run.problems.push.bind(run.problems);
      run.problems.push = (p) => (cut && /\(phone\)/.test(p) && EXPECTED.test(p) ? run.problems.length : pushProblem(p));

      await run.do('cut the phone off: its menu button is marked Lost, with the shape and the word, and says it is reconnecting or offline', async () => {
        if ((await dotState(phone)) !== 'good') throw new Error('the phone was not good before being cut off');
        cut = true;
        await phoneCtx.setOffline(true);
        await phone.evaluate(() => window.hextable.dropSocket());          // an offline browser may keep an open socket for a while: drop it
        await waitDot(phone, 'lost');
        const mark = await phone.evaluate(() => { const m = document.getElementById('menu-link'); return { word: m.querySelector('.ld-word')?.textContent, shape: !!m.querySelector('.ld-lost svg'), says: document.getElementById('menu-says').textContent, by: document.getElementById('menu-open').getAttribute('aria-describedby') }; });
        if (mark.word !== 'Lost' || !mark.shape || mark.by !== 'menu-says') throw new Error(`the mark on the menu button: ${JSON.stringify(mark)}`);
        await wait(phone, () => /offline|Reconnecting, attempt \d/.test(document.getElementById('menu-says').textContent));
        const bad = await overlaps(phone);
        if (bad.length) throw new Error(`the marked menu button overlaps ${bad.join(', ')}`);
        await shot(phone, 'link-lost-note');
      });

      // M6 (docs/specs/one-token-menu.md, Decision 7, Offline): the bar on top, the token greyed and crossed, and the character's page says why nothing can be done.
      await run.do('offline: the bar is across the top, the token is greyed and crossed and says so, and an action is said, not sent', async () => {
        await waitShown(phone, '#offline-bar');
        if (!/Connection lost\. Trying again/.test(await phone.textContent('#offline-bar')) || !/Nothing you do is sent until the table is back\./.test(await phone.textContent('#offline-bar'))) throw new Error(`the bar says "${await phone.textContent('#offline-bar')}"`);
        const tk = await phone.evaluate(() => { const b = document.getElementById('btn-menu'); return { cls: b.className, label: `${b.getAttribute('aria-label')}. ${document.getElementById(b.getAttribute('aria-describedby'))?.textContent}`, x: getComputedStyle(b.querySelector('.tk-x')).display, hit: document.elementFromPoint(b.getBoundingClientRect().left + 32, b.getBoundingClientRect().top + 32)?.closest('#btn-menu') !== null }; });
        if (!/\boffline\b/.test(tk.cls) || tk.x === 'none' || !/^Your character\. .*The link to the table is lost/.test(tk.label) || !tk.hit) throw new Error(`the token: ${JSON.stringify(tk)}`);
        await openMenu(phone, 'sheet'); await waitShown(phone, '#offline-why');
        if ((await phone.textContent('#offline-why')) !== 'Nothing you do is sent until the table is back.') throw new Error('the character\'s page does not say why');
        const dim = await phone.evaluate(() => [...document.querySelectorAll('#ap-body .ap-row')].map((b) => Number(getComputedStyle(b).opacity)));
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
