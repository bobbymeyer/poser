import { describe, it, expect } from "vitest";
import { onsetSteps, combinePattern, chanceRhythm, notesOf, stepCount, CHANCE_RATES } from "../src/editor/patternOps.js";

const drum = (hits, extra = {}) => ({ kind: "drum", meter: "4/4", bars: 1, grid: "1/16", loop: "bar", hits, ...extra });
const pitched = (steps, extra = {}) => ({ kind: "pitched", meter: "4/4", bars: 1, grid: "1/8", loop: "bar", steps, ...extra });
const kick = [0, 6, 8].map((step) => ({ step, pad: 1, lv: "n" }));
const hats = Array.from({ length: 8 }, (_, i) => ({ step: i * 2, pad: 3, lv: "n" }));
const kit = drum([...kick, ...hats, { step: 4, pad: 2, lv: "a" }]);
const bass = pitched([0, 1, 2, 3, 4, 5, 6, 7].map((step) => ({ step, tones: [1], len: 1, vel: 90 })));
const SEEDS = Array.from({ length: 40 }, (_, i) => i * 7919 + 1);
const stepsOf = (p, pad) => (p.kind === "drum" ? p.hits.filter((h) => h.pad === pad).map((h) => h.step) : [...new Set(notesOf(p).map((n) => n.step))]).sort((a, b) => a - b);

describe("finding where a source plays", () => {
  it("maps onsets onto the target's grid and loops a short source", () => {
    expect([...onsetSteps(bass, kit, 1)].sort((a, b) => a - b)).toEqual([0, 3, 4]);
    expect([...onsetSteps(kit, bass)].sort((a, b) => a - b)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    const two = pitched(bass.steps, { bars: 2 });
    expect([...onsetSteps(two, kit, 1)].sort((a, b) => a - b)).toEqual([0, 3, 4, 8, 11, 12]);
    expect(onsetSteps(bass, kit, 9).size).toBe(0);
  });
});

describe("combining rhythms", () => {
  it("removes and keeps bass notes by where the kick plays", () => {
    const k = onsetSteps(bass, kit, 1);
    expect(stepsOf(combinePattern(bass, k, "minus"))).toEqual([1, 2, 5, 6, 7]);
    expect(stepsOf(combinePattern(bass, k, "and"))).toEqual([0, 3, 4]);
    expect(combinePattern(bass, new Set(), "minus")).toBe(bass);
  });

  it("adds notes where the source plays or in its gaps, with the tones last played", () => {
    const thin = pitched([{ step: 0, tones: [1, 3], len: 1, vel: 70 }, { step: 4, tones: [2], len: 2, vel: 99, oct: 1 }]);
    const k = onsetSteps(thin, kit, 1);
    const or = combinePattern(thin, k, "or");
    expect(stepsOf(or)).toEqual([0, 3, 4]);
    expect(notesOf(or).filter((n) => n.step === 3)).toEqual([{ step: 3, tone: 1, len: 1, vel: 70, oct: 0 }, { step: 3, tone: 3, len: 1, vel: 70, oct: 0 }]);
    const gaps = combinePattern(thin, k, "gaps");
    expect(stepsOf(gaps)).toEqual([0, 1, 2, 4, 6, 7]); // step 5 is under the held note
    expect(notesOf(gaps).find((n) => n.step === 6)).toMatchObject({ tone: 2, vel: 99, oct: 1, len: 1 });
    const empty = combinePattern(pitched([]), k, "or");
    expect(notesOf(empty).every((n) => n.tone === 1)).toBe(true);
    expect(stepsOf(empty)).toEqual([0, 3, 4]);
  });

  it("changes one pad of a kit and leaves the others", () => {
    const k = onsetSteps(kit, kit, 1);
    const out = combinePattern(kit, k, "minus", 3);
    expect(stepsOf(out, 3)).toEqual([2, 4, 10, 12, 14]);
    expect(stepsOf(out, 1)).toEqual([0, 6, 8]);
    expect(stepsOf(out, 2)).toEqual([4]);
    expect(stepsOf(combinePattern(kit, k, "and", 3), 3)).toEqual([0, 6, 8]);
    expect(stepsOf(combinePattern(kit, k, "or", 5), 5)).toEqual([0, 6, 8]);
    expect(stepsOf(combinePattern(kit, onsetSteps(kit, kit, 3), "gaps", 2), 2)).toEqual([1, 3, 4, 5, 7, 9, 11, 13, 15]);
    expect(combinePattern(kit, k, "and", 1)).toBe(kit);
  });
});

describe("chance rhythm", () => {
  it("is repeatable, stays in the pattern and always has a note", () => {
    for (const seed of SEEDS) for (const density of Object.keys(CHANCE_RATES)) {
      const out = chanceRhythm(kit, seed, density, 3), at = stepsOf(out, 3);
      expect(out).toEqual(chanceRhythm(kit, seed, density, 3));
      expect(at.length).toBeGreaterThan(0);
      expect(at.every((s) => s >= 0 && s < stepCount(kit))).toBe(true);
      expect(new Set(at).size).toBe(at.length);
      expect(stepsOf(out, 1)).toEqual([0, 6, 8]);
    }
  });

  it("writes more notes when busier, about as many as the rate says", () => {
    const long = drum([], { bars: 4 });
    const total = (density) => SEEDS.reduce((sum, seed) => sum + chanceRhythm(long, seed, density, 1).hits.length, 0) / SEEDS.length;
    expect(total("sparse")).toBeLessThan(total("medium"));
    expect(total("medium")).toBeLessThan(total("busy"));
    expect(Math.abs(total("sparse") - 16 * CHANCE_RATES.sparse)).toBeLessThan(2);
  });

  it("gives bursts and rests: more short gaps and more long gaps than an even spread", () => {
    const long = drum([], { bars: 8 });
    let short = 0, longGaps = 0, all = 0;
    for (const seed of SEEDS) {
      const at = stepsOf(chanceRhythm(long, seed, "medium", 1), 1);
      at.slice(1).forEach((s, i) => { const gap = s - at[i]; all++; if (gap === 1) short++; if (gap >= 6) longGaps++; });
    }
    // An even spread at this rate would put every gap at 3 or 4 steps.
    expect(short / all).toBeGreaterThan(0.2);
    expect(longGaps / all).toBeGreaterThan(0.1);
  });

  it("keeps what a pitched pattern plays, in order", () => {
    const riff = pitched([{ step: 0, tones: [1], len: 2, vel: 90 }, { step: 2, tones: [3], len: 1, vel: 80 }, { step: 5, tones: [2, 4], len: 1, vel: 70, oct: 1 }]);
    for (const seed of SEEDS) {
      const out = chanceRhythm(riff, seed, "busy"), at = stepsOf(out);
      at.forEach((s, i) => {
        const here = notesOf(out).filter((n) => n.step === s);
        expect(here.map((n) => n.tone)).toEqual([[1], [3], [2, 4]][i % 3]);
        expect(here.every((n) => n.len === 1)).toBe(true);
      });
    }
    expect(notesOf(chanceRhythm(pitched([]), 3)).every((n) => n.tone === 1)).toBe(true);
  });
});
