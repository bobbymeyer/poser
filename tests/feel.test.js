import { describe, it, expect } from "vitest";
import { newProject } from "../src/editor/template.js";
import { enter } from "../src/editor/chordOps.js";
import { setFeel } from "../src/editor/laneOps.js";
import { editLead, shapeOp, CURVES } from "../src/editor/liveOps.js";
import { addPassOp, suggestMelody } from "../src/editor/composeOps.js";
import { resolveSong } from "../src/core/resolve.js";
import { exportMidi } from "../src/core/midi.js";
import { validateSong } from "../src/core/validate.js";
import { FEELS, RAILS_VERSION } from "../src/core/rails.js";

const BAR = 1920, LEN = 8 * BAR;
function base() {
  let song = newProject();
  let s = { chords: [], caret: 0 };
  for (const id of ["I", "V", "VI", "IV"]) s = enter(s.chords, LEN, s.caret, id, 2 * BAR);
  song.sections.s_1.chords = s.chords;
  const lane = song.lanes.find((l) => l.role === "lead");
  song = editLead(song, 0, lane.id, addPassOp(suggestMelody(song, song.sections.s_1, lane, 7)));
  return { ...song, rails_version: 1 };
}
const of = (song, laneId) => resolveSong(song).notes.filter((n) => n.lane === laneId);

describe("lane feel", () => {
  it("leaves a song alone until a feel is chosen, and marks the song when one is", () => {
    const song = base();
    expect(setFeel(song, "l_kit", "exact")).toBe(song);
    const loose = setFeel(song, "l_kit", "loose");
    expect(loose.lanes.find((l) => l.id === "l_kit").feel).toBe("loose");
    expect(loose.rails_version).toBe(2);
    expect(RAILS_VERSION).toBeGreaterThanOrEqual(2);
    expect(validateSong(loose)).toMatchObject({ ok: true, readOnly: false });
    expect(of(setFeel(loose, "l_kit", "exact"), "l_kit")).toEqual(of(song, "l_kit"));
    const bad = structuredClone(loose);
    bad.lanes[0].feel = "sloppy";
    expect(validateSong(bad).ok).toBe(false);
  });

  it("moves notes a little in time and velocity, within the preset, and only on that lane", () => {
    const song = base();
    for (const laneId of ["l_kit", "l_bass", "l_pad", "l_lead1"]) for (const feel of ["light", "loose"]) {
      const plain = of(song, laneId), played = of(setFeel(song, laneId, feel), laneId);
      expect(played.length).toBe(plain.length);
      const key = (n) => `${n.tick}|${n.pitch}|${n.vel}`;
      expect(played.map(key)).not.toEqual(plain.map(key));
      // Match each played note to the plain note nearest it on the same pitch.
      for (const n of played) {
        const near = plain.filter((p) => p.pitch === n.pitch).sort((a, b) => Math.abs(a.tick - n.tick) - Math.abs(b.tick - n.tick))[0];
        expect(Math.abs(near.tick - n.tick)).toBeLessThanOrEqual(FEELS[feel].time);
        expect(n.tick >= 0 && n.tick < LEN && n.len >= 1 && n.vel >= 1 && n.vel <= 127).toBe(true);
      }
      for (const other of ["l_kit", "l_bass", "l_pad"].filter((x) => x !== laneId)) expect(of(setFeel(song, laneId, feel), other)).toEqual(of(song, other));
    }
  });

  it("plays the same way every time, and the same in the MIDI file", () => {
    const song = setFeel(setFeel(base(), "l_kit", "loose"), "l_bass", "light");
    expect(resolveSong(song).notes).toEqual(resolveSong(structuredClone(song)).notes);
    expect(exportMidi(song)).toEqual(exportMidi(structuredClone(song)));
    expect(exportMidi(song)).not.toEqual(exportMidi(base()));
  });

  it("keeps notes that start together together, and never overlaps a pitch with itself", () => {
    const song = base(), loose = setFeel(setFeel(song, "l_pad", "loose"), "l_bass", "loose");
    const starts = (notes) => new Set(notes.map((n) => n.tick)).size;
    expect(starts(of(loose, "l_pad"))).toBe(starts(of(song, "l_pad")));
    for (const laneId of ["l_pad", "l_bass"]) {
      const last = new Map();
      for (const n of of(loose, laneId)) {
        const prev = last.get(n.pitch);
        if (prev && prev.tick < n.tick) expect(prev.tick + prev.len).toBeLessThanOrEqual(n.tick);
        last.set(n.pitch, n);
      }
    }
  });

  it("still tells the lead roll which stored note a played note came from", () => {
    const song = setFeel(base(), "l_lead1", "loose");
    const stored = song.arrangement[0].leads.l_lead1.notes.map((n) => n.start).sort((a, b) => a - b);
    const lead = of(song, "l_lead1");
    expect(lead.length).toBeGreaterThan(0);
    for (const n of lead) expect(stored).toContain(n.from);
    expect(lead.some((n) => n.from !== n.tick)).toBe(true);
  });
});

describe("shaping velocity", () => {
  const notes = [0, 480, 960, 1440, 1920].map((start) => ({ start, len: 240, deg: 1, acc: 0, oct: 0, vel: 100, pass: 1 }));
  const vels = (list) => list.map((n) => n.vel);
  it("ramps from the first note to the last", () => {
    expect(vels(shapeOp([0, 1, 2, 3, 4], 40, 120)(notes))).toEqual([40, 60, 80, 100, 120]);
    expect(vels(shapeOp([0, 1, 2, 3, 4], 120, 40)(notes))).toEqual([120, 100, 80, 60, 40]);
    expect(vels(shapeOp([1, 3], 10, 90)(notes))).toEqual([100, 10, 100, 90, 100]);
  });
  it("bends with the curve, keeping both ends", () => {
    const late = vels(shapeOp([0, 1, 2, 3, 4], 40, 120, "late")(notes)), early = vels(shapeOp([0, 1, 2, 3, 4], 40, 120, "early")(notes));
    expect([late[0], late[4], early[0], early[4]]).toEqual([40, 120, 40, 120]);
    expect(late[2]).toBeLessThan(80);
    expect(early[2]).toBeGreaterThan(80);
    expect(Object.keys(CURVES)).toEqual(["even", "late", "early"]);
  });
  it("gives notes that start together one velocity, clamps, and needs two notes", () => {
    const chord = [...notes, { ...notes[4], deg: 3 }];
    expect(vels(shapeOp([0, 4, 5], 1, 300)(chord)).slice(4)).toEqual([127, 127]);
    expect(shapeOp([2], 1, 127)(notes)).toBe(notes);
    expect(vels(shapeOp([0, 1], 50, 90)([notes[0], { ...notes[0], deg: 5 }]))).toEqual([50, 50]);
  });
});
