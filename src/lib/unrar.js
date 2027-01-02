// Opens RAR files with the official UnRAR library, compiled to WebAssembly. See src/vendor/unrar.
// The library's own file is an unchanged copy. Written after the Extractor classes of node-unrar-js.
import unrarFactory from '../vendor/unrar/unrar.js';

/*
 * While it starts, the library makes small connecting functions by building code from text, with
 * new Function(...). Extensions may not do that, and it is not needed: there are only two kinds.
 * This stands in for Function until the library has started, and returns ordinary functions that
 * do the same. No text is ever run as code.
 */
function Connector(...args) {
  const text = args.pop();
  // Kind 1: gives a function a name. It is called with the function.
  if (args.length === 1 && args[0] === 'body' && text.includes('body.apply(this, arguments)')) {
    return (body) => function named() { return body.apply(this, arguments); };
  }
  // Kind 2: turns arguments into what the WebAssembly code takes, calls it, and turns the answer back.
  if (args[1] !== 'invoker') throw new Error('The RAR library asked for something unknown.');
  return (...values) => {
    const given = Object.fromEntries(args.map((name, i) => [name, values[i]]));
    const count = args.filter((name) => /^argType\d+$/.test(name)).length;
    const keeps = text.includes('var destructors = []');
    const hasThis = text.includes('var thisWired');
    const answers = text.includes('var ret = ');
    return function connected(...input) {
      if (input.length !== count) given.throwBindingError(`function called with ${input.length} arguments, expected ${count}`);
      const destructors = keeps ? [] : null;
      const wired = input.map((value, i) => given[`argType${i}`].toWireType(destructors, value));
      const self = hasThis ? given.classParam.toWireType(destructors, this) : null;
      const answer = given.invoker(given.fn, ...(hasThis ? [self] : []), ...wired);
      if (keeps) given.runDestructors(destructors);
      else {
        given.thisWired_dtor?.(self);
        wired.forEach((value, i) => given[`arg${i}Wired_dtor`]?.(value));
      }
      return answers ? given.retType.fromWireType(answer) : undefined;
    };
  };
}
Connector.prototype = Function.prototype; // so that "instanceof Function" still holds for every function

export async function startUnrar(wasmBinary) {
  const real = globalThis.Function;
  globalThis.Function = Connector;
  try { return await unrarFactory({ wasmBinary }); } finally { globalThis.Function = real; }
}

const PASSWORD = [22, 24]; // the library's error numbers for a missing and a wrong password
const END = 10;
const NAME = 'archive.rar';

/** One archive, and what is unpacked from it. The library calls open, read, seek and so on by itself. */
class Files {
  constructor(unrar, bytes) {
    this.unrar = unrar;
    this.files = new Map([[1, { bytes, at: 0 }]]); // number -> content and place
    this.unpacked = null;
  }
  /** Any other name is the next part of an archive in several parts, which is not here. */
  open(name) { return name === NAME ? 1 : 0; }
  create() {
    const number = this.files.size + 1;
    this.unpacked = { parts: [], at: 0 };
    this.files.set(number, this.unpacked);
    return number;
  }
  close(number) { const f = this.files.get(number); if (f) f.at = 0; }
  read(number, to, size) {
    const f = this.files.get(number);
    if (!f?.bytes || f.at + size > f.bytes.length) return -1;
    this.unrar.HEAPU8.set(f.bytes.subarray(f.at, f.at + size), to);
    f.at += size;
    return size;
  }
  write(number, from, size) {
    const f = this.files.get(number);
    if (!f?.parts) return false;
    f.parts.push(this.unrar.HEAPU8.slice(from, from + size));
    f.at += size;
    return true;
  }
  tell(number) { return this.files.get(number)?.at ?? -1; }
  seek(number, by, from) {
    const f = this.files.get(number);
    if (!f) return false;
    const length = f.bytes ? f.bytes.length : f.parts.reduce((sum, p) => sum + p.length, 0);
    const at = from === 'SET' ? by : from === 'CUR' ? f.at + by : length - by;
    if (at < 0 || at > length) return false;
    f.at = at;
    return true;
  }
}

/** Goes through the archive once. wants(file) says whether to unpack it; the first one unpacked is returned. */
export function readRar(unrar, bytes, wants = null) {
  const store = unrar.extractor = new Files(unrar, bytes);
  const archive = new unrar.RarArchive();
  const check = ({ errCode }) => { if (errCode) throw Object.assign(new Error('RAR error'), { password: PASSWORD.includes(errCode) }); };
  const list = [];
  try {
    check(archive.open(NAME, '', !wants).state);
    for (;;) {
      const header = archive.getFileHeader();
      if (header.state.errCode === END) return wants ? null : list;
      check(header.state);
      const file = { name: header.name, size: header.unpSize, folder: (header.flags & 0x20) !== 0 };
      const take = Boolean(wants?.(file));
      check(archive.readFile(!take));
      if (take) {
        const out = new Uint8Array(store.unpacked.parts.reduce((sum, p) => sum + p.length, 0));
        let at = 0;
        for (const part of store.unpacked.parts) { out.set(part, at); at += part.length; }
        return out;
      }
      list.push(file);
    }
  } finally { archive.delete(); }
}
