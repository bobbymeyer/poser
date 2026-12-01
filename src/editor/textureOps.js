// Texture: how much of each lane plays in each arrangement instance. Pure functions; none mutate.
// An instance stores a density level (0-6), which gives every lane a level by its role, and
// single cells the user set by hand. The thinning itself happens in the resolver.

import { ACTIVITY, DENSITY_MAX, DENSITY_TABLE } from "../core/rails.js";
import { laneLevel } from "../core/resolve.js";
import { rng } from "./composeOps.js";

const touch = (song, arrangement) => ({ ...song, arrangement, rails_version: Math.max(song.rails_version, 3), updated_at: new Date().toISOString() });
const strip = ({ density, activity, ...inst }) => inst;

/** Rows for the grid: one per lane, each with the level and whether the user set it, per instance. */
export function textureGrid(song) {
  return song.lanes.map((lane) => ({
    lane,
    cells: song.arrangement.map((inst) => ({ level: laneLevel(inst, lane), set: !!inst.activity?.[lane.id] })),
  }));
}

/** Set an instance's density level, or clear it with null. Cells set by hand in that instance are dropped. */
export function setDensity(song, index, density) {
  const inst = song.arrangement[index];
  if (!inst || (density !== null && !(Number.isInteger(density) && density >= 0 && density <= DENSITY_MAX))) return song;
  if ((inst.density ?? null) === density && !inst.activity) return song;
  const next = density === null ? strip(inst) : { ...strip(inst), density };
  return touch(song, song.arrangement.map((a, i) => (i === index ? next : a)));
}

/** Set one cell. A cell set to what the density level already gives is not stored. */
export function setActivity(song, index, laneId, level) {
  const inst = song.arrangement[index], lane = song.lanes.find((l) => l.id === laneId);
  if (!inst || !lane || !ACTIVITY.includes(level)) return song;
  if (laneLevel(inst, lane) === level) return song;
  const { [laneId]: _, ...activity } = inst.activity || {};
  const { activity: __, ...rest } = inst;
  if (laneLevel(rest, lane) !== level) activity[laneId] = level;
  const next = Object.keys(activity).length ? { ...rest, activity } : rest;
  return touch(song, song.arrangement.map((a, i) => (i === index ? next : a)));
}

/** Step one cell to the next level up, wrapping from full to silent. A lead is only full or silent. */
export function cycleActivity(song, index, laneId) {
  const inst = song.arrangement[index], lane = song.lanes.find((l) => l.id === laneId);
  if (!inst || !lane) return song;
  const now = laneLevel(inst, lane);
  const next = lane.role === "lead" ? (now === "silent" ? "full" : "silent") : ACTIVITY[(ACTIVITY.indexOf(now) + 1) % ACTIVITY.length];
  return setActivity(song, index, laneId, next);
}

/**
 * A density level for every instance, walking through the song with memory: each level is the
 * one before it moved by a step that is usually small and now and then large (Xenakis's linear
 * law, `6 * (1 - sqrt(1 - y))`). A section that comes back starts from its last level and stays
 * or grows by one. Cells set by hand are dropped.
 */
export function buildDensities(song, seed) {
  const rand = rng(seed), seen = new Map();
  let prev = 1 + Math.floor(rand() * 3);
  const arrangement = song.arrangement.map((inst, i) => {
    let level;
    if (seen.has(inst.section)) level = Math.min(DENSITY_MAX, seen.get(inst.section) + (rand() < 0.5 ? 1 : 0));
    else if (i === 0) level = prev;
    else {
      // Never stand still between different sections; redraw a step that leaves the range.
      level = prev;
      for (let tries = 0; tries < 8 && level === prev; tries++) {
        const size = Math.max(1, Math.round(DENSITY_MAX * (1 - Math.sqrt(1 - rand()))));
        const to = prev + (rand() < 0.5 ? -size : size);
        if (to >= 0 && to <= DENSITY_MAX) level = to;
      }
      if (level === prev) level = prev < DENSITY_MAX ? prev + 1 : prev - 1;
    }
    seen.set(inst.section, level);
    prev = level;
    return { ...strip(inst), density: level };
  });
  return touch(song, arrangement);
}

const poisson = (rand, mean) => {
  let k = 0, p = Math.exp(-mean), sum = p;
  for (const y = rand(); y > sum && k < 12; ) { k++; p *= mean / k; sum += p; }
  return k;
};

/**
 * Fill every cell by chance, each on its own, the way Xenakis filled the grid of Achorripsis:
 * a cell's level is a Poisson draw (0 silent, 1 sparse, 2 medium, 3 or more full), so with the
 * default mean most cells are quiet and a few are dense. Lead lanes are left as they are, and
 * no instance is left with every lane silent.
 */
export function scatterActivity(song, seed, mean = 1.2) {
  const rand = rng(seed), lanes = song.lanes.filter((l) => l.role !== "lead");
  if (!lanes.length) return song;
  const arrangement = song.arrangement.map((inst) => {
    const drawn = lanes.map(() => Math.min(3, poisson(rand, mean)));
    if (drawn.every((k) => k === 0)) drawn[Math.floor(rand() * lanes.length)] = 1;
    const bare = strip(inst), activity = {};
    for (const lane of song.lanes) {
      const want = lane.role === "lead" ? inst.activity?.[lane.id] : ACTIVITY[drawn[lanes.indexOf(lane)]];
      if (want && want !== laneLevel(bare, lane)) activity[lane.id] = want;
    }
    return Object.keys(activity).length ? { ...bare, activity } : bare;
  });
  return touch(song, arrangement);
}

/** Back to every lane playing in full everywhere. */
export function clearTexture(song) {
  if (!song.arrangement.some((a) => a.density !== undefined || a.activity)) return song;
  return { ...song, arrangement: song.arrangement.map(strip), updated_at: new Date().toISOString() };
}

export { ACTIVITY, DENSITY_MAX, DENSITY_TABLE };
