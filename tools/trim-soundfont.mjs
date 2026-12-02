// Cut a SoundFont down to the patches the generator uses, and drop every sample
// nothing else points at. Usage:
//   node tools/trim-soundfont.mjs in.sf2 out.sf2 [--list | basic | full]
// The sets are General MIDI program numbers; the drum kit kept is the standard one.
// "basic" is the small set the app plays on at once (bass, electric piano, guitar);
// "full" is every program the styles in src/editor/generate.js pick, plus the basic ones.
import fs from "node:fs";
import { SoundBankLoader } from "spessasynth_core";

const SETS = { basic: [4, 27, 33], full: [0, 4, 11, 16, 24, 27, 32, 33, 38, 46, 48, 65, 73, 80, 81, 89, 90] };
const [src, out, flag] = process.argv.slice(2);
const bank = SoundBankLoader.fromArrayBuffer(fs.readFileSync(src).buffer);
const drums = (p) => p.isAnyDrums ?? p.isDrum ?? (p.bankMSB === 128 || p.bank === 128);
const msb = (p) => p.bankMSB ?? p.bank ?? 0;
if (flag === "--list") {
  for (const p of bank.presets) console.log(drums(p) ? "drums" : `bank ${msb(p)}`, p.program, p.name);
  process.exit(0);
}
const KEEP = SETS[flag ?? "full"];
if (!KEEP) throw new Error(`unknown set: ${flag}`);
const wanted = (p) => (drums(p) ? p.program === 0 : KEEP.includes(p.program) && msb(p) === 0 && !(p.bankLSB > 0));
const before = bank.presets.length;
for (const p of [...bank.presets]) if (!wanted(p)) bank.deletePreset(p);
bank.removeUnusedElements?.();
const bytes = await bank.writeSF2({ writeDefaultModulators: true });
fs.writeFileSync(out, Buffer.from(bytes));
console.log(`${before} presets -> ${bank.presets.length}; ${(fs.statSync(src).size / 1048576).toFixed(1)} MB -> ${(bytes.byteLength / 1048576).toFixed(1)} MB`);
for (const p of bank.presets) console.log(" ", drums(p) ? "drums" : `bank ${msb(p)}`, p.program, p.name);
