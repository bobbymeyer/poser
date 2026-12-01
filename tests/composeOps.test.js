import { describe, it, expect } from "vitest";
import { newProject } from "../src/editor/template.js";
import { enter } from "../src/editor/chordOps.js";
import { editLead } from "../src/editor/liveOps.js";
import { rng, suggestMelody, developMotif, motifSpan, addPassOp, fillFromOp } from "../src/editor/composeOps.js";
import { leadPitch, keyed } from "../src/core/theory.js";
import { resolveChords } from "../src/core/resolve.js";
import { MODES, TONICS, METERS } from "../src/core/rails.js";
import { validateSong } from "../src/core/validate.js";

const BAR = 1920;
const SEEDS = Array.from({ length: 40 }, (_, i) => i * 7919 + 1);

function songWith(ids = ["I", "V", "VI", "IV"], patch = {}) {
  const song = newProject();
  const { tonic = song.tonic, mode = song.mode, ...rest } = patch;
  Object.assign(song, { tonic, mode });
  Object.assign(song.sections.s_1, rest);
  const sec = song.sections.s_1, len = sec.bars * METERS[sec.meter].barTicks;
  let s = { chords: [], caret: 0 };
  for (const id of ids) s = enter(s.chords, len, s.caret, id, len / ids.length);
  sec.chords = s.chords;
  return song;
}
const parts = (song) => ({ section: keyed(song, song.sections.s_1), lane: song.lanes.find((l) => l.role === "lead") });

/** Pitch classes of the chord sounding at `tick`, or null on a rest. */
function chordPcs(song, section, tick) {
  const c = resolveChords(song, section).find((x) => tick >= x.start && tick < x.end);
  return c?.chord ? c.chord.intervals.map((iv) => (c.chord.rootPc + iv) % 12) : null;
}

describe("rng", () => {
  it("repeats for a seed and differs between seeds", () => {
    const a = rng(5), b = rng(5), c = rng(6);
    const xs = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(xs);
    expect([c(), c(), c()]).not.toEqual(xs);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  });
});

describe("suggesting a melody", () => {
  it("gives the same notes for the same seed, and different ones for another", () => {
    const song = songWith(), { section, lane } = parts(song);
    expect(suggestMelody(song, section, lane, 42)).toEqual(suggestMelody(song, section, lane, 42));
    expect(suggestMelody(song, section, lane, 43)).not.toEqual(suggestMelody(song, section, lane, 42));
  });

  it("stays in the section, the key and the lane's register, in every mode and meter", () => {
    for (const mode of Object.keys(MODES)) for (const [meter, tonic] of [["4/4", "C"], ["3/4", "F#"], ["6/8", "Bb"]]) {
      const song = songWith(["I", "IV", "V", "I"], { mode, meter, tonic }), { section, lane } = parts(song);
      const len = section.bars * METERS[meter].barTicks;
      for (const seed of SEEDS.slice(0, 8)) {
        const notes = suggestMelody(song, section, lane, seed);
        expect(notes.length).toBeGreaterThan(4);
        for (const n of notes) {
          expect(n.start >= 0 && n.start + n.len <= len && n.len > 0).toBe(true);
          expect(n.acc).toBe(0);
          const p = leadPitch(n, section, lane.register);
          expect(p >= lane.register[0] && p <= lane.register[1]).toBe(true);
        }
      }
    }
  });

  it("puts chord tones on the strong beats and at the end of each phrase", () => {
    const song = songWith(), { section, lane } = parts(song);
    for (const seed of SEEDS) {
      const notes = suggestMelody(song, section, lane, seed);
      const anchored = notes.filter((n, i) => n.start % (BAR / 2) === 0 || n.len >= 720 || i === notes.length - 1);
      expect(anchored.length).toBeGreaterThan(0);
      for (const n of anchored) expect(chordPcs(song, section, n.start)).toContain(leadPitch(n, section, lane.register) % 12);
    }
  });

  it("ends on the tonic when the last chord has it", () => {
    const song = songWith(["I", "IV", "V", "I"], { tonic: "D" }), { section, lane } = parts(song);
    for (const seed of SEEDS) {
      const last = suggestMelody(song, section, lane, seed).at(-1);
      expect(last.deg).toBe(1);
      expect(last.len).toBeGreaterThanOrEqual(960);
    }
  });

  it("brings the first phrase's rhythm back in later phrases", () => {
    const song = songWith(), { section, lane } = parts(song);
    const rhythm = (notes, from) => notes.filter((n) => n.start >= from && n.start < from + 2 * BAR).map((n) => n.start - from);
    for (const seed of SEEDS) {
      const notes = suggestMelody(song, section, lane, seed);
      expect(rhythm(notes, 2 * BAR)).toEqual(rhythm(notes, 0));
      expect(rhythm(notes, 4 * BAR)).toEqual(rhythm(notes, 0));
    }
  });

  it("writes fewer notes when sparse and more when busy, under the same rules", () => {
    const song = songWith(), { section, lane } = parts(song);
    const total = (density) => SEEDS.reduce((sum, seed) => sum + suggestMelody(song, section, lane, seed, { density }).length, 0);
    expect(total("sparse")).toBeLessThan(total("medium") * 0.85);
    expect(total("busy")).toBeGreaterThan(total("medium") * 1.15);
    expect(suggestMelody(song, section, lane, 5, { density: "medium" })).toEqual(suggestMelody(song, section, lane, 5));
    for (const density of ["sparse", "busy"]) for (const seed of SEEDS) {
      const notes = suggestMelody(song, section, lane, seed, { density });
      for (const n of notes.filter((n) => n.start % (BAR / 2) === 0)) expect(chordPcs(song, section, n.start)).toContain(leadPitch(n, section, lane.register) % 12);
      expect(notes.at(-1).start + notes.at(-1).len).toBeLessThanOrEqual(8 * BAR);
    }
  });

  it("still writes a melody over rests and with no chords at all", () => {
    const song = songWith(["I", "rest"]), { section, lane } = parts(song);
    expect(suggestMelody(song, section, lane, 3).length).toBeGreaterThan(4);
    section.chords = [];
    expect(suggestMelody(song, section, lane, 3).length).toBeGreaterThan(4);
  });

  it("handles short and odd-length sections", () => {
    for (const bars of [1, 2, 3, 5, 7]) {
      const song = songWith(["I", "V"], { bars }), { section, lane } = parts(song);
      const notes = suggestMelody(song, section, lane, 11);
      expect(notes.length).toBeGreaterThan(0);
      expect(notes.every((n) => n.start + n.len <= bars * BAR)).toBe(true);
    }
  });

  it("makes a song that still validates", () => {
    const song = songWith(), { section, lane } = parts(song);
    const next = editLead(song, 0, lane.id, addPassOp(suggestMelody(song, section, lane, 9)));
    expect(validateSong(next).ok).toBe(true);
  });
});

describe("developing a motif", () => {
  const motif = [
    { start: 0, len: 480, deg: 1, acc: 0, oct: 1, vel: 100, pass: 1 },
    { start: 480, len: 240, deg: 2, acc: 0, oct: 1, vel: 90, pass: 1 },
    { start: 720, len: 240, deg: 3, acc: 0, oct: 1, vel: 90, pass: 1 },
    { start: 960, len: 960, deg: 5, acc: 0, oct: 1, vel: 100, pass: 1 },
  ];

  it("measures the motif in whole bars", () => {
    const { section } = parts(songWith());
    expect(motifSpan(section, motif)).toEqual({ at: 0, span: BAR, fillFrom: BAR });
    expect(motifSpan(section, [{ start: 2 * BAR + 240, len: BAR }])).toEqual({ at: 2 * BAR, span: 2 * BAR, fillFrom: 4 * BAR });
  });

  it("repeats the motif's rhythm in every later bar and leaves the motif's bars alone", () => {
    const song = songWith(), { section, lane } = parts(song);
    for (const seed of SEEDS) {
      const notes = developMotif(song, section, lane, motif, seed);
      expect(notes.every((n) => n.start >= BAR && n.start + n.len <= 8 * BAR)).toBe(true);
      for (let b = 1; b < 8; b++) expect(notes.filter((n) => n.start >= b * BAR && n.start < (b + 1) * BAR).map((n) => n.start - b * BAR)).toEqual([0, 480, 720, 960]);
    }
  });

  it("fits each return to the chord under it", () => {
    const song = songWith(), { section, lane } = parts(song);
    for (const seed of SEEDS) for (const n of developMotif(song, section, lane, motif, seed)) {
      if (n.start % (BAR / 2) !== 0) continue;
      expect(chordPcs(song, section, n.start)).toContain(leadPitch(n, section, lane.register) % 12);
    }
  });

  it("is repeatable, and returns nothing when the motif ends the section", () => {
    const song = songWith(), { section, lane } = parts(song);
    expect(developMotif(song, section, lane, motif, 4)).toEqual(developMotif(song, section, lane, motif, 4));
    expect(developMotif(song, section, lane, [{ ...motif[0], start: 7 * BAR }], 4)).toEqual([]);
    expect(developMotif(song, section, lane, [], 4)).toEqual([]);
  });

  it("keeps notes inside the register even when the motif sits at its edge", () => {
    const song = songWith(), { section, lane } = parts(song);
    const high = motif.map((n) => ({ ...n, oct: 1, deg: Math.min(7, n.deg + 2) }));
    for (const seed of SEEDS) for (const n of developMotif(song, section, lane, high, seed)) {
      const p = leadPitch(n, section, lane.register);
      expect(p >= lane.register[0] && p <= lane.register[1]).toBe(true);
    }
  });
});

describe("putting generated notes in the song", () => {
  const old = [{ start: 0, len: 100, deg: 1, acc: 0, oct: 0, vel: 90, pass: 1 }, { start: 4000, len: 100, deg: 2, acc: 0, oct: 0, vel: 90, pass: 2 }];
  const fresh = [{ start: 2000, len: 100, deg: 3, acc: 0, oct: 0, vel: 90 }];

  it("adds a new pass, or replaces one when rerolling", () => {
    expect(addPassOp(fresh)(old).map((n) => n.pass)).toEqual([1, 2, 3]);
    const again = addPassOp(fresh, 2)(old);
    expect(again.map((n) => [n.start, n.pass])).toEqual([[0, 1], [2000, 2]]);
    expect(addPassOp([])(old)).toBe(old);
  });

  it("replaces what came after the motif when filling", () => {
    const out = fillFromOp(fresh, 1920)(old);
    expect(out.map((n) => [n.start, n.pass])).toEqual([[0, 1], [2000, 2]]);
    expect(fillFromOp([], 1920)(old)).toBe(old);
  });
});
