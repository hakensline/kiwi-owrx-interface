const m = require('module'); const fs = require('fs');
let src = fs.readFileSync(__dirname + '/newui.js', 'utf8');
src = src.slice(0, src.indexOf('(async () => {'));
src += `
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  for (const [name, w, h] of [['1920', 1920, 1000], ['1366', 1366, 768]]) {
    const { ctx, page, errors } = await setup(browser, { viewport: { width: w, height: h } });
    await sleep(1200);
    const info = await page.evaluate(() => ({ side: document.body.classList.contains('side'), btn: document.getElementById('layBtn').textContent, rxIn: !!document.querySelector('#sidePanel #rxCard'), wfH: document.getElementById('wf').clientHeight, scrollW: document.documentElement.scrollWidth, asideW: document.querySelector('aside').clientWidth }));
    console.log(name, JSON.stringify(info), errors, await page.evaluate(() => [document.getElementById('wf').width, document.getElementById('wf').height]));
    await page.screenshot({ path: '/tmp/side-' + name + '.png', fullPage: true }); if (name === '1920') { await page.click('#bookBtn'); await sleep(300); await page.screenshot({ path: '/tmp/book.png' }); await page.click('#bookClose'); }
    if (name === '1366') {
      await page.click('#layBtn'); await sleep(500);
      console.log('toggle', await page.evaluate(() => [document.body.classList.contains('side'), document.getElementById('layBtn').textContent, document.querySelector('main').firstElementChild.id]));
      await page.screenshot({ path: '/tmp/side-below.png' });
      await page.click('#layBtn'); await sleep(300);
      await page.setViewportSize({ width: 900, height: 800 }); await sleep(400);
      console.log('narrow', await page.evaluate(() => [document.querySelector('aside').children[1].id, document.body.classList.contains('side'), document.getElementById('layBtn').hidden, document.querySelector('main').firstElementChild.id]));
    }
    await ctx.close();
  }
  await browser.close();
})();`;
fs.writeFileSync(__dirname + '/side-run.js', src.replace(/require\('playwright'\)/, "require('playwright')").replace("path.join(__dirname, 'fake-ws.js')", "'" + __dirname + "/fake-ws.js'"));
require(__dirname + '/side-run.js');
