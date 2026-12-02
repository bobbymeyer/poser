import { describe, it, expect } from "vitest";
import { newProject } from "../src/editor/template.js";
import { enter, setChord, removeAt, append, setOptions } from "../src/editor/chordOps.js";
import { setIntensity, cycleIntensity, clearTexture, textureGrid, hasTexture, setDynamics } from "../src/editor/textureOps.js";
import { removeLane } from "../src/editor/laneOps.js";
import { resolveSong } from "../src/core/resolve.js";
import { validateSong } from "../src/core/validate.js";
import { DYNAMICS, RAILS_VERSION } from "../src/core/rails.js";

const BAR = 1920, LEN = 8 * BAR;
function base() {
  const song = newProject();
  let s = { chords: [], caret: 0 };
  for (const id of ["I", "V", "VI", "IV"]) s = enter(s.chords, LEN, s.caret, id, 2 * BAR);
  song.sections.s_1.chords = s.chords;
  return { ...song, rails_version: 1 };
}
const vels = (song, laneId) => resolveSong(song).notes.filter((n) => n.lane === laneId).map((n) => n.vel);

describe("a lane's intensity in one section", () => {
  it("is stored per instance and lane, rails version 8, and validates", () => {
    const song = base();
    expect(RAILS_VERSION).toBeGreaterThanOrEqual(8);
    expect(setIntensity(song, 0, "l_bass", null)).toBe(song);
    expect(setIntensity(song, 0, "l_bass", "huge")).toBe(song);
    expect(setIntensity(song, 0, "nope", "loud")).toBe(song);
    const loud = setIntensity(song, 0, "l_bass", "loud");
    expect(loud.arrangement[0].intensity).toEqual({ l_bass: "loud" });
    expect(loud.rails_version).toBe(8);
    expect(validateSong(loud)).toMatchObject({ ok: true, readOnly: false });
    expect(hasTexture(loud)).toBe(true);
    expect(textureGrid(loud).find((r) => r.lane.id === "l_bass").cells[0].intensity).toBe("loud");
    const back = setIntensity(loud, 0, "l_bass", null);
    expect(back.arrangement[0].intensity).toBeUndefined();
    const bad = structuredClone(loud);
    bad.arrangement[0].intensity = { ghost: "loud" };
    expect(validateSong(bad).ok).toBe(false);
  });

  it("scales only that lane's velocities, on top of the section's loudness", () => {
    const song = base(), plain = vels(song, "l_bass");
    const loud = setIntensity(song, 0, "l_bass", "loud"), soft = setIntensity(song, 0, "l_bass", "soft");
    const clamp = (v) => Math.max(1, Math.min(127, Math.round(v)));
    expect(vels(loud, "l_bass")).toEqual(plain.map((v) => clamp(v * DYNAMICS.loud)));
    expect(vels(soft, "l_bass")).toEqual(plain.map((v) => clamp(v * DYNAMICS.soft)));
    expect(vels(loud, "l_kit")).toEqual(vels(song, "l_kit"));
    expect(vels(setDynamics(loud, 0, "loud"), "l_bass")).toEqual(plain.map((v) => clamp(v * DYNAMICS.loud * DYNAMICS.loud)));
  });

  it("steps normal, loud, soft and round, and goes with Clear and with its lane", () => {
    let song = base();
    const seen = [];
    for (let i = 0; i < 3; i++) { song = cycleIntensity(song, 0, "l_pad"); seen.push(song.arrangement[0].intensity?.l_pad ?? null); }
    expect(seen).toEqual(["loud", "soft", null]);
    const set = setIntensity(setIntensity(base(), 0, "l_pad", "soft"), 0, "l_bass", "loud");
    expect(clearTexture(set).arrangement[0].intensity).toBeUndefined();
    expect(removeLane(set, "l_pad").arrangement[0].intensity).toEqual({ l_bass: "loud" });
    expect(removeLane(setIntensity(base(), 0, "l_pad", "soft"), "l_pad").arrangement[0].intensity).toBeUndefined();
    expect(validateSong(removeLane(set, "l_pad")).ok).toBe(true);
  });
});

describe("changing a chord by its place", () => {
  const chords = base().sections.s_1.chords;
  it("swaps the chord and keeps its place, length and colour", () => {
    const seventh = setOptions(chords, 1, { ext: 7 });
    const next = setChord(seventh, 1, "II");
    expect(next[1]).toEqual({ start: 2 * BAR, len: 2 * BAR, chord: "II", ext: 7 });
    expect(next[0]).toBe(seventh[0]);
    expect(setChord(seventh, 1, "rest")[1]).toEqual({ start: 2 * BAR, len: 2 * BAR, chord: "rest" });
    expect(setChord(chords, 1, "V")).toBe(chords);
    expect(setChord(chords, 9, "V")).toBe(chords);
  });
  it("removes one and lets its neighbour fill the space", () => {
    const next = removeAt(chords, 1);
    expect(next.map((c) => [c.chord, c.start, c.len])).toEqual([["I", 0, 4 * BAR], ["VI", 4 * BAR, 2 * BAR], ["IV", 6 * BAR, 2 * BAR]]);
    expect(removeAt(chords, 0).map((c) => [c.chord, c.start, c.len])[0]).toEqual(["V", 0, 4 * BAR]);
  });
  it("appends while there is room", () => {
    const three = chords.slice(0, 3);
    expect(append(three, LEN, "V", 4 * BAR).at(-1)).toEqual({ start: 6 * BAR, len: 2 * BAR, chord: "V" });
    expect(append(chords, LEN, "V", BAR)).toBe(chords);
    expect(append([], LEN, "I", 2 * BAR)).toEqual([{ start: 0, len: 2 * BAR, chord: "I" }]);
  });
});
