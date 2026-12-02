import { useRef, useState } from "react";
import { SECTION_TEMPLATES } from "../editor/arrangeOps.js";
import { SONG_FORMS } from "../editor/libraryOps.js";

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const pretty = (id) => id.replace("b", "♭").replace("#", "♯");
const keyLabel = (x) => `${pretty(x.tonic)} ${cap(x.mode)}`;
const liftLabel = (x) => (x.lift > 0 ? `↑ +${x.lift}` : x.lift < 0 ? `↓ −${-x.lift}` : cap(x.mode));
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Drag cards along a row. Plain drag moves; Alt-drag copies a linked instance to the drop point. */
function useReorder({ onMove, onCopy }) {
  const row = useRef(null);
  const [drop, setDrop] = useState(null);
  const start = (e, index) => {
    if (e.button !== 0) return;
    const x0 = e.clientX;
    let dragging = false, at = null;
    const move = (ev) => {
      if (!dragging && Math.abs(ev.clientX - x0) < 6) return;
      dragging = true;
      const cards = [...row.current.querySelectorAll("[data-card]")];
      at = cards.filter((c) => { const r = c.getBoundingClientRect(); return r.left + r.width / 2 < ev.clientX; }).length;
      setDrop(at);
    };
    const up = (ev) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      setDrop(null);
      if (!dragging || at === null) return;
      if (ev.altKey) return onCopy(index, at);
      const to = at > index ? at - 1 : at;
      if (to !== index) onMove(index, to);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  };
  const dropClass = (i, n) => (drop === i ? " drop-before" : drop === n && i === n - 1 ? " drop-after" : "");
  return { row, start, dropClass };
}

function Tools({ infos, active, ops, library = [], formLibrary = [] }) {
  const pick = (value) => {
    if (!value) return;
    const entry = library.find((e) => e.id === value);
    if (entry) ops.addEntry(entry); else ops.add(SECTION_TEMPLATES.find((t) => t.name === value));
  };
  const mine = library.filter((e) => e.tag === "your library"), factory = library.filter((e) => e.tag !== "your library");
  return (
    <div className="arr-tools">
      <select aria-label="Add section" value="" onChange={(e) => pick(e.target.value)}>
        <option value="">Add section…</option>
        <optgroup label="Empty, in this key">
          {SECTION_TEMPLATES.map((t) => <option key={t.name} value={t.name}>{t.name} · {plural(t.bars, "bar")}</option>)}
        </optgroup>
        <optgroup label="Ready-made">
          {factory.map((e) => <option key={e.id} value={e.id}>{e.name} · {e.tag}</option>)}
        </optgroup>
        {mine.length > 0 && <optgroup label="Your library">{mine.map((e) => <option key={e.id} value={e.id}>{e.name} · {plural(e.section.bars, "bar")}</option>)}</optgroup>}
      </select>
      <select aria-label="Song form" value="" data-testid="song-form"
        title="Lays the whole song out in a form. Sections you already have are used by name and linked where they repeat; missing ones are made in this key and tempo, with chords and patterns. Nothing is deleted: sections the form does not use stay at the end"
        onChange={(e) => { const form = SONG_FORMS.find((f) => f.id === e.target.value); if (form) ops.form(form, formLibrary); }}>
        <option value="">Song form…</option>
        {SONG_FORMS.map((f) => <option key={f.id} value={f.id}>{f.name} · {f.parts.length} sections</option>)}
      </select>
      <button onClick={ops.duplicate} title="Add another linked instance of this section (or Alt-drag a card)">Duplicate (linked)</button>
      <button data-testid="variants-make" onClick={ops.variants}
        title="Puts up to four trial copies of this section after it, each with one thing changed and named for it: the kit varied, the bass moved onto the kick, a new melody, the chords struck again and so on. Play through them, then keep the one you like. Press again for a different set. One undo step">Make four variants</button>
      {infos[active]?.variantOf && <button data-testid="variants-keep" onClick={ops.keepVariant}
        title="This variant takes the original section's place everywhere it plays, and the other variants are removed">Keep this variant</button>}
      {infos[active]?.variants > 0 && <button data-testid="variants-drop" onClick={ops.dropVariants}
        title="Removes every trial variant of this section and leaves the original as it was">Discard {infos[active].variants === 1 ? "the variant" : `${infos[active].variants} variants`}</button>}
      <button aria-label="Move earlier" disabled={active === 0} onClick={() => ops.move(active, active - 1)}>◀</button>
      <button aria-label="Move later" disabled={active === infos.length - 1} onClick={() => ops.move(active, active + 1)}>▶</button>
      <button disabled={infos.length < 2} onClick={ops.remove}>Delete</button>
    </div>
  );
}

/** The arrangement strip above the section view. */
export function ArrangementStrip({ infos, active, playing, ops, library, formLibrary }) {
  const { row, start, dropClass } = useReorder({ onMove: ops.move, onCopy: ops.copy });
  const bars = infos.reduce((n, x) => n + x.bars, 0), cur = infos[active];
  return (
    <div className="arr">
      <div className="arr-head">
        <b>Arrangement</b>
        <span className="hint">{plural(bars, "bar")} · {plural(infos.length, "section")} · click selects, drag moves, Alt-drag copies a linked instance</span>
        <Tools infos={infos} active={active} ops={ops} library={library} formLibrary={formLibrary} />
      </div>
      <div className="arr-row" ref={row}>
        {infos.map((x, i) => (
          <button key={x.id} data-card data-testid="acard" style={{ flex: `${x.bars} 1 0` }}
            className={`acard${i === active ? " active" : x.sectionId === cur.sectionId ? " linked" : ""}${i === playing ? " playing" : ""}${dropClass(i, infos.length)}`}
            onPointerDown={(e) => { ops.select(i); start(e, i); }}>
            <span className="aname">
              {x.name}
              {x.keyChanged && <i className="lift">{liftLabel(x)}</i>}
              {x.count > 1 && <i className="badge">×{x.count}</i>}
            </span>
            <span className="ameta">{plural(x.bars, "bar")} · {keyLabel(x)} · <span className={x.tempoChanged ? "amber" : ""}>{x.bpm}</span></span>
          </button>
        ))}
      </div>
    </div>
  );
}
