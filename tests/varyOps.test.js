import { describe, it, expect } from "vitest";
import { newProject } from "../src/editor/template.js";
import { FACTORY, FACTORY_BY_ID, FACTORY_PROGRESSIONS } from "../src/factory/patterns.js";
import { rotatePattern, thinPattern, varyPattern, makeFill, generateFill, notesOf, stepCount, lanePatterns, setBars } from "../src/editor/patternOps.js";
import { chordSequence, chordTable, nextChords } from "../src/editor/suggestOps.js";
import { validateSong } from "../src/core/validate.js";

const SEEDS = Array.from({ length: 30 }, (_, i) => i * 104729 + 3);
const rock = FACTORY_BY_ID.pt_rock16.pattern, bass = FACTORY_BY_ID.pt_bass_drive.pattern;
const size = (p) => (p.kind === "drum" ? p.hits.length : notesOf(p).length);
const onBar = (p) => (p.kind === "drum" ? p.hits : notesOf(p)).filter((x) => x.step === 0).length;
const cells = (p) => (p.kind === "drum" ? p.hits.map((h) => `${h.step}|${h.pad}`) : notesOf(p).map((n) => `${n.step}|${n.tone}`));

describe("shifting a pattern", () => {
  it("moves every hit and wraps at the end", () => {
    const out = rotatePattern(rock, 1);
    expect(out.hits.map((h) => h.step)).toEqual(rock.hits.map((h) => (h.step + 1) % 16));
    expect(rotatePattern(out, -1)).toEqual(rock);
    expect(rotatePattern(rock, 16)).toBe(rock);
  });
  it("cuts a held note at the end of the pattern", () => {
    const long = FACTORY_BY_ID.pt_bass_long.pattern, n = stepCount(long);
    const out = notesOf(rotatePattern(long, 1));
    expect(out[0].step).toBe(1);
    expect(out[0].step + out[0].len).toBeLessThanOrEqual(n);
  });
});

describe("thinning and varying", () => {
  it("thinning removes notes but never the ones on the bar line", () => {
    for (const { pattern } of FACTORY) for (const seed of SEEDS.slice(0, 6)) {
      const out = thinPattern(pattern, seed);
      expect(size(out)).toBeLessThanOrEqual(size(pattern));
      expect(size(out)).toBeGreaterThan(0);
      expect(onBar(out)).toBe(onBar(pattern));
      for (const c of cells(out)) expect(cells(pattern)).toContain(c);
    }
    expect(size(thinPattern(rock, 1))).toBeLessThan(size(rock));
    expect(thinPattern(FACTORY_BY_ID.pt_bass_long.pattern, 1)).toBe(FACTORY_BY_ID.pt_bass_long.pattern);
  });
  it("varying keeps the bar line and half bar, and keeps a pitched pattern's rhythm", () => {
    for (const { pattern } of FACTORY) for (const seed of SEEDS.slice(0, 6)) {
      const out = varyPattern(pattern, seed), n = stepCount(pattern);
      const strong = (p) => cells(p).filter((c) => (+c.split("|")[0] * 2) % n === 0).sort();
      expect(strong(out)).toEqual(strong(pattern));
      expect(new Set(cells(out)).size).toBe(cells(out).length);
      if (pattern.kind === "pitched") expect(notesOf(out).map((x) => x.step).sort((a, b) => a - b)).toEqual(notesOf(pattern).map((x) => x.step).sort((a, b) => a - b));
      else for (const h of out.hits) expect(h.step >= 0 && h.step < n && h.pad >= 1 && h.pad <= 10).toBe(true);
    }
    expect(varyPattern(rock, 4)).not.toEqual(rock);
    expect(varyPattern(bass, 4)).not.toEqual(bass);
  });
  it("is repeatable for a seed", () => {
    expect(varyPattern(rock, 9)).toEqual(varyPattern(rock, 9));
    expect(thinPattern(rock, 9)).toEqual(thinPattern(rock, 9));
    expect(makeFill(rock, 9)).toEqual(makeFill(rock, 9));
  });
});

describe("generating a fill", () => {
  it("keeps the groove's first half and ends on two accents", () => {
    for (const { pattern } of FACTORY.filter((f) => f.pattern.kind === "drum" && !f.fill)) for (const seed of SEEDS) {
      const fill = makeFill(pattern, seed), n = stepCount(fill), half = n / 2;
      expect(fill.bars).toBe(1);
      expect(fill.hits.filter((h) => h.step < half)).toEqual(pattern.hits.filter((h) => h.step < half));
      for (const s of [n - 2, n - 1]) expect(fill.hits.filter((h) => h.step === s)).toEqual([{ step: s, pad: 8, lv: "a" }]);
      expect(new Set(fill.hits.map((h) => `${h.step}|${h.pad}`)).size).toBe(fill.hits.length);
      const second = fill.hits.filter((h) => h.step >= half && h.pad !== 1);
      expect(second.every((h) => [2, 8, 9].includes(h.pad))).toBe(true);
    }
  });
  it("gets busier toward the end of the bar", () => {
    let early = 0, late = 0;
    for (const seed of SEEDS) for (const h of makeFill(rock, seed).hits) { if (h.step >= 8 && h.step < 11 && h.pad !== 1) early++; if (h.step >= 11 && h.step < 14) late++; }
    expect(late).toBeGreaterThan(early);
  });
  it("puts the fill on the last bar and rewrites it in place when asked again", () => {
    const song = newProject();
    const once = generateFill(song, "s_1", "l_kit", 1);
    const id = lanePatterns(once.sections.s_1, "l_kit").fill;
    expect(id).toBeTruthy();
    expect(once.sections.s_1.clips.l_kit.at(-1)).toMatchObject({ pattern: id, start: 7 * 1920, len: 1920 });
    const twice = generateFill(once, "s_1", "l_kit", 4);
    expect(lanePatterns(twice.sections.s_1, "l_kit").fill).toBe(id);
    expect(Object.keys(twice.patterns).length).toBe(Object.keys(once.patterns).length);
    expect(twice.patterns[id]).not.toEqual(once.patterns[id]);
    expect(validateSong(twice).ok).toBe(true);
    const short = setBars(song, "s_1", 1);
    expect(generateFill(short, "s_1", "l_kit", 1)).toBe(short);
  });
});

describe("next-chord suggestions", () => {
  const table = chordTable(FACTORY_PROGRESSIONS.map((p) => chordSequence(p.chords)));
  it("reads a progression as chord IDs without rests or repeats", () => {
    expect(chordSequence([{ start: 10, chord: "V" }, { start: 0, chord: "I" }, { start: 20, chord: "V" }, { start: 30, chord: "rest" }, { start: 40, chord: "IV" }])).toEqual(["I", "V", "IV"]);
  });
  it("suggests common openings for an empty section", () => {
    expect(nextChords(table, [])[0]).toBe("I");
  });
  it("follows the progressions it has seen, the last two chords counting most", () => {
    expect(nextChords(table, ["I"])).toContain("V");
    expect(nextChords(table, ["I"])).toContain("IV");
    expect(nextChords(table, ["I", "V"])[0]).toBe("VI");
    expect(nextChords(table, ["II", "V"])[0]).toBe("I");
    expect(nextChords(table, ["I", "bVII"])[0]).toBe("IV");
  });
  it("never suggests the chord just entered, and always has three ideas", () => {
    for (const id of ["I", "II", "III", "IV", "V", "VI", "VII", "bIII", "V/V", "iv"]) {
      const out = nextChords(table, [id]);
      expect(out).toHaveLength(3);
      expect(out).not.toContain(id);
      expect(new Set(out).size).toBe(3);
    }
  });
  it("learns from sequences it is given, treating each as a loop", () => {
    const mine = chordTable([["I", "III", "IV"], ["I", "III", "IV"], ["VI", "I"]]);
    expect(nextChords(mine, ["I"])[0]).toBe("III");
    expect(nextChords(mine, ["IV"])[0]).toBe("I");
    expect(nextChords(chordTable([]), ["I"])).toEqual([]);
  });
});
