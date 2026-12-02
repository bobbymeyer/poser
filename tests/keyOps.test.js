import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { newProject, starterProject } from "../src/editor/template.js";
import { addSection } from "../src/editor/arrangeOps.js";
import { enter } from "../src/editor/chordOps.js";
import { setSongKey, setTranspose, setSectionMode, setSectionTempo } from "../src/editor/keyOps.js";
import { sectionKey, keyed } from "../src/core/theory.js";
import { resolveSong } from "../src/core/resolve.js";
import { validateSong, loadSong } from "../src/core/validate.js";
import { migrate } from "../src/core/migrate.js";
import { addLibrarySection, sectionEntry } from "../src/editor/libraryOps.js";
import { FACTORY_SECTIONS } from "../src/factory/patterns.js";

const BAR = 1920;
function two() {
  let song = newProject();
  const s = enter([], 8 * BAR, 0, "I", 8 * BAR);
  song.sections.s_1.chords = s.chords;
  song = addSection(song, 0, { name: "Bridge", bars: 8 });
  const bridge = song.arrangement[1].section;
  song.sections[bridge].chords = s.chords;
  return { song, bridge };
}
const bassPc = (song, instance) => resolveSong(song).notes.find((n) => n.lane === "l_bass" && n.instance === instance).pitch % 12;

describe("song key and tempo", () => {
  it("every section follows the song", () => {
    const { song, bridge } = two();
    const next = setSongKey(song, { tonic: "Eb", mode: "aeolian", bpm: 110 });
    expect(sectionKey(next, next.sections.s_1)).toEqual({ tonic: "Eb", mode: "aeolian", bpm: 110 });
    expect(sectionKey(next, next.sections[bridge])).toEqual({ tonic: "Eb", mode: "aeolian", bpm: 110 });
    expect([bassPc(next, 0), bassPc(next, 1)]).toEqual([3, 3]);
    expect(resolveSong(next).tempo.map((t) => t.bpm)).toEqual([110]);
    expect(validateSong(next).ok).toBe(true);
    expect(setSongKey(song, { tonic: "H" })).toBe(song);
    expect(setSongKey(song, { bpm: 5 })).toBe(song);
    expect(setSongKey(song, {})).toBe(song);
  });

  it("a section moves by semitones and keeps its distance when the song's key changes", () => {
    const { song, bridge } = two();
    let next = setTranspose(setSongKey(song, { tonic: "C", mode: "aeolian" }), bridge, -2);
    expect(next.sections[bridge].transpose).toBe(-2);
    expect(sectionKey(next, next.sections[bridge])).toMatchObject({ tonic: "Bb", mode: "aeolian" });
    expect([bassPc(next, 0), bassPc(next, 1)]).toEqual([0, 10]);
    next = setSongKey(next, { tonic: "E" });
    expect(sectionKey(next, next.sections[bridge]).tonic).toBe("D");
    expect(validateSong(next).ok).toBe(true);
    expect("transpose" in setTranspose(next, bridge, 0).sections[bridge]).toBe(false);
    expect(setTranspose(next, bridge, 40).sections[bridge].transpose).toBe(11);
    expect(setTranspose(next, bridge, -2)).toBe(next);
  });

  it("a section's tempo changes by BPM or by percent, and follows the song", () => {
    const { song, bridge } = two();
    let next = setSectionTempo(setSongKey(song, { bpm: 110 }), bridge, -10, "percent");
    expect(next.sections[bridge].tempo).toEqual({ unit: "percent", by: -10 });
    expect(sectionKey(next, next.sections[bridge]).bpm).toBe(99);
    expect(resolveSong(next).tempo.map((t) => t.bpm)).toEqual([110, 99]);
    expect(sectionKey(setSongKey(next, { bpm: 120 }), next.sections[bridge]).bpm).toBe(108);
    next = setSectionTempo(next, bridge, -10, "bpm");
    expect(sectionKey(next, next.sections[bridge]).bpm).toBe(100);
    expect(sectionKey(setSongKey(next, { bpm: 120 }), next.sections[bridge]).bpm).toBe(110);
    expect(validateSong(next).ok).toBe(true);
    expect("tempo" in setSectionTempo(next, bridge, 0).sections[bridge]).toBe(false);
    expect(sectionKey({ ...next, bpm: 25 }, next.sections[bridge]).bpm).toBe(20); // never below the floor
    expect(setSectionTempo(next, bridge, 5, "furlongs")).toBe(next);
  });

  it("a section can take a mode of its own, and gives it up when the song's mode matches", () => {
    const { song, bridge } = two();
    let next = setSectionMode(song, bridge, "dorian");
    expect(next.sections[bridge].mode).toBe("dorian");
    expect(sectionKey(next, next.sections.s_1).mode).toBe("ionian");
    expect(validateSong(next).ok).toBe(true);
    expect("mode" in setSectionMode(next, bridge, "ionian").sections[bridge]).toBe(false);
    expect("mode" in setSectionMode(next, bridge, null).sections[bridge]).toBe(false);
    next = setSongKey(next, { mode: "dorian" });
    expect("mode" in next.sections[bridge]).toBe(false);
    expect(setSectionMode(next, bridge, "nope")).toBe(next);
  });

  it("works a section out once and never stores the result", () => {
    const { song, bridge } = two();
    const k = keyed(song, song.sections[bridge]);
    expect(keyed(setSongKey(song, { tonic: "A" }), k)).toBe(k);
    expect(validateSong({ ...song, sections: { ...song.sections, [bridge]: k } }).ok).toBe(false);
  });
});

describe("moving key and tempo to the song (format 3)", () => {
  const old = () => {
    const song = structuredClone(newProject());
    const { tonic, mode, bpm, ...rest } = song;
    const verse = { ...rest.sections.s_1, tonic: "C", mode: "aeolian", bpm: 110 };
    return { ...rest, format_version: 2, sections: { s_1: verse, s_2: { ...verse, name: "Bridge", tonic: "Bb", bpm: 99 }, s_3: { ...verse, name: "Lift", tonic: "G", mode: "dorian" } },
      arrangement: [{ id: "i_1", section: "s_1", leads: {} }, { id: "i_2", section: "s_2", leads: {} }, { id: "i_3", section: "s_3", leads: {} }] };
  };

  it("takes the first section's key and tempo and stores the others as changes", () => {
    const res = loadSong(old());
    expect(res).toMatchObject({ ok: true, migratedFrom: 2 });
    const { song } = res;
    expect([song.tonic, song.mode, song.bpm]).toEqual(["C", "aeolian", 110]);
    expect(song.sections.s_1).not.toHaveProperty("tonic");
    expect([song.sections.s_1.transpose, song.sections.s_1.mode, song.sections.s_1.tempo]).toEqual([undefined, undefined, undefined]);
    expect(song.sections.s_2).toMatchObject({ transpose: -2, tempo: { unit: "bpm", by: -11 } });
    expect(song.sections.s_3).toMatchObject({ transpose: -5, mode: "dorian" });
    expect(sectionKey(song, song.sections.s_2)).toEqual({ tonic: "Bb", mode: "aeolian", bpm: 99 });
    expect(sectionKey(song, song.sections.s_3)).toEqual({ tonic: "G", mode: "dorian", bpm: 110 });
  });

  it("the bundled songs are in the new format and valid", () => {
    expect(validateSong(starterProject()).ok).toBe(true);
    expect(validateSong(newProject()).ok).toBe(true);
    expect(migrate(starterProject()).from).toBe(4);
  });
});

describe("library sections", () => {
  it("join the song's key and tempo, whatever they were saved in", () => {
    const song = setSongKey(newProject(), { tonic: "F#", mode: "dorian", bpm: 90 });
    for (const entry of FACTORY_SECTIONS) {
      const next = addLibrarySection(song, 0, entry), s = next.sections[next.arrangement[1].section];
      expect(sectionKey(next, s), entry.id).toEqual({ tonic: "F#", mode: "dorian", bpm: 90 });
      expect(validateSong(next).ok, entry.id).toBe(true);
    }
  });

  it("a section saved from a song keeps its changes", () => {
    let song = newProject();
    song = setSectionTempo(setTranspose(song, "s_1", -2), "s_1", -10, "percent");
    const next = addLibrarySection(setSongKey(newProject(), { tonic: "A" }), 0, sectionEntry(song, "s_1"));
    const s = next.sections[next.arrangement[1].section];
    expect(s).toMatchObject({ transpose: -2, tempo: { unit: "percent", by: -10 } });
    expect(sectionKey(next, s).tonic).toBe("G");
    expect(validateSong(next).ok).toBe(true);
  });
});
