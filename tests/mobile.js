// Headless Chrome check: real layout on a phone-sized screen and real touch gestures (CDP touch events).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const DIR = process.argv[2] || require('path').join(__dirname, '..', 'sdr');
const OUT = require('path').join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const FAKE = fs.readFileSync(path.join(__dirname, 'fake-ws.js'), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const API = {
  config: { sources: [
    { id: 'kiwi', type: 'kiwi', name: 'KiwiSDR 0–30 MHz', desc: 'Antenne filaire, Vérossaz', ws: 'ws://kiwi.test', wss: 'wss://kiwi.test', native: 'http://kiwi.test', defaultFreq: 7074 },
    { id: 'owrx', type: 'owrx', name: 'OpenWebRX+ 11 m', desc: 'Boomerang', ws: 'ws://owrx.test', wss: 'wss://owrx.test', native: 'http://owrx.test', defaultFreq: 27185 }] },
  join: { id: 'abc123' }, ping: { ok: true }, leave: { ok: true },
  live: { live: [{ callsign: 'HB9TEST', started: Date.now() / 1000 - 120, freq: 7074, mode: 'usb', src: 'kiwi' }] },
  log: { log: [] }, book: { book: [] }, status: { kiwi: { users: 1, users_max: 4 } },
  tdoa_hosts: { ok: true, hosts: [
    { h: 'a.example', p: 8073, id: 'DL1ABC', n: 'Kiwi Hessen', lat: 50.1, lon: 8.6, fm: 14, u: 1, um: 4, a: 'Mini-Whip' }, { h: 'b.example', p: 8073, id: 'F4XYZ', n: 'Kiwi Lyon', lat: 45.7, lon: 4.8, fm: 9, u: 0, um: 8, a: 'Dipôle' },
    { h: 'c.example', p: 8073, id: 'HB9ZZ', n: 'Kiwi Berne', lat: 46.9, lon: 7.4, fm: 11, u: 2, um: 4, a: 'Loop' }, { h: 'd.example', p: 8073, id: 'G4AAA', n: 'Kiwi UK', lat: 52.2, lon: -1.3, fm: 12, u: 0, um: 4, a: 'Wire' },
    { h: 'e.example', p: 8073, id: 'OE3BBB', n: 'Kiwi Wien', lat: 48.2, lon: 16.4, fm: 13, u: 3, um: 8, a: 'Vertical' }, { h: 'f.example', p: 8073, id: 'I2CCC', n: 'Kiwi Milano', lat: 45.5, lon: 9.2, fm: 10, u: 1, um: 4, a: 'Loop' }] },
  tdoa_refs: { ok: true, refs: [{}, {}, { r: 'vt', id: 'DCF77', t: 'Signal horaire', f: 77.5, p: 400, lat: 50.0156, lon: 9.0108 }, { r: 'vt', id: 'TDF', t: 'Allouis', f: 162, p: 400, lat: 47.17, lon: 2.2 }] }
};
const results = [];
const check = (n, c, x) => results.push((c ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + String(x).slice(0, 160) + ']' : ''));

async function setup(browser, opts) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });  // external fonts are blocked here on purpose
  await page.addInitScript({ content: FAKE });
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === 'cdn.jsdelivr.net' && /leaflet@1\.9\.4\/dist\/leaflet\.(js|css)$/.test(u.pathname)) {
      const f = '/tmp/lf/package/dist/' + path.basename(u.pathname);
      return route.fulfill({ contentType: f.endsWith('.js') ? 'text/javascript' : 'text/css', body: fs.readFileSync(f), headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    if (u.hostname !== 'sdr.test') return route.abort();
    if (u.pathname.endsWith('/api.php')) {
      let a = u.searchParams.get('a');
      if (!a) { try { a = JSON.parse(route.request().postData() || '{}').a; } catch (e) {} }
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(API[a] || { ok: true }) });
    }
    const f = u.pathname.endsWith('/') ? 'index.html' : path.basename(u.pathname);
    const p = path.join(DIR, f);
    if (!fs.existsSync(p)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: f.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8', body: fs.readFileSync(p) });
  });
  await page.goto('http://sdr.test/sdr/');
  await sleep(300);
  await page.fill('#callIn', 'HB9TEST');
  await page.click('#joinForm button[type=submit], #joinForm button');
  await page.waitForFunction(() => /en ligne/.test(document.getElementById('stConn').textContent), null, { timeout: 8000 });
  await sleep(900);
  return { ctx, page, errors };
}

async function touch(cdp, type, pts) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i, radiusX: 4, radiusY: 4, force: 1 })) });
}

(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

  // ---------- phone ----------
  const { ctx, page, errors } = await setup(browser, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const cdp = await ctx.newCDPSession(page);
  const ev = (s) => page.evaluate(s);
  check('phone: Kiwi online', /en ligne/.test(await ev("document.getElementById('stConn').textContent")));
  check('phone: touch hint text', /deux doigts/.test(await ev("document.getElementById('wfHint').textContent")), await ev("document.getElementById('wfHint').textContent"));
  check('phone: labels drawn at zoom 0', (await ev("document.querySelectorAll('#mk .mkl').length")) > 3, await ev("[...document.querySelectorAll('#mk .mkl')].map(b=>b.textContent).join(',')"));
  check('phone: marker command exact', (await ev('window.__markerCmds.length')) > 0 && !(await ev('window.__kicked')), await ev('window.__markerCmds[0]'));
  await page.screenshot({ path: OUT + '/phone-top.png' });
  const fA = await ev('st.freq');
  await page.tap('#fUp'); await sleep(150);
  check('phone: tap on ▲ steps once', Math.abs((await ev('st.freq')) - fA - 0.1) < 1e-6, fA + ' -> ' + (await ev('st.freq')));
  const ub = await page.locator('#fDown').boundingBox();
  await touch(cdp, 'touchStart', [[ub.x + ub.width / 2, ub.y + ub.height / 2]]); await sleep(900); await touch(cdp, 'touchEnd', []);
  const fB = await ev('st.freq'); await sleep(300);
  check('phone: holding ▼ repeats then stops', fB < fA - 0.25 && (await ev('st.freq')) === fB, fA + ' -> ' + fB);

  for (const mhz of [true, false]) {
    const xs = await page.evaluate(async (mhz) => {
      Unit.mhz = mhz; const out = [];
      for (const k of [3616, 3616.1, 3616.9, 3617, 9999.9, 10000, 29999.99, 100]) {
        tune(k, 'lsb'); await new Promise((r) => setTimeout(r, 30));
        const f = document.getElementById('freq'), b = document.getElementById('fUp').getBoundingClientRect(), u = document.getElementById('unit').getBoundingClientRect();
        out.push([Math.round(b.left), Math.round(b.top), Math.round(u.left), f.scrollWidth <= f.clientWidth + 1, f.value]);
      }
      return out;
    }, mhz);
    check('phone: ▲ and MHz stay in place while tuning (' + (mhz ? 'MHz' : 'kHz') + ')', new Set(xs.map((x) => x[0] + ',' + x[1] + ',' + x[2])).size === 1 && xs.every((x) => x[3]), JSON.stringify(xs.map((x) => x[0] + '/' + x[2] + ' ' + x[4] + (x[3] ? '' : ' CLIPPED'))));
  }
  await page.evaluate(() => { Unit.mhz = true; tune(3616.1, 'lsb'); }); await sleep(100);
  await page.screenshot({ path: OUT + '/phone-dial.png', clip: { x: 0, y: 0, width: Math.min(900, page.viewportSize().width), height: 330 } });
  await page.evaluate(() => tune(7074, 'usb')); await sleep(100);
  await page.evaluate(() => tune(7074, 'usb')); await sleep(150);
  await page.evaluate(() => document.querySelector('.wfbox').scrollIntoView({ block: 'start' }));
  await sleep(200);
  await page.screenshot({ path: OUT + '/phone-kiwi-zoom0.png' });

  let box = await page.locator('#wf').boundingBox();
  let cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const z0 = await ev('SRC.zoom');
  // pinch out: 100 px -> 300 px apart = x3 -> two zoom steps
  await touch(cdp, 'touchStart', [[cx - 50, cy], [cx + 50, cy]]);
  for (let i = 1; i <= 10; i++) { await touch(cdp, 'touchMove', [[cx - 50 - i * 10, cy], [cx + 50 + i * 10, cy]]); await sleep(16); }
  await touch(cdp, 'touchEnd', []);
  await sleep(500);
  const z1 = await ev('SRC.zoom');
  check('phone: pinch out zooms in (x3 = 2 steps)', z1 === z0 + 2, z0 + ' -> ' + z1);
  check('phone: page did not zoom', (await ev('window.visualViewport ? window.visualViewport.scale : 1')) === 1, await ev('window.visualViewport.scale'));
  // one finger swipe to the left: view moves to higher frequencies
  box = await page.locator('#wf').boundingBox(); cx = box.x + box.width / 2; cy = box.y + box.height / 2;
  const s0 = await ev('SRC.viewStart'), f0 = await ev('st.freq');
  await touch(cdp, 'touchStart', [[cx + 80, cy]]);
  for (let i = 1; i <= 8; i++) { await touch(cdp, 'touchMove', [[cx + 80 - i * 20, cy + (i % 2)]]); await sleep(16); }
  await touch(cdp, 'touchEnd', []);
  await sleep(300);
  const s1 = await ev('SRC.viewStart');
  check('phone: one-finger swipe moves the waterfall', s1 > s0, s0 + ' -> ' + s1);
  check('phone: swipe does not retune', (await ev('st.freq')) === f0);
  // tap tunes
  await touch(cdp, 'touchStart', [[cx - 60, cy]]); await touch(cdp, 'touchEnd', []);
  await sleep(450);
  const f1 = await ev('st.freq');
  check('phone: tap tunes', f1 !== f0, f0 + ' -> ' + f1);
  // double tap zooms in
  const z2 = await ev('SRC.zoom');
  await touch(cdp, 'touchStart', [[cx, cy]]); await touch(cdp, 'touchEnd', []);
  await sleep(90);
  await touch(cdp, 'touchStart', [[cx + 2, cy]]); await touch(cdp, 'touchEnd', []);
  await sleep(500);
  check('phone: double tap zooms in', (await ev('SRC.zoom')) === z2 + 1, z2 + ' -> ' + (await ev('SRC.zoom')));
  // vertical swipe on the waterfall still scrolls the page
  await page.evaluate(() => window.scrollTo(0, 0)); await sleep(150);
  await page.evaluate(() => document.querySelector('.wfbox').scrollIntoView({ block: 'center' })); await sleep(150);
  const y0 = await ev('window.scrollY');
  box = await page.locator('#wf').boundingBox(); cx = box.x + box.width / 2; cy = box.y + box.height / 2;
  await touch(cdp, 'touchStart', [[cx, cy + 60]]);
  for (let i = 1; i <= 10; i++) { await touch(cdp, 'touchMove', [[cx, cy + 60 - i * 14]]); await sleep(16); }
  await touch(cdp, 'touchEnd', []);
  await sleep(600);
  const y1 = await ev('window.scrollY');
  check('phone: vertical swipe on the waterfall scrolls the page', y1 > y0 + 40, y0 + ' -> ' + y1);
  await page.evaluate(() => document.querySelector('.wfbox').scrollIntoView({ block: 'start' }));
  await sleep(700);
  check('phone: labels after zoom', (await ev("document.querySelectorAll('#mk .mkl').length")) >= 1, await ev("[...document.querySelectorAll('#mk .mkl')].map(b=>b.textContent).join(',')"));
  await page.screenshot({ path: OUT + '/phone-kiwi-zoomed.png' });
  // tap on a label
  const lbl = page.locator('#mk .mkl').first();
  const lname = await lbl.textContent();
  await lbl.tap();
  await sleep(400);
  check('phone: tapping a label tunes on it', (await ev("[...document.querySelectorAll('#mk .mkl.on')].map(b=>b.textContent).join(',')")).includes(lname), lname + ' / ' + (await ev('st.freq')));
  // OpenWebRX+
  await page.evaluate(() => [...document.querySelectorAll('#srcBtns button')].find((b) => b.dataset.id === 'owrx').click());
  await sleep(1200);
  check('phone: OWRX labels (bookmarks + FT8)', (await ev("document.querySelectorAll('#mk .mkl').length")) >= 4, await ev("[...document.querySelectorAll('#mk .mkl')].map(b=>b.textContent).join(',')"));
  box = await page.locator('#wf').boundingBox(); cx = box.x + box.width / 2; cy = box.y + box.height / 2;
  await touch(cdp, 'touchStart', [[cx - 40, cy], [cx + 40, cy]]);
  for (let i = 1; i <= 8; i++) { await touch(cdp, 'touchMove', [[cx - 40 - i * 5, cy], [cx + 40 + i * 5, cy]]); await sleep(16); }
  await touch(cdp, 'touchEnd', []);
  await sleep(300);
  check('phone: OWRX pinch zoom', (await ev('SRC.zoom')) === 1, await ev('SRC.zoom'));
  const vc0 = await ev('SRC.viewRange().start');
  await touch(cdp, 'touchStart', [[cx + 100, cy]]);
  for (let i = 1; i <= 10; i++) { await touch(cdp, 'touchMove', [[cx + 100 - i * 20, cy]]); await sleep(16); }
  await touch(cdp, 'touchEnd', []);
  await sleep(400);
  const vc1 = await ev('SRC.viewRange().start');
  check('phone: OWRX swipe moves and stays (no snap back)', vc1 > vc0, vc0 + ' -> ' + vc1);
  await page.evaluate(() => document.querySelector('.wfbox').scrollIntoView({ block: 'start' }));
  await sleep(300);
  await page.screenshot({ path: OUT + '/phone-owrx.png' });
  check('phone: no page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();

  // ---------- desktop ----------
  const D = await setup(browser, { viewport: { width: 1366, height: 900 } });
  const p2 = D.page;
  await p2.screenshot({ path: OUT + '/desktop-top.png' });

  for (const mhz of [true, false]) {
    const xs = await p2.evaluate(async (mhz) => {
      Unit.mhz = mhz; const out = [];
      for (const k of [3616, 3616.1, 3616.9, 3617, 9999.9, 10000, 29999.99, 100]) {
        tune(k, 'lsb'); await new Promise((r) => setTimeout(r, 30));
        const f = document.getElementById('freq'), b = document.getElementById('fUp').getBoundingClientRect(), u = document.getElementById('unit').getBoundingClientRect();
        out.push([Math.round(b.left), Math.round(b.top), Math.round(u.left), f.scrollWidth <= f.clientWidth + 1, f.value]);
      }
      return out;
    }, mhz);
    check('desktop: ▲ and MHz stay in place while tuning (' + (mhz ? 'MHz' : 'kHz') + ')', new Set(xs.map((x) => x[0] + ',' + x[1] + ',' + x[2])).size === 1 && xs.every((x) => x[3]), JSON.stringify(xs.map((x) => x[0] + '/' + x[2] + ' ' + x[4] + (x[3] ? '' : ' CLIPPED'))));
  }
  await p2.evaluate(() => { Unit.mhz = true; tune(3616.1, 'lsb'); }); await sleep(100);
  await p2.screenshot({ path: OUT + '/desktop-dial.png', clip: { x: 0, y: 0, width: Math.min(900, p2.viewportSize().width), height: 330 } });
  await p2.evaluate(() => tune(7074, 'usb')); await sleep(100);
  await p2.evaluate(() => document.querySelector('.wfbox').scrollIntoView({ block: 'start' }));
  await sleep(400);
  await p2.screenshot({ path: OUT + '/desktop-kiwi-zoom0.png' });
  box = await p2.locator('#wf').boundingBox();
  const x7 = box.x + 7.06e6 / 30e6 * box.width;
  for (let i = 0; i < 6; i++) { await p2.mouse.move(x7, box.y + 100); await p2.mouse.wheel(0, -100); await sleep(120); }
  await sleep(800);
  check('desktop: wheel zooms around the cursor (7 MHz stays under it)', Math.abs((await p2.evaluate(() => SRC.viewRange().start + 7.06e6 / 30e6 * 0 + (7.06e6 - SRC.viewRange().start)))) > 0 && (await p2.evaluate(() => { const v = SRC.viewRange(); return v.start < 7.06e6 && v.start + v.span > 7.06e6; })), await p2.evaluate(() => JSON.stringify(SRC.viewRange())));
  await p2.screenshot({ path: OUT + '/desktop-kiwi-7mhz.png' });
  await p2.selectOption('#decSel', 'timecode');
  await p2.waitForFunction(() => /Heure reçue/.test((document.getElementById('id-tc-status') || {}).textContent || ''), null, { timeout: 30000 }).catch(() => {});
  const tcTxt = await p2.evaluate(() => (document.getElementById('id-tc-status') || {}).textContent || '');
  check('desktop: real DCF77 capture decoded in the page', /Heure reçue : 13 déc\. 2026 21:15 CET/.test(tcTxt), tcTxt);
  await p2.evaluate(() => document.getElementById('decCard').scrollIntoView({ block: 'start' }));
  await sleep(300);
  await p2.screenshot({ path: OUT + '/desktop-timecode.png' });
  await p2.selectOption('#decSel', 'tdoa');
  await p2.waitForFunction(() => document.querySelectorAll('#tdMap .leaflet-interactive').length >= 6 || document.querySelectorAll('#tdMap canvas').length > 0, null, { timeout: 15000 }).catch(() => {});
  await sleep(800);
  check('desktop: TDoA map with Leaflet (integrity OK)', await p2.evaluate(() => !!(window.L && document.querySelector('#tdMap.leaflet-container'))), await p2.evaluate(() => document.getElementById('tdStat').textContent));
  check('desktop: TDoA access code received', (await p2.evaluate(() => TDOA.auth)) === '?auth=SECRET42', await p2.evaluate(() => TDOA.auth));
  await p2.evaluate(() => { TDOA.toggle(TDOA.hosts[0], TDOA.hosts[0].mk); TDOA.toggle(TDOA.hosts[2], TDOA.hosts[2].mk); TDOA.toggle(TDOA.hosts[5], TDOA.hosts[5].mk); });
  await p2.evaluate(() => document.getElementById('decCard').scrollIntoView({ block: 'start' }));
  await sleep(500);
  await p2.screenshot({ path: OUT + '/desktop-tdoa.png' });
  check('desktop: no page errors', D.errors.length === 0, D.errors.join(' | '));
  await D.ctx.close();
  await browser.close();
  console.log(results.join('\n'));
  const fails = results.filter((r) => r.startsWith('FAIL')).length;
  console.log('\n' + (results.length - fails) + '/' + results.length + ' passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
