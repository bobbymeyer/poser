import { describe, it, expect } from "vitest";
import { newProject } from "../src/editor/template.js";
import { enter } from "../src/editor/chordOps.js";
import { setFeel } from "../src/editor/laneOps.js";
import { setSongKey } from "../src/editor/keyOps.js";
import { editLead, restrikeOp } from "../src/editor/liveOps.js";
import { addPassOp, suggestMelody, developMotif, melodyFaults, motifSpan, LEAPS } from "../src/editor/composeOps.js";
import { strikes, heldNotes, restrikePattern, ticksIn, notesOf } from "../src/editor/patternOps.js";
import { resolveSong } from "../src/core/resolve.js";
import { keyed, leadPitch } from "../src/core/theory.js";
import { validateSong } from "../src/core/validate.js";
import { FEELS, SLIP, RAILS_VERSION } from "../src/core/rails.js";

const BAR = 1920, LEN = 8 * BAR;
function base(mode = "ionian") {
  let song = newProject();
  song = setSongKey(song, { tonic: "C", mode, bpm: 110 });
  let s = { chords: [], caret: 0 };
  for (const id of ["I", "V", "VI", "IV"]) s = enter(s.chords, LEN, s.caret, id, 2 * BAR);
  song.sections.s_1.chords = s.chords;
  return song;
}
const lead = (song) => song.lanes.find((l) => l.role === "lead");
const of = (song, laneId) => resolveSong(song).notes.filter((n) => n.lane === laneId);

describe("melody rules", () => {
  it("writes melodies that keep the rules, at every leap setting", () => {
    const song = base(), sec = keyed(song, song.sections.s_1), lane = lead(song);
    for (const leap of Object.keys(LEAPS)) for (const density of ["sparse", "medium", "busy"]) for (let seed = 1; seed <= 25; seed++) {
      const notes = suggestMelody(song, sec, lane, seed, { leap, density });
      expect(notes.length).toBeGreaterThan(4);
      expect(melodyFaults(song, sec, lane, notes, { leap })).toEqual([]);
      // Within a phrase no move is wider than the setting, and none is a tritone.
      const line = [...notes].sort((a, b) => a.start - b.start);
      for (let i = 1; i < line.length; i++) {
        if (line[i].start - (line[i - 1].start + line[i - 1].len) >= 480) continue;
        const size = Math.abs(leadPitch(line[i], sec, lane.register) - leadPitch(line[i - 1], sec, lane.register));
        expect(size).toBeLessThanOrEqual(LEAPS[leap]);
        expect(size).not.toBe(6);
      }
    }
  });

  it("uses the wider leaps only when they are allowed", () => {
    const song = base(), sec = keyed(song, song.sections.s_1), lane = lead(song);
    const widest = (leap) => {
      let max = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const line = suggestMelody(song, sec, lane, seed, { leap }).sort((a, b) => a.start - b.start);
        for (let i = 1; i < line.length; i++) if (line[i].start === line[i - 1].start + line[i - 1].len)
          max = Math.max(max, Math.abs(leadPitch(line[i], sec, lane.register) - leadPitch(line[i - 1], sec, lane.register)));
      }
      return max;
    };
    expect(widest("fourth")).toBeLessThanOrEqual(5);
    expect(widest("octave")).toBeGreaterThan(7);
  });

  it("names the rules a melody breaks", () => {
    const song = base(), sec = keyed(song, song.sections.s_1), lane = lead(song);
    const n = (start, deg, oct = 0) => ({ start, len: 480, deg, acc: 0, oct, vel: 90 });
    const rules = (notes, opts) => melodyFaults(song, sec, lane, notes, opts).map((f) => f.rule);
    expect(rules([n(0, 1), n(480, 2), n(960, 3)])).toEqual([]);
    expect(rules([n(0, 7), n(480, 1, 1)])).toEqual([]);          // 7 rises to 1
    expect(rules([n(0, 7), n(480, 6)])).toEqual(["tendency"]);
    expect(rules([n(0, 4), n(480, 3)])).toEqual([]);             // 4 falls to 3
    expect(rules([n(0, 4), n(480, 5)])).toEqual(["tendency"]);
    expect(rules([n(0, 4), n(480, 7)])).toEqual(["tritone", "tendency"]);
    expect(rules([n(0, 1), n(480, 5), n(960, 6)])).toEqual(["leap"]); // a leap up, then on up
    expect(rules([n(0, 1), n(480, 5), n(960, 3)])).toEqual([]);
    expect(rules([n(0, 1), n(480, 1, 1)])).toEqual(["wide"]);
    expect(rules([n(0, 1), n(480, 1, 1)], { leap: "octave" })).toEqual([]);
    // After a rest of a beat a new phrase starts, and only more than an octave counts.
    expect(rules([n(0, 7), n(1440, 3)])).toEqual([]);
    // Aeolian has no leading note and its 4th is a whole tone above its 3rd, so neither pulls.
    const minor = base("aeolian"), msec = keyed(minor, minor.sections.s_1);
    expect(melodyFaults(minor, msec, lead(minor), [n(0, 7), n(480, 6), n(960, 4), n(1440, 5)])).toEqual([]);
  });

  it("keeps the motif and the rules when it develops one", () => {
    const song = base(), sec = keyed(song, song.sections.s_1), lane = lead(song);
    const motif = [0, 480, 960, 1440].map((start, i) => ({ start, len: 480, deg: [1, 2, 3, 5][i], acc: 0, oct: 0, vel: 90, pass: 1 }));
    for (let seed = 1; seed <= 20; seed++) {
      const rest = developMotif(song, sec, lane, motif, seed);
      expect(rest.length).toBeGreaterThan(0);
      expect(Math.min(...rest.map((x) => x.start))).toBeGreaterThanOrEqual(motifSpan(sec, motif).fillFrom);
      expect(melodyFaults(song, sec, lane, [...motif, ...rest])).toEqual([]);
      expect(developMotif(song, sec, lane, motif, seed)).toEqual(rest);
    }
  });
});

describe("drifting and live feels", () => {
  it("are rails version 6 and validate", () => {
    const song = { ...base(), rails_version: 1 };
    expect(RAILS_VERSION).toBeGreaterThanOrEqual(6);
    expect(setFeel(song, "l_kit", "loose").rails_version).toBe(2);
    for (const feel of ["drifting", "live"]) {
      const next = setFeel(song, "l_kit", feel);
      expect(next.rails_version).toBe(6);
      expect(validateSong(next)).toMatchObject({ ok: true, readOnly: false });
    }
    expect(setFeel(song, "l_kit", "sloppy")).toBe(song);
  });

  it("drifts slowly: neighbouring beats move alike, far ones differently", () => {
    const song = base(), plain = of(song, "l_kit"), played = of(setFeel(song, "l_kit", "drifting"), "l_kit");
    expect(played.length).toBe(plain.length);
    const feel = FEELS.drifting;
    // The average shift of each bar's notes: the jitter averages out, the drift does not.
    const shift = Array.from({ length: 8 }, (_, bar) => {
      const d = plain.map((n, i) => [n.tick, played[i].tick - n.tick]).filter(([t]) => Math.floor(t / BAR) === bar).map(([, x]) => x);
      return d.reduce((a, b) => a + b, 0) / d.length;
    });
    for (const [i, n] of plain.entries()) expect(Math.abs(played[i].tick - n.tick)).toBeLessThanOrEqual(feel.time + feel.drift + 1);
    expect(Math.max(...shift) - Math.min(...shift)).toBeGreaterThan(4);
    // With no drift the bars' average shifts stay near zero.
    const loose = of(setFeel(song, "l_kit", "light"), "l_kit");
    const flat = Array.from({ length: 8 }, (_, bar) => {
      const d = plain.map((n, i) => [n.tick, loose[i].tick - n.tick]).filter(([t]) => Math.floor(t / BAR) === bar).map(([, x]) => x);
      return d.reduce((a, b) => a + b, 0) / d.length;
    });
    expect(Math.max(...flat) - Math.min(...flat)).toBeLessThan(Math.max(...shift) - Math.min(...shift));
  });

  it("slips a few off-beat notes when live, never one on the beat, and never drops a lead note", () => {
    let song = base();
    const lane = lead(song);
    song = editLead(song, 0, lane.id, addPassOp(suggestMelody(song, keyed(song, song.sections.s_1), lane, 7, { density: "busy" })));
    let dropped = 0, late = 0;
    for (const id of ["l_kit", "l_bass", "l_pad", lane.id]) {
      const plain = of(song, id), played = of(setFeel(song, id, "live"), id);
      dropped += plain.length - played.length;
      if (id === lane.id) expect(played.length).toBe(plain.length);
      const reach = FEELS.live.time + FEELS.live.drift + 1;
      // Every note on a beat is still there, near its place.
      for (const n of plain.filter((x) => x.tick % 480 === 0))
        expect(played.some((p) => p.pitch === n.pitch && Math.abs(p.tick - n.tick) <= reach)).toBe(true);
      late += played.filter((p) => !plain.some((n) => n.pitch === p.pitch && Math.abs(p.tick - n.tick) <= reach)).length;
      expect(played.length).toBeGreaterThan(plain.length * 0.85);
      expect(of(setFeel(song, id, "live"), id)).toEqual(played);
    }
    expect(dropped + late).toBeGreaterThan(0);
    expect(SLIP.late).toBeGreaterThan(FEELS.live.time + FEELS.live.drift);
  });
});

describe("striking held notes again", () => {
  it("cuts a length into strikes with a shape", () => {
    expect(strikes(8, 2, 100).map((p) => [p.at, p.len])).toEqual([[0, 2], [2, 2], [4, 2], [6, 2]]);
    expect(strikes(7, 2, 100).map((p) => [p.at, p.len])).toEqual([[0, 2], [2, 2], [4, 2], [6, 1]]);
    expect(strikes(9, 4, 100).map((p) => [p.at, p.len])).toEqual([[0, 4], [4, 5]]);
    expect(strikes(3, 4, 100)).toEqual([{ at: 0, len: 3, vel: 100 }]);
    expect(strikes(8, 2, 100, "pulse").map((p) => p.vel)).toEqual([100, 82, 82, 82]);
    const fade = strikes(8, 2, 100, "fade").map((p) => p.vel), swell = strikes(8, 2, 100, "swell").map((p) => p.vel);
    expect(fade[0]).toBe(100); expect(fade.at(-1)).toBe(60);
    expect(swell.at(-1)).toBe(100); expect(swell[0]).toBe(62);
    for (let i = 1; i < 4; i++) { expect(fade[i]).toBeLessThan(fade[i - 1]); expect(swell[i]).toBeGreaterThan(swell[i - 1]); }
  });

  it("finds and re-strikes a pattern's held notes, leaving short ones alone", () => {
    const pattern = { kind: "pitched", role: "pad", meter: "4/4", bars: 2, grid: "1/8", loop: true, steps: [
      { step: 0, tones: [0, 1, 2], len: 16, vel: 80 },
      { step: 4, tones: [3], len: 2, vel: 70 },
    ] };
    const min = ticksIn(2, 110); // 1760 ticks: a little under a bar
    expect(Math.round(min)).toBe(1760);
    expect(heldNotes(pattern, min).length).toBe(3);
    const cut = restrikePattern(pattern, min, "fade", 960), notes = notesOf(cut);
    expect(notes.filter((n) => n.tone === 0).map((n) => [n.step, n.len])).toEqual([[0, 4], [4, 4], [8, 4], [12, 4]]);
    expect(notes.filter((n) => n.tone === 3)).toEqual([{ step: 4, tone: 3, len: 2, vel: 70, oct: 0 }]);
    expect(notes.filter((n) => n.tone === 1).map((n) => n.vel)).toEqual(strikes(16, 4, 80, "fade").map((p) => p.vel));
    expect(heldNotes(cut, min)).toEqual([]);
    expect(restrikePattern(cut, min, "fade", 960)).toBe(cut);
    // Stagger: the chord's notes come in lowest first and end together.
    const stag = notesOf(restrikePattern(pattern, min, "stagger", 480)).filter((n) => n.tone < 3);
    expect(stag.map((n) => [n.tone, n.step, n.step + n.len])).toEqual([[0, 0, 16], [1, 2, 16], [2, 4, 16]]);
    const drum = { kind: "drum", meter: "4/4", bars: 1, grid: "1/16", loop: true, hits: [] };
    expect(restrikePattern(drum, min)).toBe(drum);
  });

  it("re-strikes lead notes in their pass, the chosen ones or all the long ones", () => {
    const list = [
      { start: 0, len: 1920, deg: 1, acc: 0, oct: 0, vel: 100, pass: 2 },
      { start: 1920, len: 480, deg: 2, acc: 0, oct: 0, vel: 90, pass: 2 },
      { start: 2400, len: 1440, deg: 3, acc: 0, oct: 0, vel: 90, pass: 3 },
    ];
    const all = restrikeOp([], 1760, "pulse", 480)(list);
    expect(all.map((n) => [n.start, n.len, n.deg, n.vel, n.pass])).toEqual([
      [0, 480, 1, 100, 2], [480, 480, 1, 82, 2], [960, 480, 1, 82, 2], [1440, 480, 1, 82, 2], [1920, 480, 2, 90, 2], [2400, 1440, 3, 90, 3],
    ]);
    expect(restrikeOp([2], 960, "swell", 480)(list).filter((n) => n.deg === 3).map((n) => n.vel)).toEqual(strikes(1440, 480, 90, "swell").map((p) => p.vel));
    expect(restrikeOp([1], 960, "pulse", 480)(list)).toBe(list);
  });
});
