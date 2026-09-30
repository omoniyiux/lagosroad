// Captures showcase screenshots (desktop + mobile) and reports mobile-quality performance.
// Usage: node scripts/shots.mjs <outDir>
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const OUT = process.argv[2] ?? 'shots';
fs.mkdirSync(OUT, { recursive: true });
const server = await createServer({ server: { port: 5198, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const errors = [];

async function session(ctxOpts, url, fn) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(url);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await page.evaluate(() => localStorage.clear());
  await fn(page);
  await ctx.close();
}
const g = (page, fn, arg) => page.evaluate(fn, arg);

await session({ viewport: { width: 1440, height: 860 } }, 'http://localhost:5198/?q=high', async (page) => {
  await g(page, () => window.__game.newShift('danfo'));
  const views = [
    ['garage-morning', 8.2, -20, 70, Math.PI],
    ['ayangburen-midday', 12.5, -150, 470, Math.PI * 0.9],
    ['ikorodu-road-evening', 18.1, -420, -250, -1.1],
    ['ita-elewa-afternoon', 15.5, 200, 880, 0.5],
  ];
  for (const [name, hour, x, z, h] of views) {
    await g(page, ([hr, xx, zz, hh]) => { window.__game.setHour(hr); window.__game.setWeather('sunny'); window.__game.teleport(xx, zz, hh); }, [hour, x, z, h]);
    await page.keyboard.down('KeyW'); await page.waitForTimeout(1800); await page.keyboard.up('KeyW');
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/${name}.png` });
  }
});

await session({ ...devices['iPhone 13'], hasTouch: true, isMobile: true }, 'http://localhost:5198/', async (page) => {
  await page.tap('text=New shift');
  await page.tap('.vehicle-card[data-id="okada"]');
  await page.waitForTimeout(2500);
  // hold GAS (and steer right) with pointer events, as a finger would
  const gas = page.locator('.touch .gas');
  const right = page.locator('.touch [data-k="right"]');
  await gas.dispatchEvent('pointerdown', { pointerType: 'touch' });
  await page.waitForTimeout(2500);
  const s1 = await g(page, () => window.__game.state());
  await right.dispatchEvent('pointerdown', { pointerType: 'touch' });
  await page.waitForTimeout(800);
  await right.dispatchEvent('pointerup', { pointerType: 'touch' });
  await gas.dispatchEvent('pointerup', { pointerType: 'touch' });
  console.log(`touch drive: speed after holding GAS ${(s1.speed * 3.6).toFixed(0)} km/h ${s1.speed > 3 ? 'PASS' : 'FAIL'}`);
  await page.waitForTimeout(5000);
  const perf = await g(page, () => window.__game.perf());
  const st = await g(page, () => window.__game.state());
  console.log('mobile(low) perf', JSON.stringify(perf), 'offers', st.offers.length);
  await page.screenshot({ path: `${OUT}/mobile.png` });
});

await session({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent }, 'http://localhost:5198/', async (page) => {
  await page.tap('text=New shift');
  await page.tap('.vehicle-card[data-id="danfo"]');
  await page.waitForTimeout(6000);
  await page.screenshot({ path: `${OUT}/mobile-landscape.png` });
});

console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'no runtime errors');
await browser.close();
await server.close();
