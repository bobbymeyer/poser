import { describe, it, expect } from "vitest";
import { tile, follows, retile, setProgression, setOwnChords, followSong, adoptProgression } from "../src/editor/progressionOps.js";
import { generateSong, rerollChords, rerollProgression, FORMS, STYLES } from "../src/editor/generate.js";
import { setBars } from "../src/editor/patternOps.js";
import { validateSong, loadSong } from "../src/core/index.js";

const BAR = 1920;
const ids = (chords) => chords.map((c) => c.chord).join(" ");
const prog = { bars: 4, chords: [{ start: 0, len: 2 * BAR, chord: "I" }, { start: 2 * BAR, len: 2 * BAR, chord: "V", ext: 7 }] };

describe("the song's chord progression", () => {
  it("is laid out round and round, and cut off at the end", () => {
    expect(tile(prog, 8 * BAR).map((c) => [c.start / BAR, c.len / BAR, c.chord])).toEqual([[0, 2, "I"], [2, 2, "V"], [4, 2, "I"], [6, 2, "V"]]);
    expect(tile(prog, 3 * BAR).map((c) => [c.start / BAR, c.len / BAR, c.chord])).toEqual([[0, 2, "I"], [2, 1, "V"]]);
    expect(tile(prog, 8 * BAR)[1].ext).toBe(7);
    expect(tile({ bars: 4, chords: [] }, 8 * BAR)).toEqual([]);
  });

  it("a generated song has one, and the verse follows it in every style and form", () => {
    for (const style of Object.keys(STYLES)) for (const form of FORMS) {
      const song = generateSong({ style, form: form.id, seed: 7 });
      expect(validateSong(song)).toMatchObject({ ok: true });
      expect(song.progression.chords.length).toBeGreaterThan(0);
      expect(follows(song, "s_verse")).toBe(true);
      expect(song.sections.s_verse.chords).toEqual(tile(song.progression, 8 * BAR));
      expect(retile(song)).toBe(song); // every follower already holds the progression
    }
  });

  it("changing it changes the sections that follow, and leaves the ones with their own chords", () => {
    const song = generateSong({ form: "full", seed: 3 });
    const own = Object.keys(song.sections).filter((sid) => !follows(song, sid));
    expect(own).toContain("s_outro");
    const next = setProgression(song, { chords: prog.chords, bars: 4 });
    expect(ids(next.sections.s_verse.chords)).toBe("I V I V");
    for (const sid of own) expect(next.sections[sid].chords).toBe(song.sections[sid].chords);
    expect(validateSong(next)).toMatchObject({ ok: true });
    expect(setProgression(next, { bars: 4 })).toBe(next);
  });

  it("a section goes its own way when its chords are changed, and can come back", () => {
    const song = generateSong({ form: "short", seed: 5 });
    const mine = [{ start: 0, len: 8 * BAR, chord: "IV" }];
    const away = setOwnChords(song, "s_verse", mine);
    expect(follows(away, "s_verse")).toBe(false);
    const moved = setProgression(away, { chords: prog.chords, bars: 4 });
    expect(moved.sections.s_verse.chords).toEqual(mine);
    const back = followSong(moved, "s_verse");
    expect(follows(back, "s_verse")).toBe(true);
    expect(ids(back.sections.s_verse.chords)).toBe("I V I V");
    expect(followSong(back, "s_verse")).toBe(back);
    expect(follows(rerollChords(back, "s_verse", 9), "s_verse")).toBe(false);
  });

  it("a following section is laid out again when its length changes", () => {
    const song = setProgression(generateSong({ form: "loop", seed: 2 }), { chords: prog.chords, bars: 4 });
    const longer = retile(setBars(song, "s_verse", 10));
    expect(ids(longer.sections.s_verse.chords)).toBe("I V I V I");
    expect(longer.sections.s_verse.chords.at(-1)).toMatchObject({ start: 8 * BAR, len: 2 * BAR });
  });

  it("another progression is a different one, with the followers moved onto it", () => {
    const song = generateSong({ form: "full", seed: 11 });
    const next = rerollProgression(song, 4);
    expect(ids(next.progression.chords)).not.toBe(ids(song.progression.chords));
    expect(next.sections.s_verse.chords).toEqual(tile(next.progression, 8 * BAR));
    expect(next.sections.s_outro.chords).toBe(song.sections.s_outro.chords);
    expect(validateSong(next)).toMatchObject({ ok: true });
  });

  it("an older song has none until it adopts one from a section", () => {
    const { progression, ...old } = generateSong({ form: "full", seed: 6 });
    old.format_version = 3;
    for (const s of Object.values(old.sections)) delete s.own_chords;
    const opened = loadSong(old);
    expect(opened).toMatchObject({ ok: true, migratedFrom: 3 });
    expect(opened.song.progression).toBeUndefined();
    expect(follows(opened.song, "s_verse")).toBe(false);
    expect(setOwnChords(opened.song, "s_verse", prog.chords).sections.s_verse.own_chords).toBeUndefined();
    const adopted = adoptProgression(opened.song, "s_verse");
    expect(follows(adopted, "s_verse")).toBe(true);
    expect(follows(adopted, "s_outro")).toBe(false);
    expect(validateSong(adopted)).toMatchObject({ ok: true });
  });
});
