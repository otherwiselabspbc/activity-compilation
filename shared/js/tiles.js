// Letter tiles and the letter-sound player (Vision VZ-8, RP-10), first used by hear-build-words (ENC-10).
// Written for reuse by the other tile activities in the corpus (ENC-11 sound boxes, ENC-12 word chains, ENC-13).
//
//  * Tiles are tap-only in the first release (tactile inputs spec, Otto 2026-11-22: no drag) and commit on
//    touch-down, as the letter cards do (ORT-17 style), so latency is honest and a slow lift never loses a tap.
//  * Tray tiles are stamps: tapping one puts a copy on the build line and the tray keeps it, so words with a
//    repeated letter (dad, mom, pop) need no second tile and extra tiles (insertions) stay possible.
//  * Letter sounds are Otto's recordings (the stimulus voice) from shared/sounds/, never device speech: a
//    phoneme the browser would read as a letter name is worse than silence (Sound assets spec).

import { el } from "./components.js";

/** A letter tile. `onTap(letter, event)` fires on touch-down; a second simultaneous finger is ignored. */
export function letterTile(letter, { onTap, label } = {}) {
  const btn = el("button", { class: "ol-tile", type: "button", "data-letter": letter, "aria-label": label || `letter ${letter}` }, [
    el("span", { class: "ol-tile__glyph", text: letter }),
  ]);
  if (onTap) {
    let active = 0;
    btn.addEventListener("pointerdown", (e) => {
      active++;
      if (active > 1) return;
      if (btn.disabled || btn.classList.contains("is-dim")) return;
      e.preventDefault();
      onTap(letter, e);
    });
    const release = () => { active = Math.max(0, active - 1); };
    for (const t of ["pointerup", "pointercancel", "pointerleave"]) btn.addEventListener(t, release);
    btn.addEventListener("keydown", (e) => { // keyboard supported, never required (PL-2)
      if ((e.key === "Enter" || e.key === " ") && !btn.disabled) { e.preventDefault(); onTap(letter, e); }
    });
  }
  return btn;
}

/**
 * Plays phoneme clips by sound ID (ph.a, ph.k …) through the narrator's AudioContext.
 * Missing clips are recorded and skipped silently (there is no acceptable fallback voice for a phoneme).
 */
export class SoundPlayer {
  constructor({ manifest, baseUrl, getContext }) {
    this.manifest = manifest;
    this.baseUrl = baseUrl;
    this.getContext = getContext;
    this.buffers = new Map();
    this.missing = new Set();
    this.current = null;
  }

  idForLetter(letter) { return this.manifest.letter_default[letter] || null; }

  async preload(ids) {
    const ctx = this.getContext();
    await Promise.all([...new Set(ids)].map(async (id) => {
      const s = this.manifest.sounds[id];
      try {
        if (!s) throw new Error("unknown sound");
        const res = await fetch(new URL(s.audio, this.baseUrl).href, { cache: "force-cache" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (!ctx) throw new Error("no AudioContext");
        this.buffers.set(id, await ctx.decodeAudioData((await res.arrayBuffer()).slice(0)));
      } catch { this.missing.add(id); }
    }));
    return { missing: [...this.missing] };
  }

  /** Play one sound; resolves when it ends or is stopped. A new play() stops the previous one. */
  play(id) {
    this.stop();
    const ctx = this.getContext();
    const buffer = this.buffers.get(id);
    if (!ctx || !buffer) return Promise.resolve({ played: false });
    if (ctx.state !== "running") ctx.resume().catch(() => {});
    return new Promise((resolve) => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      const entry = { stop: () => { src.onended = null; try { src.stop(); } catch { /* ignore */ } resolve({ played: false }); } };
      src.onended = () => { if (this.current === entry) this.current = null; resolve({ played: true }); };
      this.current = entry;
      try { src.start(); } catch { resolve({ played: false }); }
    });
  }

  playLetter(letter) { const id = this.idForLetter(letter); return id ? this.play(id) : Promise.resolve({ played: false }); }

  stop() { const c = this.current; this.current = null; c?.stop(); }
}
