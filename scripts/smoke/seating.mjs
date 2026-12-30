// Seating (#756): a player at a hosted table with no character is shown "Pick who you play"; "Play as" takes two taps; the DM sees "has no character"
// with a way to the Who plays whom list, and the line goes once the player has one. Screenshots go to SMOKE_SHOTS when it is set.
import { sleep, scenario, wait, state, shown, waitShown, open, closeMenu, openMenu, openTab, openArc, selectAndMove } from './lib.mjs';

const shot = async (page, name, still = 900) => { if (!process.env.SMOKE_SHOTS) return; await sleep(still); await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }); };

export default async function seating(browser, url) {
  await scenario('seating: a player picks who they play, the DM sees the line go', async (run) => {
    const dmCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const plCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const dm = await dmCtx.newPage(), pl = await plCtx.newPage();
      run.watch(dm, ' (DM)'); run.watch(pl, ' (player)');
      let code, id, name;

      await run.do('host a table and join from the phone', async () => {
        await open(dm, url); await dm.fill('#lobby-name', 'Smoke DM'); await dm.click('#lobby-host');
        await wait(dm, () => window.hextable?.state?.entities);
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(pl, url); await pl.fill('#lobby-name', 'Smoke Player'); await pl.fill('#lobby-code', code); await pl.click('#lobby-join');
        await wait(pl, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        // #1737: the waiting card is words in a status region of the panel, not only a picture of one.
        const card = await pl.evaluate(() => { const c = document.getElementById('lobby-waiting'); return { role: c.getAttribute('role'), text: c.innerText, shown: c.getClientRects().length > 0 }; });
        if (card.role !== 'status' || !card.shown || !/Waiting for the DM to let you in/.test(card.text)) throw new Error(`the waiting card is not words in the panel: ${JSON.stringify(card)}`);
      });

      await run.do('the DM lets the player in', async () => {
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm');
        await dm.click('#dm-table button:has-text("Let in")');
        await waitShown(pl, '#lobby', false);
        await wait(pl, () => window.hextable.state?.entities?.fighter);
      });

      await run.do('the player\'s menu opens on Pick who you play, with a row for each free character and the DM line', async () => {
        await wait(pl, () => window.hextable.drawer.isOpen && window.hextable.drawer.arc);
        await waitShown(pl, '#menu-pick');
        // #1737: before they have picked, the first look is at the party (the bare middle of the map is not it).
        await wait(pl, () => { const R = window.hextable.R, cam = R.cam; return [...R.actors.values()].some((a) => Math.hypot(a.x - cam.x, a.z - cam.z) < 4); }, null, 5000)
          .catch(async () => { throw new Error(`a player with no hero yet is not shown the party: ${await pl.evaluate(() => { const R = window.hextable.R; return JSON.stringify({ cam: [R.cam.x, R.cam.z], at: [...R.actors.values()].map((a) => [a.x, a.z]) }); })}`); });
        const got = await pl.evaluate(() => ({ head: document.getElementById('pick-title').textContent, rows: [...document.querySelectorAll('#pick-list button')].map((b) => b.textContent), note: document.querySelector('#menu-pick .note').textContent, free: Object.values(window.hextable.state.entities).filter((e) => e.kind === 'pc' && !e.owner).length }));
        if (got.head !== 'Pick who you play' || !got.rows.length || got.rows.length !== got.free || !got.rows.every((r) => r.startsWith('Play as ')) || got.note !== 'Or ask the DM to give you one') throw new Error(`the section is wrong: ${JSON.stringify(got)}`);
        name = got.rows[0].replace('Play as ', '');
        id = await pl.evaluate((n) => Object.values(window.hextable.state.entities).find((e) => e.name === n).id, name);
        await shot(pl, 'seating-pick-phone');
      });

      await run.do('the DM sees "has no character" with Give a character, which opens Who plays whom', async () => {
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-table .nochar');
        const t = await dm.textContent('#dm-table .nochar');
        if (!/Smoke Player has no character/.test(t)) throw new Error(`the line says ${t}`);
        await dm.click('#dm-table .nochar button:has-text("Give a character")');
        await waitShown(dm, '#dm-chars'); await sleep(900);
        await shot(dm, 'seating-dm-wide');
      });

      await run.do('#1741: asking about a second character puts the first question away: only one "tap again" stands, and a tap on the first is a first tap again', async () => {
        const other = await pl.evaluate((i) => [...document.querySelectorAll('#pick-list button[data-pick]')].map((x) => x.dataset.pick).find((x) => x !== i), id);
        if (!other) throw new Error('only one character is free: nothing to ask about second');
        const a = pl.locator(`#pick-list button[data-pick="${id}"]`), c = pl.locator(`#pick-list button[data-pick="${other}"]`);
        const armed = () => pl.evaluate(() => [...document.querySelectorAll('#pick-list button.sure')].map((x) => x.dataset.pick));
        await a.tap(); await wait(pl, (i) => document.querySelector(`#pick-list button[data-pick="${i}"]`)?.classList.contains('sure'), id);
        await c.tap(); await wait(pl, (i) => document.querySelector(`#pick-list button[data-pick="${i}"]`)?.classList.contains('sure'), other);
        if (JSON.stringify(await armed()) !== JSON.stringify([other])) throw new Error(`after asking about a second character, armed: ${await armed()}`);
        if (!/^Play as /.test(await a.textContent())) throw new Error(`the first button still says "${await a.textContent()}"`);
        await a.tap();       // within the arm time of the first question: it must be a first tap (it asks), not the second of the old pair
        await wait(pl, (i) => document.querySelector(`#pick-list button[data-pick="${i}"]`)?.classList.contains('sure'), id);
        if (await state(pl, (S, i) => !!S.entities[i].owner, id).catch(() => false)) throw new Error('a tap on the first character claimed it though another was asked about in between');
        await c.tap(); await wait(pl, (i) => document.querySelector(`#pick-list button[data-pick="${i}"]`)?.classList.contains('sure'), other);
        await sleep(100);
        if (JSON.stringify(await armed()) !== JSON.stringify([other])) throw new Error(`armed: ${await armed()}`);
        if (await state(pl, (S, i) => !!S.entities[i].owner, other).catch(() => false)) throw new Error('the second tap on the second character claimed it, and no claim was meant');
      });

      await run.do('one tap only arms Play as; the second claims', async () => {
        const b = pl.locator(`#pick-list button[data-pick="${id}"]`);
        await b.tap();
        if (!/^Tap again to play /.test(await b.textContent())) throw new Error('the first tap did not ask for a second');
        if (await state(pl, (S, i) => !!S.entities[i].owner, id).catch(() => false)) throw new Error('one tap claimed');
        await b.tap();
        await wait(pl, (i) => !!window.hextable.state.entities[i].owner, id);
        await wait(dm, (i) => !!window.hextable.state.entities[i].owner, id);
        await waitShown(pl, '#menu-pick', false);
        // #1722: the menu that opened for the pick folds away with it; the list and its dimmed map are not left up over the player's own character.
        await wait(pl, () => !window.hextable.drawer.isOpen);
        await waitShown(pl, '#drawer-scrim', false);
        if (await pl.evaluate(() => /drawer-open|menu-out/.test(document.body.className))) throw new Error('the menu is still up after the claim');
        // #1737: the camera is on the hero they took, and nothing on the page still tells a player who has one to pick.
        await wait(pl, (i) => { const R = window.hextable.R, a = R.actors.get(i); return !!a && Math.hypot(a.x - R.cam.x, a.z - R.cam.z) < 1; }, id)
          .catch(async () => { throw new Error(`the camera is not on the hero: ${await pl.evaluate((i) => { const R = window.hextable.R, a = R.actors.get(i); return JSON.stringify({ cam: [R.cam.x, R.cam.z], hero: a && [a.x, a.z] }); }, id)}`); });
        const stale = await pl.evaluate(() => (document.getElementById('menu-pick').textContent + [...document.querySelectorAll('#menu-root #party .pr')].map((b) => b.textContent).join(' ')).match(/Pick who you play|Play as /)?.[0] ?? null);
        if (stale) throw new Error(`the page still says "${stale}" to a player who has a hero`);
      });

      await run.do('the DM\'s line goes and the list shows the claim', async () => {
        await openMenu(dm, 'dm');
        await wait(dm, () => !document.querySelector('#dm-table .nochar'));
        const sel = await dm.evaluate((n) => { const l = [...document.querySelectorAll('#dm-chars label.assign')].find((x) => x.firstChild.textContent === n); return l ? l.querySelector('select').selectedOptions[0].textContent : null; }, name);
        if (sel !== 'Smoke Player') throw new Error(`Who plays whom shows ${sel} for ${name}`);
      });

      await run.do('#2340: with the rule off there is no "Play another hero"; on, the player takes a second hero and selects and moves both', async () => {
        await openArc(pl);
        if (await shown(pl, '#pick-more') || await shown(pl, '#menu-pick')) throw new Error('a second pick is offered with the rule off');
        await shot(pl, 'seating-more-off-phone');
        await closeMenu(pl);
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm-more-heroes');
        await dm.selectOption('#dm-more-heroes', 'on');
        await wait(pl, () => window.hextable.state.settings.moreHeroes === 'on');
        await dm.locator('#dm-more-heroes').scrollIntoViewIfNeeded();
        await shot(dm, 'seating-more-dm-wide');
        await openArc(pl); await waitShown(pl, '#pick-more');
        await shot(pl, 'seating-more-button-phone');
        await pl.setViewportSize({ width: 1280, height: 800 }); await sleep(600);
        await openArc(pl); await waitShown(pl, '#pick-more');
        await shot(pl, 'seating-more-button-wide');
        await pl.setViewportSize({ width: 390, height: 844 }); await sleep(600);
        await openArc(pl); await waitShown(pl, '#pick-more');
        await pl.locator('#pick-more').tap(); await waitShown(pl, '#menu-pick'); await waitShown(pl, '#pick-more', false);
        const got = await pl.evaluate(() => ({ head: document.getElementById('pick-title').textContent, rows: [...document.querySelectorAll('#pick-list button')].map((b) => [b.dataset.pick, b.textContent]), free: Object.values(window.hextable.state.entities).filter((e) => e.kind === 'pc' && !e.owner).length }));
        if (got.head !== 'Play another hero' || !got.rows.length || got.rows.length !== got.free) throw new Error(`the second pick is wrong: ${JSON.stringify(got)}`);
        const [second, words] = got.rows[0], other = words.replace('Play as ', '');
        await shot(pl, 'seating-more-list-phone');
        const b = pl.locator(`#pick-list button[data-pick="${second}"]`);
        await b.tap();
        if (!/^Tap again to play /.test(await b.textContent())) throw new Error('the first tap did not ask for a second');
        if (await state(pl, (S, i) => !!S.entities[i].owner, second)) throw new Error('one tap claimed');
        await b.tap();
        await wait(pl, (i) => !!window.hextable.state.entities[i].owner, second);
        await wait(pl, () => !window.hextable.drawer.isOpen);
        await waitShown(pl, '#menu-pick', false);
        await selectAndMove(pl, true, second, other);
        await selectAndMove(pl, true, id, name);
        await openArc(pl);
        const rows = await pl.$$eval('#menu-root #party .pr', (x) => x.map((r) => r.dataset.id));
        if (!rows.includes(id) || !rows.includes(second)) throw new Error(`the list of characters is ${rows}`);
        await shot(pl, 'seating-more-two-phone');
        await closeMenu(pl);
        await dm.evaluate((i) => { window.hextable.act({ type: 'release', entity: i }); }, second);
        await wait(pl, (i) => !window.hextable.state.entities[i].owner, second);
        await dm.evaluate(() => window.hextable.act({ type: 'setting', key: 'moreHeroes', value: 'off' }));
        await wait(pl, () => window.hextable.state.settings.moreHeroes === 'off');
      });

      await run.do('after they let go, the menu opens on the pick again; closed, it stays closed', async () => {
        await closeMenu(pl);
        await dm.evaluate((i) => window.hextable.act({ type: 'release', entity: i }), id);
        await wait(pl, () => window.hextable.drawer.arc);
        await waitShown(pl, '#menu-pick');
        await closeMenu(pl);
        await dm.evaluate(() => window.hextable.act({ type: 'setClock', t: 1 })).catch(() => {});
        await sleep(800);
        if (await pl.evaluate(() => window.hextable.drawer.isOpen)) throw new Error('the menu opened again with nothing changed');
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });

  // #1816 (team playtest, items 11, 16 and 19): the pick list does not re-lay itself under a tap, chat is one tap from the play screen, the speaker defaults to the hero,
  // and a wrong table code is told from a DM who has not let you in.
  await scenario('seating: two players pick, rows hold still; chat in one tap; a wrong code says so', async (run) => {
    const dmCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const aCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const bCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const dm = await dmCtx.newPage(), a = await aCtx.newPage(), b = await bCtx.newPage();
      run.watch(dm, ' (DM)'); run.watch(a, ' (Ann)'); run.watch(b, ' (Bo)');
      let code;
      const armedOf = (pg) => pg.evaluate(() => [...document.querySelectorAll('#pick-list button.sure')].map((x) => x.dataset.pick));
      const rowsOf = (pg) => pg.evaluate(() => [...document.querySelectorAll('#pick-list li')].map((li) => [li.dataset.row, Math.round(li.getBoundingClientRect().top), Math.round(li.getBoundingClientRect().height), li.classList.contains('taken')]));
      const tapPick = async (pg, id) => { await pg.locator(`#pick-list button[data-pick="${id}"]`).tap(); };

      await run.do('host a table; a wrong code is told apart from a DM who has not let you in', async () => {
        await open(dm, url); await dm.fill('#lobby-name', 'Smoke DM'); await dm.click('#lobby-host');
        await wait(dm, () => window.hextable?.state?.entities);
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(a, url); await a.fill('#lobby-name', 'Ann'); await a.fill('#lobby-code', 'QQQQQ9'); await a.click('#lobby-join');
        await wait(a, () => /No table has that code/.test(document.querySelector('#lobby-msg').textContent));
        const bad = await a.evaluate(() => { const m = document.getElementById('lobby-msg'), w = document.getElementById('lobby-waiting'); return { msgShown: m.getClientRects().length > 0, waiting: !w.hidden }; });
        if (!bad.msgShown || bad.waiting) throw new Error(`a wrong code is not told in words, or looks like waiting: ${JSON.stringify(bad)}`);
        await a.fill('#lobby-code', code); await a.click('#lobby-join');
        await waitShown(a, '#lobby-waiting');
        if (!/Waiting for the DM to let you in/.test(await a.textContent('#lobby-waiting'))) throw new Error('a right code that waits for the DM does not say so');
        await open(b, url); await b.fill('#lobby-name', 'Bo'); await b.fill('#lobby-code', code); await b.click('#lobby-join');
        await waitShown(b, '#lobby-waiting');
      });

      await run.do('the DM lets both in and both are shown the pick', async () => {
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm');
        await wait(dm, () => document.querySelectorAll('#dm-table button').length > 0 && [...document.querySelectorAll('#dm-table button')].filter((x) => x.textContent === 'Let in').length === 2);
        await dm.click('#dm-table button:has-text("Let in")'); await wait(dm, () => [...document.querySelectorAll('#dm-table button')].filter((x) => x.textContent === 'Let in').length === 1);
        await dm.click('#dm-table button:has-text("Let in")');
        for (const pg of [a, b]) { await waitShown(pg, '#lobby', false); await wait(pg, () => window.hextable.state?.entities?.fighter); await waitShown(pg, '#menu-pick'); }
      });

      let ids, before, mineId, theirId, third;
      await run.do('Bo arms a hero; Ann takes another one: no row moves, the taken one keeps its row greyed with who took it, Bo\'s arming stands', async () => {
        ids = await b.evaluate(() => [...document.querySelectorAll('#pick-list button[data-pick]')].map((x) => x.dataset.pick));
        if (ids.length < 3) throw new Error(`need three free heroes: ${ids}`);
        [theirId, mineId, third] = ids;
        // An asking stands for six seconds, and a tap through the software renderer can take a good part of that: Bo asks (again when it ran out) and Ann's two taps are
        // sent at once from her page (the page's own clicks), so the claim comes while Bo's asking is a moment old.
        const sure = (i) => document.querySelector(`#pick-list button[data-pick="${i}"]`)?.classList.contains('sure');
        // The moment the row turns to "taken" is written down in Bo's page as it happens (rows and what is asked about), so a slow machine cannot blur it.
        await b.evaluate((i) => {
          window.__snap = null; const ul = document.getElementById('pick-list');
          new MutationObserver(() => {
            if (window.__snap || !ul.querySelector(`li[data-row="${i}"]`)?.classList.contains('taken')) return;
            window.__snap = { armed: [...ul.querySelectorAll('button.sure')].map((x) => x.dataset.pick), rows: [...ul.querySelectorAll('li')].map((l) => [l.dataset.row, Math.round(l.getBoundingClientRect().top), Math.round(l.getBoundingClientRect().height)]) };
          }).observe(ul, { childList: true, subtree: true, attributes: true });
        }, theirId);
        let toastSaid = false;
        for (let n = 0; n < 4 && JSON.stringify(await armedOf(b)) !== JSON.stringify([mineId]); n++) { await tapPick(b, mineId); await wait(b, sure, mineId).catch(() => {}); }
        toastSaid = /Tap again to play as/.test(await b.textContent('#toast'));
        // #1902: the toast stands clear of the list's title and every "Play as" button (app.js `toastClear`).
        const over = await b.evaluate(() => { const t = document.getElementById('toast'); if (t.hidden) return null; const r = (e) => e.getBoundingClientRect(), x = r(t);
          return [document.getElementById('pick-title'), ...document.querySelectorAll('#pick-list button')].filter((e) => { const y = r(e); return x.left < y.right && x.right > y.left && x.top < y.bottom && x.bottom > y.top; }).map((e) => e.textContent.trim().slice(0, 24)); });
        if (over?.length) throw new Error(`the toast stands over: ${over.join(' | ')}`);
        before = await rowsOf(b);
        await a.evaluate((i) => { const btn = () => document.querySelector(`#pick-list button[data-pick="${i}"]`); btn().click(); btn().click(); }, theirId);
        if (!toastSaid) throw new Error('no "Tap again to play as" toast after the first tap');
        await wait(b, (i) => !!window.hextable.state.entities[i].owner, theirId);
        await wait(b, (i) => document.querySelector(`#pick-list li[data-row="${i}"]`)?.classList.contains('taken'), theirId);
        const snap = await b.evaluate(() => window.__snap);
        if (!snap) throw new Error('the row was never seen to turn taken');
        if (JSON.stringify(snap.rows) !== JSON.stringify(before.map((r) => r.slice(0, 3)))) throw new Error(`the rows moved: ${JSON.stringify(before)} then ${JSON.stringify(snap.rows)}`);
        if (JSON.stringify(snap.armed) !== JSON.stringify([mineId])) throw new Error(`Bo's arming was lost when another row changed: ${snap.armed}`);
        const row = await b.evaluate((i) => { const li = document.querySelector(`#pick-list li[data-row="${i}"]`), bt = li.querySelector('button'); return { text: li.textContent, disabled: bt.disabled, op: getComputedStyle(bt).opacity, pick: bt.dataset.pick ?? null }; }, theirId);
        if (!/Taken by Ann/.test(row.text) || !row.disabled || row.pick || !(+row.op < 1)) throw new Error(`the taken row: ${JSON.stringify(row)}`);
        await shot(b, 'seating-taken-phone');
      });

      await run.do('Bo\'s second tap takes the hero, and the "Tap again" toast goes with it', async () => {
        // The asking runs out after a few seconds, and a slow machine can be slower than that: a tap that only asked again is followed by one that takes.
        for (let n = 0; n < 6; n++) {
          await tapPick(b, mineId);
          const got = await wait(b, (i) => !!window.hextable.state.entities[i].owner, mineId, 1500).then(() => true, () => false);       // shorter than the asking lasts (ARM_MS), so the next tap is the second one
          if (got) break;
        }
        await wait(b, (i) => !!window.hextable.state.entities[i].owner, mineId);
        await wait(b, () => { const t = document.getElementById('toast'); return t.hidden || !/Tap again to play as/.test(t.textContent); }, null, 2000)
          .catch(async () => { throw new Error(`the toast stayed: "${await b.textContent('#toast')}"`); });
        await waitShown(b, '#menu-pick', false);
      });

      await run.do('a hero taken while the list was shut is not shown to Ann at all (the list is kept only while it is open)', async () => {
        await wait(a, () => !window.hextable.drawer.isOpen);
        const rows = await a.evaluate(() => document.getElementById('pick-list').children.length);
        if (rows !== 0) throw new Error(`Ann has a hero and still has ${rows} rows`);
      });

      await run.do('one tap on the chat button opens the field with the cursor in it; Enter sends as the hero and closes it', async () => {
        await wait(b, () => !window.hextable.drawer.isOpen);
        await waitShown(b, '#chat-open');
        const btn = await b.evaluate(() => { const r = document.getElementById('chat-open').getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, r: r.right, vw: innerWidth }; });
        if (btn.w < 44 || btn.h < 44 || btn.l < 0 || btn.r > btn.vw) throw new Error(`the chat button does not fit a phone: ${JSON.stringify(btn)}`);
        const as = await b.evaluate(() => document.getElementById('say-as').value);
        if (as !== mineId) throw new Error(`Bo does not speak as the hero by default: "${as}" (hero ${mineId})`);
        await b.locator('#chat-open').tap();
        await waitShown(b, '#qchat');
        const got = await b.evaluate(() => { const f = document.getElementById('qchat').getBoundingClientRect(), t = document.getElementById('qchat-text'); return { focus: document.activeElement === t, as: document.getElementById('qchat-as').value, l: f.left, r: f.right, top: f.top, vw: innerWidth, h: t.getBoundingClientRect().height }; });
        if (!got.focus || got.as !== mineId || got.l < 0 || got.r > got.vw || got.top > 80 || got.h < 44) throw new Error(`the chat field: ${JSON.stringify(got)}`);
        await shot(b, 'chat-open-phone');
        await b.keyboard.type('Hello from Bo'); await b.keyboard.press('Enter');
        await waitShown(b, '#qchat', false);
        if (await b.evaluate(() => document.getElementById('qchat-text').value)) throw new Error('the field kept the words');
        await openTab(dm, 'log');
        await wait(dm, () => /: \u201cHello from Bo\u201d/.test(document.getElementById('log-list').textContent));       // said as a character: "<hero>: “...”", not out of character
        await closeMenu(dm);
      });

      await run.do('the speaker they choose is remembered on the device', async () => {
        await b.locator('#chat-open').tap(); await waitShown(b, '#qchat');
        await b.selectOption('#qchat-as', '');
        await b.keyboard.type('stepping away'); await b.keyboard.press('Enter');
        await openTab(dm, 'log');
        await wait(dm, () => /\(Bo, out of character\) stepping away/.test(document.getElementById('log-list').textContent));
        await closeMenu(dm);
        const kept = await b.evaluate(() => JSON.parse(localStorage.getItem('hextable.sayAs')));
        if (kept !== '') throw new Error(`kept: ${JSON.stringify(kept)}`);
        await b.locator('#chat-open').tap(); await waitShown(b, '#qchat');
        const now = await b.evaluate(() => [document.getElementById('qchat-as').value, document.getElementById('say-as').value]);
        if (now.join() !== ',') throw new Error(`the choice was not kept in both boxes: ${now}`);
        await b.keyboard.press('Escape'); await waitShown(b, '#qchat', false);
      });

      await run.do('the DM opens the field with T and reads aloud as narration: no "out of character" in anyone\'s log', async () => {
        await closeMenu(dm);
        await dm.keyboard.press('KeyT');
        await waitShown(dm, '#qchat');
        if (!(await dm.evaluate(() => document.activeElement?.id === 'qchat-text'))) throw new Error('T did not put the cursor in the field');
        if ((await dm.evaluate(() => document.getElementById('qchat-text').value)) !== '') throw new Error('the T key was typed into the field');
        const dmShape = await dm.evaluate(() => { const r = document.getElementById('qchat').getBoundingClientRect(), c = document.getElementById('chat-open').getBoundingClientRect(); return { r: r.right, l: r.left, vw: innerWidth, chat: [c.width, c.height] }; });
        if (dmShape.l < 0 || dmShape.r > dmShape.vw) throw new Error(`the field is off the screen: ${JSON.stringify(dmShape)}`);
        // #2062: with a mouse the box is just above its button, whole on the screen, and the button is lit.
        const near = await dm.evaluate(() => { const r = document.getElementById('qchat').getBoundingClientRect(), b = document.getElementById('chat-open'), c = b.getBoundingClientRect(); return { gap: c.top - r.bottom, t: r.top, b: r.bottom, vh: innerHeight, lit: b.getAttribute('aria-expanded') === 'true' }; });
        if (near.gap < 0 || near.gap > 80 || near.t < 0 || near.b > near.vh || !near.lit) throw new Error(`the field is not by its button: ${JSON.stringify(near)}`);
        await shot(dm, 'chat-open-wide');
        await dm.keyboard.type('The door creaks open.'); await dm.keyboard.press('Enter');
        await waitShown(dm, '#qchat', false);
        await openTab(dm, 'log');
        await wait(dm, () => /The door creaks open\./.test(document.getElementById('log-list').textContent));
        const dmLines = await dm.evaluate(() => [...document.querySelectorAll('#log-list .lg-line')].filter((l) => /The door creaks open/.test(l.textContent)).map((l) => l.textContent));
        if (dmLines.some((t) => /out of character|DM\)/.test(t))) throw new Error(`the DM's own log marks the line: ${dmLines}`);
        if (!dmLines.length || dmLines.some((t) => !/DM: The door creaks open/.test(t))) throw new Error(`#1830: a line the DM types reads "DM: ...": ${dmLines}`);
        await closeMenu(dm);
        await openTab(b, 'log');
        await wait(b, () => /The door creaks open\./.test(document.getElementById('log-list').textContent));
        const lines = await b.evaluate(() => [...document.querySelectorAll('#log-list .lg-line')].filter((l) => /The door creaks open/.test(l.textContent)).map((l) => l.textContent));
        if (lines.some((t) => /out of character/.test(t))) throw new Error(`the DM's line is marked out of character: ${lines}`);
        if (!lines.length || lines.some((t) => !/DM: The door creaks open/.test(t))) throw new Error(`#1830: a player is told the DM's typed line as "DM: ...": ${lines}`);
        const own = await b.evaluate(() => [...document.querySelectorAll('#log-list .lg-line')].filter((l) => /stepping away/.test(l.textContent)).map((l) => l.textContent));
        if (!own.some((t) => /out of character/.test(t))) throw new Error(`a player's out of character line lost its mark: ${own}`);
        await closeMenu(b);
      });

      await run.do('Log and chat opens on Talk', async () => {
        await a.evaluate(() => window.hextable.drawer.open('log'));
        await waitShown(a, '#say-form');
        await closeMenu(a);
      });
    } finally { await dmCtx.close(); await aCtx.close(); await bCtx.close(); }
  });
}
