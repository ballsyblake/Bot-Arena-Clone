// Generates the Android app project (a Trusted Web Activity) from android/twa-manifest.json, using
// Google's Bubblewrap library. Icons and the web manifest are read from a local server, so this works
// before the site is live. See android/README.md for the full build.
// Usage: node tools/android-gen.js <abs path to twa-manifest.json> <out dir> <icons base URL>
const path = require('path');
const { TwaManifest, TwaGenerator, ConsoleLog } = require(process.env.BUBBLEWRAP || '@bubblewrap/core');
(async () => {
  const [src, out, iconBase] = process.argv.slice(2);
  const json = require(src);
  const liveManifest = json.webManifestUrl;
  json.iconUrl = iconBase + 'icon-512.png';
  json.maskableIconUrl = iconBase + 'icon-512.png';
  json.webManifestUrl = iconBase.replace('icons/', 'manifest.webmanifest');
  const m = new TwaManifest(json);
  const err = m.validate(); if (err) throw new Error(err);
  await new TwaGenerator().createTwaProject(out, m, new ConsoleLog('gen'));
  // the generator copies the local manifest URL into the app; point it back at the live site
  const fs = require('fs'), g = path.join(out, 'app', 'build.gradle');
  fs.writeFileSync(g, fs.readFileSync(g, 'utf8').replace(json.webManifestUrl, liveManifest));
  console.log('generated');
})().catch((e) => { console.error(e); process.exit(1); });
