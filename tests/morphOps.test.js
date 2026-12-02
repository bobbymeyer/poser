import { describe, it, expect } from "vitest";
import { morphPattern, morphLane, morphTargets, notesOf, lanePatterns, stepCount } from "../src/editor/patternOps.js";
import { newProject, starterProject } from "../src/editor/template.js";
import { addSection } from "../src/editor/arrangeOps.js";
import { validateSong } from "../src/core/validate.js";
import { resolveSong } from "../src/core/resolve.js";
import { FACTORY } from "../src/factory/patterns.js";

const drum = (hits, extra = {}) => ({ kind: "drum", name: "d", meter: "4/4", bars: 1, grid: "1/16", loop: "bar", hits, ...extra });
const pitched = (steps, extra = {}) => ({ kind: "pitched", name: "p", meter: "4/4", bars: 1, grid: "1/8", loop: "bar", steps, ...extra });
const pad = (p, n, bar, per = 16) => p.hits.filter((h) => h.pad === n && h.step >= bar * per && h.step < (bar + 1) * per).map((h) => h.step - bar * per);
const four = drum([0, 4, 8, 12].map((step) => ({ step, pad: 1, lv: "n" })));
const three = drum([0, 6, 11].map((step) => ({ step, pad: 1, lv: "a" })));

describe("morphing drum patterns", () => {
  it("starts as the first pattern and ends as the second", () => {
    const m = morphPattern(four, three, 5);
    expect(m).toMatchObject({ kind: "drum", bars: 5, grid: "1/16", meter: "4/4", name: "d → d" });
    expect(pad(m, 1, 0)).toEqual([0, 4, 8, 12]);
    expect(pad(m, 1, 4)).toEqual([0, 6, 11]);
    expect(m.hits.filter((h) => h.step < 16).every((h) => h.lv === "n")).toBe(true);
    expect(m.hits.filter((h) => h.step >= 64).every((h) => h.lv === "a")).toBe(true);
    expect(m.hits.every((h) => h.step >= 0 && h.step < stepCount(m))).toBe(true);
  });

  it("moves gradually: hits slide from their old places to their new ones", () => {
    const m = morphPattern(four, three, 6), bars = [0, 1, 2, 3, 4, 5].map((b) => pad(m, 1, b));
    expect(bars[0]).toEqual([0, 4, 8, 12]);
    expect(bars[5]).toEqual([0, 6, 11]);
    expect(new Set(bars.map((b) => b.join())).size).toBeGreaterThan(3);
    // The second hit only ever moves later (4 towards 6), and the bar never has more than four hits or fewer than three.
    for (let i = 1; i < 6; i++) expect(bars[i][1]).toBeGreaterThanOrEqual(bars[i - 1][1]);
    expect(bars.every((b) => b[0] === 0 && b.length >= 3 && b.length <= 4)).toBe(true);
  });

  it("keeps a pad both patterns play alike, and fades pads only one of them has", () => {
    const a = drum([...four.hits, ...[0, 2, 4, 6, 8, 10, 12, 14].map((step) => ({ step, pad: 3, lv: step % 4 ? "g" : "n" }))]);
    const b = drum([...four.hits, { step: 4, pad: 2, lv: "a" }, { step: 12, pad: 2, lv: "a" }]);
    const m = morphPattern(a, b, 5);
    for (let bar = 0; bar < 5; bar++) expect(pad(m, 1, bar)).toEqual([0, 4, 8, 12]);
    expect([0, 1, 2, 3, 4].map((bar) => pad(m, 3, bar).length)).toEqual([8, 6, 4, 2, 0]);
    expect(pad(m, 3, 2)).toEqual([0, 4, 8, 12]); // ghosts go first
    expect([0, 1, 2, 3, 4].map((bar) => pad(m, 2, bar).length)).toEqual([0, 1, 1, 2, 2]);
  });

  it("mixes different grids and lengths, and refuses different kinds or meters", () => {
    const eighths = drum([0, 2, 4, 6].map((step) => ({ step, pad: 1, lv: "n" })), { grid: "1/8" });
    const m = morphPattern(eighths, three, 3);
    expect(m.grid).toBe("1/16");
    expect(pad(m, 1, 0)).toEqual([0, 4, 8, 12]);
    expect(pad(m, 1, 2)).toEqual([0, 6, 11]);
    const two = drum([0, 20].map((step) => ({ step, pad: 1, lv: "n" })), { bars: 2 });
    expect(morphPattern(four, two, 4).bars).toBe(4);
    expect(pad(morphPattern(four, two, 4), 1, 3)).toEqual([4]); // the second bar of the two-bar target
    expect(morphPattern(four, pitched([]), 4)).toBe(null);
    expect(morphPattern(four, { ...three, meter: "3/4" }, 4)).toBe(null);
    expect(pad(morphPattern(four, three, 1), 1, 0).length).toBeGreaterThan(0);
  });
});

describe("morphing pitched patterns", () => {
  const low = pitched([0, 2, 4, 6].map((step) => ({ step, tones: [1], len: 1, vel: 70 })));
  const high = pitched([{ step: 0, tones: [5, 7], len: 4, vel: 110, oct: 1 }, { step: 4, tones: [5, 7], len: 4, vel: 110, oct: 1 }]);
  const bar = (m, k) => notesOf(m).filter((n) => n.step >= k * 8 && n.step < (k + 1) * 8).map((n) => ({ ...n, step: n.step - k * 8 }));

  it("starts as the first pattern and ends as the second, with everything between in between", () => {
    const m = morphPattern(low, high, 5);
    expect(bar(m, 0)).toEqual(notesOf(low));
    expect(bar(m, 4)).toEqual(notesOf(high));
    const mid = bar(m, 2);
    expect(mid.every((n) => n.tone >= 1 && n.tone <= 7 && n.vel === 90)).toBe(true);
    expect(Math.max(...mid.map((n) => n.tone))).toBeGreaterThan(1);
    const avg = (k, f) => { const ns = bar(m, k); return ns.reduce((s, n) => s + f(n), 0) / ns.length; };
    for (let k = 1; k < 5; k++) {
      expect(avg(k, (n) => n.vel)).toBeGreaterThanOrEqual(avg(k - 1, (n) => n.vel));
      expect(avg(k, (n) => n.len)).toBeGreaterThanOrEqual(avg(k - 1, (n) => n.len));
    }
    expect(notesOf(m).every((n) => n.step + n.len <= stepCount(m) && n.len >= 1)).toBe(true);
  });

  it("gives an empty pattern when either side has no notes", () => {
    expect(morphPattern(low, pitched([]), 4).steps).toEqual([]);
  });

  it("works on every pair of factory patterns that can be mixed, and the result is valid in a song", () => {
    const song = newProject(), pats = FACTORY.map((e) => e.pattern);
    let made = 0;
    for (const a of pats) for (const b of pats) {
      const m = morphPattern(a, b, 4);
      if (a.kind !== b.kind || a.meter !== b.meter) { expect(m).toBe(null); continue; }
      made++;
      const lane = song.lanes.find((l) => (l.role === "kit") === (a.kind === "drum"));
      const next = { ...song, patterns: { ...song.patterns, pt_m: m }, sections: { s_1: { ...song.sections.s_1, clips: { [lane.id]: [{ pattern: "pt_m", start: 0, len: 8 * 1920 }] } } } };
      expect(validateSong(next).errors).toEqual([]);
    }
    expect(made).toBeGreaterThan(10);
  });
});

describe("morphing a lane across a section", () => {
  const two = () => {
    let song = starterProject();
    const kit = song.lanes.find((l) => l.role === "kit"), bass = song.lanes.find((l) => l.role === "bass");
    return { song, kit, bass };
  };

  it("offers the lane's other patterns and replaces only this section's", () => {
    const { song, bass } = two();
    const ids = [...new Set(song.arrangement.map((a) => a.section))];
    const pairs = ids.map((id) => [id, morphTargets(song, id, bass.id)]).filter(([, t]) => t.length);
    expect(pairs.length).toBe(ids.filter((id) => lanePatterns(song.sections[id], bass.id).main).length); // the library always offers something
    const [sid, targets] = pairs[0], before = lanePatterns(song.sections[sid], bass.id).main;
    expect(targets.every((t) => t.id !== before && t.pattern.kind === "pitched" && t.label)).toBe(true);
    expect(new Set(targets.map((t) => t.id)).size).toBe(targets.length);
    const next = morphLane(song, sid, bass.id, targets[0].pattern), now = lanePatterns(next.sections[sid], bass.id).main;
    expect(now).not.toBe(before);
    if (next.patterns[before]) expect(next.patterns[before]).toEqual(song.patterns[before]); // an unused factory copy is dropped
    expect(next.patterns[now].bars).toBe(song.sections[sid].bars / song.patterns[before].bars * song.patterns[before].bars);
    expect(validateSong(next).ok).toBe(true);
    for (const other of ids.filter((id) => id !== sid)) expect(next.sections[other].clips).toEqual(song.sections[other].clips);
    const idx = next.arrangement.findIndex((a) => a.section === sid);
    expect(resolveSong(next).notes.filter((n) => n.lane === bass.id && n.instance === idx).length).toBeGreaterThan(0);
    expect(morphLane(song, sid, bass.id, null)).toBe(song);
  });

  it("keeps the kit's fill", () => {
    const { song, kit } = two();
    const sid = [...new Set(song.arrangement.map((a) => a.section))].find((id) => lanePatterns(song.sections[id], kit.id).fill && morphTargets(song, id, kit.id).length);
    expect(sid).toBeTruthy();
    const fill = lanePatterns(song.sections[sid], kit.id).fill;
    const next = morphLane(song, sid, kit.id, morphTargets(song, sid, kit.id)[0].pattern);
    expect(lanePatterns(next.sections[sid], kit.id).fill).toBe(fill);
    expect(validateSong(next).ok).toBe(true);
  });
});
