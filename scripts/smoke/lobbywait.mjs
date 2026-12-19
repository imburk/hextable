// Waiting to be let in (#1889). A player who has asked to join: the card adds a line after a while saying where the DM looks; a request the server
// withdrew (the socket closed: a dropped connection, or a phone asleep for a while) is said in words with the code and the name still filled in and one
// button that asks again; a wrong code and a declined request are told as they were. The wait is shortened by ?stillms= (startflow.js `stillAfter`).
// A phone (390x844, touch) drops the socket and asks again; a desk (1280x800) is cut off from the network until the server has withdrawn the request.
// Screenshots go to SMOKE_SHOTS when it is set.
import { sleep, scenario, wait, shown, waitShown, open, openTab, closeMenu } from './lib.mjs';

const shot = async (page, name) => { if (!process.env.SMOKE_SHOTS) return; await sleep(300); await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }); };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const DESK = { viewport: { width: 1280, height: 800 } };
// What the lobby shows now: the cards, the code and the name in the form, and whether the page scrolls sideways.
const look = (page) => page.evaluate(() => {
  const vis = (id) => { const e = document.getElementById(id); return !!e && !e.hidden && e.getClientRects().length > 0; };
  const r = (id) => { const e = document.getElementById(id); const b = e?.getBoundingClientRect(); return b && b.width ? { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), w: Math.round(b.width), h: Math.round(b.height) } : null; };
  return { waiting: vis('lobby-waiting'), still: vis('lobby-waiting-still'), stillText: document.getElementById('lobby-waiting-still').textContent, withdrawn: vis('lobby-withdrawn'), title: document.getElementById('lobby-withdrawn-title').textContent, who: document.getElementById('lobby-withdrawn-who').textContent,
    msg: document.getElementById('lobby-msg').textContent, code: document.getElementById('lobby-code').value, name: document.getElementById('lobby-name').value, codeShown: vis('lobby-code'), button: r('lobby-ask-again'), vw: innerWidth, sw: document.documentElement.scrollWidth, lobbyHidden: document.getElementById('lobby').hidden };
});
const pendingNames = (host) => host.evaluate(() => [...document.querySelectorAll('.host-req b')].map((b) => b.textContent));

export default async function lobbywait(browser, url) {
  await scenario('lobbywait: a waiting request says so, is told when it was withdrawn, and asks again in one tap', async (run) => {
    const hostCtx = await browser.newContext(DESK), phoneCtx = await browser.newContext(PHONE), deskCtx = await browser.newContext(DESK);
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage(), desk = await deskCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)'); run.watch(desk, ' (desk)');
      const at = `${url}?stillms=2500`;
      let code;

      await run.do('host a table; its card lists who is waiting', async () => {
        await open(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => window.hextable?.state?.entities);
        await waitShown(host, '#host-code');
        code = await host.evaluate(() => document.getElementById('host-code').textContent);
        if (!/^[A-Z0-9]{6}$/.test(code ?? '')) throw new Error(`no table code: ${code}`);
      });

      await run.do('a wrong code is told as it was: no withdrawn card, the code kept', async () => {
        await open(desk, at); await desk.fill('#lobby-name', 'Desk Player'); await desk.fill('#lobby-code', 'ZZZZZZ'); await desk.click('#lobby-join');
        await wait(desk, () => /No table has that code/.test(document.getElementById('lobby-msg').textContent));
        const l = await look(desk);
        if (l.withdrawn || l.waiting) throw new Error(`a wrong code showed a card: ${JSON.stringify(l)}`);
        if (l.code !== 'ZZZZZZ') throw new Error(`the wrong code was not kept: ${l.code}`);
      });

      await run.do('phone: ask to join; the card stands alone, then adds the line about Let in', async () => {
        await open(phone, at); await phone.fill('#lobby-name', 'Phone Player'); await phone.fill('#lobby-code', code);
        await phone.locator('#lobby-join').tap();
        await waitShown(phone, '#lobby-waiting');
        const first = await look(phone);
        if (first.still) throw new Error(`the extra line was there at once: ${first.stillText}`);
        await shot(phone, 'phone-1-waiting');
        await waitShown(phone, '#lobby-waiting-still');
        const l = await look(phone);
        if (l.stillText !== 'Still waiting. Ask your DM to look for your name under Let in.') throw new Error(`the line says: ${l.stillText}`);
        await shot(phone, 'phone-2-still-waiting');
        await wait(host, () => [...document.querySelectorAll('.host-req b')].some((b) => b.textContent === 'Phone Player'));
      });

      await run.do('phone: the page is thrown away and comes back by a reload: the same card, with the code and the name, and one tap asks again', async () => {
        await phone.reload();                                   // the socket closes with the page: the server withdraws the request; the window still holds its seat
        await waitShown(phone, '#lobby-withdrawn', true, 15000);
        const l = await look(phone);
        if (l.who !== `Table ${code} as Phone Player` || l.code !== code || l.name !== 'Phone Player') throw new Error(`after a reload: ${JSON.stringify(l)}`);
        if (/no longer available/i.test(l.msg)) throw new Error(`the old message is up after a reload: ${l.msg}`);
        if (!l.button || l.button.h < 44 || l.sw > l.vw) throw new Error(`the card is wrong at phone width: ${JSON.stringify(l)}`);
        await shot(phone, 'phone-2b-reloaded');
        await phone.locator('#lobby-ask-again').tap();
        await waitShown(phone, '#lobby-waiting');
        await wait(host, () => [...document.querySelectorAll('.host-req b')].some((b) => b.textContent === 'Phone Player'));
        await phone.reload();                                   // waiting again, and thrown away again: the card again, from the request just made
        await waitShown(phone, '#lobby-withdrawn', true, 15000);
        if ((await look(phone)).who !== `Table ${code} as Phone Player`) throw new Error('the second reload did not say the same');
        await phone.locator('#lobby-ask-again').tap();
        await waitShown(phone, '#lobby-waiting');
        await wait(host, () => [...document.querySelectorAll('.host-req b')].some((b) => b.textContent === 'Phone Player'));
      });

      await run.do('phone: a dropped socket withdraws the request; the lobby says so, with the code and the name filled in', async () => {
        await phone.evaluate(() => window.hextable.dropSocket());
        await waitShown(phone, '#lobby-withdrawn');
        const l = await look(phone);
        if (l.title !== 'Your request was withdrawn when the connection dropped.') throw new Error(`the card says: ${l.title}`);
        if (l.who !== `Table ${code} as Phone Player`) throw new Error(`the card names: ${l.who}`);
        if (l.code !== code || l.name !== 'Phone Player' || !l.codeShown) throw new Error(`the form is not filled in: ${JSON.stringify(l)}`);
        if (/no longer available/i.test(l.msg)) throw new Error(`the old message is still up: ${l.msg}`);
        if (l.waiting) throw new Error('the waiting card is still up');
        if (!l.button || l.button.h < 44 || l.button.right > l.vw || l.sw > l.vw) throw new Error(`the button or the page is wrong at phone width: ${JSON.stringify(l)}`);
        await wait(host, () => ![...document.querySelectorAll('.host-req b')].some((b) => b.textContent === 'Phone Player'));      // the DM's list lost it too
        await shot(phone, 'phone-3-withdrawn');
      });

      await run.do('phone: one tap asks again, and the DM lets the phone in', async () => {
        await phone.locator('#lobby-ask-again').tap();
        await waitShown(phone, '#lobby-waiting');
        await wait(host, () => [...document.querySelectorAll('.host-req b')].some((b) => b.textContent === 'Phone Player'));
        await host.locator('.host-req:has(b:text-is("Phone Player")) .host-in').click();
        await waitShown(phone, '#lobby', false);
        await wait(phone, () => window.hextable.state?.entities?.fighter);
      });

      await run.do('phone: let in, a reload takes the seat back, and nothing is said of a request', async () => {
        await phone.reload();
        await wait(phone, () => window.hextable.state?.entities?.fighter, null, 15000);
        const l = await look(phone);
        if (l.withdrawn || l.waiting || !l.lobbyHidden) throw new Error(`a seat that was let in: ${JSON.stringify(l)}`);
        if (await phone.evaluate(() => sessionStorage.getItem('hextable.asking'))) throw new Error('the note of a waiting request is still kept');
      });

      await run.do('desk: asks, and is cut off from the network until the server has withdrawn the request', async () => {
        await desk.fill('#lobby-code', code); await desk.fill('#lobby-name', 'Sleepy Desk'); await desk.click('#lobby-join');
        await waitShown(desk, '#lobby-waiting');
        await wait(host, () => [...document.querySelectorAll('.host-req b')].some((b) => b.textContent === 'Sleepy Desk'));
        await desk.evaluate(() => window.hextable.dropSocket());
        await deskCtx.setOffline(true);                          // the page cannot get back: it is "asleep"
        await wait(host, () => ![...document.querySelectorAll('.host-req b')].some((b) => b.textContent === 'Sleepy Desk'));
        if (!(await look(desk)).waiting) throw new Error('the card went before the page could know');
        await sleep(1500);
        await deskCtx.setOffline(false);                         // it wakes
        await waitShown(desk, '#lobby-withdrawn', true, 25000);
        run.problems = run.problems.filter((x) => !/ERR_INTERNET_DISCONNECTED/.test(x));      // the page tried the network while it was cut off: that is the point
        const l = await look(desk);
        if (l.who !== `Table ${code} as Sleepy Desk` || l.code !== code || l.name !== 'Sleepy Desk') throw new Error(`the desk's lobby: ${JSON.stringify(l)}`);
        if (l.sw > l.vw) throw new Error('the page scrolls sideways');
        await shot(desk, 'desk-1-withdrawn');
      });

      await run.do('desk: Ask again with the click of the one button; the DM declines; the decline is told as it was', async () => {
        await desk.locator('#lobby-ask-again').click();
        await waitShown(desk, '#lobby-waiting');
        await wait(host, () => [...document.querySelectorAll('.host-req b')].some((b) => b.textContent === 'Sleepy Desk'));
        await openTab(host, 'dm');
        await host.locator('#dm-table .req:has-text("Sleepy Desk") button:has-text("Decline")').click();
        await wait(desk, () => /declined/i.test(document.getElementById('lobby-msg').textContent), null, 10000);
        const l = await look(desk);
        if (l.withdrawn || l.waiting) throw new Error(`a decline showed a card: ${JSON.stringify(l)}`);
        await closeMenu(host);
        await shot(desk, 'desk-2-declined');
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); await deskCtx.close(); }
  });
}
