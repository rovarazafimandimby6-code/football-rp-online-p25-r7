import { cpSync, mkdirSync, rmSync } from "node:fs";

const root = process.cwd();
const webDir = new URL("../www/", import.meta.url);
rmSync(webDir, { recursive: true, force: true });
mkdirSync(webDir, { recursive: true });

for (const entry of ["index.html", "style.css", "manifest.webmanifest", "service-worker.js", "src", "assets"]) {
  cpSync(new URL(`../${entry}`, import.meta.url), new URL(`../www/${entry}`, import.meta.url), { recursive: true });
}

const threeSource = new URL("../node_modules/three/", import.meta.url);
const threeTarget = new URL("../www/vendor/three/", import.meta.url);
mkdirSync(threeTarget, { recursive: true });
for (const entry of ["build", "examples/jsm"]) {
  cpSync(new URL(entry + "/", threeSource), new URL(entry + "/", threeTarget), { recursive: true });
}

console.log("P27 Android web bundle prepared with local Three.js modules for offline launch.");
