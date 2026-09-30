import './ui/styles.css';
import { Game } from './game';
import type { WorldData } from './world/types';

async function boot() {
  const app = document.getElementById('app')!;
  const loading = document.createElement('div');
  loading.className = 'boot';
  loading.innerHTML = '<span class="danfo-stripe"></span><div>Loading Ikorodu…</div>';
  app.append(loading);
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}world/ikorodu.json`);
    if (!res.ok) throw new Error(`World data failed to load (${res.status})`);
    const world = (await res.json()) as WorldData;
    // let the loading text paint before the heavy world build
    await new Promise((r) => setTimeout(r, 30));
    const game = new Game(world, app);
    (window as unknown as { __game: unknown }).__game = game.debugApi();
    loading.remove();
    game.showTitle();
  } catch (err) {
    console.error(err);
    loading.innerHTML = `<div class="boot-error"><b>Could not start the game.</b><div>${err instanceof Error ? err.message : String(err)}</div><div>Check your connection and reload. If this keeps happening, your browser may not support WebGL.</div></div>`;
  }
}

boot();
