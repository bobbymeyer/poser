import { describe, it, expect } from "vitest";
import { newProject, starterProject } from "../src/editor/template.js";
import { enter } from "../src/editor/chordOps.js";
import { SONG_FORMS, applySongForm } from "../src/editor/libraryOps.js";
import { setLeadScale } from "../src/editor/laneOps.js";
import { leadKey, editLead } from "../src/editor/liveOps.js";
import { suggestMelody, developMotif, addPassOp } from "../src/editor/composeOps.js";
import { leadDegrees, leadPitch } from "../src/core/theory.js";
import { resolveSong, resolveChords } from "../src/core/resolve.js";
import { validateSong } from "../src/core/validate.js";
import { MODES } from "../src/core/rails.js";
import { sectionKey, keyed } from "../src/core/theory.js";
import { setTranspose, setSectionTempo } from "../src/editor/keyOps.js";

const BAR = 1920;
const form = (id) => SONG_FORMS.find((f) => f.id === id);
const names = (song) => song.arrangement.map((a) => song.sections[a.section].name);

describe("song forms", () => {
  it("lays a new song out as a whole arrangement, in its key and tempo, with chords everywhere", () => {
    const start = newProject();
    start.tonic = "E";
    start.bpm = 96;
    const { song, index } = applySongForm(start, 0, form("full"));
    expect(names(song)).toEqual(["Intro", "Verse", "Chorus", "Verse", "Chorus", "Bridge", "Chorus", "Outro"]);
    expect(index).toBe(1);
    expect(song.arrangement[1].id).toBe("i_1");
    expect(Object.keys(song.sections)).toHaveLength(5);
    for (const s of Object.values(song.sections)) {
      expect(sectionKey(song, s)).toEqual({ tonic: "E", mode: "ionian", bpm: 96 });
      expect([s.transpose, s.mode, s.tempo]).toEqual([undefined, undefined, undefined]);
      expect(s.chords.length).toBeGreaterThan(0);
      expect(s.chords.at(-1).start + s.chords.at(-1).len).toBe(s.bars * BAR);
    }
    expect(validateSong(song)).toMatchObject({ ok: true });
    expect(resolveSong(song).totalTicks).toBe((4 + 8 * 6 + 4) * BAR);
  });

  it("links the repeats: three choruses are one section", () => {
    const { song } = applySongForm(newProject(), 0, form("full"));
    const sections = song.arrangement.map((a) => a.section);
    expect(sections[2]).toBe(sections[4]);
    expect(sections[2]).toBe(sections[6]);
    expect(sections[1]).toBe(sections[3]);
    expect(new Set(song.arrangement.map((a) => a.id)).size).toBe(8);
  });

  it("keeps what the song already has: chords, leads, and sections the form does not use", () => {
    const start = starterProject();
    const before = names(start);
    const verse = start.arrangement.find((a) => start.sections[a.section].name === "Verse");
    const { song } = applySongForm(start, 0, form("aaba"));
    expect(names(song).slice(0, 4)).toEqual(["Verse", "Verse", "Bridge", "Verse"]);
    for (const a of start.arrangement) expect(song.arrangement.find((b) => b.id === a.id)).toEqual(a);
    for (const n of before) expect(names(song)).toContain(n);
    expect(song.sections[verse.section].chords).toEqual(start.sections[verse.section].chords);
    expect(song.arrangement.length).toBe(start.arrangement.length + 2);
    expect(validateSong(song)).toMatchObject({ ok: true });
  });

  it("does not touch the chords of a section that has some, and can be applied twice", () => {
    const start = newProject();
    start.sections.s_1.chords = enter([], 8 * BAR, 0, "II", 8 * BAR).chords;
    const once = applySongForm(start, 0, form("short")).song;
    expect(once.sections.s_1.chords).toEqual(start.sections.s_1.chords);
    const twice = applySongForm(once, 0, form("short")).song;
    expect(names(twice)).toEqual(names(once));
    expect(twice.arrangement.map((a) => a.id)).toEqual(once.arrangement.map((a) => a.id));
  });

  it("prefers a library section of that name, and makes a bridge from the selected section's lanes", () => {
    const mine = { id: "lib_x", name: "Chorus", tag: "your library", patterns: {}, section: { name: "Chorus", bars: 4, meter: "4/4", tonic: "A", mode: "dorian", bpm: 140, ramp_to_next: false, chords: [{ start: 0, len: 4 * BAR, chord: "IV" }], clips: {} } };
    const start = newProject();
    const { song } = applySongForm(start, 0, form("full"), [mine]);
    const chorus = Object.values(song.sections).find((s) => s.name === "Chorus"), bridge = Object.values(song.sections).find((s) => s.name === "Bridge");
    expect(chorus.bars).toBe(4);
    expect(sectionKey(song, chorus)).toEqual({ tonic: "C", mode: "ionian", bpm: 112 });
    expect(validateSong(song).ok).toBe(true);
    expect(chorus.chords.map((c) => c.chord)).toEqual(["IV"]);
    expect(Object.keys(bridge.clips).sort()).toEqual(Object.keys(start.sections.s_1.clips).sort());
    expect(bridge.chords.map((c) => c.chord)).toEqual(["VI", "IV", "I", "V"]);
  });
});

describe("pentatonic lead lanes", () => {
  it("picks the major or minor pentatonic by the mode's third", () => {
    expect(leadDegrees("ionian", "pentatonic")).toEqual([1, 2, 3, 5, 6]);
    expect(leadDegrees("lydian", "pentatonic")).toEqual([1, 2, 3, 5, 6]);
    expect(leadDegrees("aeolian", "pentatonic")).toEqual([1, 3, 4, 5, 7]);
    expect(leadDegrees("dorian", "pentatonic")).toEqual([1, 3, 4, 5, 7]);
    expect(leadDegrees("ionian", "full")).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(leadDegrees("ionian", undefined)).toHaveLength(7);
    // No half steps left between neighbours.
    for (const mode of ["lydian", "ionian", "mixolydian", "dorian", "aeolian"]) {
      const pcs = leadDegrees(mode, "pentatonic").map((d) => MODES[mode][d - 1]);
      pcs.forEach((pc, i) => expect((pcs[(i + 1) % 5] - pc + 12) % 12).toBeGreaterThan(1));
    }
  });

  it("steps the lead keys through five degrees", () => {
    const degrees = leadDegrees("ionian", "pentatonic");
    expect([0, 1, 2, 3, 4, 5].map((i) => leadKey(i, { degrees }))).toEqual([1, 2, 3, 5, 6, 1].map((deg, i) => ({ deg, acc: 0, oct: i === 5 ? 1 : 0 })));
    expect(leadKey(0, { window: -1, degrees })).toEqual({ deg: 6, acc: 0, oct: -1 });
    expect(leadKey(0, { window: 5, octave: 1, degrees })).toEqual({ deg: 1, acc: 0, oct: 2 });
  });

  it("is stored on the lane and stamps the song", () => {
    const song = { ...newProject(), rails_version: 1 };
    expect(setLeadScale(song, "l_lead1", "full")).toBe(song);
    const next = setLeadScale(song, "l_lead1", "pentatonic");
    expect(next.lanes.find((l) => l.id === "l_lead1").lead_scale).toBe("pentatonic");
    expect(next.rails_version).toBe(2);
    expect(validateSong(next)).toMatchObject({ ok: true, readOnly: false });
  });

  it("keeps suggested and developed melodies on the five degrees, still on chord tones where it can", () => {
    for (const mode of ["ionian", "aeolian", "mixolydian", "dorian"]) {
      let song = newProject();
      let s = { chords: [], caret: 0 };
      for (const id of ["I", "V", "VI", "IV", "II", "VII", "III", "I"]) s = enter(s.chords, 8 * BAR, s.caret, id, BAR);
      Object.assign(song.sections.s_1, { chords: s.chords });
      song.mode = mode;
      song = setLeadScale(song, "l_lead1", "pentatonic");
      const section = keyed(song, song.sections.s_1), lane = song.lanes.find((l) => l.id === "l_lead1"), kept = leadDegrees(mode, "pentatonic");
      const chordPcs = (tick) => { const c = resolveChords(song, section).find((x) => tick >= x.start && tick < x.end).chord; return c.intervals.map((iv) => (c.rootPc + iv) % 12); };
      for (let seed = 1; seed <= 30; seed++) {
        const notes = suggestMelody(song, section, lane, seed);
        expect(notes.length).toBeGreaterThan(4);
        for (const n of notes) expect(kept).toContain(n.deg);
        const strong = notes.filter((n) => n.start % (BAR / 2) === 0);
        const onChord = strong.filter((n) => chordPcs(n.start).includes(leadPitch(n, section, lane.register) % 12));
        expect(strong.filter((n) => !onChord.includes(n)).map((n) => `${mode} seed ${seed} tick ${n.start} deg ${n.deg} oct ${n.oct}`)).toEqual([]);
        const motif = [{ start: 0, len: 480, deg: 1, acc: 0, oct: 0, vel: 96 }, { start: 480, len: 480, deg: 4, acc: 0, oct: 0, vel: 96 }, { start: 960, len: 960, deg: 7, acc: 0, oct: 0, vel: 96 }];
        for (const n of developMotif(song, section, lane, motif, seed)) expect(kept).toContain(n.deg);
      }
      expect(validateSong(editLead(song, 0, lane.id, addPassOp(suggestMelody(song, section, lane, 1)))).ok).toBe(true);
    }
  });
});
