import { describe, it, expect } from "vitest";
import { newProject } from "../src/editor/template.js";
import { addSection } from "../src/editor/arrangeOps.js";
import { enter } from "../src/editor/chordOps.js";
import { setLeadScale } from "../src/editor/laneOps.js";
import { leadKey } from "../src/editor/liveOps.js";
import { suggestMelody, developMotif, bend } from "../src/editor/composeOps.js";
import { DEFAULT_POOLS, POOL_LABELS, setPool, togglePoolDegree, setSectionPool, usableExprs, planPools, clearPools } from "../src/editor/poolOps.js";
import { poolDegrees, playDegrees, keyed } from "../src/core/theory.js";
import { POOL_EXPRS } from "../src/core/rails.js";
import { validateSong } from "../src/core/validate.js";
import { chanceRhythm, stepCount } from "../src/editor/patternOps.js";
import { chainTexture, contrastTexture, scatterActivity, buildDensities, CONTRAST } from "../src/editor/textureOps.js";
import { laneLevel } from "../src/core/resolve.js";

const BAR = 1920, SEEDS = Array.from({ length: 30 }, (_, i) => i * 7919 + 1);
const base = () => {
  const song = { ...newProject(), rails_version: 1 };
  let s = { chords: [], caret: 0 };
  for (const id of ["I", "V", "VI", "IV"]) s = enter(s.chords, 8 * BAR, s.caret, id, 2 * BAR);
  song.sections.s_1.chords = s.chords;
  return song;
};
const withPools = (pools = { A: [1, 2, 3, 5], B: [3, 5, 6, 7], C: [1, 5, 7] }) => ({ ...base(), pools });
const of = (song, pool) => poolDegrees(song, { pool });

describe("combining pools", () => {
  it("works every combination out against the scale", () => {
    const song = withPools();
    expect(of(song, "A")).toEqual([1, 2, 3, 5]);
    expect(of(song, "A&B")).toEqual([3, 5]);
    expect(of(song, "A|B")).toEqual([1, 2, 3, 5, 6, 7]);
    expect(of(song, "A-B")).toEqual([1, 2]);
    expect(of(song, "B-A")).toEqual([6, 7]);
    expect(of(song, "A^B")).toEqual([1, 2, 6, 7]);
    expect(of(song, "!A")).toEqual([4, 6, 7]);
    expect(of(song, "!B")).toEqual([1, 2, 4]);
    expect(of(song, "F")).toEqual([2, 5, 6]); // 2 and 6 are in one pool, 5 is in all three
    expect(of(song, undefined)).toBe(null);
    expect(poolDegrees(base(), { pool: "A" })).toBe(null);
    expect(of({ pools: { A: [1], B: [2] } }, "A&B")).toEqual([]);
    expect(Object.keys(POOL_LABELS)).toEqual(POOL_EXPRS);
  });

  it("narrows a lead lane's scale, and gives way when nothing is left", () => {
    const song = withPools(), lane = song.lanes.find((l) => l.role === "lead"), penta = { ...lane, lead_scale: "pentatonic" };
    const sec = (pool) => ({ ...song.sections.s_1, pool });
    expect(playDegrees(song, sec(undefined), lane)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(playDegrees(song, sec("A-B"), lane)).toEqual([1, 2]);
    expect(playDegrees(song, sec("A"), penta)).toEqual([1, 2, 3, 5]);
    expect(playDegrees(song, sec("B-A"), penta)).toEqual([6]);
    expect(playDegrees({ ...song, pools: { A: [4, 7], B: [1] } }, sec("A"), penta)).toEqual([4, 7]); // nothing shared: the pool wins
    expect(playDegrees({ ...song, pools: { A: [1], B: [2] } }, sec("A&B"), lane)).toEqual([1, 2, 3, 4, 5, 6, 7]); // an empty pool is ignored
  });
});

describe("editing pools", () => {
  it("starts from the defaults, stamps the rails version and validates", () => {
    const song = base(), next = togglePoolDegree(song, "A", 4);
    expect(next.pools).toEqual({ A: [1, 2, 3, 4, 5], B: DEFAULT_POOLS.B });
    expect(next.rails_version).toBe(4);
    expect(validateSong(next).ok).toBe(true);
    expect(togglePoolDegree(next, "A", 4).pools.A).toEqual(DEFAULT_POOLS.A);
    expect(setPool(next, "C", [6, 2, 2, 9]).pools.C).toEqual([2, 6]);
    expect("C" in setPool(setPool(next, "C", [2]), "C", []).pools).toBe(false);
    expect(setPool(next, "D", [1])).toBe(next);
    expect(setPool(next, "A", [5, 4, 3, 2, 1])).toBe(next);
    expect(validateSong({ ...next, pools: { A: [8] } }).ok).toBe(false);
  });

  it("sets and clears a section's combination", () => {
    const song = base(), next = setSectionPool(song, "s_1", "A&B");
    expect(next.sections.s_1.pool).toBe("A&B");
    expect(next.pools).toEqual(DEFAULT_POOLS);
    expect(validateSong(next).ok).toBe(true);
    expect("pool" in setSectionPool(next, "s_1", null).sections.s_1).toBe(false);
    expect(setSectionPool(next, "s_1", "A+B")).toBe(next);
    expect(clearPools(next).pools).toBeUndefined();
    expect("pool" in clearPools(next).sections.s_1).toBe(false);
    expect(clearPools(song)).toBe(song);
  });

  it("offers only combinations that leave notes and use pools the song has", () => {
    expect(usableExprs(base())).toEqual(["A", "B", "A&B", "A|B", "A-B", "B-A", "A^B", "!A", "!B"]);
    expect(usableExprs(withPools())).toContain("F");
    expect(usableExprs({ pools: { A: [1], B: [2] } })).not.toContain("A&B");
  });
});

describe("planning the song", () => {
  const five = () => { let song = base(); for (const name of ["Chorus", "Bridge", "Solo", "Outro"]) song = addSection(song, song.arrangement.length - 1, { name, bars: 4 }); return song; };

  it("states the plain pools first, then things made from them, and validates", () => {
    for (const seed of SEEDS) {
      const next = planPools(five(), seed), order = next.arrangement.map((a) => next.sections[a.section].pool);
      expect(order.slice(0, 2)).toEqual(["A", "B"]);
      expect(order.slice(2).every((e) => !["A", "B"].includes(e) && POOL_EXPRS.includes(e))).toBe(true);
      expect(new Set(order).size).toBe(5);
      expect(validateSong(next).ok).toBe(true);
    }
    const song = five();
    expect(planPools(song, 3).sections).toEqual(planPools(song, 3).sections);
    expect(SEEDS.some((s) => JSON.stringify(planPools(song, s).sections) !== JSON.stringify(planPools(song, 3).sections))).toBe(true);
  });

  it("uses a third pool when there is one and keeps the user's pools", () => {
    const next = planPools({ ...five(), pools: { A: [1, 3], B: [2, 3], C: [5] } }, 1);
    expect(next.arrangement.slice(0, 3).map((a) => next.sections[a.section].pool)).toEqual(["A", "B", "C"]);
    expect(next.pools).toEqual({ A: [1, 3], B: [2, 3], C: [5] });
  });
});

describe("pools in the generators and the keys", () => {
  it("suggested and developed melodies keep to the section's pool", () => {
    for (const expr of ["A", "A&B", "B-A", "A^B"]) {
      const song = setSectionPool(base(), "s_1", expr), section = keyed(song, song.sections.s_1), lane = song.lanes.find((l) => l.role === "lead");
      const allowed = poolDegrees(song, section);
      for (const seed of SEEDS.slice(0, 12)) {
        const notes = suggestMelody(song, section, lane, seed);
        expect(notes.length).toBeGreaterThan(4);
        expect(notes.every((n) => allowed.includes(n.deg))).toBe(true);
        const motif = notes.filter((n) => n.start < BAR);
        if (motif.length) expect(developMotif(song, section, lane, motif, seed).every((n) => allowed.includes(n.deg))).toBe(true);
      }
    }
  });

  it("the lead keys walk only the pool's degrees", () => {
    const song = setSectionPool(setLeadScale(base(), "l_lead1", "pentatonic"), "s_1", "A");
    const lane = song.lanes.find((l) => l.id === "l_lead1"), degrees = playDegrees(song, song.sections.s_1, lane);
    expect(degrees).toEqual([1, 2, 3, 5]);
    expect([0, 1, 2, 3, 4].map((i) => leadKey(i, { degrees }).deg)).toEqual([1, 2, 3, 5, 1]);
  });
});

describe("the chance setting", () => {
  it("bends a probability towards certainty or towards a coin flip", () => {
    expect(bend(0.8)).toBe(0.8);
    expect(bend(0.8, 0)).toBe(1); expect(bend(0.3, 0)).toBe(0);
    expect(bend(0.8, 1)).toBeCloseTo(0.5); expect(bend(0.1, 1)).toBeCloseTo(0.5);
    expect(bend(0.8, 0.25)).toBeCloseTo(0.9); expect(bend(0.8, 0.75)).toBeCloseTo(0.65);
  });

  const drum = { kind: "drum", meter: "4/4", bars: 4, grid: "1/16", loop: "bar", hits: [] };
  const gaps = (chance) => SEEDS.flatMap((seed) => { const at = chanceRhythm(drum, seed, "medium", 1, chance).hits.map((h) => h.step); return at.slice(1).map((s, i) => s - at[i]); });
  const spread = (xs) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); };

  it("makes a chance rhythm even at one end and burstier at the other", () => {
    const even = chanceRhythm(drum, 1, "medium", 1, 0).hits.map((h) => h.step);
    expect(even[0]).toBe(0);
    expect(new Set(even.slice(1).map((s, i) => s - even[i])).size).toBeLessThanOrEqual(2); // 3s and 4s: a rate of 0.3 a step
    expect(chanceRhythm(drum, 9, "medium", 1, 0)).toEqual(chanceRhythm(drum, 1, "medium", 1, 0));
    expect(spread(gaps(0.25))).toBeLessThan(spread(gaps(0.5)));
    expect(spread(gaps(0.5))).toBeLessThan(spread(gaps(1)));
    expect(chanceRhythm(drum, 5, "medium", 1)).toEqual(chanceRhythm(drum, 5, "medium", 1, 0.5));
    for (const c of [0, 0.3, 1]) expect(chanceRhythm(drum, 5, "busy", 1, c).hits.every((h) => h.step >= 0 && h.step < stepCount(drum))).toBe(true);
  });

  const far = () => {
    const song = base(), one = song.sections.s_1, ids = Array.from({ length: 16 }, (_, i) => `s_${i}`);
    return { ...song, sections: Object.fromEntries(ids.map((id) => [id, one])), arrangement: ids.map((id) => ({ id: `i_${id}`, section: id, leads: {} })) };
  };

  it("makes the texture generators regular at one end and even-handed at the other", () => {
    const song = far(), kit = song.lanes.find((l) => l.role === "kit"), pad = song.lanes.find((l) => l.role === "pad");
    // Linked, fully regular: the same seed-free cycle whatever the seed, once it has started.
    const states = (seed, c) => chainTexture(song, seed, c).arrangement.map((a) => `${a.register ? 1 : 0}${a.dynamics === "loud" ? 1 : 0}${a.density === 5 ? 1 : 0}`);
    const next = new Map();
    for (const seed of SEEDS) states(seed, 0).forEach((s, i, all) => { if (i) { if (next.has(all[i - 1])) expect(next.get(all[i - 1])).toBe(s); next.set(all[i - 1], s); } });
    // Contrast, fully regular: only the best-scoring pairing or the one next best (no pairing twice in a row).
    const best = Math.max(...CONTRAST.flat());
    const pairs = contrastTexture(song, 3, 0).arrangement.map((a) => CONTRAST[["silent", "sparse", "medium", "full"].indexOf(laneLevel(a, kit))][["silent", "sparse", "medium", "full"].indexOf(laneLevel(a, pad))]);
    expect(pairs.filter((s) => s === best).length).toBeGreaterThanOrEqual(7);
    expect(Math.min(...pairs)).toBeGreaterThanOrEqual(best - 1);
    // Scatter, fully regular: every cell is the average level.
    expect(scatterActivity(song, 3, 1.2, 0).arrangement.every((a) => laneLevel(a, kit) === "sparse" && laneLevel(a, pad) === "sparse")).toBe(true);
    // Build, fully regular: every step is one level.
    const d = buildDensities(song, 3, 0).arrangement.map((a) => a.density);
    expect(d.slice(1).every((x, i) => Math.abs(x - d[i]) === 1)).toBe(true);
    // Fully random still validates and stays in range.
    for (const s of [chainTexture(song, 1, 1), contrastTexture(song, 1, 1), scatterActivity(song, 1, 1.2, 1), buildDensities(song, 1, 1)]) expect(validateSong(s).ok).toBe(true);
    // The middle is what the buttons did before.
    expect(chainTexture(song, 7).arrangement).toEqual(chainTexture(song, 7, 0.5).arrangement);
  });
});
