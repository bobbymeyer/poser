import { useEffect, useState } from "react";
import { bounceSkips } from "../editor/laneOps.js";
import { bounceWav } from "../audio/bounce.js";

const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;

/** Bounce dialog: says what will be left out, renders, then offers the file. */
export function BounceDialog({ song, seconds, onClose }) {
  const [job, setJob] = useState({ status: "idle" });
  const skipped = bounceSkips(song);
  const name = `${(song.title || "song").replace(/[\\/:*?"<>|]+/g, " ").trim() || "song"}.wav`;
  useEffect(() => () => { if (job.url) URL.revokeObjectURL(job.url); }, [job.url]);
  async function render() {
    setJob({ status: "rendering" });
    try {
      const { blob, seconds } = await bounceWav(song);
      setJob({ status: "done", url: URL.createObjectURL(blob), size: blob.size, seconds });
    } catch (err) { console.error(err); setJob({ status: "error", error: err.message }); }
  }
  return (
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Bounce to WAV" data-testid="bounce">
        <h2>Bounce to WAV</h2>
        <p>The whole song, {clock(seconds)} plus a short tail, as 44.1 kHz 16-bit stereo. Mute and solo are honoured.</p>
        {skipped.length ? (
          <div className="skips" data-testid="skips">
            <b>Skipped: {skipped.length === 1 ? "1 MIDI-out lane" : `${skipped.length} MIDI-out lanes`}</b>
            <ul>{skipped.map((n) => <li key={n}>{n}</li>)}</ul>
            <span>A bounce can only render SoundFont lanes. Record these from your MIDI device separately.</span>
          </div>
        ) : <p className="hint" data-testid="skips">Nothing is skipped: every audible lane plays from a SoundFont.</p>}
        {job.status === "rendering" && <p role="status">Rendering…</p>}
        {job.status === "error" && <p className="warn" role="alert">The bounce failed: {job.error}</p>}
        {job.status === "done" && (
          <div className="done">
            <audio controls src={job.url} />
            <a className="download" href={job.url} download={name} data-testid="wav-link">Download {name} · {(job.size / 1048576).toFixed(1)} MB</a>
          </div>
        )}
        <div className="dialog-foot">
          <button onClick={onClose}>Close</button>
          {job.status !== "done" && <button className="primary" disabled={job.status === "rendering"} onClick={render} data-testid="render">Render</button>}
        </div>
      </div>
    </div>
  );
}
