// End-to-end verification of the vertical slice in a real browser.
// Starts a Vite dev server, drives the game through the full passenger loop with the
// autopilot (real physics + navigation, no teleporting), then a delivery, save/load,
// time/weather changes and a performance sample. Exits non-zero on any failure.
//
// Usage: node scripts/e2e.mjs [--headed] [--shots=dir]
import { createServer } from 'vite';
import { chromium } from 'playwright';
import fs from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const SHOTS = args.shots || null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const server = await createServer({ server: { port: 5199, strictPort: true }, logLevel: 'error' });
await server.listen();
const URL = 'http://localhost:5199/?q=high';

const browser = await chromium.launch({ headless: !args.headed, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const state = () => page.evaluate(() => window.__game.state());
const sleep = (ms) => page.waitForTimeout(ms);

async function waitFor(pred, timeoutMs, label) {
  const t0 = Date.now();
  let s;
  while (Date.now() - t0 < timeoutMs) {
    s = await state();
    if (pred(s)) return s;
    await sleep(400);
  }
  throw new Error(`timeout waiting for ${label}: ${JSON.stringify({ active: s?.active, offers: s?.offers?.length, speed: s?.speed, x: s?.x, z: s?.z })}`);
}

/** Accept a job of `kind`, autopilot it to completion. Returns the paid delta. */
async function runJob(kind, timeoutMs) {
  const s0 = await waitFor((s) => s.offers.some((o) => o.kind === kind && !o.offMap), 90000, `a ${kind} offer`);
  const idx = s0.offers.findIndex((o) => o.kind === kind && !o.offMap);
  const offer = s0.offers[idx];
  const wallet0 = s0.wallet;
  await page.evaluate((i) => window.__game.accept(i), idx);
  const s1 = await state();
  const job = s1.active.find((j) => j.id === offer.id);
  check(`${kind}: offer accepted`, !!job, `${offer.pickup} → ${offer.dropoff}, ₦${offer.pay}`);
  if (!job) return 0;
  await page.evaluate(() => window.__game.autopilot(true));
  const seen = new Set();
  const t0 = Date.now();
  let last = s1, stuckSince = Date.now(), lastPos = [s1.x, s1.z];
  while (Date.now() - t0 < timeoutMs) {
    last = await state();
    const j = last.active.find((a) => a.id === offer.id);
    if (j) seen.add(j.state);
    if (!j) break;
    if (Math.hypot(last.x - lastPos[0], last.z - lastPos[1]) > 3) { stuckSince = Date.now(); lastPos = [last.x, last.z]; }
    if (Date.now() - stuckSince > 25000) {
      console.log(`   autopilot looks stuck at (${last.x.toFixed(1)}, ${last.z.toFixed(1)}) speed ${last.speed.toFixed(2)} — resetting to road`);
      await shot(`stuck-${kind}-${Math.round(last.x)}_${Math.round(last.z)}`);
      await page.keyboard.press('KeyR');
      stuckSince = Date.now();
    }
    if (seen.size === 2 && (j.state === 'PASSENGER_BOARDING' || j.state === 'ORDER_PICKUP')) await shot(`${kind}-pickup`);
    await sleep(350);
  }
  await page.evaluate(() => window.__game.autopilot(false));
  const done = !last.active.some((a) => a.id === offer.id);
  const record = last.completed.find((c) => c.id === offer.id);
  if (record) for (const st of record.history) seen.add(st);
  const paid = last.wallet - wallet0;
  check(`${kind}: job finished`, done, `states seen: ${[...seen].join(' → ')}`);
  const expectStates = kind === 'ride' ? ['DRIVING_TO_PICKUP', 'PASSENGER_BOARDING', 'IN_TRANSIT', 'PASSENGER_EXITING'] : ['DRIVING_TO_RESTAURANT', 'ORDER_PICKUP', 'DRIVING_TO_CUSTOMER', 'DELIVERY_HANDOFF'];
  check(`${kind}: went through the full lifecycle`, expectStates.every((st) => seen.has(st)), expectStates.filter((st) => !seen.has(st)).join(',') || 'all stages');
  const statKey = kind === 'ride' ? 'rides' : 'deliveries';
  check(`${kind}: player got paid`, paid > 0 && last.stats[statKey] >= 1, `wallet +₦${paid} (${statKey}=${last.stats[statKey]})`);
  await shot(`${kind}-done`);
  return paid;
}

try {
  await page.goto(URL);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  check('game boots to title', (await state()).mode === 'menu');
  await shot('title');

  // Start: choose vehicle through the real UI
  await page.click('text=New shift');
  await page.click('.vehicle-card[data-id="car"]');
  await sleep(1500);
  let s = await state();
  check('enter Ikorodu in chosen vehicle', s.mode === 'play' && s.vehicle === 'car', `at (${s.x.toFixed(0)}, ${s.z.toFixed(0)})`);

  // Manual driving with the keyboard
  const x0 = s.x, z0 = s.z;
  await page.keyboard.down('KeyW');
  await sleep(2500);
  s = await state();
  await page.keyboard.up('KeyW');
  check('keyboard throttle drives the vehicle', s.speed > 4 && Math.hypot(s.x - x0, s.z - z0) > 5, `speed ${(s.speed * 3.6).toFixed(0)} km/h`);
  await page.keyboard.down('KeyS');
  let minSpeed = Infinity;
  for (let k = 0; k < 12; k++) { await sleep(200); minSpeed = Math.min(minSpeed, Math.abs((await state()).speed)); }
  await page.keyboard.up('KeyS');
  check('brake stops the vehicle', minSpeed < 0.7, `min speed while braking ${(minSpeed * 3.6).toFixed(1)} km/h`);
  await shot('driving');

  await page.evaluate(() => window.__game.setTimeScale(4));
  const firstOffer = await waitFor((st) => st.offers.length > 0, 30000, 'first offer');
  check('an offer appears within 30 s', firstOffer.offers.length > 0, firstOffer.offers[0].pickup);
  await shot('offers');

  // P0 loop: passenger
  await runJob('ride', 240000);
  // continue: another job (food delivery) right after
  await runJob('delivery', 300000);

  // Heading to Ketu mode shows detours
  await page.evaluate(() => window.__game.toggleGoal());
  const withGoal = await waitFor((st) => st.offers.some((o) => typeof o.detour === 'number'), 60000, 'offer with detour');
  check('heading-to-Ketu offers show a detour', true, `detour ${Math.round(withGoal.offers.find((o) => typeof o.detour === 'number').detour)} m`);
  await shot('ketu-heading');

  // Day/night + weather
  await page.evaluate(() => { window.__game.setHour(21); window.__game.setWeather('rain'); });
  await sleep(1500);
  s = await state();
  check('night + rain run without errors', s.weather === 'rain' && s.hour >= 21 && s.errors.length === 0);
  await shot('night-rain');
  await page.evaluate(() => { window.__game.setHour(13); window.__game.setWeather('sunny'); window.__game.setTimeScale(1); });

  // Performance sample (normal speed, manual driving)
  await page.keyboard.down('KeyW');
  await sleep(6000);
  await page.keyboard.up('KeyW');
  const perf = await page.evaluate(() => window.__game.perf());
  check('performance: fps ≥ 50 (desktop, headless GPU)', perf.fps >= 50, `${perf.fps.toFixed(0)} fps, sim ${perf.simMs.toFixed(2)} ms, ${perf.drawCalls} calls, ${(perf.triangles / 1000).toFixed(0)}k tris, ${perf.agents} cars, ${perf.peds} peds, heap ${perf.heapMB} MB`);
  check('performance: draw calls ≤ 250', perf.drawCalls <= 250, String(perf.drawCalls));
  check('performance: sim ≤ 4 ms/frame', perf.simMs <= 4, perf.simMs.toFixed(2));

  // Drive out to the Ketu gateway: prompt, summary, new shift
  await page.evaluate(() => window.__game.teleport(-800, -352, -1.2));
  await sleep(800);
  const promptText = await page.textContent('.hud-prompt');
  check('Ketu exit prompt appears at the Ikorodu Road gateway', /Ketu/.test(promptText ?? ''), (promptText ?? '').slice(0, 60));
  await page.keyboard.press('Enter');
  await sleep(500);
  check('leaving to Ketu ends the shift with a summary', (await state()).mode === 'summary');
  await shot('ketu-summary');
  await page.click('[data-a="done"]');
  await sleep(800);
  check('a new shift starts back at the Garage', (await state()).mode === 'play');

  // Save / load
  const before = await state();
  await page.evaluate(() => window.__game.save());
  await page.reload();
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await sleep(500);
  const hasContinue = await page.isVisible('[data-a="continue"]');
  check('reload offers Continue', hasContinue);
  if (hasContinue) {
    await page.click('[data-a="continue"]');
    await sleep(1000);
    const after = await state();
    check('save restores wallet, stats and vehicle', after.wallet === before.wallet && after.stats.rides === before.stats.rides && after.vehicle === before.vehicle, `wallet ₦${after.wallet}, rides ${after.stats.rides}`);
  }

  const finalErrors = (await state()).errors;
  check('no runtime errors', errors.length === 0 && finalErrors.length === 0, [...errors, ...finalErrors].slice(0, 3).join(' | '));
} catch (e) {
  check('e2e run', false, e.message);
  await shot('failure');
} finally {
  await browser.close();
  await server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
