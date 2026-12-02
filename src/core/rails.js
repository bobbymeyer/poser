// The closed rails: every ID a song file may use. Files store these IDs, never raw values.
// Growing a list means bumping RAILS_VERSION; old files stay valid.

export const FORMAT_VERSION = 4;
export const RAILS_VERSION = 8;
export const PPQ = 480;

export const TONICS = {
  C: 0, Db: 1, D: 2, Eb: 3, E: 4, F: 5, "F#": 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11,
};

// Semitones above the tonic for scale degrees 1-7. Ordered bright to dark.
export const MODES = {
  lydian: [0, 2, 4, 6, 7, 9, 11],
  ionian: [0, 2, 4, 5, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
};

export const METERS = {
  "4/4": { num: 4, den: 4, barTicks: 1920 },
  "3/4": { num: 3, den: 4, barTicks: 1440 },
  "6/8": { num: 6, den: 8, barTicks: 1440 },
};

export const GRIDS = { "1/4": 480, "1/8": 240, "1/16": 120, "1/16t": 80, "1/32": 60 };

// Fraction of each pair of swing units taken by the first one.
export const SWINGS = { straight: 0.5, light: 0.54, medium: 0.58, shuffle: 2 / 3 };

// How loosely a lane is played: the most a note may move in time (ticks) and in velocity, either way.
// Added in rails version 2.
export const FEELS = {
  exact: { time: 0, vel: 0 }, light: { time: 8, vel: 8 }, loose: { time: 16, vel: 14 },
  // Added in rails version 6. `drift` is how far (in ticks) the lane wanders ahead of and behind
  // the beat over a few bars; `slip` is the share of off-beat notes that come in late or are left out.
  drifting: { time: 8, vel: 8, drift: 14 },
  live: { time: 12, vel: 10, drift: 14, slip: 0.04 },
};
// What a lane does with a note that reaches the end of a section: `cut` stops it there; `ring`
// lets it sound on into the next section until the lane's next note, for at most `RING_MAX` ticks.
// Added in rails version 7.
export const HOLDS = ["cut", "ring"];
export const RING_MAX = 1920;
// A slipped note comes in this many ticks late and this much quieter.
export const SLIP = { late: 36, vel: 0.8 };

// Which scale degrees a lead lane's keys and suggested melodies use. Added in rails version 2.
export const LEAD_SCALES = ["full", "pentatonic"];

// How much of a lane plays in one arrangement instance, and which level each role takes at each
// of the seven density levels (0 = nearly empty, 6 = everything). Added in rails version 3.
export const ACTIVITY = ["silent", "sparse", "medium", "full"];
export const DENSITY_MAX = 6;
const levels = (text) => [...text].map((c) => ACTIVITY[c]);
export const DENSITY_TABLE = {
  kit: levels("0012233"),
  bass: levels("0112333"),
  pad: levels("1233333"),
  comp: levels("0001233"),
  arp: levels("0011223"),
  lead: levels("3333333"),
};

// Loudness and register of a whole arrangement instance. Loudness scales every velocity; a high
// register plays the pad, comp and arp lanes an octave up. Added in rails version 3.
export const DYNAMICS = { soft: 0.78, loud: 1.14 };
// The same two steps for one lane in one instance (`intensity`), on top of the instance's own. Rails version 8.
export const INTENSITY_STEPS = [null, "loud", "soft"];
export const REGISTERS = { high: 12 };
export const REGISTER_ROLES = ["pad", "comp", "arp"];

// How a section may move the song's tempo: by a number of BPM or by a percentage.
export const TEMPO_UNITS = ["bpm", "percent"];
export const BPM_MIN = 20, BPM_MAX = 300;

// Note pools: up to three named sets of scale degrees per song, and the ways a section may
// combine them. `!` is "the scale's other degrees"; `F` is "in exactly one pool or in all three"
// (the target set of Xenakis's Herma). Added in rails version 4.
export const POOL_NAMES = ["A", "B", "C"];
export const POOL_EXPRS = ["A", "B", "C", "A&B", "A|B", "A-B", "B-A", "A^B", "!A", "!B", "F"];

// A lane's accent: how hard it plays by place in the bar, on top of whatever its pattern says.
// Each entry scales velocity on [the bar line, the half bar, any other beat, between beats], or
// for `backbeat` on [beats 1 and 3, beats 2 and 4, -, between beats]. Added in rails version 5.
export const ACCENTS = {
  none: null,
  downbeat: [1.16, 1, 1, 0.9],
  metric: [1.16, 1.07, 0.97, 0.86],
  backbeat: [0.95, 1.15, 0, 0.88],
  offbeat: [0.9, 0.9, 0.9, 1.1],
};

export const DRUM_VELOCITY = { g: 45, n: 96, a: 120 };

export const DEGREES = ["I", "II", "III", "IV", "V", "VI", "VII"];
export const BORROWED = ["bIII", "bVI", "bVII", "iv", "V/V", "V/vi"];
export const ROLES = ["kit", "bass", "pad", "arp", "comp", "lead"];
export const MONO_PRIORITIES = ["last", "lowest", "highest"];
export const SUS = ["sus2", "sus4"];
