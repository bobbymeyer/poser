// A whole song from a few choices: a style, a key, a tempo and a form. Pure functions; every
// choice comes from the seed, so one seed always gives one song.
//
// The result is an ordinary song document built from the factory patterns: sections with
// chords, a groove, a bass line, chord parts and a melody, and a build across the song (who
// plays how much, and how loud, in each section). It is meant as a strong start to take into a
// DAW, so the "another one" functions below swap whole parts rather than edit notes.

import { adoptProgression, setOwnChords, setProgression, follows } from "./progressionOps.js";
import { METERS, MODES, FORMAT_VERSION, RAILS_VERSION } from "../core/rails.js";
import { keyed } from "../core/theory.js";
import { FACTORY, FACTORY_BY_ID } from "../factory/patterns.js";
import { newProject, ROLE_DEFAULTS, FACTORY_SOUNDFONT } from "./template.js";
import { rng, suggestMelody } from "./composeOps.js";
import { lanePatterns, prune } from "./patternOps.js";
import { buildDensities, arcTexture } from "./textureOps.js";
import { addSection } from "./arrangeOps.js";

const BAR = METERS["4/4"].barTicks;
const pick = (rand, list) => list[Math.floor(rand() * list.length)];
const uid = (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
const touch = (song) => ({ ...song, updated_at: new Date().toISOString() });

/**
 * The styles a song can start from. `kit`, `bass`, `pad` and `extra` name factory patterns for
 * the verse and for the chorus; `extra` is the second chord part and `role` its lane. `sevenths`
 * colours every chord. `programs` are General MIDI programs by lane role.
 */
export const STYLES = {
  pop: {
    name: "Pop / rock", bpm: [100, 124], swing: "straight", role: "arp",
    kit: { verse: ["pt_rock16"], chorus: ["pt_rock16"], bridge: ["pt_halftime"] },
    bass: { verse: ["pt_bass8", "pt_bass_r5o"], chorus: ["pt_bass_drive"] },
    pad: { verse: ["pt_pad1"], chorus: ["pt_pad_pulse"] },
    extra: { verse: ["pt_arp_updown"], chorus: ["pt_arp_updown", "pt_arp_up16"] },
    programs: { bass: 33, pad: 89, arp: 46, lead: 80 },
  },
  dance: {
    name: "Dance", bpm: [118, 128], swing: "straight", role: "arp",
    kit: { verse: ["pt_four"], chorus: ["pt_disco", "pt_four"], bridge: ["pt_four"] },
    bass: { verse: ["pt_bass_off"], chorus: ["pt_bass_drive", "pt_bass_off"] },
    pad: { verse: ["pt_pad1"], chorus: ["pt_pad_off"] },
    extra: { verse: ["pt_arp_up16"], chorus: ["pt_arp_up16"] },
    programs: { bass: 38, pad: 90, arp: 81, lead: 80 },
  },
  hiphop: {
    name: "Hip-hop", bpm: [82, 96], swing: "light", role: "comp", sevenths: true,
    kit: { verse: ["pt_boombap"], chorus: ["pt_boombap"], bridge: ["pt_halftime"] },
    bass: { verse: ["pt_bass_sync", "pt_bass_long"], chorus: ["pt_bass_sync"] },
    pad: { verse: ["pt_pad1"], chorus: ["pt_pad1"] },
    extra: { verse: ["pt_comp_charleston"], chorus: ["pt_comp_back"] },
    programs: { bass: 38, pad: 89, comp: 4, lead: 11 },
  },
  ballad: {
    name: "Ballad", bpm: [66, 80], swing: "straight", role: "arp",
    kit: { verse: ["pt_halftime"], chorus: ["pt_halftime", "pt_rock16"], bridge: ["pt_halftime"] },
    bass: { verse: ["pt_bass_long"], chorus: ["pt_bass_r5o"] },
    pad: { verse: ["pt_pad1"], chorus: ["pt_pad_pulse"] },
    extra: { verse: ["pt_arp_updown"], chorus: ["pt_arp_updown"] },
    programs: { bass: 33, pad: 48, arp: 0, lead: 73 },
  },
  shuffle: {
    name: "Shuffle", bpm: [96, 120], swing: "shuffle", role: "comp", sevenths: true,
    kit: { verse: ["pt_shuffle"], chorus: ["pt_shuffle"], bridge: ["pt_shuffle"] },
    bass: { verse: ["pt_bass8"], chorus: ["pt_bass8", "pt_bass_drive"] },
    pad: { verse: ["pt_pad1"], chorus: ["pt_pad_pulse"] },
    extra: { verse: ["pt_comp_charleston"], chorus: ["pt_comp_four"] },
    programs: { bass: 32, pad: 16, comp: 4, lead: 65 },
  },
  bossa: {
    name: "Bossa", bpm: [120, 138], swing: "straight", role: "comp", sevenths: true,
    kit: { verse: ["pt_bossa"], chorus: ["pt_bossa"], bridge: ["pt_bossa"] },
    bass: { verse: ["pt_bass_r5o"], chorus: ["pt_bass_r5o"] },
    pad: { verse: ["pt_pad1"], chorus: ["pt_pad1"] },
    extra: { verse: ["pt_comp_charleston"], chorus: ["pt_comp_charleston", "pt_comp_back"] },
    programs: { bass: 32, pad: 89, comp: 24, lead: 73 },
  },
};

/** Song layouts. `parts` are section names in playing order; a name that repeats is the same section again. */
export const FORMS = [
  { id: "full", name: "Full song", parts: ["Intro", "Verse", "Chorus", "Verse", "Chorus", "Bridge", "Chorus", "Outro"] },
  { id: "short", name: "Verse and chorus", parts: ["Verse", "Chorus", "Verse", "Chorus"] },
  { id: "aaba", name: "AABA", parts: ["Verse", "Verse", "Bridge", "Verse"] },
  { id: "loop", name: "One loop", parts: ["Verse"] },
];

const BARS = { Intro: 4, Verse: 8, Chorus: 8, Bridge: 8, Outro: 4 };

// Four-chord progressions, two bars a chord, by the kind of section and whether the mode's
// tonic chord is major or minor. Chord IDs are degrees of whatever mode the song is in.
const PROGRESSIONS = {
  major: {
    verse: [["I", "V", "VI", "IV"], ["I", "VI", "IV", "V"], ["I", "IV", "VI", "V"], ["I", "III", "IV", "V"], ["I", "V", "IV", "IV"]],
    chorus: [["IV", "I", "V", "VI"], ["VI", "IV", "I", "V"], ["IV", "V", "I", "VI"], ["I", "V", "VI", "IV"], ["IV", "V", "VI", "I"]],
    bridge: [["VI", "IV", "I", "V"], ["II", "V", "III", "VI"], ["VI", "V", "IV", "V"], ["IV", "IV", "V", "V"]],
  },
  minor: {
    verse: [["I", "VI", "III", "VII"], ["I", "VII", "VI", "VII"], ["I", "IV", "VI", "V"], ["I", "VI", "VII", "I"], ["I", "III", "VII", "VI"]],
    chorus: [["VI", "VII", "I", "I"], ["VI", "III", "VII", "I"], ["III", "VII", "I", "VI"], ["I", "VII", "VI", "V"], ["VI", "VII", "III", "I"]],
    bridge: [["IV", "I", "VI", "VII"], ["VI", "VII", "III", "IV"], ["IV", "V", "I", "I"], ["III", "IV", "VI", "V"]],
  },
};

/** The kind of a section, from its name: "Verse 2" is a verse. Anything unknown counts as a verse. */
export const kindOf = (name) => (/^(intro|verse|chorus|bridge|outro)/i.exec(name)?.[1].toLowerCase() ?? "verse");
const tonality = (mode) => (MODES[mode][2] === 3 ? "minor" : "major");

/** The chords of one section: a progression at two bars a chord, or now and then a bar a chord played twice. */
function chordsFor(kind, mode, bars, rand, style, avoid = null) {
  const pool = PROGRESSIONS[tonality(mode)], len = bars * BAR;
  const with7 = (c) => (style?.sevenths ? { ...c, ext: 7 } : c);
  if (kind === "outro") return [with7({ start: 0, len, chord: "I" })];
  let ids;
  if (kind === "intro") ids = (avoid ?? pick(rand, pool.verse)).slice(0, 2);
  else {
    const options = pool[kind === "bridge" ? "bridge" : kind === "chorus" ? "chorus" : "verse"].filter((p) => p.join() !== avoid?.join());
    ids = pick(rand, options);
    if (kind !== "bridge" && rand() < 0.2) ids = [...ids, ...ids]; // a bar each, twice through
  }
  const each = len / ids.length;
  return ids.map((chord, i) => with7({ start: i * each, len: each, chord }));
}

/** Clips for one lane: a pattern across the section, and for the kit a fill on the last bar. */
function clipsFor(id, bars, fill = null) {
  const len = bars * BAR;
  if (!fill || bars < 2) return [{ pattern: id, start: 0, len }];
  return [{ pattern: id, start: 0, len: len - BAR }, { pattern: fill, start: len - BAR, len: BAR }];
}

const FILLS = FACTORY.filter((f) => f.fill).map((f) => f.id);

/** Which patterns the lanes play in one kind of section. A lane left out does not play there. */
function partsFor(kind, style, rand) {
  const from = (group, which) => pick(rand, style[group][which] ?? style[group].verse);
  if (kind === "intro") return { pad: from("pad", "verse"), extra: from("extra", "verse") };
  if (kind === "outro") return { bass: "pt_bass_long", pad: "pt_pad1" };
  if (kind === "bridge") return { kit: from("kit", "bridge"), bass: "pt_bass_long", pad: from("pad", "verse"), extra: from("extra", "verse") };
  const which = kind === "chorus" ? "chorus" : "verse";
  return { kit: from("kit", which), bass: from("bass", which), pad: from("pad", which), extra: from("extra", which) };
}

// How much each lane plays, and how loud the section is, by where the section falls in the song.
// Anything left out plays in full at normal loudness.
function shapeFor(kind, nth, last, build) {
  if (kind === "intro") return { activity: { kit: "silent", bass: "silent", extra: "medium", lead: "silent" }, dynamics: "soft" };
  if (kind === "outro") return { activity: { kit: "silent", bass: "sparse", extra: "silent", lead: "silent" }, dynamics: "soft" };
  if (kind === "bridge") return { activity: { kit: "sparse", bass: "sparse", extra: "medium" }, dynamics: "soft" };
  if (kind === "chorus") return last && nth > 1 ? { dynamics: "loud", register: "high" } : { dynamics: "loud" };
  // A verse holds something back only when there is a chorus to build to.
  if (!build) return {};
  return nth === 1 ? { activity: { kit: "medium", extra: "silent" } } : { activity: { extra: "sparse" } };
}

/** Give every instance its place in the build: `shapeFor` by kind and by how often the section has come. */
function shaped(song) {
  const seen = new Map(), roleOf = (lane) => (["arp", "comp"].includes(lane.role) ? "extra" : lane.role);
  const lastOf = new Map(song.arrangement.map((a, i) => [a.section, i]));
  const build = Object.values(song.sections).some((x) => kindOf(x.name) === "chorus");
  const arrangement = song.arrangement.map(({ density, activity: _, dynamics, register, intensity, ...inst }, i) => {
    const nth = (seen.get(inst.section) || 0) + 1;
    seen.set(inst.section, nth);
    const shape = shapeFor(kindOf(song.sections[inst.section].name), nth, lastOf.get(inst.section) === i, build);
    const activity = {};
    for (const lane of song.lanes) { const level = shape.activity?.[roleOf(lane)]; if (level) activity[lane.id] = level; }
    return {
      ...inst,
      ...(Object.keys(activity).length ? { activity } : {}),
      ...(shape.dynamics ? { dynamics: shape.dynamics } : {}),
      ...(shape.register ? { register: shape.register } : {}),
    };
  });
  return { ...song, arrangement };
}

const MELODY = { verse: "medium", chorus: "medium", bridge: "sparse" };

/** Write the melody of one section and give it to every instance of that section. Intros and outros get none. */
function withMelody(song, sectionId, seed) {
  const lane = song.lanes.find((l) => l.role === "lead"), stored = song.sections[sectionId];
  if (!lane) return song;
  const density = MELODY[kindOf(stored.name)];
  const notes = density && stored.chords.length ? suggestMelody(song, keyed(song, stored), lane, seed, { density }).map((n) => ({ ...n, pass: 1 })) : [];
  return {
    ...song,
    arrangement: song.arrangement.map((a) => {
      if (a.section !== sectionId) return a;
      const { [lane.id]: _, ...leads } = a.leads || {};
      return { ...a, leads: notes.length ? { ...leads, [lane.id]: { notes } } : leads };
    }),
  };
}

function lane(role, id, name, program, extra = {}) {
  const { label, instrument, ...rest } = ROLE_DEFAULTS[role];
  return {
    id, role, instrument: { backend: "soundfont", sf: FACTORY_SOUNDFONT.hash, ...instrument, ...(program === undefined ? {} : { program }) },
    volume: 100, pan: 64, mute: false, solo: false, latency_ms: 0, ...rest, name, ...extra,
  };
}

/**
 * A new song.
 * @param style a key of `STYLES`
 * @param form an ID from `FORMS`
 * @param bpm a tempo, or null to draw one from the style's range
 * @returns a song document
 */
export function generateSong({ style = "pop", tonic = "C", mode = "ionian", bpm = null, form = "full", seed = 1, title = null } = {}) {
  const st = STYLES[style] ?? STYLES.pop, layout = FORMS.find((f) => f.id === form) ?? FORMS[0], rand = rng(seed);
  const tempo = bpm ?? Math.round(st.bpm[0] + rand() * (st.bpm[1] - st.bpm[0]));
  const extraName = st.role === "arp" ? "Arp" : "Comp";
  const lanes = [
    lane("kit", "l_kit", "Drums", undefined, { swing: st.swing, feel: "light" }),
    lane("bass", "l_bass", "Bass", st.programs.bass),
    lane("pad", "l_pad", "Chords", st.programs.pad),
    lane(st.role, "l_extra", extraName, st.programs[st.role]),
    lane("lead", "l_lead1", "Melody", st.programs.lead, { hold: "ring" }),
  ];
  const laneOf = { kit: "l_kit", bass: "l_bass", pad: "l_pad", extra: "l_extra" };

  const sections = {}, patterns = {}, ids = new Map(), arrangement = [];
  let verse = null;
  // The verse is written first so the intro can borrow its opening chords and the chorus can differ from it.
  const order = [...new Set(layout.parts)].sort((a, b) => (kindOf(a) === "verse" ? -1 : 0) - (kindOf(b) === "verse" ? -1 : 0));
  for (const name of order) {
    const kind = kindOf(name), bars = BARS[name] ?? 8;
    const chords = chordsFor(kind, mode, bars, rand, st, verse);
    if (kind === "verse") verse = chords.slice(0, 4).map((c) => c.chord);
    const parts = partsFor(kind, st, rand), clips = {};
    for (const [part, id] of Object.entries(parts)) {
      const fill = part === "kit" && kind !== "intro" && kind !== "outro" ? pick(rand, FILLS) : null;
      clips[laneOf[part]] = clipsFor(id, bars, fill);
      for (const p of [id, fill]) if (p) patterns[p] = structuredClone(FACTORY_BY_ID[p].pattern);
    }
    const sid = `s_${name.toLowerCase()}`;
    ids.set(name, sid);
    sections[sid] = { name, bars, meter: "4/4", ramp_to_next: false, chords, clips };
  }
  layout.parts.forEach((name, i) => arrangement.push({ id: `i_${i + 1}`, section: ids.get(name), leads: {} }));

  const blank = newProject();
  let song = {
    format: "song", format_version: FORMAT_VERSION, rails_version: RAILS_VERSION,
    id: blank.id, title: title ?? `${st.name} start`, tonic, mode, bpm: tempo,
    created_at: blank.created_at, updated_at: blank.updated_at,
    settings: { minor_dominant: true, master_volume: 100 },
    soundfonts: [FACTORY_SOUNDFONT], lanes, patterns, sections, arrangement,
  };
  // The verse's chords are the song's progression; the sections built from it follow it.
  song = adoptProgression(song, ids.get(order[0]));
  for (const sid of Object.keys(sections)) song = withMelody(song, sid, Math.floor(rand() * 2 ** 32));
  return shaped(song);
}

// ---- another one: swap one thing and keep the rest

/** New chords for one section, and a new melody to go with them, since the melody follows the chords. */
export function rerollChords(song, sectionId, seed) {
  const stored = song.sections[sectionId];
  if (!stored) return song;
  const rand = rng(seed), kind = kindOf(stored.name), mode = keyed(song, stored).mode;
  const had7 = stored.chords.some((c) => c.ext === 7), now = stored.chords.map((c) => c.chord);
  let chords = stored.chords;
  for (let i = 0; i < 8 && chords.map((c) => c.chord).join() === now.join(); i++)
    chords = chordsFor(kind, mode, stored.bars, rand, { sevenths: had7 }, kind === "intro" ? null : now.slice(0, 4));
  const next = setOwnChords(song, sectionId, chords);
  return touch(withMelody(next, sectionId, Math.floor(rand() * 2 ** 32)));
}

/** A new progression for the song, and new melodies in the sections that follow it. */
export function rerollProgression(song, seed) {
  const rand = rng(seed), old = song.progression, now = (old?.chords ?? []).map((c) => c.chord);
  const bars = old?.bars ?? 8, had7 = (old?.chords ?? []).some((c) => c.ext === 7);
  let chords = old?.chords ?? [];
  for (let i = 0; i < 8 && chords.map((c) => c.chord).join() === now.join(); i++)
    chords = chordsFor("verse", song.mode, bars, rand, { sevenths: had7 }, now.slice(0, 4));
  let next = setProgression(song, { bars, chords });
  for (const sid of Object.keys(next.sections)) if (follows(next, sid)) next = withMelody(next, sid, Math.floor(rand() * 2 ** 32));
  return touch(next);
}

/**
 * Another take on one lane across the whole song. A melody lane gets new melodies. Any other
 * lane gets a different factory pattern wherever it plays: one for the verses and the sections
 * like them, another for the choruses. The kit keeps its fills.
 */
export function rerollLane(song, laneId, seed) {
  const target = song.lanes.find((l) => l.id === laneId);
  if (!target) return song;
  const rand = rng(seed);
  if (target.role === "lead") {
    let next = song;
    for (const sid of Object.keys(song.sections)) next = withMelody(next, sid, Math.floor(rand() * 2 ** 32));
    return touch(next);
  }
  const pool = FACTORY.filter((f) => !f.fill && (target.role === "kit" ? f.pattern.kind === "drum" : f.pattern.role === target.role)).map((f) => f.id);
  if (pool.length < 2) return song;
  const chosen = new Map(), patterns = { ...song.patterns }, sections = {};
  for (const [sid, section] of Object.entries(song.sections)) {
    const clips = section.clips[laneId];
    if (!clips?.length) { sections[sid] = section; continue; }
    const group = kindOf(section.name) === "chorus" ? "chorus" : "other", main = lanePatterns(section, laneId).main;
    if (!chosen.has(group)) chosen.set(group, pick(rand, pool.filter((id) => id !== main && ![...chosen.values()].includes(id))) ?? pick(rand, pool));
    const id = chosen.get(group);
    patterns[id] = patterns[id] ?? structuredClone(FACTORY_BY_ID[id].pattern);
    sections[sid] = { ...section, clips: { ...section.clips, [laneId]: clips.map((c) => (c.pattern === main ? { ...c, pattern: id } : c)) } };
  }
  let next = { ...song, patterns, sections };
  if (target.role === "kit") {
    const swing = FACTORY_BY_ID[chosen.get("other") ?? chosen.get("chorus")]?.swing;
    if (swing) next = { ...next, lanes: next.lanes.map((l) => (l.id === laneId ? { ...l, swing } : l)) };
  }
  return touch(prune(next));
}

/** Another build across the song: who plays how much, and how loud, in each section. */
export function rerollShape(song, seed) {
  return song.arrangement.length >= 4 ? arcTexture(song, seed, 0.5) : buildDensities(song, seed, 0.5);
}

/** The build a new song starts with, put back. */
export const resetShape = (song) => touch(shaped(song));

/** Add a section called `name` after instance `index`: it takes the parts of the section there, and gets chords and a melody of its own. */
export function addPart(song, index, name, seed) {
  const next = addSection(song, index, { name, bars: BARS[name] ?? 8 });
  return rerollChords(next, next.arrangement[index + 1].section, seed);
}
