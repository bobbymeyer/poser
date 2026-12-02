import { describe, it, expect } from "vitest";
import { newProject } from "../src/editor/template.js";
import { enter } from "../src/editor/chordOps.js";
import { setHold, setFeel } from "../src/editor/laneOps.js";
import { setSongKey } from "../src/editor/keyOps.js";
import { copyLinked, addSection } from "../src/editor/arrangeOps.js";
import { editLead } from "../src/editor/liveOps.js";
import { addPassOp, suggestMelody, harmonise, HARMONIES } from "../src/editor/composeOps.js";
import { makeVariants, keepVariant, dropVariants, variantCount, variantOf } from "../src/editor/variantOps.js";
import { resolveSong } from "../src/core/resolve.js";
import { exportMidi } from "../src/core/midi.js";
import { keyed, leadPitch } from "../src/core/theory.js";
import { validateSong } from "../src/core/validate.js";
import { RING_MAX, RAILS_VERSION } from "../src/core/rails.js";

const BAR = 1920, LEN = 8 * BAR;
function base() {
  let song = setSongKey(newProject(), { tonic: "C", mode: "ionian", bpm: 110 });
  let s = { chords: [], caret: 0 };
  for (const id of ["I", "V", "VI", "IV"]) s = enter(s.chords, LEN, s.caret, id, 2 * BAR);
  song.sections.s_1.chords = s.chords;
  return song;
}
const lead = (song) => song.lanes.find((l) => l.role === "lead");
const withMelody = (song, seed = 5) => editLead(song, 0, lead(song).id, addPassOp(suggestMelody(song, keyed(song, song.sections.s_1), lead(song), seed)));

describe("a second voice", () => {
  it("follows the line's rhythm a third or a sixth away, inside the register", () => {
    const song = base(), sec = keyed(song, song.sections.s_1), lane = lead(song);
    for (let seed = 1; seed <= 15; seed++) {
      const line = suggestMelody(song, sec, lane, seed);
      for (const how of Object.keys(HARMONIES)) {
        const voice = harmonise(song, sec, lane, line, how);
        expect(voice.map((n) => [n.start, n.len])).toEqual([...line].sort((a, b) => a.start - b.start).map((n) => [n.start, n.len]));
        const sorted = [...line].sort((a, b) => a.start - b.start);
        voice.forEach((v, i) => {
          const gap = Math.abs(leadPitch(v, sec, lane.register) - leadPitch(sorted[i], sec, lane.register)) % 12;
          expect([3, 4, 8, 9]).toContain(gap);
          const p = leadPitch(v, sec, lane.register);
          expect(p >= lane.register[0] && p <= lane.register[1]).toBe(true);
          expect(v.vel).toBeLessThan(sorted[i].vel);
        });
      }
    }
  });

  it("goes under the line when asked, and picks chord tones when it has a choice", () => {
    const song = base(), sec = keyed(song, song.sections.s_1), lane = lead(song);
    const n = (start, deg, oct = 1) => ({ start, len: 480, deg, acc: 0, oct, vel: 100 });
    // Over C major: under E the third below is C (a chord tone); under C the sixth below is E, the third below is A.
    const voice = harmonise(song, sec, lane, [n(0, 3), n(480, 1), n(960, 5)], "mixed_below");
    expect(voice.map((v) => v.deg)).toEqual([1, 3, 3]);
    for (const [i, v] of voice.entries()) expect(leadPitch(v, sec, lane.register)).toBeLessThan(leadPitch([n(0, 3), n(480, 1), n(960, 5)][i], sec, lane.register));
    expect(harmonise(song, sec, lane, [n(0, 3)], "third_above")[0].deg).toBe(5);
    expect(harmonise(song, sec, lane, [], "third_below")).toEqual([]);
  });

  it("keeps to a pentatonic lane's five notes", () => {
    const song = base(), sec = keyed(song, song.sections.s_1), lane = { ...lead(song), lead_scale: "pentatonic" };
    const line = suggestMelody(song, sec, lane, 3);
    for (const v of harmonise(song, sec, lane, line, "mixed_below")) expect([1, 2, 3, 5, 6]).toContain(v.deg);
  });
});

describe("four variants of a section", () => {
  it("adds trial copies after the section, each differing in one thing", () => {
    const song = withMelody(base());
    const { song: next, made } = makeVariants(song, 0, 11);
    expect(made.length).toBe(4);
    expect(new Set(made).size).toBe(4);
    expect(next.arrangement.length).toBe(song.arrangement.length + 4);
    expect(variantCount(next, "s_1")).toBe(4);
    expect(validateSong(next)).toMatchObject({ ok: true, readOnly: false });
    expect(next.rails_version).toBeGreaterThanOrEqual(7);
    expect(next.sections.s_1).toEqual(song.sections.s_1);
    const play = (s, i) => resolveSong(s).notes.filter((n) => n.instance === i).map((n) => [n.tick % LEN, n.lane, n.pitch, n.len, n.vel]);
    const original = play(next, 0);
    expect(original).toEqual(play(song, 0));
    const seen = new Set();
    for (let i = 1; i <= 4; i++) {
      const inst = next.arrangement[i], section = next.sections[inst.section];
      expect(section.variant_of).toBe("s_1");
      expect(section.name).toBe(`${song.sections.s_1.name} (${made[i - 1]})`);
      const notes = play(next, i);
      expect(notes).not.toEqual(original);
      // Only one lane differs from the original.
      const lanes = song.lanes.filter((l) => JSON.stringify(notes.filter((n) => n[1] === l.id)) !== JSON.stringify(original.filter((n) => n[1] === l.id)));
      expect(lanes.length).toBe(1);
      seen.add(JSON.stringify(notes));
    }
    expect(seen.size).toBe(4);
    expect(makeVariants(song, 0, 11).made).toEqual(made);
  });

  it("keeps one: it replaces the original everywhere and the rest go", () => {
    let song = copyLinked(withMelody(base()), 0); // s_1 plays twice
    const { song: next, made } = makeVariants(song, 0, 4);
    const pick = 2, inst = next.arrangement[pick], chosen = next.sections[inst.section];
    const { song: kept, index } = keepVariant(next, pick);
    expect(index).toBe(0);
    expect(kept.arrangement.length).toBe(song.arrangement.length);
    expect(kept.arrangement.map((a) => a.section)).toEqual(["s_1", "s_1"]);
    expect(Object.keys(kept.sections)).toEqual(["s_1"]);
    expect(kept.sections.s_1.name).toBe(song.sections.s_1.name);
    expect(kept.sections.s_1.variant_of).toBeUndefined();
    expect(kept.sections.s_1.clips).toEqual(chosen.clips);
    expect(kept.arrangement[0].leads).toEqual(inst.leads);
    expect(validateSong(kept).ok).toBe(true);
    expect(made.length).toBeGreaterThan(0);
    // No pattern is left behind by the variants that went.
    const used = new Set(Object.values(kept.sections).flatMap((s) => Object.values(s.clips).flat().map((c) => c.pattern)));
    for (const id of Object.keys(kept.patterns)) expect(used.has(id)).toBe(true);
    // Keeping a section that is not a variant does nothing.
    expect(keepVariant(song, 0).song).toBe(song);
  });

  it("discards them all and leaves the song as it was", () => {
    const song = withMelody(base());
    const { song: next } = makeVariants(song, 0, 9);
    const back = dropVariants(next, "s_1");
    expect(back.arrangement).toEqual(song.arrangement);
    expect(back.sections).toEqual(song.sections);
    expect(back.patterns).toEqual(song.patterns);
    expect(variantOf(next, next.arrangement[1].section)).toBe("s_1");
    expect(dropVariants(song, "s_1")).toBe(song);
  });

  it("gives a different set on another seed, and none when nothing can change", () => {
    const song = withMelody(base());
    const sets = new Set([1, 2, 3, 4, 5, 6].map((seed) => makeVariants(song, 0, seed).made.join("|")));
    expect(sets.size).toBeGreaterThan(1);
    const bare = { ...song, lanes: [], sections: { s_1: { ...song.sections.s_1, clips: {} } }, arrangement: [{ ...song.arrangement[0], leads: {} }] };
    expect(makeVariants(bare, 0, 1)).toEqual({ song: bare, made: [] });
  });
});

describe("notes ringing over a section's end", () => {
  function two() {
    let song = base();
    const lane = lead(song), n = (start, len, deg) => ({ start, len, deg, acc: 0, oct: 0, vel: 100 });
    song = copyLinked(song, 0);
    // First time through: a last note held to the very end. Second time: the line starts on beat 3.
    song = editLead(song, 0, lane.id, addPassOp([n(0, 480, 1), n(LEN - 960, 960, 5)]));
    song = editLead(song, 1, lane.id, addPassOp([n(960, 480, 3), n(LEN - 480, 480, 1)]));
    return { ...song, rails_version: 1 };
  }
  const of = (song, laneId) => resolveSong(song).notes.filter((n) => n.lane === laneId);

  it("is a lane setting, rails version 7", () => {
    const song = two(), id = lead(song).id;
    expect(RAILS_VERSION).toBeGreaterThanOrEqual(7);
    expect(setHold(song, id, "cut")).toBe(song);
    expect(setHold(song, id, "forever")).toBe(song);
    const ring = setHold(song, id, "ring");
    expect(ring.rails_version).toBe(7);
    expect(validateSong(ring)).toMatchObject({ ok: true, readOnly: false });
    expect(of(setHold(ring, id, "cut"), id)).toEqual(of(song, id));
  });

  it("holds a note that reaches the end until the lane's next note, and only that note", () => {
    const song = two(), id = lead(song).id;
    const cut = of(song, id), ring = of(setHold(song, id, "ring"), id);
    expect(ring.length).toBe(cut.length);
    const last = ring.find((n) => n.tick === LEN - 960);
    expect(last.len).toBe(960 + 960); // to the next section's first lead note, on beat 3
    for (const n of ring.filter((x) => x !== last)) expect(n.len).toBe(cut.find((c) => c.tick === n.tick).len);
    expect(ring.every((n) => !("toEnd" in n))).toBe(true);
    // The song's last note still stops at the end of the song.
    expect(Math.max(...ring.map((n) => n.tick + n.len))).toBe(2 * LEN);
    expect(resolveSong(setHold(song, id, "ring")).totalTicks).toBe(resolveSong(song).totalTicks);
    expect(exportMidi(setHold(song, id, "ring"))).not.toEqual(exportMidi(song));
  });

  it("rings for a bar at most when the lane is silent in the next section", () => {
    let song = two();
    const id = lead(song).id;
    song = editLead(song, 1, id, () => []);
    const last = of(setHold(song, id, "ring"), id).find((n) => n.tick === LEN - 960);
    expect(last.len).toBe(960 + RING_MAX);
  });

  it("works with a feel, and leaves a pad alone when the next section starts with a chord", () => {
    const song = two(), id = lead(song).id;
    const loose = setFeel(setHold(song, id, "ring"), id, "loose"), last = of(loose, id).filter((n) => n.instance === 0).at(-1);
    const next = of(loose, id).find((n) => n.instance === 1);
    expect(last.tick + last.len).toBe(next.tick);
    const pad = of(setHold(song, "l_pad", "ring"), "l_pad");
    expect(pad).toEqual(of(song, "l_pad"));
    // The kit never rings.
    expect(of(setHold(song, "l_kit", "ring"), "l_kit")).toEqual(of(song, "l_kit"));
  });
});
