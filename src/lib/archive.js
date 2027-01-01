// Opens the archives subtitles are packed in, ZIP and RAR, and lists what is inside.
import { isZip, listZip, readZipEntry } from './zip.js';
import unrarFactory from '../vendor/unrar/unrar.js';
import { ExtractorData } from '../vendor/unrar/ExtractorData.js';

const MAX_FILE = 10 * 1024 * 1024;
const WASM = new URL('../vendor/unrar/unrar.wasm', import.meta.url);
const isRar = (b) => b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72 && b[3] === 0x21;

let engine; // started only when the first RAR file turns up
const start = () => (engine ||= fetch(WASM).then((r) => r.arrayBuffer()).then((wasmBinary) => unrarFactory({ wasmBinary })));

/** null for anything that is not an archive. */
export async function openArchive(bytes) {
  if (isZip(bytes)) return { entries: listZip(bytes), read: (entry) => readZipEntry(bytes, entry) };
  return isRar(bytes) ? openRar(bytes) : null;
}

/** The library hides each byte of a non-English name in a private character. Put the name together again. */
function realName(name) {
  if (!/[\uE080-\uE0FF]/.test(name)) return name;
  return name.replace(/\uFFFE/g, '').replace(/[\uE080-\uE0FF]+/g, (run) =>
    new TextDecoder().decode(Uint8Array.from(run, (c) => c.charCodeAt(0) - 0xe000)));
}

async function openRar(bytes) {
  const unrar = await start();
  // The library calls back into whichever extractor is set here, so set it before every use.
  const run = (use) => {
    unrar.extractor = new ExtractorData(unrar, bytes, '');
    try { return use(unrar.extractor); } catch (e) {
      if (/PASSWORD/.test(e.reason || '')) throw new Error('That archive needs a password, so SuperSubs cannot open it.');
      throw new Error('The subtitle archive is damaged, or is one part of several.');
    }
  };
  const entries = run((x) => [...x.getFileList().fileHeaders]).filter((f) => !f.flags.directory)
    .map((f) => ({ name: realName(f.name).replace(/\\/g, '/'), key: f.name, size: f.unpSize }));
  return {
    entries,
    read: async (entry) => {
      if (entry.size > MAX_FILE) throw new Error('The subtitle file is too large.');
      const file = run((x) => [...x.extract({ files: [entry.key] }).files])[0];
      if (!file?.extraction) throw new Error('The subtitle archive is damaged.');
      return file.extraction;
    }
  };
}
