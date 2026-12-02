import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { TONICS, MODES, resolveSong, loadSong, exportMidi } from "../core/index.js";
import { sectionLength } from "../editor/chordOps.js";
import { setLane } from "../editor/patternOps.js";
import { copyLinked, moveInstance, removeInstance, describeArrangement } from "../editor/arrangeOps.js";
import { setSongKey } from "../editor/keyOps.js";
import { cycleIntensity, setDynamics, cycleActivity } from "../editor/textureOps.js";
import { generateSong, rerollLane, rerollShape, resetShape, addPart, STYLES, FORMS } from "../editor/generate.js";
import { saveProject, loadLastProject, getProject, takeSnapshot, getSnapshot, markBackup, backupStatus, requestPersistence } from "../storage/db.js";
import { watchTabs } from "../storage/tabs.js";
import { saveSongFile, openSongFile } from "../storage/files.js";
import { engine } from "../audio/engine.js";
import { reducer, sectionOf, loopSong, songFrom } from "./project.js";
import { SongsDialog } from "./Songs.jsx";
import { BounceDialog } from "./Bounce.jsx";
import { Sketch } from "./Sketch.jsx";

const START_KEY = "layered-composer:start";
const loadStart = () => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(START_KEY)) || {}; } catch {}
  return { style: "pop", tonic: "C", mode: "ionian", form: "full", ...saved };
};
const MODE_NAMES = { ionian: "Major", aeolian: "Minor", dorian: "Dorian (minor, brighter)", mixolydian: "Mixolydian (major, bluesy)", lydian: "Lydian", phrygian: "Phrygian", locrian: "Locrian" };
const pretty = (id) => id.replace("b", "♭").replace("#", "♯");
const newSeed = () => Math.floor(Math.random() * 2 ** 32);
const isTyping = (el) => el?.matches?.("input, select, textarea");
const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
const fresh = (start) => generateSong({ ...start, seed: newSeed() });

export default function App() {
  const [state, rawDispatch] = useReducer(reducer, null);
  const [tabLock, setTabLock] = useState(false);     // another tab is editing this song
  const [newer, setNewer] = useState(false);         // the file uses options from a newer version
  const [songsOpen, setSongsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [bouncing, setBouncing] = useState(false);
  const [persisted, setPersisted] = useState(null);
  const [start, setStartState] = useState(loadStart); // what the next Generate will use
  const [loop, setLoop] = useState(false);           // play the selected section round and round
  const [from, setFrom] = useState(0);               // the instance "Play" last started at
  const [playing, setPlaying] = useState(-1);        // the instance under the playhead
  const [saved, setSaved] = useState("saved");       // "saving" | "saved" | "error"
  const [fileNote, setFileNote] = useState("");
  const [problem, setProblem] = useState(null);      // { title, errors } from a rejected file
  const fileHandle = useRef(null);
  const locked = tabLock || newer;
  const lockRef = useRef(false);
  lockRef.current = locked;
  // A read-only song takes no edits. Selection still moves.
  const dispatch = useCallback((a) => { if (lockRef.current && ["edit", "undo", "redo"].includes(a.type)) return; rawDispatch(a); }, []);
  const setStart = (patch) => setStartState((cur) => {
    const next = { ...cur, ...patch };
    try { localStorage.setItem(START_KEY, JSON.stringify(next)); } catch {}
    return next;
  });
  useSyncExternalStore(engine.subscribe, () => engine.version);

  // Open the last song, or make one. Stored songs from older builds are migrated here.
  useEffect(() => {
    loadLastProject()
      .then((p) => {
        const r = p && loadSong(p);
        rawDispatch({ type: "load", song: r?.ok ? r.song : fresh(loadStart()) });
      })
      .catch(() => rawDispatch({ type: "load", song: fresh(loadStart()) }));
  }, []);

  // Autosave to IndexedDB shortly after every change, and at once when the page is hidden.
  const song = state?.song, inst = state?.inst ?? 0;
  const pending = useRef(null);
  useEffect(() => {
    if (!song || locked) return;
    setSaved("saving");
    pending.current = song;
    const flush = () => {
      if (pending.current !== song) return;
      pending.current = null;
      saveProject(song).then(() => setSaved("saved"), () => setSaved("error"));
    };
    const t = setTimeout(flush, 250);
    addEventListener("pagehide", flush);
    return () => { clearTimeout(t); removeEventListener("pagehide", flush); };
  }, [song, locked]);

  // One tab edits a song at a time.
  const tabs = useMemo(() => watchTabs(() => setTabLock(true)), []);
  useEffect(() => () => tabs.close(), [tabs]);
  const songId = song?.id;
  useEffect(() => {
    if (!songId) return;
    let live = true;
    tabs.claim(songId).then((mine) => { if (live) setTabLock(!mine); });
    return () => { live = false; };
  }, [songId, tabs]);

  const latest = useRef(null);
  latest.current = { state, loop, from };

  // A snapshot every ten minutes while the song is being changed.
  const snap = useRef({ song: null, at: 0 });
  useEffect(() => {
    const t = setInterval(() => {
      const cur = latest.current?.state?.song;
      if (!cur || lockRef.current) return;
      if (snap.current.song?.id !== cur.id) { snap.current = { song: cur, at: Date.now() }; return; }
      if (cur !== snap.current.song && Date.now() - snap.current.at >= 600000) {
        snap.current = { song: cur, at: Date.now() };
        takeSnapshot(cur, "automatic").catch(() => {});
      }
    }, 30000);
    return () => clearInterval(t);
  }, []);

  // Ask the browser to keep our storage once there is something worth keeping.
  const edited = (state?.past.length ?? 0) > 0;
  useEffect(() => { if (edited) requestPersistence().then(setPersisted); }, [edited]);

  // What the engine plays: the selected section round and round, or the song from where Play was pressed.
  const engineSong = useMemo(() => (song ? (loop ? loopSong(song, inst) : songFrom(song, from, inst)) : null), [song, loop, from, loop ? inst : 0]);
  useEffect(() => { if (engineSong) engine.setSong(engineSong); }, [engineSong]);

  // Which section is under the playhead.
  useEffect(() => {
    if (!engine.playing) { setPlaying(-1); return; }
    const t = setInterval(() => {
      const { state, loop, from } = latest.current;
      if (loop) return setPlaying(state.inst);
      let tick = engine.positionTicks();
      if (tick < 0) return;
      for (let i = from; i < state.song.arrangement.length; i++) {
        const len = sectionLength(sectionOf(state.song, i));
        if (tick < len) return setPlaying(i);
        tick -= len;
      }
    }, 100);
    return () => clearInterval(t);
  }, [engine.playing]);

  const api = useMemo(() => ({
    cur: () => latest.current.state,
    replace(song, inst, group) { dispatch({ type: "edit", song, inst, group }); },
  }), [dispatch]);

  const ops = useMemo(() => {
    const edit = (fn, at) => { const { song, inst } = api.cur(); api.replace(fn(song, inst), at === undefined ? inst : at(song, inst)); };
    return {
      select: (i) => dispatch({ type: "select", inst: i }),
      apply: (fn, group) => { const { song, inst } = api.cur(); api.replace(fn(song), inst, group); },
      move: (a, b) => api.replace(moveInstance(api.cur().song, a, b), b),
      duplicate: () => edit((song, inst) => copyLinked(song, inst), (_, inst) => inst + 1),
      remove: () => edit((song, inst) => removeInstance(song, inst), (song, inst) => Math.min(inst, song.arrangement.length - 2)),
      add: (name) => edit((song, inst) => addPart(song, inst, name, newSeed()), (_, inst) => inst + 1),
      cell: (i, laneId) => edit((song) => cycleActivity(song, i, laneId)),
      intensity: (i, laneId) => edit((song) => cycleIntensity(song, i, laneId)),
      dynamics: (i, v) => edit((song) => setDynamics(song, i, v)),
      mute: (laneId) => edit((song) => setLane(song, laneId, { mute: !song.lanes.find((l) => l.id === laneId).mute })),
      rerollLane: (laneId) => edit((song) => rerollLane(song, laneId, newSeed())),
      rerollShape: () => edit((song) => rerollShape(song, newSeed())),
      resetShape: () => edit((song) => resetShape(song)),
    };
  }, [api, dispatch]);

  // ---- transport
  const act = useRef(null);
  act.current = {
    play() {
      if (engine.playing) return engine.stop();
      setFrom(inst);
      engine.setSong(loop ? loopSong(song, inst) : songFrom(song, inst, inst));
      engine.play({ loop });
    },
    /** A new song in place of this one, as one undo step. The song keeps its place in the list and a title the user gave it. */
    generate() {
      const made = fresh(start), named = song.title && !Object.values(STYLES).some((s) => song.title === `${s.name} start`);
      engine.stop();
      setFrom(0);
      api.replace({ ...made, id: song.id, created_at: song.created_at, title: named ? song.title : made.title }, 0);
    },
  };

  useEffect(() => {
    const onKey = (e) => {
      if (!latest.current.state) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.code === "KeyZ") { e.preventDefault(); dispatch({ type: e.shiftKey ? "redo" : "undo" }); return; }
      if (mod && e.code === "KeyS") { e.preventDefault(); saveFile(); return; }
      if (e.code === "Escape") { setMoreOpen(false); return; }
      if (mod || isTyping(e.target)) return;
      if (e.code === "Space" && !e.target.closest?.("button")) { e.preventDefault(); engine.start(); act.current.play(); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [dispatch]);

  // ---- files and songs
  /** Put a song on screen. `doc` may be from an older build; it is migrated and checked first. */
  function show(doc, { label, fromFile = false, handle = null } = {}) {
    const r = loadSong(doc);
    if (!r.ok) { setProblem({ title: `${label} was rejected`, errors: r.errors }); return false; }
    engine.stop();
    fileHandle.current = handle;
    setProblem(null);
    setNewer(r.readOnly);
    setTabLock(false);
    setFrom(0);
    setFileNote(fromFile ? `Opened ${label}${r.migratedFrom ? ` · migrated from format ${r.migratedFrom}` : ""}` : "");
    if (fromFile) markBackup(r.song.id);
    rawDispatch({ type: "load", song: r.song });
    return true;
  }
  /** Make sure the open song is stored before another one replaces it on screen. */
  async function flush() {
    const cur = latest.current.state?.song;
    if (cur && !lockRef.current) await saveProject(cur).catch(() => {});
  }
  async function saveFile() {
    try {
      const cur = latest.current.state.song;
      const handle = await saveSongFile(cur, fileHandle.current);
      if (handle === undefined) return;
      fileHandle.current = handle;
      markBackup(cur.id);
      setFileNote(`File saved ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
    } catch (err) { setProblem({ title: "Could not save the file", errors: [{ path: "", message: err.message }] }); }
  }
  async function openFile() {
    let picked;
    try { picked = await openSongFile(); } catch (err) { return setProblem({ title: "Could not open the file", errors: [{ path: "", message: err.message }] }); }
    if (!picked) return;
    let doc;
    try { doc = JSON.parse(picked.text); } catch { return setProblem({ title: `${picked.name} is not a song file`, errors: [{ path: "", message: "It is not valid JSON." }] }); }
    await flush();
    // If this song is already in the browser, the file replaces it; keep a copy of what was there.
    const existing = doc?.id && (await getProject(doc.id).catch(() => null));
    if (show(doc, { label: picked.name, fromFile: true, handle: picked.handle }) && existing) takeSnapshot(existing, "before opening a file").catch(() => {});
  }
  async function newSong() {
    await flush();
    setSongsOpen(false);
    show(fresh(start), { label: "New song" });
  }
  async function openStored(id) {
    await flush();
    const doc = await getProject(id);
    if (doc && show(doc, { label: doc.title || "Song" })) setSongsOpen(false);
  }
  async function restoreSnapshot(n) {
    const cur = latest.current.state.song;
    const doc = await getSnapshot(cur.id, n);
    if (!doc) return;
    await takeSnapshot(cur, "before restoring a snapshot").catch(() => {});
    if (show(doc, { label: "Snapshot" })) setSongsOpen(false);
  }
  async function useHere() {
    const id = latest.current.state.song.id;
    tabs.take(id);
    const doc = await getProject(id).catch(() => null); // the other tab's latest save
    const r = doc && loadSong(doc);
    if (r?.ok) rawDispatch({ type: "load", song: r.song });
    setTabLock(false);
  }
  function exportMid() {
    const s = latest.current.state.song;
    const a = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(new Blob([exportMidi(s)], { type: "audio/midi" })),
      download: `${(s.title || "song").replace(/[\\/:*?"<>|]+/g, " ").trim() || "song"}.mid`,
    });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setFileNote("MIDI file exported");
  }

  const total = useMemo(() => (song ? resolveSong(song) : null), [song]);
  if (!state) return <div className="boot">Loading…</div>;

  const infos = describeArrangement(song);
  const backup = backupStatus(song.id);
  const bars = infos.reduce((n, x) => n + x.bars, 0);
  const more = (fn) => () => { setMoreOpen(false); fn(); };
  const edit = (fn, group) => api.replace(fn(song), inst, group);

  return (
    <div className="app" onPointerDown={() => engine.start()}>
      <header className="top">
        <strong className="brand" aria-label="Layered">{[..."Layered"].map((ch, i) => <span key={i} aria-hidden="true">{ch}</span>)}</strong>
        <input className="title" aria-label="Song title" value={song.title} onChange={(e) => edit((s) => ({ ...s, title: e.target.value, updated_at: new Date().toISOString() }), "title")} />
        <button className="play" onClick={() => act.current.play()} aria-label={engine.playing ? "Stop" : "Play"} data-testid="play">{engine.playing ? "■" : "▶"}</button>
        <label className="check" title="Play the selected section round and round instead of the song from there">
          <input type="checkbox" checked={loop} data-testid="loop" onChange={(e) => { setLoop(e.target.checked); if (!e.target.checked) setFrom(inst); }} /> Loop section
        </label>
        <span className="mono hint">{bars} bars · {clock(total.totalSec)}</span>
        <span className={`chip ${engine.status === "error" || saved === "error" ? "bad" : ""}`} data-testid="save-chip">
          {locked ? "Read-only" : saved === "error" ? "Could not save in this browser" : saved === "saving" ? "Saving…" : "Saved"}
          {fileNote ? ` · ${fileNote}` : ""}
          {engine.status === "loading" ? " · Loading sounds…" : engine.status === "error" ? ` · No sound: ${engine.error}` : ""}
        </span>
        <span className="spacer" />
        <button onClick={() => dispatch({ type: "undo" })} disabled={!state.past.length} data-testid="undo" title="⌘Z">Undo</button>
        <button className="primary" onClick={exportMid} data-testid="export-midi" title="One track per part, with tempo and key. Open it in your DAW">Export MIDI</button>
        <div className="more-wrap">
          <button onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen} data-testid="more">More ▾</button>
          {moreOpen && (
            <div className="more-menu" role="menu">
              <button role="menuitem" onClick={more(() => setSongsOpen(true))} data-testid="songs-open">Songs…</button>
              <button role="menuitem" onClick={more(saveFile)}>Save song file{backup.stale ? " (not backed up)" : ""}</button>
              <button role="menuitem" onClick={more(openFile)}>Open song file…</button>
              <button role="menuitem" onClick={more(() => { engine.start(); setBouncing(true); })} data-testid="bounce-open">Bounce audio (.wav)…</button>
            </div>
          )}
        </div>
      </header>

      {locked && (
        <div className="lock" role="status" data-testid="lock">
          {tabLock
            ? <>This song is open in another tab, so this tab is read-only. <button onClick={useHere}>Use here</button></>
            : "This file uses options from a newer version of the app, so it is read-only here."}
        </div>
      )}
      {problem && (
        <div className="problem" role="alert">
          <b>{problem.title}</b>
          <button className="link" onClick={() => setProblem(null)}>Dismiss</button>
          <ul>{problem.errors.slice(0, 8).map((e, i) => <li key={i}>{e.path ? `${e.path}: ` : ""}{e.message}</li>)}</ul>
          {problem.errors.length > 8 && <p>and {problem.errors.length - 8} more.</p>}
        </div>
      )}

      <div className="start" data-testid="start">
        <label>Style
          <select aria-label="Style" data-testid="start-style" value={start.style} onChange={(e) => setStart({ style: e.target.value })}>
            {Object.entries(STYLES).map(([id, s]) => <option key={id} value={id}>{s.name}</option>)}
          </select>
        </label>
        <label>Form
          <select aria-label="Form" data-testid="start-form" value={start.form} onChange={(e) => setStart({ form: e.target.value })}>
            {FORMS.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        <button className="primary big" onClick={() => act.current.generate()} data-testid="generate" disabled={locked}
          title="Writes a whole new song in this style, key and form, in place of this one. Undo brings the old one back">Generate</button>
        <span className="divider" />
        <label title="Changes this song now, and is used by the next Generate">Key
          <span>
            <select aria-label="Key" data-testid="song-tonic" value={song.tonic} onChange={(e) => { setStart({ tonic: e.target.value }); edit((s) => setSongKey(s, { tonic: e.target.value })); }}>
              {Object.keys(TONICS).map((t) => <option key={t} value={t}>{pretty(t)}</option>)}
            </select>
            <select aria-label="Major, minor or another mode" data-testid="song-mode" value={song.mode} onChange={(e) => { setStart({ mode: e.target.value }); edit((s) => setSongKey(s, { mode: e.target.value })); }}>
              {Object.keys(MODES).map((m) => <option key={m} value={m}>{MODE_NAMES[m] ?? m}</option>)}
            </select>
          </span>
        </label>
        <label title="Beats per minute. A new song picks a tempo that suits its style">Tempo
          <input type="number" aria-label="Tempo" data-testid="song-bpm" min="40" max="240" value={song.bpm}
            onChange={(e) => { const v = e.target.valueAsNumber; if (v >= 40 && v <= 240) edit((s) => setSongKey(s, { bpm: v }), "song-bpm"); }} />
        </label>
      </div>

      <Sketch song={song} infos={infos} active={inst} playing={playing} ops={ops} />

      {songsOpen && (
        <SongsDialog current={song} persisted={persisted} locked={locked} onOpen={openStored} onNew={newSong} onRestore={restoreSnapshot}
          onDeletedCurrent={async () => { const next = await loadLastProject().catch(() => null); const r = next && loadSong(next); setSongsOpen(false); setTabLock(false); setNewer(false); rawDispatch({ type: "load", song: r?.ok ? r.song : fresh(start) }); }}
          onClose={() => setSongsOpen(false)} />
      )}
      {bouncing && <BounceDialog song={song} seconds={total.totalSec} onClose={() => setBouncing(false)} />}
    </div>
  );
}
