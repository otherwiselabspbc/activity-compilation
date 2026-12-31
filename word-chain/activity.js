// See Word Chain, Tap Changed Grapheme, Say New Word — Activity Corpus DEC-23 (Decoding › Visual, Tactile, Speech ›
// See, Tap, Say). Units: a chain of 5–8 words from shared/data/words-cvc.json (or words-blends.json with
// pattern=longer), each differing from the last by one letter in any position (sat → sit → sip → tip → top).
//
// The tutor's exercise this digitizes: Word Building (Beck & Beck; McCandliss et al., 2003). The child reads the
// word; the tutor swaps one letter tile; the child points to what changed and reads the new word. If the child reads
// the previous word, the tutor points to the changed letter, says its sound, and the child reads again (family error
// pattern). Any other misreading gets the letter-by-letter tap-through used in see-say-words.
//
// Speech: half-duplex, the shared word scorer. Unclear is never an error; the family's fallback is three spoken words
// to tap (See, Hear, Tap; R-7, SR-9). Letter sounds are Otto's recordings; tutor lines are Kokoro af_heart.

import { makeRng, randomSeed } from "../shared/js/rng.js";
import { Narrator, loadManifest } from "../shared/js/narration.js";
import { Telemetry } from "../shared/js/telemetry.js";
import { readParams, runKeyFor, RunState, exitToHost } from "../shared/js/host.js";
import { buildShell, renderProgress, showStart, showComplete, makeTone, debugDrawer, Icons, el } from "../shared/js/components.js";
import { SoundPlayer } from "../shared/js/tiles.js";
import {
  Listener, speechSupported, compileWordLexicon, readWordAlternative, scoreWordAttempt, decideWordItem, classifyMisreading, attemptWith,
} from "../shared/js/speech-capture.js";

export const ACTIVITY_ID = "dec-23-word-chain";
export const VERSION = "1.0.0";

export const TIMING = {
  acceptableMs: 4500,      // PEDAGOGY M-6: decodable CVC <= 3 s, x1.5 for K–1 (AC-11)
  windowMs: 9000,          // R-9: 2x acceptable
  betweenStepsMs: 1000,    // pedagogy decision 5
  optionGapMs: 600,
  postPromptPauseMs: 800,
  confirmHoldMs: 650,
  betweenItemsMs: 400,
  soundGapMs: 160,         // tap-through: between letter sounds
  flipMs: 420,             // the letter change: old letter turns away, new letter turns in
  tapTimeoutMs: 15000,
  ceilingActiveMs: 240000, // AC-3 is 3 min; a chain of 6–8 reads runs a little longer, so 4 min (noted in the README)
  perItemActiveCapMs: 45000,
};

const DEFAULTS = {
  phase: "guided", pattern: "cvc", length: "6", units: "", seed: "", sfx: "1", hand: "right", heard: "0",
  speech: "", narration: "", debug: "0", return: "",
};
const PHASES = new Set(["model", "guided", "independent"]); // See, Tap, Say family: model, guided, independent
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MIC_ICON = () => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
  s.innerHTML = '<rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M6 11a6 6 0 0 0 12 0M12 17v3.5M9 20.5h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
  return s;
};

/** The one position where two same-length words differ, or -1. */
export function changedAt(a, b) {
  if (a.length !== b.length) return -1;
  const d = [...a].map((c, i) => (c !== b[i] ? i : -1)).filter((i) => i >= 0);
  return d.length === 1 ? d[0] : -1;
}

/**
 * A chain: a walk over words one letter apart, no word twice, the changed position different from the last change
 * where possible (Word Building moves the change around the word), and no link the recognizer can't hear (final
 * voicing, f/v onset, e/i before m/n: reading the previous word would be indistinguishable from the new one).
 */
export function buildChain(words, length, rng, lex) {
  const ok = (a, b) => changedAt(a, b) >= 0 && !classifyMisreading(a, b, lex).ambiguous && !classifyMisreading(b, a, lex).ambiguous;
  const next = new Map(words.map((w) => [w, words.filter((x) => ok(w, x))]));
  let best = [], bestRepeats = Infinity;
  for (const start of rng.shuffle(words.filter((w) => next.get(w).length >= 2)).slice(0, 60)) {
    const chain = [start];
    while (chain.length < length) {
      const cur = chain[chain.length - 1];
      const lastPos = chain.length > 1 ? changedAt(chain[chain.length - 2], cur) : -1;
      const cands = next.get(cur).filter((w) => !chain.includes(w));
      if (!cands.length) break;
      const fresh = cands.filter((w) => changedAt(cur, w) !== lastPos);
      const pool = fresh.length ? fresh : cands;
      // Prefer words that keep the chain going.
      pool.sort((a, b) => next.get(b).filter((w) => !chain.includes(w)).length - next.get(a).filter((w) => !chain.includes(w)).length);
      chain.push(rng.shuffle(pool.slice(0, 4))[0]);
    }
    // Best = full length first, then the fewest same-position changes in a row.
    const repeats = chain.filter((w, i) => i >= 2 && changedAt(chain[i - 1], w) === changedAt(chain[i - 2], chain[i - 1])).length;
    if (chain.length > best.length || (chain.length === best.length && repeats < bestRepeats)) { best = chain; bestRepeats = repeats; }
    if (best.length >= length && bestRepeats === 0) break;
  }
  return best;
}

async function main() {
  const root = document.getElementById("activity");
  const params = readParams(DEFAULTS);
  const debug = params.debug === "1";
  const fast = params.fast === "1"; // test hook: every wait x0.1. Never used with children.
  const timing = fast
    ? Object.fromEntries(Object.entries(TIMING).map(([k, v]) => [k, /ceiling|Cap/.test(k) ? v : Math.max(30, Math.round(v * 0.1))]))
    : TIMING;

  const [cvcBank, blendBank, soundManifest, lexData, excludedData] = await Promise.all([
    fetch("../shared/data/words-cvc.json").then((r) => r.json()),
    fetch("../shared/data/words-blends.json").then((r) => r.json()),
    fetch("../shared/sounds/manifest.json").then((r) => r.json()),
    fetch("../shared/data/word-reading-lexicon.json").then((r) => r.json()),
    fetch("../shared/data/speech-excluded-words.json").then((r) => r.json()),
  ]);
  const lex = compileWordLexicon(lexData);
  const bank = { words: { ...cvcBank.words, ...blendBank.words }, version: `cvc ${cvcBank.version} + blends ${blendBank.version}` };
  // The child reads every word in the chain aloud, so words the speech set-up can't catch are never used (Otto 2026-12-19).
  const excluded = new Set(Object.keys(excludedData.words));
  const phase = PHASES.has(params.phase) ? params.phase : "guided";
  const showHeard = params.heard === "1" && phase === "guided";
  const pattern = params.pattern === "longer" ? "longer" : "cvc";
  const length = Math.max(5, Math.min(8, Number(params.length) || 6)); // corpus: the chain continues for 5–8 words
  const pool = Object.keys(pattern === "longer" ? blendBank.words : cvcBank.words).filter((w) => !excluded.has(w) && w.length >= (pattern === "longer" ? 4 : 3));

  const runKey = runKeyFor({ ...params, phase, pattern, length });
  const saved = RunState.load(ACTIVITY_ID, runKey);
  const seed = saved?.seed ?? (params.seed ? Number(params.seed) >>> 0 : randomSeed());

  /** units=sat,sit,sip,... : an explicit chain (each word one letter from the last, all in the bank). */
  function parseChain(s) {
    const ws = s.split(/[,\s]+/).map((w) => w.trim().toLowerCase()).filter(Boolean);
    if (ws.length < 3 || ws.length > 8 || ws.some((w) => !bank.words[w] || excluded.has(w))) return null;
    for (let i = 1; i < ws.length; i++) if (changedAt(ws[i - 1], ws[i]) < 0) return null;
    return ws;
  }
  const chain = saved?.chain ?? (params.units ? parseChain(params.units) : null) ?? buildChain(pool, length, makeRng(seed), lex);

  let sfxOn = params.sfx !== "0";
  let replayRequest = null;
  const ui = buildShell(root, {
    hand: params.hand === "left" ? "left" : "right",
    lines: "0",
    sfxOn,
    onReplay: () => { if (started && replayRequest) replayRequest(); },
    onToggleSfx: () => { sfxOn = !sfxOn; ui.setSfx(sfxOn); },
  });
  ui.replayBtn.setAttribute("aria-label", "Hear the instruction again");
  const drawer = debug ? debugDrawer(root) : null;

  const manifest = await loadManifest("./narration/manifest.json");
  const narrator = new Narrator({
    manifest,
    baseUrl: new URL("./narration/", location.href).href,
    onCaption: (t) => ui.setCaption(t),
    onPlayingChange: (p) => ui.setPlaying(p),
    forceMode: ["audio", "tts", "text"].includes(params.narration) ? params.narration : null,
    textHoldScale: fast ? 0.1 : 1,
  });
  const sounds = new SoundPlayer({ manifest: soundManifest, baseUrl: new URL("../shared/sounds/", location.href).href, getContext: () => narrator._ensureContext() });
  const playTone = makeTone(() => narrator.ctx);

  let tapReason = params.speech === "off" ? "speech-off" : speechSupported() ? null : "no-recognizer";
  if (phase === "model") tapReason = null;
  const speechLog = [];
  const listener = !tapReason && params.speech !== "off" && speechSupported() ? new Listener({ continuous: true, onEvent: () => {} }) : null;

  const telemetry = new Telemetry({
    activityId: ACTIVITY_ID, version: VERSION, runKey,
    host: drawer ? { onMessage: (m) => drawer.log(`${m.type} ${JSON.stringify(m.payload).slice(0, 400)}`) } : null,
  });

  const keysForRun = ["intro", "intro_model", "read_first", "watch", "tap_changed", "this_changed", "read_new", "again", "whole", "listen",
    "reread", "together", "your_turn", "tap_prompt", "tap_it", "switch_tap", "review", "model_new", "stop_now", "done"];
  const lens = new Set(chain.flatMap((w) => [w.length - 1, w.length, w.length + 1]));
  for (const w of Object.keys(bank.words)) if (lens.has(w.length)) keysForRun.push(`word.${w}`);
  for (const w of lexData.words) if (lens.has(w.length)) keysForRun.push(`heard.${w}`);

  // Steps: index 0 reads the first word, each later index changes one letter and reads the new word; then a review of
  // missed words ("the item returns later in the activity").
  let step = saved?.step ?? 0;
  let review = saved?.review ?? [];
  let reviewDone = saved?.reviewDone ?? 0;
  let consecutiveUnclear = saved?.consecutiveUnclear ?? 0;
  let activeMs = saved?.activeMs ?? 0;
  if (saved?.tapReason) tapReason = saved.tapReason;
  const resumes = saved ? saved.resumes + 1 : 0;
  let started = false;
  const persist = () => RunState.save(ACTIVITY_ID, runKey, { seed, chain, step, review, reviewDone, consecutiveUnclear, activeMs, tapReason, resumes });

  renderProgress(ui.progress, chain.length, step, step);

  const start = showStart(root, {
    label: saved ? "Tap to continue" : "Tap to start",
    onStart: async () => {
      if (started) return;
      started = true;
      await narrator.unlock();
      if (listener && !tapReason && navigator.mediaDevices?.getUserMedia) {
        try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); }
        catch (e) { tapReason = "microphone-" + (e?.name || "denied"); }
      }
      start.hide();
      run();
    },
  });
  if (chain.length < 3) { start.setHint("No word chain for these settings."); return; }
  const [preload, soundLoad] = await Promise.all([
    narrator.preload([...new Set(keysForRun)], (d, t) => start.setHint(d < t ? `Getting ready… ${d}/${t}` : "")),
    sounds.preload(Object.values(soundManifest.letter_default)),
  ]);
  start.setHint(tapReason === "no-recognizer" ? "This browser can't listen, so the words will be tapped. Chrome or Edge can listen." : "");
  if (preload.missing.length) console.warn(`[${ACTIVITY_ID}] narration missing; falling back (recorded as a deviation):`, preload.missing);
  start.ready();

  // ---- The word card: one letter tile per grapheme (single letters here), a sound dot under each in guided ----
  const area = el("div", { class: "wch-area" });
  const card = el("div", { class: "wch-card" });
  const mic = el("div", { class: "wch-mic", "aria-hidden": "true" }, [MIC_ICON()]);
  const discs = el("div", { class: "wch-options", "aria-label": "Words to choose from" });
  const trail = el("div", { class: "wch-trail", "aria-label": "Words read so far" });
  const heardWord = el("div", { class: "wch-heard__word", "aria-live": "polite" });
  const heardBox = el("div", { class: "wch-heard", "aria-label": "Word heard" }, [el("div", { class: "wch-heard__label", text: "heard" }), heardWord]);
  area.append(trail, el("div", { class: "wch-row" }, [card, showHeard ? heardBox : null]), mic, discs);
  let letterEls = [];
  let currentWord = "";
  let letterTap = null; // set while a letter tap means something (hint while reading, or "tap what changed")

  function setState(s) { area.dataset.state = s; } // read by tests and hosts, not shown
  function setListening(on) { mic.classList.toggle("is-on", on); }
  function setHeard(text, kind = "word") {
    if (!showHeard) return;
    heardBox.dataset.kind = text ? kind : "empty";
    if (!text) return heardWord.replaceChildren();
    if (kind !== "word") return heardWord.replaceChildren(el("span", { class: "wch-heard__raw", text }));
    heardWord.replaceChildren(...[...text].map((ch, i) => el("span", { class: ch === currentWord[i] && text.length === currentWord.length ? "" : "is-diff", text: ch })));
  }
  function heardFromCapture(cap, word) {
    if (scoreWordAttempt([cap], word, lex).score === "correct") return setHeard(word, "match");
    const r = readWordAlternative(cap.alts[0]?.transcript, word, lex);
    if (r.kind === "word") setHeard(r.word); else if (r.kind === "segmented") setHeard(r.tokens.join(" "), "segmented");
  }

  function makeLetter(ch, i) {
    const b = el("button", { class: "wch-letter", type: "button", "data-i": String(i), "aria-label": ch }, [
      el("span", { class: "wch-glyph", text: ch }),
      phase === "guided" ? el("span", { class: "wch-dot", "aria-hidden": "true" }) : null,
    ]);
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); letterTap?.(Number(b.dataset.i)); }); // commit on touch-down
    b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); letterTap?.(Number(b.dataset.i)); } });
    return b;
  }
  function showWord(word) {
    letterEls = [...word].map(makeLetter);
    card.className = "wch-card";
    card.replaceChildren(...letterEls);
    currentWord = word;
    setHeard(""); discs.replaceChildren();
    if (fast) card.dataset.testWord = word; // test hook only (the scripted recognizer needs the target); never set with children
    ui.cards.replaceChildren(area);
  }
  // Guided only: the words read so far stay in a row above the card, so the previous word can be compared. In
  // independent the child spots the change from memory, as with real letter tiles.
  function addToTrail(word) { if (phase !== "independent") trail.append(el("span", { class: "wch-trail__word", text: word })); }

  /** One letter changes in place: the old letter turns away, the new one turns in (the tutor swapping a tile). */
  async function changeLetter(word, pos) {
    const tile = letterEls[pos];
    tile.classList.add("is-flip-out");
    await sleep(timing.flipMs / 2);
    tile.querySelector(".wch-glyph").textContent = word[pos];
    tile.setAttribute("aria-label", word[pos]);
    tile.classList.remove("is-flip-out"); tile.classList.add("is-flip-in");
    await sleep(timing.flipMs / 2);
    tile.classList.remove("is-flip-in");
    currentWord = word;
    if (fast) card.dataset.testWord = word;
  }

  /** Each letter lights with its sound (Otto), the one at ringAt ringed, then the word (as in see-say-words). */
  async function tapThrough(word, ringAt = null) {
    for (let i = 0; i < word.length; i++) {
      letterEls[i]?.classList.add("is-sounding");
      if (i === ringAt) letterEls[i]?.classList.add("is-ringed");
      await sounds.playLetter(word[i]);
      letterEls[i]?.classList.remove("is-sounding");
      await sleep(timing.soundGapMs);
    }
    await sleep(timing.soundGapMs);
    card.classList.add("is-blend");
    await narrator.say(`word.${word}`);
    card.classList.remove("is-blend");
    letterEls.forEach((l) => l.classList.remove("is-ringed"));
  }
  /** The changed letter ringed and sounded (family error pattern: "highlight the changed grapheme, sound it"). */
  async function showChanged(word, pos) {
    letterEls[pos].classList.add("is-ringed", "is-sounding");
    await sounds.playLetter(word[pos]);
    letterEls[pos].classList.remove("is-sounding");
    await sleep(timing.betweenStepsMs * 0.4);
  }
  async function confirm() {
    card.classList.add("is-confirm");
    if (sfxOn) playTone();
    await sleep(timing.confirmHoldMs);
    card.classList.remove("is-confirm");
    letterEls.forEach((l) => l.classList.remove("is-ringed", "is-changed"));
  }

  // ---- One spoken try. In guided, tapping a letter plays its sound without using up the try (P-11). ----
  async function listenOnce(word, { promptKey = null, rec }) {
    let speak = promptKey ? async () => { await narrator.say(promptKey, { prompt: true }); await sleep(timing.postPromptPauseMs * 0.5); } : null;
    while (true) {
      let interruptWith; const interrupt = new Promise((r) => (interruptWith = r));
      let why = null;
      letterTap = phase === "guided" ? (i) => { why = { hint: i }; interruptWith(); } : null;
      replayRequest = () => { why = { replay: true }; interruptWith(); };
      setState("listening-wait");
      const r = await attemptWith({
        listener, speak, windowMs: timing.windowMs,
        score: (caps) => scoreWordAttempt(caps, word, lex),
        isCorrect: (cap) => scoreWordAttempt([cap], word, lex).score === "correct",
        onOpen: () => { setListening(true); setState("listening"); setHeard(""); },
        interrupt,
        log: (ev) => { if (ev.type === "interim" || ev.type === "final") heardFromCapture(ev, word); if (ev.type !== "interim") speechLog.push({ unit: word, ...ev, t: Math.round(ev.t) }); if (debug) drawer.log(`sr ${ev.type} ${ev.alts ? ev.alts.map((a) => a.transcript).join(" | ") : ev.error || ""}`); },
      });
      setListening(false); letterTap = null; replayRequest = null;
      setState("busy");
      if (r.end !== "interrupted") return r;
      if (why?.hint != null) {
        rec.hint_count++; rec.hints.push({ letter: word[why.hint], position: why.hint });
        letterEls[why.hint]?.classList.add("is-sounding");
        await sounds.playLetter(word[why.hint]);
        letterEls[why.hint]?.classList.remove("is-sounding");
        speak = null;
      } else {
        rec.replays++;
        const k = promptKey || rec.prompt_key;
        speak = async () => { await narrator.say(k, { prompt: true }); };
      }
    }
  }
  /** One try, with one re-prompt on silence and one "Say the whole word." on a sounded-out try. */
  async function speechAttempt(word, rec, { promptKey = null } = {}) {
    let r = await listenOnce(word, { promptKey, rec });
    if (r.fatal) return r;
    if (r.score.score === "silence") { rec.reprompts++; r = await listenOnce(word, { promptKey: rec.prompt_key, rec }); if (r.fatal) return r; }
    if (r.score.score === "segmented" && !rec.whole_hint) { rec.whole_hint = true; rec.hint_count++; r = await listenOnce(word, { promptKey: "whole", rec }); }
    rec.captures.push(summarize(r));
    return r;
  }
  const summarize = (r) => ({ score: r.score.score, heard: r.score.heard ?? null, rank: r.score.rank ?? null, from: r.score.from ?? null, confidence: r.score.confidence ?? null, onset_ms: r.onset_ms, end: r.end,
    alts: r.captures.filter((c) => c.final).slice(-1)[0]?.alts.slice(0, 3).map((a) => a.transcript.slice(0, 30)) ?? [] });

  // ---- Tap the letter that changed (dichotomous, first touch) ----
  async function tapChanged(word, pos, rec) {
    const pick = () => new Promise((resolve) => { letterTap = (i) => { letterTap = null; resolve(i); }; });
    await narrator.say("tap_changed", { prompt: true });
    replayRequest = () => { rec.replays++; narrator.say("tap_changed", { prompt: true }); };
    setState("tap-letter");
    const t0 = performance.now();
    let i = await Promise.race([pick(), sleep(timing.tapTimeoutMs).then(() => null)]);
    if (i === null) { rec.change_tap.reprompts++; await narrator.say("tap_changed", { prompt: true }); i = await Promise.race([pick(), sleep(timing.tapTimeoutMs).then(() => null)]); }
    letterTap = null; replayRequest = null; setState("busy");
    rec.change_tap.choice = i; rec.change_tap.latency_ms = i == null ? null : Math.round(performance.now() - t0);
    if (i === pos) {
      rec.change_tap.outcome = "correct";
      letterEls[pos].classList.add("is-changed");
      if (sfxOn) playTone();
      await sounds.playLetter(word[pos]); // the new letter's sound, as the tutor would say it
      return;
    }
    rec.change_tap.outcome = i == null ? "no_response" : "incorrect";
    if (i != null) letterEls[i].classList.add("is-noted");
    await narrator.say("this_changed");
    letterEls[i ?? 0]?.classList.remove("is-noted");
    letterEls[pos].classList.add("is-changed");
    await showChanged(word, pos);
  }

  // ---- Tap step for reading (SR-9): three spoken words, never printed: the new word, the previous word, one more ----
  function optionsFor(word, prev, heard) {
    const r = makeRng((seed ^ hash(word + "|" + (prev || ""))) >>> 0);
    const near = Object.keys(bank.words).filter((w) => w !== word && w !== prev && changedAt(w, word) >= 0);
    const picks = [];
    if (prev && prev.length === word.length) picks.push(prev);
    if (heard && heard !== word && !picks.includes(heard) && bank.words[heard] && heard.length === word.length) picks.push(heard);
    for (const w of r.shuffle(near)) { if (picks.length >= 2) break; if (!picks.includes(w) && !classifyMisreading(w, word, lex).ambiguous) picks.push(w); }
    return r.shuffle([word, ...picks.slice(0, 2)]);
  }
  async function tapStep(word, prev, rec, heard) {
    const options = optionsFor(word, prev, heard);
    rec.tap = { options, target_position: options.indexOf(word), choice: null, outcome: null, latency_ms: null, corrected: false };
    let onPick = null;
    const discEls = options.map((w, i) => {
      const d = el("button", { class: "wch-disc", type: "button", "aria-label": `word ${i + 1}`, "data-test-word": fast ? w : null }, [Icons.speaker()]);
      d.addEventListener("pointerdown", (e) => { e.preventDefault(); onPick?.(i); });
      d.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick?.(i); } });
      return d;
    });
    discs.replaceChildren(...discEls);
    const speakOptions = async () => {
      for (let i = 0; i < options.length; i++) {
        discEls[i].classList.add("is-sounding");
        await narrator.say(`word.${options[i]}`);
        discEls[i].classList.remove("is-sounding");
        await sleep(timing.optionGapMs);
      }
      await narrator.say("tap_prompt");
    };
    const pick = (only = null) => new Promise((resolve) => { onPick = (i) => { if (only != null && i !== only) return; narrator.stop(); onPick = null; resolve(i); }; });
    setState("busy");
    await speakOptions();
    replayRequest = function again() { rec.replays++; replayRequest = null; speakOptions().finally(() => { if (onPick) replayRequest = again; }); };
    setState("tapping");
    const t0 = performance.now();
    let i = await Promise.race([pick(), sleep(timing.tapTimeoutMs).then(() => null)]);
    if (i === null) { rec.reprompts++; await speakOptions(); i = await Promise.race([pick(), sleep(timing.tapTimeoutMs).then(() => null)]); }
    replayRequest = null; onPick = null; setState("busy");
    if (i === null) { rec.tap.outcome = "no_response"; discs.replaceChildren(); await narrator.say("listen"); await tapThrough(word); return "no_response"; }
    rec.tap.latency_ms = Math.round(performance.now() - t0);
    rec.tap.choice = options[i];
    if (options[i] === word) { rec.tap.outcome = "correct"; discEls[i].classList.add("is-confirm"); await confirm(); discs.replaceChildren(); return "correct"; }
    rec.tap.outcome = "incorrect";
    rec.tap.error_class = options[i] === prev ? "previous_word" : classifyMisreading(options[i], word, lex).kind;
    discEls[i].classList.add("is-noted");
    await narrator.say("listen");
    await tapThrough(word, prev ? changedAt(prev, word) : classifyMisreading(options[i], word, lex).position);
    const ti = options.indexOf(word);
    discEls.forEach((d, k) => d.classList.toggle("is-dim", k !== ti));
    discEls[ti].classList.add("is-highlight");
    await narrator.say("tap_it");
    setState("tapping");
    await Promise.race([pick(ti), sleep(timing.tapTimeoutMs * 2)]);
    onPick = null; setState("busy");
    rec.tap.corrected = true;
    discEls[ti].classList.remove("is-highlight"); discEls[ti].classList.add("is-confirm");
    await sleep(timing.confirmHoldMs);
    discs.replaceChildren();
    return "incorrect";
  }

  // ---- Reading one word (the first word, a new word, or a review word) ----
  async function readWord(word, prev, rec) {
    if (tapReason) {
      const o = await tapStep(word, prev, rec, null);
      rec.outcome = o; rec.final_outcome = o;
      return o === "correct";
    }
    const a1 = await speechAttempt(word, rec, { promptKey: rec.prompt_key });
    if (a1.fatal) return switchToTap(word, prev, rec, "recognizer-" + a1.fatal);
    rec.latency_ms = a1.onset_ms; rec.slow = a1.onset_ms != null ? a1.onset_ms > timing.acceptableMs : null;
    const attempts = [a1.score];
    let decision = decideWordItem(attempts, word, lex);
    if (decision.outcome === "retry" && a1.score.score !== "silence") {
      const a2 = await speechAttempt(word, rec, { promptKey: "again" });
      if (a2.fatal) return switchToTap(word, prev, rec, "recognizer-" + a2.fatal);
      attempts.push(a2.score);
      decision = decideWordItem(attempts, word, lex);
    } else if (decision.outcome === "retry") {
      attempts.push({ score: "silence" });
      decision = decideWordItem(attempts, word, lex);
    }
    rec.outcome = decision.outcome.replace("-", "_");
    rec.decision_reason = decision.reason ?? null;
    rec.heard = decision.heard ?? null;

    if (decision.outcome === "correct") {
      rec.final_outcome = "correct"; rec.correct_on_try = decision.attempt;
      consecutiveUnclear = 0;
      await confirm();
      return true;
    }
    if (decision.outcome === "incorrect") {
      consecutiveUnclear = 0;
      const prevWord = prev && decision.heard === prev; // family error pattern: reads the previous word
      const m = decision.misreading;
      Object.assign(rec, { error_class: prevWord ? "previous_word" : m.kind, error_position: prevWord ? changedAt(prev, word) : m.position });
      if (decision.known && narrator.has(`heard.${decision.heard}`)) { await narrator.say(`heard.${decision.heard}`); await sleep(timing.betweenStepsMs * 0.3); }
      if (prevWord) { rec.repair_kind = "changed_letter"; await showChanged(word, changedAt(prev, word)); }
      else { rec.repair_kind = "tap_through"; await narrator.say("listen"); await tapThrough(word, m.position); }
      const r = await speechAttempt(word, rec, { promptKey: "reread" });
      rec.repair = { kind: rec.repair_kind, reattempt: r.score?.score ?? null, heard: r.score?.heard ?? null, together: false };
      if (!r.fatal && r.score.score === "correct") { rec.final_outcome = "repaired"; await confirm(); return false; }
      rec.repair.together = true;
      await narrator.say("together");
      await tapThrough(word);
      await echo(word, rec);
      rec.final_outcome = "together";
      return false;
    }
    if (decision.outcome === "no-response") { // never an error; show the way (pedagogy decision 2)
      rec.final_outcome = "shown";
      await narrator.say("listen");
      await tapThrough(word);
      await echo(word, rec);
      return true;
    }
    consecutiveUnclear++;
    rec.response_mode = "speech+tap"; rec.deviation = { rule: "SR-9", reason: "uncertain" };
    const o = await tapStep(word, prev, rec, decision.heard);
    rec.final_outcome = `tap_${o}`;
    if (consecutiveUnclear >= 2) { tapReason = "unclear-capture"; await narrator.say("switch_tap"); } // SR-8
    return o === "correct";
  }
  async function echo(word, rec) { // the child says the word after the model; logged, not scored
    if (!listener || tapReason) { await narrator.say("your_turn"); await sleep(timing.betweenStepsMs * 1.5); rec.echo = null; return; }
    const r = await listenOnce(word, { promptKey: "your_turn", rec });
    rec.echo = r.fatal ? null : r.score.score;
    if (!r.fatal && r.score.score === "correct") await confirm();
  }
  async function switchToTap(word, prev, rec, reason) {
    tapReason = reason;
    rec.captures.push({ score: "error", reason });
    await narrator.say("switch_tap");
    rec.response_mode = "tap"; rec.deviation = { rule: "SR-9", reason };
    const o = await tapStep(word, prev, rec, null);
    rec.outcome = "uncertain"; rec.final_outcome = `tap_${o}`;
    return o === "correct";
  }

  function newRec(word, prev, kind) {
    const pos = prev ? changedAt(prev, word) : null;
    return {
      unit: word, unit_id: bank.words[word].id, kind, index: kind === "review" ? null : step, previous: prev,
      change: prev ? { position: pos, from: prev[pos], to: word[pos] } : null, phase,
      response_mode: phase === "model" ? "echo" : tapReason ? "tap" : "speech", deviation: tapReason && phase !== "model" ? { rule: "SR-9", reason: tapReason } : null,
      change_tap: prev && kind !== "review" ? { choice: null, outcome: null, latency_ms: null, reprompts: 0 } : null,
      outcome: null, final_outcome: null, heard: null, error_class: null, error_position: null, decision_reason: null,
      latency_ms: null, slow: null, hint_count: 0, hints: [], whole_hint: false, reprompts: 0, replays: 0, heard_display: showHeard,
      prompt_key: kind === "first" ? "read_first" : kind === "review" ? "reread" : "read_new", captures: [], repair: null, tap: null,
      eligible_for_mastery: false,
    };
  }
  function finish(rec, t0) {
    const elapsed = performance.now() - t0;
    activeMs += Math.min(elapsed, timing.perItemActiveCapMs);
    rec.elapsed_ms = Math.round(elapsed);
    rec.narration_mode = narrator.mode;
    rec.eligible_for_mastery = phase === "independent" && rec.kind !== "review" && rec.final_outcome === "correct" && rec.correct_on_try === 1 && rec.hint_count === 0 && (rec.change_tap?.outcome ?? "correct") === "correct";
    telemetry.item(rec);
  }

  // ---- One link of the chain ----
  async function runStep() {
    const t0 = performance.now();
    const word = chain[step];
    const prev = step > 0 ? chain[step - 1] : null;
    const rec = newRec(word, prev, step === 0 ? "first" : "link");
    if (step === 0 || !letterEls.length || currentWord !== prev) showWord(prev ?? word);
    if (prev) {
      // The change: "Watch." then one letter turns over.
      const pos = changedAt(prev, word);
      await narrator.say("watch");
      await sleep(timing.betweenStepsMs * 0.3);
      await changeLetter(word, pos);
      await sleep(timing.betweenStepsMs * 0.4);
      if (phase === "model") { // the page shows what changed and reads the new word; the child says it (not scored)
        letterEls[pos].classList.add("is-changed");
        await narrator.say("this_changed");
        await showChanged(word, pos);
        await narrator.say("model_new");
        await tapThrough(word);
        rec.outcome = "presentation"; rec.final_outcome = "presentation";
        await echo(word, rec);
      } else {
        await tapChanged(word, pos, rec);
        await sleep(timing.betweenStepsMs * 0.3);
        if (!(await readWord(word, prev, rec))) review.push(word);
      }
    } else if (phase === "model") {
      await tapThrough(word);
      rec.outcome = "presentation"; rec.final_outcome = "presentation";
      await echo(word, rec);
    } else if (!(await readWord(word, null, rec))) review.push(word);
    letterEls.forEach((l) => l.classList.remove("is-changed", "is-ringed"));
    addToTrail(word);
    finish(rec, t0);
  }

  async function run() {
    telemetry.start({
      corpus_entry_id: "DEC-23",
      corpus_entry: "Decoding › Visual, Tactile, Speech › See, Tap, Say › See Word Chain, Tap Changed Grapheme, Say New Word",
      phase, heard_display: showHeard, pattern: params.units ? null : pattern, chain, units: chain, seed, resumes,
      word_bank: bank.version, lexicon: `word-reading-lexicon ${lexData.version}`,
      speech_excluded: [...excluded], speech_excluded_version: excludedData.version,
      band: "K-1", latency_multiplier: 1.5, acceptable_ms: timing.acceptableMs, timeout_ms: timing.windowMs,
      response_mode: phase === "model" ? "echo" : tapReason ? "tap" : "speech",
      corpus_deviations: tapReason && phase !== "model" ? [{ rule: "SR-9", reason: tapReason, replaces: "speech production", with: "constrained choice: three spoken words (R-7)" }] : [],
      narration_mode: narrator.mode, narration_missing: preload.missing, sounds_missing: soundLoad.missing,
      sound_voice: "otto", word_voice: "kokoro af_heart (shared with hear-build-words)",
      hand: params.hand === "left" ? "left" : "right",
    });
    persist();
    if (!saved) { await narrator.say(phase === "model" ? "intro_model" : "intro"); await sleep(timing.postPromptPauseMs); }
    while (step < chain.length) {
      if (activeMs >= timing.ceilingActiveMs) return complete("ceiling");
      renderProgress(ui.progress, chain.length, step, step);
      await runStep();
      step++;
      persist();
      await sleep(timing.betweenItemsMs);
    }
    renderProgress(ui.progress, chain.length, chain.length, chain.length);
    // Missed words come back once at the end ("the item returns later in the activity").
    if (review.length > reviewDone) { await narrator.say("review"); await sleep(timing.betweenStepsMs * 0.4); }
    while (reviewDone < review.length) {
      if (activeMs >= timing.ceilingActiveMs) return complete("ceiling");
      const t0 = performance.now();
      const word = review[reviewDone];
      const rec = newRec(word, null, "review");
      rec.attempt = 2;
      showWord(word);
      await readWord(word, null, rec);
      finish(rec, t0);
      reviewDone++;
      persist();
      await sleep(timing.betweenItemsMs);
    }
    complete("completed");
  }

  async function complete(status) {
    listener?.dispose();
    ui.cards.replaceChildren();
    ui.setCaption("");
    telemetry.setNarrationMode(narrator.mode);
    const record = telemetry.end(status, { active_ms: Math.round(activeMs), planned_items: chain.length, items_done: step, review: review, response_mode_end: tapReason ? "tap" : "speech", tap_reason: tapReason, speech_events: speechLog.slice(-200) });
    RunState.clear(ACTIVITY_ID, runKey);
    const doneKey = status === "completed" ? "done" : "stop_now";
    showComplete(root, { letters: chain.slice(0, Math.max(1, step)), line: narrator.text(doneKey), doneLabel: "Done", onDone: () => { telemetry.clear(); exitToHost(params); } });
    await narrator.say(doneKey);
    if (debug) drawer.log(record);
  }

  window.addEventListener("pagehide", () => {
    listener?.dispose();
    if (started && step < chain.length && telemetry.record?.status === "in_progress") { telemetry.record.status = "interrupted"; telemetry._save(); }
  });
}

function hash(s) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }

main().catch((err) => {
  console.error(err);
  const root = document.getElementById("activity");
  root.innerHTML = `<div style="padding:32px;max-width:640px;margin:0 auto;font-size:20px"><p>This activity could not start.</p><pre style="white-space:pre-wrap;font-size:14px;color:#6d665e">${String(err.message || err)}</pre></div>`;
});
