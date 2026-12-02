import { describe, it, expect } from "vitest";
import { lockRhythm, phasePattern, phaseCycles, onsetSteps, notesOf, stepCount } from "../src/editor/patternOps.js";
import { setAccent } from "../src/editor/laneOps.js";
import { starterProject, newProject } from "../src/editor/template.js";
import { resolveSong, accentOf } from "../src/core/resolve.js";
import { validateSong } from "../src/core/validate.js";
import { ACCENTS } from "../src/core/rails.js";

const drum = (hits, extra = {}) => ({ kind: "drum", name: "d", meter: "4/4", bars: 1, grid: "1/16", loop: "bar", hits, ...extra });
const pitched = (steps, extra = {}) => ({ kind: "pitched", name: "riff", meter: "4/4", bars: 1, grid: "1/8", loop: "bar", steps, ...extra });
const kick = drum([0, 6, 10].map((step) => ({ step, pad: 1, lv: "n" })));
const bass = pitched([{ step: 0, tones: [1], len: 2, vel: 100 }, { step: 2, tones: [2], len: 1, vel: 80 }, { step: 4, tones: [3], len: 2, vel: 90 }, { step: 6, tones: [1], len: 1, vel: 70, oct: 1 }]);
const places = (p) => [...new Set(notesOf(p).map((n) => n.step))].sort((a, b) => a - b);

describe("moving a pattern onto another rhythm", () => {
  it("fully locked, plays exactly where the other plays, with its own notes", () => {
    const out = lockRhythm(bass, onsetSteps(bass, kick, 1), 1);
    expect(places(out)).toEqual([0, 3, 5]);
    const at = (s) => notesOf(out).filter((n) => n.step === s);
    expect(at(0)).toMatchObject([{ tone: 1, vel: 100 }]);
    expect(at(3)).toMatchObject([{ tone: 2, vel: 80 }]);   // what the bass was playing at that moment
    expect(at(5)).toMatchObject([{ tone: 3, vel: 90 }]);
    expect(notesOf(out).every((n) => n.len >= 1 && n.step + n.len <= 8)).toBe(true);
    expect(at(0)[0].len).toBe(3); // it filled its whole gap before, and still does
  });

  it("part of the way, lands between the two rhythms", () => {
    const sixteenths = pitched(bass.steps.map((s) => ({ ...s, step: s.step * 2, len: s.len * 2 })), { grid: "1/16" });
    const full = places(lockRhythm(sixteenths, onsetSteps(sixteenths, kick, 1), 1));
    const half = places(lockRhythm(sixteenths, onsetSteps(sixteenths, kick, 1), 0.5));
    expect(full).toEqual([0, 6, 10]);
    expect(half).not.toEqual(full);
    expect(half).not.toEqual(places(sixteenths));
    expect(half[0]).toBe(0);
    expect(half[1]).toBeGreaterThanOrEqual(4); expect(half[1]).toBeLessThanOrEqual(6);
    expect(lockRhythm(sixteenths, onsetSteps(sixteenths, kick, 1), 0)).toBe(sixteenths);
  });

  it("moves one drum pad and keeps its levels", () => {
    const kit = drum([...kick.hits, ...[0, 4, 8, 12].map((step) => ({ step, pad: 5, lv: step ? "g" : "a" }))]);
    const out = lockRhythm(kit, onsetSteps(kit, kit, 1), 1, 5);
    expect(out.hits.filter((h) => h.pad === 5)).toEqual([{ step: 0, pad: 5, lv: "a" }, { step: 6, pad: 5, lv: "g" }, { step: 10, pad: 5, lv: "g" }]);
    expect(out.hits.filter((h) => h.pad === 1)).toEqual(kick.hits);
    expect(lockRhythm(kit, onsetSteps(kit, kit, 1), 1, 1)).toBe(kit);
    expect(lockRhythm(kit, new Set(), 1, 5)).toBe(kit);
    expect(lockRhythm(kit, onsetSteps(kit, kit, 1), 1, 9)).toBe(kit);
  });
});

describe("looping pitches against the rhythm", () => {
  it("offers cycles shorter than the pattern", () => {
    expect(phaseCycles(bass)).toEqual([3]);         // 2 against 4 would only repeat the half
    expect(phaseCycles(kick)).toEqual([]);
    expect(phaseCycles(pitched([{ step: 0, tones: [1], len: 1, vel: 90 }]))).toEqual([]);
  });

  it("repeats the rhythm and brings the pitches round early", () => {
    const out = phasePattern(bass, 3);
    expect(out.bars).toBe(3);
    expect(out.name).toBe("riff (3-note cycle)");
    const notes = notesOf(out);
    expect(notes.map((n) => n.step)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22]);
    expect(notes.map((n) => n.tone)).toEqual([1, 2, 3, 1, 2, 3, 1, 2, 3, 1, 2, 3]);
    expect(notes.map((n) => n.len)).toEqual([2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1]);
    expect(notes.map((n) => n.vel)).toEqual([100, 80, 90, 70, 100, 80, 90, 70, 100, 80, 90, 70]);
    expect(notes.every((n) => n.oct === 0)).toBe(true); // the octave belongs to the fourth pitch, which is left out
    expect(stepCount(out)).toBe(24);
  });

  it("stops at 16 bars and leaves alone what it cannot do", () => {
    const seven = pitched([0, 1, 2, 3, 4, 5, 6].map((step) => ({ step, tones: [step + 1], len: 1, vel: 90 })), { bars: 4 });
    expect(phasePattern(seven, 5).bars).toBe(16);
    expect(phasePattern(bass, 4)).toBe(bass);
    expect(phasePattern(bass, 1)).toBe(bass);
    expect(phasePattern(kick, 2)).toBe(kick);
  });

  it("is valid in a song", () => {
    const song = newProject(), id = song.sections.s_1.clips.l_bass[0].pattern, c = phaseCycles(song.patterns[id]).at(-1);
    expect(c).toBeGreaterThan(1);
    const next = { ...song, patterns: { ...song.patterns, [id]: phasePattern(song.patterns[id], c) } };
    expect(validateSong(next).ok).toBe(true);
    expect(notesOf(next.patterns[id]).length).toBeGreaterThan(notesOf(song.patterns[id]).length); // a new song has no chords yet, so nothing sounds
  });
});

describe("lane accents", () => {
  const vels = (song, laneId) => resolveSong(song).notes.filter((n) => n.lane === laneId && n.instance === 0);

  it("scales velocity by place in the bar", () => {
    const lane = (accent) => ({ accent });
    const m = accentOf(lane("metric"), "4/4");
    expect([0, 960, 480, 1440, 240].map(m)).toEqual([1.16, 1.07, 0.97, 0.97, 0.86]);
    expect(m(1920 * 3)).toBe(1.16);
    const b = accentOf(lane("backbeat"), "4/4");
    expect([0, 480, 960, 1440, 120].map(b)).toEqual([0.95, 1.15, 0.95, 1.15, 0.88]);
    expect([0, 480, 960].map(accentOf(lane("metric"), "3/4"))).toEqual([1.16, 0.97, 0.97]); // no half bar in three
    expect([0, 720, 240].map(accentOf(lane("metric"), "6/8"))).toEqual([1.16, 1.07, 0.86]);
    expect(accentOf(lane("none"), "4/4")).toBe(null);
    expect(accentOf({}, "4/4")).toBe(null);
    expect(Object.keys(ACCENTS)).toEqual(["none", "downbeat", "metric", "backbeat", "offbeat"]);
  });

  it("changes velocities only, on pattern lanes and leads, and validates", () => {
    const song = { ...starterProject(), rails_version: 1 };
    for (const lane of song.lanes) {
      const before = vels(song, lane.id);
      if (!before.length) continue;
      const next = setAccent(song, lane.id, "backbeat"), after = vels(next, lane.id);
      expect(next.rails_version).toBe(5);
      expect(validateSong(next).ok).toBe(true);
      expect(after.map((n) => [n.tick, n.len, n.pitch])).toEqual(before.map((n) => [n.tick, n.len, n.pitch]));
      expect(after.some((n, i) => n.vel !== before[i].vel)).toBe(true);
      expect(after.every((n) => n.vel >= 1 && n.vel <= 127)).toBe(true);
      for (const [i, n] of after.entries()) if ((n.from ?? n.tick) % 1920 === 480 && !lane.swing_follow && lane.role !== "kit") expect(n.vel).toBeGreaterThanOrEqual(before[i].vel);
    }
    expect(setAccent(song, "l_kit", "none")).toBe(song);
    expect(setAccent(song, "l_kit", "sideways")).toBe(song);
    expect(validateSong({ ...song, lanes: song.lanes.map((l) => ({ ...l, accent: "sideways" })) }).ok).toBe(false);
  });
});
