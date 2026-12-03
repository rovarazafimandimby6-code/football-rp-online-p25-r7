import { cpSync, mkdirSync } from 'node:fs';

const root = process.cwd();
const source = new URL('../node_modules/three/', import.meta.url);
const target = new URL('../vendor/three/', import.meta.url);
mkdirSync(target, { recursive: true });

for (const entry of ['build', 'examples/jsm']) {
  cpSync(new URL(entry + '/', source), new URL(entry + '/', target), { recursive: true });
}

console.log('Three.js copied to vendor/three for offline browser and Android use.');
