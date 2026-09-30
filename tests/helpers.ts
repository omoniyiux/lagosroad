import fs from 'node:fs';
import type { WorldData } from '../src/world/types';

let cached: WorldData | null = null;
export function loadWorld(): WorldData {
  cached ??= JSON.parse(fs.readFileSync(new URL('../public/world/ikorodu.json', import.meta.url), 'utf8')) as WorldData;
  return cached;
}
