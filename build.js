// Makes the Firefox version in dist/firefox. Both browsers run the same files in src. Only the
// manifest differs, and it is made here from manifest.json, which stays the one for Chrome.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/** Firefox 153 is the first where extensions can style subtitles the way appearance.js does. */
const OLDEST = '153.0';

export function forFirefox(chrome) {
  const { $schema, minimum_chrome_version, background, host_permissions, optional_host_permissions, ...rest } = chrome;
  return {
    ...rest,
    // Firefox already asks for all sites when installing, because of the player button. Its menu inside a
    // player has no way to ask for more later, so the sites of the videos themselves go in the same question.
    host_permissions: [...host_permissions, ...optional_host_permissions],
    background: { scripts: [background.service_worker], type: background.type },
    browser_specific_settings: {
      gecko: {
        id: 'supersubs@unholyhub.github.io', // never change it: Firefox would take it for another add-on
        strict_min_version: OLDEST,
        // Firefox shows this when installing. The title of what is playing goes to the subtitle sources.
        data_collection_permissions: { required: ['websiteContent'] }
      }
    }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('./', import.meta.url);
  const out = new URL('dist/firefox/', root);
  const manifest = forFirefox(JSON.parse(await readFile(new URL('manifest.json', root), 'utf8')));
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const folder of ['icons', 'src']) await cp(new URL(folder, root), new URL(folder, out), { recursive: true });
  await writeFile(new URL('manifest.json', out), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`SuperSubs ${manifest.version} for Firefox is in dist/firefox`);
}
