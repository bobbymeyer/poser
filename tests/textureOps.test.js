import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { loadSong, validateSong } from "../src/core/validate.js";
import { resolveSong, laneLevel } from "../src/core/resolve.js";
import { DENSITY_TABLE, DENSITY_MAX, ACTIVITY, ROLES } from "../src/core/rails.js";
import { removeLane } from "../src/editor/laneOps.js";
import { textureGrid, setDensity, setActivity, cycleActivity, buildDensities, scatterActivity, clearTexture } from "../src/editor/textureOps.js";

const load = () => ({ ...loadSong(JSON.parse(fs.readFileSync(new URL("../docs/example.song.json", import.meta.url), "utf8"))).song, rails_version: 1 });
const count = (song, laneId, instance = 0) => resolveSong(song).notes.filter((n) => n.lane === laneId && n.instance === instance).length;
const SEEDS = Array.from({ length: 30 }, (_, i) => i * 7919 + 1);

describe("the density table", () => {
  it("covers every role and never gets thinner as density rises", () => {
    for (const role of ROLES) {
      const row = DENSITY_TABLE[role].map((l) => ACTIVITY.indexOf(l));
      expect(row.length).toBe(DENSITY_MAX + 1);
      expect(row.every((v, i) => v >= 0 && (!i || v >= row[i - 1]))).toBe(true);
    }
  });
});

describe("thinning in the resolver", () => {
  it("plays everything when nothing is set", () => {
    const song = load();
    expect(resolveSong(setDensity(song, 0, DENSITY_MAX)).notes).toEqual(resolveSong(song).notes);
  });

  it("plays less of a lane at each lower level, and nothing when silent", () => {
    const song = load();
    for (const lane of song.lanes.filter((l) => l.role !== "lead")) {
      const full = count(song, lane.id);
      if (!full) continue;
      const at = (level) => count(setActivity(song, 0, lane.id, level), lane.id);
      expect(at("silent")).toBe(0);
      expect(at("sparse")).toBeGreaterThan(0);
      expect(at("sparse")).toBeLessThanOrEqual(at("medium"));
      expect(at("medium")).toBeLessThanOrEqual(full);
    }
    const kit = song.lanes.find((l) => l.role === "kit");
    expect(count(setActivity(song, 0, kit.id, "sparse"), kit.id)).toBeLessThan(count(song, kit.id));
  });

  it("keeps only notes the full lane also plays", () => {
    const song = load(), all = resolveSong(song).notes.map((n) => `${n.lane}:${n.tick}:${n.pitch}`);
    const thin = resolveSong(setDensity(song, 0, 2)).notes;
    for (const n of thin) expect(all).toContain(`${n.lane}:${n.tick}:${n.pitch}`);
  });

  it("thins one instance and leaves the others alone", () => {
    const song = load(), kit = song.lanes.find((l) => l.role === "kit");
    const next = setDensity(song, 0, 0);
    expect(count(next, kit.id, 0)).toBe(0);
    if (song.arrangement.length > 1) expect(count(next, kit.id, 1)).toBe(count(song, kit.id, 1));
  });
});

describe("setting density and cells", () => {
  it("stamps the rails version and still validates", () => {
    const next = setDensity(load(), 0, 3);
    expect(next.rails_version).toBe(3);
    expect(next.arrangement[0].density).toBe(3);
    expect(validateSong(next).ok).toBe(true);
    expect(validateSong({ ...next, arrangement: next.arrangement.map((a) => ({ ...a, density: 9 })) }).ok).toBe(false);
  });

  it("stores a cell only when it differs from what the density gives", () => {
    const song = setDensity(load(), 0, 3), kit = song.lanes.find((l) => l.role === "kit");
    expect(laneLevel(song.arrangement[0], kit)).toBe("medium");
    const set = setActivity(song, 0, kit.id, "silent");
    expect(set.arrangement[0].activity).toEqual({ [kit.id]: "silent" });
    expect(setActivity(set, 0, kit.id, "medium").arrangement[0].activity).toBeUndefined();
    expect(setActivity(song, 0, kit.id, "medium")).toBe(song);
    expect(setActivity(song, 0, "nope", "silent")).toBe(song);
  });

  it("drops hand-set cells when the density changes, and clears with null", () => {
    const song = load(), kit = song.lanes.find((l) => l.role === "kit");
    const set = setActivity(setDensity(song, 0, 3), 0, kit.id, "silent");
    expect(setDensity(set, 0, 5).arrangement[0]).toMatchObject({ density: 5 });
    expect(setDensity(set, 0, 5).arrangement[0].activity).toBeUndefined();
    expect("density" in setDensity(set, 0, null).arrangement[0]).toBe(false);
    expect(setDensity(song, 0, 7)).toBe(song);
  });

  it("cycles a cell through the levels, and a lead between full and silent", () => {
    let song = load();
    const kit = song.lanes.find((l) => l.role === "kit"), lead = song.lanes.find((l) => l.role === "lead");
    const seen = [];
    for (let i = 0; i < 4; i++) { song = cycleActivity(song, 0, kit.id); seen.push(laneLevel(song.arrangement[0], kit)); }
    expect(seen).toEqual(["silent", "sparse", "medium", "full"]);
    if (lead) {
      song = cycleActivity(song, 0, lead.id);
      expect(laneLevel(song.arrangement[0], lead)).toBe("silent");
      expect(laneLevel(cycleActivity(song, 0, lead.id).arrangement[0], lead)).toBe("full");
    }
  });

  it("describes the grid and survives deleting a lane", () => {
    const song = load(), kit = song.lanes.find((l) => l.role === "kit");
    const set = setActivity(song, 0, kit.id, "sparse");
    const row = textureGrid(set).find((r) => r.lane.id === kit.id);
    expect(row.cells[0]).toEqual({ level: "sparse", set: true, intensity: null });
    const gone = removeLane(set, kit.id);
    expect(gone.arrangement[0].activity).toEqual({});
    expect(validateSong(gone).ok).toBe(true);
  });
});

function long() {
  const song = load(), a = song.arrangement, ids = Object.keys(song.sections);
  const arrangement = Array.from({ length: 8 }, (_, i) => ({ id: `i_x${i}`, section: ids[i % ids.length], leads: {} }));
  return { ...song, arrangement: arrangement.length ? arrangement : a };
}

describe("build for me", () => {
  it("is repeatable, in range, and validates", () => {
    const song = long();
    expect(buildDensities(song, 5).arrangement).toEqual(buildDensities(song, 5).arrangement);
    expect(SEEDS.some((s) => JSON.stringify(buildDensities(song, s).arrangement) !== JSON.stringify(buildDensities(song, 5).arrangement))).toBe(true);
    for (const seed of SEEDS) {
      const next = buildDensities(song, seed);
      expect(validateSong(next).ok).toBe(true);
      expect(next.arrangement.every((a) => a.density >= 0 && a.density <= DENSITY_MAX && !a.activity)).toBe(true);
    }
  });

  it("moves between different sections and lets a returning section stay or grow by one", () => {
    const song = long();
    for (const seed of SEEDS) {
      const arr = buildDensities(song, seed).arrangement, last = new Map();
      arr.forEach((a, i) => {
        if (last.has(a.section)) expect([0, 1]).toContain(a.density - last.get(a.section));
        else if (i) expect(a.density).not.toBe(arr[i - 1].density);
        last.set(a.section, a.density);
      });
    }
  });

  it("takes small steps more often than large ones", () => {
    const ids = Array.from({ length: 40 }, (_, i) => `s_${i}`), base = load(), one = Object.values(base.sections)[0];
    const song = { ...base, sections: Object.fromEntries(ids.map((id) => [id, one])), arrangement: ids.map((id) => ({ id: `i_${id}`, section: id, leads: {} })) };
    let small = 0, large = 0;
    for (const seed of SEEDS) buildDensities(song, seed).arrangement.forEach((a, i, arr) => {
      if (!i) return;
      if (Math.abs(a.density - arr[i - 1].density) <= 2) small++; else large++;
    });
    expect(small).toBeGreaterThan(large * 1.5);
    expect(large).toBeGreaterThan(0);
  });
});

describe("scatter", () => {
  it("is repeatable, validates, leaves leads alone and never empties a section", () => {
    const song = long();
    expect(scatterActivity(song, 3).arrangement).toEqual(scatterActivity(song, 3).arrangement);
    const levels = { silent: 0, sparse: 0, medium: 0, full: 0 };
    for (const seed of SEEDS) {
      const next = scatterActivity(song, seed);
      expect(validateSong(next).ok).toBe(true);
      for (const inst of next.arrangement) {
        const rest = next.lanes.filter((l) => l.role !== "lead").map((l) => laneLevel(inst, l));
        expect(rest.some((l) => l !== "silent")).toBe(true);
        for (const l of rest) levels[l]++;
        for (const l of next.lanes.filter((x) => x.role === "lead")) expect(laneLevel(inst, l)).toBe("full");
      }
    }
    expect(levels.silent + levels.sparse).toBeGreaterThan(levels.medium + levels.full);
    expect(levels.full).toBeGreaterThan(0);
  });
});

describe("clear", () => {
  it("removes every density and cell", () => {
    const song = long(), next = clearTexture(scatterActivity(buildDensities(song, 1), 2));
    expect(next.arrangement).toEqual(song.arrangement);
    expect(clearTexture(song)).toBe(song);
  });
});

import { setDynamics, setRegister, chainOdds, chainTexture, arcPlan, arcTexture, contrastTexture, CONTRAST, hasTexture } from "../src/editor/textureOps.js";

const far = () => { // sixteen instances of sixteen different sections
  const base = load(), one = Object.values(base.sections)[0], ids = Array.from({ length: 16 }, (_, i) => `s_${i}`);
  return { ...base, sections: Object.fromEntries(ids.map((id) => [id, one])), arrangement: ids.map((id) => ({ id: `i_${id}`, section: id, leads: {} })) };
};
const stateOf = (a) => [a.register === "high" ? 1 : 0, a.dynamics === "loud" ? 1 : 0, a.density === 5 ? 1 : 0];

describe("loudness and register", () => {
  it("scale velocities and lift only the chord lanes", () => {
    const song = load(), notes = (s) => resolveSong(s).notes.filter((n) => n.instance === 0);
    const plain = notes(song), soft = notes(setDynamics(song, 0, "soft")), loud = notes(setDynamics(song, 0, "loud"));
    expect(soft.length).toBe(plain.length);
    expect(soft.every((n, i) => n.vel <= plain[i].vel) && soft.some((n, i) => n.vel < plain[i].vel)).toBe(true);
    expect(loud.every((n, i) => n.vel >= plain[i].vel && n.vel <= 127) && loud.some((n, i) => n.vel > plain[i].vel)).toBe(true);
    const high = setRegister(song, 0, "high"), role = (id) => song.lanes.find((l) => l.id === id).role;
    const key = (n) => `${n.lane}:${n.tick}:${n.pitch}`, was = new Set(plain.map(key));
    for (const n of notes(high)) {
      const lifted = ["pad", "comp", "arp"].includes(role(n.lane));
      expect(was.has(lifted ? key({ ...n, pitch: n.pitch - 12 }) : key(n))).toBe(true);
    }
    expect(notes(high).some((n) => !was.has(key(n)))).toBe(true);
  });

  it("validate, stamp the rails version, clear with null and survive a density change", () => {
    let song = setRegister(setDynamics(load(), 0, "loud"), 0, "high");
    expect(song.rails_version).toBe(3);
    expect(validateSong(song).ok).toBe(true);
    expect(setDensity(song, 0, 4).arrangement[0]).toMatchObject({ dynamics: "loud", register: "high", density: 4 });
    expect(setDynamics(song, 0, "huge")).toBe(song);
    song = setRegister(setDynamics(song, 0, null), 0, null);
    expect(hasTexture(song)).toBe(false);
    expect(hasTexture(clearTexture(setDynamics(load(), 0, "soft")))).toBe(false);
  });
});

describe("linked states", () => {
  it("uses the book's odds", () => {
    // From (f0 g1 d1): f to 1 = 0.475, g stays 1 = 0.4, d to 0 = 0.6.
    const [f, g, d] = chainOdds([0, 1, 1]);
    expect(f).toBeCloseTo(0.475); expect(g).toBeCloseTo(0.4); expect(1 - d).toBeCloseTo(0.6);
  });

  it("is repeatable, validates and gives a returning section the same states", () => {
    const song = long();
    expect(chainTexture(song, 9).arrangement).toEqual(chainTexture(song, 9).arrangement);
    for (const seed of SEEDS) {
      const next = chainTexture(song, seed), by = new Map();
      expect(validateSong(next).ok).toBe(true);
      for (const a of next.arrangement) {
        expect(a.dynamics && Number.isInteger(a.density)).toBeTruthy();
        if (by.has(a.section)) expect(stateOf(a)).toEqual(by.get(a.section));
        by.set(a.section, stateOf(a));
      }
    }
  });

  it("visits every one of the eight textures", () => {
    const seen = new Set();
    for (const seed of SEEDS) for (const a of chainTexture(far(), seed).arrangement) seen.add(stateOf(a).join(""));
    expect(seen.size).toBe(8);
  });
});

describe("hold, break, return", () => {
  it("plans a run, a hold, one break and a return", () => {
    expect(arcPlan(3)).toEqual(["run", "run", "run"]);
    expect(arcPlan(5)).toEqual(["run", "run", "hold", "break", "return"]);
    for (let n = 4; n < 20; n++) {
      const plan = arcPlan(n);
      expect(plan.join(" ")).toMatch(/^(run )+(hold )+break( return)*$/);
      expect(plan.length).toBe(n);
    }
  });

  it("holds one texture opposite to where the song was, then leaves it", () => {
    const song = far(), plan = arcPlan(16);
    for (const seed of SEEDS) {
      const arr = arcTexture(song, seed).arrangement, states = arr.map(stateOf);
      expect(validateSong(arcTexture(song, seed)).ok).toBe(true);
      const first = plan.indexOf("hold"), brk = plan.indexOf("break");
      expect(states[first]).toEqual(states[first - 1].map((x) => 1 - x));
      for (let i = first; i < brk; i++) expect(states[i]).toEqual(states[first]);
      expect(states[brk]).not.toEqual(states[first]);
    }
    expect(arcTexture(song, 2).arrangement).toEqual(arcTexture(song, 2).arrangement);
  });
});

describe("contrast", () => {
  const groupLevels = (song, inst) => {
    const of = (roles) => [...new Set(song.lanes.filter((l) => roles.includes(l.role)).map((l) => laneLevel(inst, l)))];
    return [of(["kit", "bass"]), of(["pad", "comp", "arp"])];
  };

  it("gives each group one level per section, never both silent, and validates", () => {
    const song = far();
    for (const seed of SEEDS) {
      const next = contrastTexture(song, seed);
      expect(validateSong(next).ok).toBe(true);
      next.arrangement.forEach((inst, i) => {
        const [r, c] = groupLevels(next, inst);
        expect(r.length).toBeLessThanOrEqual(1); expect(c.length).toBeLessThanOrEqual(1);
        expect(r[0] === "silent" && c[0] === "silent").toBe(false);
        if (i) expect(groupLevels(next, next.arrangement[i - 1])).not.toEqual([r, c]);
      });
    }
  });

  it("prefers contrast, and a returning section resumes its pairing", () => {
    let same = 0, apart = 0;
    for (const seed of SEEDS) {
      const next = contrastTexture(far(), seed);
      for (const inst of next.arrangement) { const [r, c] = groupLevels(next, inst); if (r[0] === c[0]) same++; else apart++; }
    }
    expect(apart).toBeGreaterThan(same * 3);
    expect(CONTRAST.every((row, i) => row[i] <= Math.max(...row))).toBe(true);
    const song = long(), next = contrastTexture(song, 4), by = new Map();
    for (const inst of next.arrangement) {
      const now = JSON.stringify(groupLevels(next, inst));
      if (by.has(inst.section)) expect(now).toBe(by.get(inst.section));
      by.set(inst.section, now);
    }
    expect(contrastTexture(song, 4).arrangement).toEqual(next.arrangement);
  });
});
