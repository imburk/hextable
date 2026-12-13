// Seating (#756): a player at a hosted table with no character is shown "Pick who you play"; "Play as" takes two taps; the DM sees "has no character"
// with a way to the Who plays whom list, and the line goes once the player has one. Screenshots go to SMOKE_SHOTS when it is set.
import { sleep, scenario, wait, state, shown, waitShown, open, closeMenu, openMenu } from './lib.mjs';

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
        // #1722: the menu that opened for the pick folds away with it; the arc and its dimmed map are not left up over the player's own character.
        await wait(pl, () => !window.hextable.drawer.isOpen);
        await waitShown(pl, '#drawer-scrim', false);
        if (await pl.evaluate(() => /drawer-open|menu-arc/.test(document.body.className))) throw new Error('the menu is still up after the claim');
        // #1737: the camera is on the hero they took, and nothing on the page still tells a player who has one to pick.
        await wait(pl, (i) => { const R = window.hextable.R, a = R.actors.get(i); return !!a && Math.hypot(a.x - R.cam.x, a.z - R.cam.z) < 1; }, id)
          .catch(async () => { throw new Error(`the camera is not on the hero: ${await pl.evaluate((i) => { const R = window.hextable.R, a = R.actors.get(i); return JSON.stringify({ cam: [R.cam.x, R.cam.z], hero: a && [a.x, a.z] }); }, id)}`); });
        const stale = await pl.evaluate(() => (document.getElementById('menu-arc').textContent + document.getElementById('menu-pick').textContent).match(/Pick who you play|Play as /)?.[0] ?? null);
        if (stale) throw new Error(`the page still says "${stale}" to a player who has a hero`);
      });

      await run.do('the DM\'s line goes and the list shows the claim', async () => {
        await openMenu(dm, 'dm');
        await wait(dm, () => !document.querySelector('#dm-table .nochar'));
        const sel = await dm.evaluate((n) => { const l = [...document.querySelectorAll('#dm-chars label.assign')].find((x) => x.firstChild.textContent === n); return l ? l.querySelector('select').selectedOptions[0].textContent : null; }, name);
        if (sel !== 'Smoke Player') throw new Error(`Who plays whom shows ${sel} for ${name}`);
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
}
