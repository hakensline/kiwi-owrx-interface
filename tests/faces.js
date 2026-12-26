const fs = require('fs');
let src = fs.readFileSync(__dirname + '/newui.js', 'utf8');
src = src.slice(0, src.indexOf('(async () => {'));
src += `
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const { ctx, page, errors } = await setup(browser, { viewport: { width: 1920, height: 1000 } });
  await sleep(800);
  for (const f of ['moderne', 'annees70', 'vert', 'lcd', 'cb', 'oeil', 'vfd', 'militaire', 'cb80', 'cbchrome', 'cbbleu', 'cbled']) {
    await page.selectOption('#meterSel', f);
    await page.evaluate(() => { const t = Date.now(); const id = setInterval(() => { SMeter.set(-61, 'S9+12'); if (Date.now() - t > 1500) clearInterval(id); }, 100); });
    await sleep(1600);
    const el = await page.$('#meter'); await el.screenshot({ path: '/tmp/face-' + f + '.png' });
  }
  console.log('saved', await page.evaluate(() => localStorage.getItem('sdr_meter')), errors);
  await page.reload(); await sleep(300);
  await page.fill('#callIn', 'HB9TEST').catch(() => {}); await page.click('#joinForm button').catch(() => {}); await sleep(1500);
  console.log('after reload', await page.evaluate(() => [document.getElementById('meter').dataset.face, document.getElementById('meterSel').value, document.getElementById('propCard').open, [...document.querySelector('main').children].map(e => e.id || e.className).join(',')]));
  await page.screenshot({ path: '/tmp/page-prop.png', fullPage: true });
  await browser.close();
})();`;
fs.writeFileSync(__dirname + '/faces-run.js', src);
require(__dirname + '/faces-run.js');
