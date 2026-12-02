import { describe, it, expect } from "vitest";
import { generateSong, rerollChords, rerollLane, rerollShape, resetShape, STYLES, FORMS, kindOf } from "../src/editor/generate.js";
import { validateSong } from "../src/core/validate.js";
import { resolveSong } from "../src/core/resolve.js";
import { exportMidi } from "../src/core/midi.js";
import { melodyFaults } from "../src/editor/composeOps.js";
import { keyed } from "../src/core/theory.js";

const strip = ({ id, created_at, updated_at, ...song }) => song;

describe("generating a song", () => {
  it("makes a valid, playable song in every style, form and mode", () => {
    for (const style of Object.keys(STYLES)) for (const form of FORMS) for (const mode of ["ionian", "aeolian", "dorian", "mixolydian"]) {
      const song = generateSong({ style, form: form.id, mode, tonic: "F", seed: 3 });
      const check = validateSong(song);
      expect(check.errors ?? []).toEqual([]);
      expect(check).toMatchObject({ ok: true, readOnly: false });
      expect(song.arrangement.map((a) => song.sections[a.section].name)).toEqual(form.parts);
      const { notes, totalTicks } = resolveSong(song);
      expect(totalTicks).toBeGreaterThan(0);
      for (const lane of song.lanes) expect(notes.some((n) => n.lane === lane.id)).toBe(true);
      const [lo, hi] = STYLES[style].bpm;
      expect(song.bpm >= lo && song.bpm <= hi).toBe(true);
      expect(exportMidi(song).length).toBeGreaterThan(500);
    }
  });

  it("gives one song per seed and different songs for different seeds", () => {
    const a = generateSong({ seed: 7 }), b = generateSong({ seed: 7 });
    expect(strip(a)).toEqual(strip(b));
    const kinds = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((seed) => JSON.stringify(strip(generateSong({ seed })).sections)));
    expect(kinds.size).toBeGreaterThan(5);
    expect(generateSong({ bpm: 90, tonic: "A", mode: "aeolian" })).toMatchObject({ bpm: 90, tonic: "A", mode: "aeolian" });
  });

  it("links repeated sections, differs verse from chorus, and builds across the song", () => {
    for (let seed = 1; seed <= 10; seed++) {
      const song = generateSong({ seed });
      const [intro, v1, c1, v2, c2, bridge, c3, outro] = song.arrangement;
      expect(v1.section).toBe(v2.section);
      expect(c1.section).toBe(c3.section);
      const ids = (sid) => song.sections[sid].chords.map((c) => c.chord).join();
      expect(ids(v1.section)).not.toBe(ids(c1.section));
      expect(song.sections[outro.section].chords.map((c) => c.chord)).toEqual(["I"]);
      // The intro borrows the verse's opening.
      expect(ids(intro.section)).toBe(song.sections[v1.section].chords.slice(0, 2).map((c) => c.chord).join());
      expect(v1.leads.l_lead1.notes).toEqual(v2.leads.l_lead1.notes);
      expect(intro.leads.l_lead1).toBeUndefined();
      expect(c1.dynamics).toBe("loud");
      expect(c3.register).toBe("high");
      expect(bridge.dynamics).toBe("soft");
      // More notes sound in a chorus than in the intro or the first verse, bar for bar.
      const { notes } = resolveSong(song), per = (i) => notes.filter((n) => n.instance === i).length / song.sections[song.arrangement[i].section].bars;
      expect(per(2)).toBeGreaterThan(per(0));
      expect(per(2)).toBeGreaterThan(per(1));
      // Melodies keep the melody rules.
      const lane = song.lanes.find((l) => l.role === "lead");
      for (const inst of [v1, c1, bridge]) expect(melodyFaults(song, keyed(song, song.sections[inst.section]), lane, inst.leads.l_lead1.notes)).toEqual([]);
    }
  });

  it("colours every chord with a seventh in the styles that ask for it", () => {
    const song = generateSong({ style: "bossa", seed: 2 });
    for (const s of Object.values(song.sections)) for (const c of s.chords) expect(c.ext).toBe(7);
    for (const s of Object.values(generateSong({ style: "pop", seed: 2 }).sections)) for (const c of s.chords) expect(c.ext).toBeUndefined();
    expect(song.lanes.find((l) => l.role === "kit").swing).toBe("straight");
    expect(generateSong({ style: "shuffle" }).lanes[0].swing).toBe("shuffle");
  });

  it("names section kinds", () => {
    expect(["Verse 2", "chorus", "Bridge", "Intro", "Outro", "Solo"].map(kindOf)).toEqual(["verse", "chorus", "bridge", "intro", "outro", "verse"]);
  });
});

describe("another one", () => {
  const song = generateSong({ seed: 5 });
  const chordsOf = (s, sid) => s.sections[sid].chords.map((c) => c.chord).join();

  it("gives one section new chords and a melody that fits them, and leaves the rest", () => {
    for (let seed = 1; seed <= 12; seed++) {
      const next = rerollChords(song, "s_chorus", seed);
      expect(chordsOf(next, "s_chorus")).not.toBe(chordsOf(song, "s_chorus"));
      expect(next.sections.s_verse).toBe(song.sections.s_verse);
      expect(validateSong(next).ok).toBe(true);
      const insts = next.arrangement.filter((a) => a.section === "s_chorus");
      expect(insts.every((a) => JSON.stringify(a.leads) === JSON.stringify(insts[0].leads))).toBe(true);
      const lane = next.lanes.find((l) => l.role === "lead");
      expect(melodyFaults(next, keyed(next, next.sections.s_chorus), lane, insts[0].leads.l_lead1.notes)).toEqual([]);
      expect(next.arrangement[1]).toBe(song.arrangement[1]);
    }
    expect(rerollChords(song, "nope", 1)).toBe(song);
  });

  it("gives a lane different patterns, or the melody new notes", () => {
    for (const laneId of ["l_kit", "l_bass", "l_pad", "l_extra"]) {
      const next = rerollLane(song, laneId, 9);
      expect(validateSong(next).ok).toBe(true);
      const main = (s, sid) => s.sections[sid].clips[laneId]?.[0].pattern;
      expect(main(next, "s_verse")).not.toBe(main(song, "s_verse"));
      expect(main(next, "s_chorus")).not.toBe(main(next, "s_verse"));
      for (const other of song.lanes.filter((l) => l.id !== laneId && l.role !== "lead"))
        for (const sid of Object.keys(song.sections)) expect(next.sections[sid].clips[other.id]).toEqual(song.sections[sid].clips[other.id]);
      // Nothing is left behind, and the lane plays in the same sections as before.
      const used = new Set(Object.values(next.sections).flatMap((s) => Object.values(s.clips).flat().map((c) => c.pattern)));
      expect(Object.keys(next.patterns).every((id) => used.has(id))).toBe(true);
      for (const sid of Object.keys(song.sections)) expect(!!next.sections[sid].clips[laneId]).toBe(!!song.sections[sid].clips[laneId]);
    }
    // The kit keeps its fill on the last bar.
    expect(rerollLane(song, "l_kit", 9).sections.s_verse.clips.l_kit[1]).toEqual(song.sections.s_verse.clips.l_kit[1]);
    const sung = rerollLane(song, "l_lead1", 9);
    expect(sung.arrangement[1].leads.l_lead1.notes).not.toEqual(song.arrangement[1].leads.l_lead1.notes);
    expect(sung.sections).toEqual(song.sections);
    expect(rerollLane(song, "nope", 1)).toBe(song);
  });

  it("gives another build, and puts the first one back", () => {
    const next = rerollShape(song, 4);
    expect(validateSong(next).ok).toBe(true);
    const shape = (s) => s.arrangement.map(({ density, activity, dynamics, register }) => ({ density, activity, dynamics, register }));
    expect(shape(next)).not.toEqual(shape(song));
    expect(shape(resetShape(next))).toEqual(shape(song));
    expect(next.sections).toBe(song.sections);
  });
});
