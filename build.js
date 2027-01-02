// Makes the version for another browser in dist/<browser>: firefox, edge or opera. All browsers run
// the same files in src. The manifest differs, and it is made here from manifest.json, which stays
// the one for Chrome.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/** Firefox 153 is the first where extensions can style subtitles the way appearance.js does. */
const OLDEST = '153.0';

export function forFirefox(chrome) {
  const { $schema, minimum_chrome_version, background, ...rest } = chrome;
  return {
    ...rest,
    // Mozilla does not allow add-ons to loosen a server's security headers, which the volume boost
    // does in Chrome for videos from another server. Everything else works without it.
    permissions: rest.permissions.filter((p) => !p.startsWith('declarativeNetRequest')),
    background: { scripts: [background.service_worker], type: background.type },
    incognito: 'not_allowed', // Mozilla: nothing from private windows may be stored, and SuperSubs remembers picks
    browser_specific_settings: {
      gecko: {
        id: 'supersubs@unholyhub.github.io', // never change it: Firefox would take it for another add-on
        strict_min_version: OLDEST,
        // Firefox shows these when installing. The title of what is playing goes to the subtitle sources,
        // with the user's own key for each, and a name and password for OpenSubtitles if they were entered.
        data_collection_permissions: { required: ['websiteContent', 'authenticationInfo'] }
      }
    }
  };
}

/** The stores of Edge and Opera ask for one narrow purpose, so the pop-up blocker stays out of these versions. */
const BLOCKER = ['src/popups.js', 'src/player-click.js'];
export function withoutBlocker(chrome) {
  const { $schema, ...rest } = chrome;
  return { ...rest, content_scripts: rest.content_scripts.filter((s) => !s.js.some((file) => BLOCKER.includes(file))) };
}

const VERSIONS = { firefox: [forFirefox, []], edge: [withoutBlocker, BLOCKER], opera: [withoutBlocker, BLOCKER] };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const browser = process.argv[2] || 'firefox';
  if (!Object.hasOwn(VERSIONS, browser)) throw new Error(`Choose one of: ${Object.keys(VERSIONS).join(', ')}`);
  const [change, leaveOut] = VERSIONS[browser];
  const root = new URL('./', import.meta.url);
  const out = new URL(`dist/${browser}/`, root);
  const manifest = change(JSON.parse(await readFile(new URL('manifest.json', root), 'utf8')));
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const folder of ['icons', 'src']) await cp(new URL(folder, root), new URL(folder, out), { recursive: true });
  for (const file of leaveOut) await rm(new URL(file, out));
  await writeFile(new URL('manifest.json', out), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`SuperSubs ${manifest.version} for ${browser} is in dist/${browser}`);
}
