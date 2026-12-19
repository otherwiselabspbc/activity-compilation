// See Word, Say Word — Activity Corpus DEC-09 (Decoding Knowledge › Speech › See, Say › See Word, Say Word).
// Word Units: decodable VC/CVC short-vowel words (Grapheme : Phoneme Groups 1–2), shared/data/words-cvc.json.
//
// The tutor's exercise this digitizes: word-card reading. The tutor holds up "cat"; the child reads it aloud. On a
// misreading the tutor says what was read ("That's cot."), points under each letter saying its sound, says the word,
// and has the child read it again (F-12). A second miss: "Let's do it together", and the card goes to the back of
// the pile. The digital version makes each of those moves in that order (Vision FI-1, FI-4, FI-6).
//
// Speech follows the Speech Capture Module Spec (shared/js/speech-capture.js): the microphone is off while the
// page talks (half-duplex), the word is accepted from any interim or final result at any rank, and a misreading
// is only scored when both tries heard the same real word (R-1, R-2). Anything else unclear is `uncertain`, never
// an error, and goes to the family's tap step: three spoken words, never printed, tap the one you see (SR-9).
//
// Rule IDs cited inline: Vision (FI, AC, NA, SR, TN, GM, VZ, PL, RP) and PEDAGOGY (L, P, F, M, R, A).

import { makeRng, randomSeed } from "../shared/js/rng.js";
import { Narrator, loadManifest } from "../shared/js/narration.js";
import { Telemetry } from "../shared/js/telemetry.js";
import { readParams, parseUnits, runKeyFor, RunState, exitToHost } from "../shared/js/host.js";
import { buildShell, renderProgress, showStart, showComplete, makeTone, debugDrawer, Icons, el } from "../shared/js/components.js";
import { SoundPlayer } from "../shared/js/tiles.js";
import {
  Listener, speechSupported, compileWordLexicon, readWordAlternative, scoreWordAttempt, decideWordItem, classifyMisreading, attemptWith,
} from "../shared/js/speech-capture.js";

export const ACTIVITY_ID = "dec-09-see-say-words-cvc";
export const VERSION = "1.0.0";

export const TIMING = {
  acceptableMs: 4500,      // PEDAGOGY M-6: decodable CVC <= 3 s, x1.5 for K–1 (Vision AC-11)
  windowMs: 9000,          // R-9: 2x acceptable, no visible countdown; then one re-prompt, then no-response
  betweenStepsMs: 1000,    // Otto 2026-11-22 (pedagogy spec decision 5)
  optionGapMs: 600,
  postPromptPauseMs: 800,
  confirmHoldMs: 650,
  betweenItemsMs: 400,
  soundGapMs: 160,         // tap-through: between letter sounds
  tapTimeoutMs: 15000,
  ceilingActiveMs: 180000, // AC-3
  perItemActiveCapMs: 45000,
};

const DEFAULTS = {
  phase: "guided", pattern: "cvc", heard: "0", units: "", count: "5", passes: "1", seed: "", sfx: "1", hand: "right",
  speech: "", narration: "", debug: "0", return: "",
};
const PHASES = new Set(["guided", "independent"]); // the See, Say family has no model phase (corpus)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MIC_ICON = () => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
  s.innerHTML = '<rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M6 11a6 6 0 0 0 12 0M12 17v3.5M9 20.5h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
  return s;
};

async function main() {
  const root = document.getElementById("activity");
  const params = readParams(DEFAULTS);
  const debug = params.debug === "1";
  const fast = params.fast === "1"; // test hook: every wait x0.1. Never used with children.
  const timing = fast
    ? Object.fromEntries(Object.entries(TIMING).map(([k, v]) => [k, /ceiling|Cap/.test(k) ? v : Math.max(30, Math.round(v * 0.1))]))
    : TIMING;

  const [bank, soundManifest, lexData, excludedData] = await Promise.all([
    fetch("../shared/data/words-cvc.json").then((r) => r.json()),
    fetch("../shared/sounds/manifest.json").then((r) => r.json()),
    fetch("../shared/data/word-reading-lexicon.json").then((r) => r.json()),
    fetch("../shared/data/speech-excluded-words.json").then((r) => r.json()),
  ]);
  const lex = compileWordLexicon(lexData);
  // Words the current speech set-up can't catch are never targets here (shared/data/speech-excluded-words.json,
  // Otto 2026-12-19). They stay in the lexicon, so a child who says one is still understood, and as spoken tap options.
  const excluded = new Set(Object.keys(excludedData.words));
  const allowed = new Set(Object.keys(bank.words).filter((w) => !excluded.has(w)));
  const patternWords = (p) => bank.patterns[p].words.filter((w) => allowed.has(w));
  const cvcPatterns = Object.keys(bank.patterns).filter((p) => p.startsWith("cvc-"));
  const phase = PHASES.has(params.phase) ? params.phase : "guided";
  // heard=1 (guided only, Otto 2026-12-16): a box beside the word shows the word the recognizer heard, so the
  // reading and the printed word can be compared. A demonstration aid: it shows the scorer's reading, not a judgement.
  const showHeard = params.heard === "1" && phase === "guided";
  const pattern = params.pattern === "cvc" || bank.patterns[params.pattern] ? params.pattern : "cvc";
  const count = Math.max(3, Math.min(7, Number(params.count) || 5)); // AC-1
  const patternOf = (w) => Object.keys(bank.patterns).find((p) => bank.patterns[p].words.includes(w));

  const runKey = runKeyFor({ ...params, phase, pattern });
  const saved = RunState.load(ACTIVITY_ID, runKey);
  const seed = saved?.seed ?? (params.seed ? Number(params.seed) >>> 0 : randomSeed());
  const rng = makeRng(saved ? (seed ^ ((saved.resumes + 1) * 0x9e3779b9)) >>> 0 : seed);

  // Units: an explicit list, one pattern, or "cvc" = drawn round-robin across the five short vowels.
  function drawUnits() {
    const r = makeRng(seed);
    if (pattern !== "cvc") return r.shuffle(patternWords(pattern)).slice(0, count);
    const pools = r.shuffle(cvcPatterns).map((p) => r.shuffle(patternWords(p)));
    return Array.from({ length: count }, (_, i) => pools[i % pools.length][Math.floor(i / pools.length)]);
  }
  const units = saved?.units ?? (params.units ? parseUnits(params.units, allowed, { min: 3, max: 7 }) : drawUnits());
  const passes = Math.max(1, Math.min(2, Number(params.passes) || 1)); // pedagogy decision 4: 1 pass for "say"

  let sfxOn = params.sfx !== "0";
  let replayRequest = null; // set while listening: a replay tap stops the microphone first (half-duplex)
  const ui = buildShell(root, {
    hand: params.hand === "left" ? "left" : "right",
    lines: "0",
    sfxOn,
    onReplay: () => {
      if (!started) return;
      if (replayRequest) return replayRequest(); // NA-2: unlimited, never counted
      if (!narrator.playing) { sounds.stop(); narrator.replay(); }
    },
    onToggleSfx: () => { sfxOn = !sfxOn; ui.setSfx(sfxOn); },
  });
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

  // Speech: on unless the link says speech=off or the browser has no recognizer (then the whole run taps, SR-9).
  let speechMode = params.speech === "off" ? "off" : speechSupported() ? "speech" : "unsupported";
  let tapReason = speechMode === "off" ? "speech-off" : speechMode === "unsupported" ? "no-recognizer" : null;
  const speechLog = [];
  const listener = speechMode === "speech" ? new Listener({ continuous: true, onEvent: () => {} }) : null;

  const telemetry = new Telemetry({
    activityId: ACTIVITY_ID, version: VERSION, runKey,
    host: drawer ? { onMessage: (m) => drawer.log(`${m.type} ${JSON.stringify(m.payload).slice(0, 400)}`) } : null,
  });

  // Optional review words (M-13) can be any run word, and tap options are neighbours from the whole bank.
  const keysForRun = ["intro", "intro_tap", "prompt", "again", "whole", "look", "listen", "reread", "together", "your_turn",
    "tap_prompt", "tap_it", "switch_tap", "stop_now", `done.${units.length}`];
  const optionCache = new Map();
  // Every bank word is preloaded (~1.7 MB): tap options built around a heard word can be any bank word, and a late
  // clip would fall back to device speech (Otto heard "van" in another voice, 2026-12-16).
  for (const w of Object.keys(bank.words)) keysForRun.push(`word.${w}`);

  let queue = saved?.queue ?? buildQueue();
  const plannedTotal = saved?.plannedTotal ?? queue.length;
  let planDone = saved?.planDone ?? 0;
  let consecutiveErrors = saved?.consecutiveErrors ?? 0;
  let consecutiveUnclear = saved?.consecutiveUnclear ?? 0;
  let activeMs = saved?.activeMs ?? 0;
  const known = new Set(saved?.known ?? []);
  if (saved?.tapReason) tapReason = saved.tapReason;
  const resumes = saved ? saved.resumes + 1 : 0;
  let started = false;
  const persist = () => RunState.save(ACTIVITY_ID, runKey, { seed, units, queue, plannedTotal, planDone, consecutiveErrors, consecutiveUnclear, activeMs, known: [...known], tapReason, resumes });

  function buildQueue() {
    const q = [];
    for (let p = 1; p <= passes; p++) for (const w of rng.shuffle(units)) q.push({ id: `${w}:${p}`, unit: w, attempt: 1, pass: p });
    return q;
  }

  renderProgress(ui.progress, plannedTotal, planDone, planDone);

  const start = showStart(root, {
    label: saved ? "Tap to continue" : "Tap to start",
    onStart: async () => {
      if (started) return;
      started = true;
      await narrator.unlock();
      // Ask for the microphone inside the start tap, then let go of it: the recognizer opens its own (no held
      // stream by default, Otto 2026-11-22). A refusal turns the run into the tap version (SR-9, recorded).
      if (!tapReason && navigator.mediaDevices?.getUserMedia) {
        try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); }
        catch (e) { tapReason = "microphone-" + (e?.name || "denied"); }
      }
      start.hide();
      run();
    },
  });
  const [preload, soundLoad] = await Promise.all([
    narrator.preload([...new Set(keysForRun)], (d, t) => start.setHint(d < t ? `Getting ready… ${d}/${t}` : "")),
    sounds.preload(Object.values(soundManifest.letter_default)),
  ]);
  start.setHint(tapReason === "no-recognizer" ? "This browser can't listen, so the words will be tapped. Chrome or Edge can listen." : "");
  if (preload.missing.length) console.warn(`[${ACTIVITY_ID}] narration missing; falling back (recorded as a deviation):`, preload.missing);
  start.ready();

  // ---- The word card: one span per grapheme, a sound dot under each in the guided phase ----
  const area = el("div", { class: "ssw-area" });
  const card = el("div", { class: "ssw-card" });
  const mic = el("div", { class: "ssw-mic", "aria-hidden": "true" }, [MIC_ICON()]);
  const discs = el("div", { class: "ssw-options", "aria-label": "Words to choose from" });
  const heardWord = el("div", { class: "ssw-heard__word", "aria-live": "polite" });
  const heardBox = el("div", { class: "ssw-heard", "aria-label": "Word heard" }, [el("div", { class: "ssw-heard__label", text: "heard" }), heardWord]);
  const row = el("div", { class: "ssw-row" }, [card, showHeard ? heardBox : null]);
  area.append(row, mic, discs);
  let currentWord = "";

  /** What the recognizer heard, letter by letter; letters that differ from the printed word are marked (dashed). */
  function setHeard(text, { kind = "word" } = {}) {
    if (!showHeard) return;
    heardBox.dataset.kind = text ? kind : "empty";
    if (!text) return heardWord.replaceChildren();
    if (kind !== "word") return heardWord.replaceChildren(el("span", { class: "ssw-heard__raw", text }));
    heardWord.replaceChildren(...[...text].map((ch, i) => el("span", { class: ch === currentWord[i] && text.length === currentWord.length ? "" : "is-diff", text: ch })));
  }
  function heardFromCapture(cap, word) {
    if (scoreWordAttempt([cap], word, lex).score === "correct") return setHeard(word, { kind: "match" });
    const r = readWordAlternative(cap.alts[0]?.transcript, word, lex);
    if (r.kind === "word") setHeard(r.word);
    else if (r.kind === "segmented") setHeard(r.tokens.join(" "), { kind: "segmented" });
  }
  let letterEls = [];
  let hintTap = null; // set while listening in the guided phase: tapping a letter plays its sound (P-11 hint)

  function setState(s) { area.dataset.state = s; } // read by tests and hosts, not shown
  function setListening(on) { mic.classList.toggle("is-on", on); }

  function showWord(word) {
    letterEls = [...word].map((ch, i) => {
      const b = el("button", { class: "ssw-letter", type: "button", "data-i": String(i), "aria-label": phase === "guided" ? `sound of ${ch}` : ch, tabindex: phase === "guided" ? "0" : "-1" }, [
        el("span", { class: "ssw-glyph", text: ch }),
        phase === "guided" ? el("span", { class: "ssw-dot", "aria-hidden": "true" }) : null,
      ]);
      b.addEventListener("pointerdown", (e) => { e.preventDefault(); hintTap?.(i); });
      b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hintTap?.(i); } });
      return b;
    });
    card.className = "ssw-card";
    card.replaceChildren(...letterEls);
    currentWord = word; setHeard("");
    discs.replaceChildren();
    ui.cards.replaceChildren(area);
  }

  /** Each letter lights with its sound (Otto's recordings), the misread one ringed, then the word (F-12). */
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

  async function confirm() {
    card.classList.add("is-confirm");
    if (sfxOn) playTone();
    await sleep(timing.confirmHoldMs);
  }

  // ---- One spoken try. Loops over hint taps and replays without using up the try. ----
  async function listenOnce(word, { promptKey = null, rec, allowHints = true }) {
    let speak = promptKey ? async () => { await narrator.say(promptKey, { prompt: true }); await sleep(timing.postPromptPauseMs * 0.5); } : null;
    while (true) {
      let interruptWith; const interrupt = new Promise((r) => (interruptWith = r));
      let why = null;
      hintTap = phase === "guided" && allowHints ? (i) => { why = { hint: i }; interruptWith(); } : null;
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
      setListening(false); hintTap = null; replayRequest = null;
      setState("busy");
      if (r.end !== "interrupted") return r;
      if (why?.hint != null) { // a hint: that letter's sound, then keep listening; logged with its time (P-11, M-3)
        rec.hint_count++; rec.hints.push({ letter: word[why.hint], position: why.hint });
        letterEls[why.hint]?.classList.add("is-sounding");
        await sounds.playLetter(word[why.hint]);
        letterEls[why.hint]?.classList.remove("is-sounding");
        speak = null;
      } else { // replay: the prompt again (or the instruction if none was given yet)
        rec.replays++;
        speak = async () => { await narrator.say("prompt", { prompt: true }); };
      }
    }
  }

  /** Attempt = one try, with at most one re-prompt on silence and one "Say the whole word." on a sounded-out try. */
  async function speechAttempt(word, rec, { promptKey = null, allowWhole = true } = {}) {
    let r = await listenOnce(word, { promptKey, rec });
    if (r.fatal) return r;
    if (r.score.score === "silence") { rec.reprompts++; r = await listenOnce(word, { promptKey: "prompt", rec }); if (r.fatal) return r; }
    if (r.score.score === "segmented" && allowWhole && !rec.whole_hint) { rec.whole_hint = true; rec.hint_count++; r = await listenOnce(word, { promptKey: "whole", rec }); }
    rec.captures.push(summarize(r));
    return r;
  }
  const summarize = (r) => ({ score: r.score.score, heard: r.score.heard ?? null, rank: r.score.rank ?? null, from: r.score.from ?? null, confidence: r.score.confidence ?? null, onset_ms: r.onset_ms, end: r.end,
    alts: r.captures.filter((c) => c.final).slice(-1)[0]?.alts.slice(0, 3).map((a) => a.transcript.slice(0, 30)) ?? [] });

  // ---- Tap step: three spoken words, never printed; the child taps the one on the card (SR-9, R-6) ----
  function optionsFor(word, heard) {
    const key = `${word}|${heard || ""}`;
    if (optionCache.has(key)) return optionCache.get(key);
    const pool = Object.keys(bank.words).filter((w) => w !== word && w.length === word.length);
    const usable = (w) => { const m = classifyMisreading(w, word, lex); return !m.ambiguous && ["vowel", "initial", "final", "reversal"].includes(m.kind) ? m : null; };
    const r = makeRng((seed ^ hash(word)) >>> 0);
    const picks = [];
    if (heard && heard !== word && allowed.has(heard) && usable(heard)) picks.push(heard);
    for (const kind of ["vowel", "initial", "final", "reversal"]) {
      if (picks.length >= 2) break;
      const c = r.shuffle(pool.filter((w) => !picks.includes(w) && usable(w)?.kind === kind && !picks.some((p) => usable(p)?.kind === kind)));
      if (c.length) picks.push(c[0]);
    }
    for (const w of r.shuffle(pool)) { if (picks.length >= 2) break; if (!picks.includes(w) && usable(w)) picks.push(w); }
    for (const w of r.shuffle(pool)) { if (picks.length >= 2) break; if (!picks.includes(w)) picks.push(w); }
    const out = r.shuffle([word, ...picks.slice(0, 2)]);
    optionCache.set(key, out);
    return out;
  }

  async function tapStep(word, rec, heard) {
    const options = optionsFor(word, heard);
    keysForRunLate(options);
    rec.tap = { options, target_position: options.indexOf(word), choice: null, outcome: null, latency_ms: null, corrected: false };
    let onPick = null;
    const discEls = options.map((w, i) => {
      const d = el("button", { class: "ssw-disc", type: "button", "aria-label": `word ${i + 1}`, "data-i": String(i), "data-test-word": fast ? w : null }, [Icons.speaker()]);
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
    const pick = (only = null) => new Promise((resolve) => {
      onPick = (i) => { if (only != null && i !== only) return; narrator.stop(); onPick = null; resolve(i); };
    });
    setState("busy");
    await speakOptions();
    replayRequest = function again() { rec.replays++; replayRequest = null; speakOptions().finally(() => { if (onPick) replayRequest = again; }); };
    setState("tapping");
    const t0 = performance.now();
    let i = await Promise.race([pick(), sleep(timing.tapTimeoutMs).then(() => null)]);
    if (i === null) { rec.reprompts++; await speakOptions(); i = await Promise.race([pick(), sleep(timing.tapTimeoutMs).then(() => null)]); }
    replayRequest = null; onPick = null; setState("busy");
    if (i === null) { rec.tap.outcome = "no_response"; await narrator.say("listen"); await tapThrough(word); return "no_response"; }
    rec.tap.latency_ms = Math.round(performance.now() - t0);
    rec.tap.choice = options[i];
    if (options[i] === word) {
      rec.tap.outcome = "correct";
      discEls[i].classList.add("is-confirm");
      await confirm();
      return "correct";
    }
    rec.tap.outcome = "incorrect";
    const m = classifyMisreading(options[i], word, lex);
    rec.tap.error_class = m.kind;
    discEls[i].classList.add("is-noted"); // neutral dashed mark, no red (TN-1, VZ-7)
    await narrator.say("listen");
    await tapThrough(word, m.position);
    const ti = options.indexOf(word);
    discEls.forEach((d, k) => d.classList.toggle("is-dim", k !== ti));
    discEls[ti].classList.add("is-highlight");
    await narrator.say("tap_it");
    setState("tapping");
    await Promise.race([pick(ti), sleep(timing.tapTimeoutMs * 2)]);
    onPick = null; setState("busy");
    rec.tap.corrected = true;
    discEls[ti].classList.remove("is-highlight"); discEls[ti].classList.add("is-confirm");
    await confirm();
    return "incorrect";
  }
  function keysForRunLate(keys) { // options for a heard word may be new: load them now (rare; mode falls back if late)
    const missing = keys.map((w) => `word.${w}`).filter((k) => !narrator.buffers.has(k));
    if (missing.length) narrator.preload(missing);
  }

  // ---- One item ----
  async function runItem(item) {
    const t0 = performance.now();
    const word = item.unit;
    showWord(word);
    if (!item.review) renderProgress(ui.progress, plannedTotal, planDone, planDone);
    const rec = {
      unit: word, unit_id: bank.words[word].id, graphemes: bank.words[word].graphemes, sounds: bank.words[word].sounds, pattern: patternOf(word),
      phase, attempt: item.attempt, pass: item.pass, review: !!item.review,
      response_mode: tapReason ? "tap" : "speech", deviation: tapReason ? { rule: "SR-9", reason: tapReason } : null,
      outcome: null, final_outcome: null, heard: null, error_class: null, error_position: null, decision_reason: null,
      latency_ms: null, slow: null, hint_count: 0, hints: [], whole_hint: false, reprompts: 0, replays: 0,
      scaffold: phase === "guided" ? "sound_dots" : "none", heard_display: showHeard, captures: [], repair: null, tap: null,
      requeued: false, eligible_for_mastery: false,
    };

    if (tapReason) { // the whole run taps (no microphone, or switched after unclear tries)
      const o = await tapStep(word, rec, null);
      rec.outcome = o; rec.final_outcome = o;
      if (o === "correct") known.add(word);
      else requeue(item, rec, o === "incorrect");
      return finishItem(item, rec, t0);
    }

    const a1 = await speechAttempt(word, rec);
    if (a1.fatal) return switchToTap(item, rec, t0, "recognizer-" + a1.fatal);
    rec.latency_ms = a1.onset_ms; rec.slow = a1.onset_ms != null ? a1.onset_ms > timing.acceptableMs : null;
    const attempts = [a1.score];
    let decision = decideWordItem(attempts, word, lex);
    if (decision.outcome === "retry" && a1.score.score !== "silence") {
      const a2 = await speechAttempt(word, rec, { promptKey: "again" });
      if (a2.fatal) return switchToTap(item, rec, t0, "recognizer-" + a2.fatal);
      attempts.push(a2.score);
      decision = decideWordItem(attempts, word, lex);
    } else if (decision.outcome === "retry") {
      attempts.push({ score: "silence" }); // the re-prompt already ran inside the first attempt (R-9)
      decision = decideWordItem(attempts, word, lex);
    }
    rec.outcome = decision.outcome.replace("-", "_");
    rec.decision_reason = decision.reason ?? null;
    rec.heard = decision.heard ?? null;

    if (decision.outcome === "correct") {
      rec.final_outcome = "correct";
      rec.correct_on_try = decision.attempt;
      // M-3: first try, first presentation, no hint, and no scaffold on the card (guided dots are a scaffold).
      rec.eligible_for_mastery = decision.attempt === 1 && item.attempt === 1 && rec.hint_count === 0 && rec.scaffold === "none" && !item.review;
      consecutiveErrors = 0; consecutiveUnclear = 0; known.add(word);
      await confirm();
      return finishItem(item, rec, t0);
    }

    if (decision.outcome === "incorrect") { // tell, show, re-read (F-1, F-12)
      consecutiveErrors++; consecutiveUnclear = 0;
      Object.assign(rec, { error_class: decision.misreading.kind, error_position: decision.misreading.position });
      const named = decision.known && narrator.has(`heard.${decision.heard}`) && decision.misreading.kind !== "first_letter_guess";
      await narrator.say(named ? `heard.${decision.heard}` : "look");
      await sleep(timing.betweenStepsMs * 0.3);
      await tapThrough(word, decision.misreading.position);
      const r = await speechAttempt(word, rec, { promptKey: "reread" });
      rec.repair = { reread: r.score?.score ?? null, heard: r.score?.heard ?? null, together: false };
      if (!r.fatal && r.score.score === "correct") {
        rec.final_outcome = "repaired";
        await confirm();
      } else {
        await together(word, rec);
        rec.final_outcome = "together";
      }
      requeue(item, rec, true);
      return finishItem(item, rec, t0);
    }

    if (decision.outcome === "no-response") { // never an error; show the way, no requeue (pedagogy decision 2)
      rec.final_outcome = "shown";
      await narrator.say("listen");
      await tapThrough(word);
      await echo(word, rec);
      consecutiveUnclear = 0;
      return finishItem(item, rec, t0);
    }

    // Uncertain: never an error (R-1..R-4). The family's tap step measures the item instead (SR-9).
    consecutiveUnclear++;
    rec.response_mode = "speech+tap";
    rec.deviation = { rule: "SR-9", reason: "uncertain" };
    const o = await tapStep(word, rec, decision.heard);
    rec.final_outcome = `tap_${o}`;
    if (o === "correct") known.add(word); else requeue(item, rec, o === "incorrect");
    if (consecutiveUnclear >= 2) { // SR-8: two items in a row lost to unclear capture: tap from now on
      tapReason = "unclear-capture";
      await narrator.say("switch_tap");
    }
    return finishItem(item, rec, t0);
  }

  async function together(word, rec) { // M-13 / TN language bank: "Let's do it together."
    rec.repair.together = true;
    await narrator.say("together");
    await tapThrough(word);
    await echo(word, rec);
  }

  async function echo(word, rec) { // the child says the word after the model; heard or not, it is not scored
    const r = await listenOnce(word, { promptKey: "your_turn", rec, allowHints: false });
    rec.echo = r.fatal ? null : r.score.score;
    if (!r.fatal && r.score.score === "correct") await confirm();
  }

  async function switchToTap(item, rec, t0, reason) {
    tapReason = reason;
    rec.captures.push({ score: "error", reason });
    await narrator.say("switch_tap");
    rec.response_mode = "tap"; rec.deviation = { rule: "SR-9", reason };
    const o = await tapStep(item.unit, rec, null);
    rec.outcome = "uncertain"; rec.final_outcome = `tap_${o}`;
    if (o !== "correct") requeue(item, rec, o === "incorrect");
    return finishItem(item, rec, t0);
  }

  function requeue(item, rec, wasError) { // F-12: a missed word returns later in the activity, once
    if (item.attempt !== 1 || item.review) return;
    queue.splice(Math.min(3, queue.length), 0, { ...item, id: `${item.id}:again`, attempt: 2 });
    rec.requeued = true;
    if (!wasError) rec.requeue_reason = "unclear";
  }

  function finishItem(item, rec, t0) {
    const elapsed = performance.now() - t0;
    activeMs += Math.min(elapsed, timing.perItemActiveCapMs);
    rec.elapsed_ms = Math.round(elapsed);
    rec.scaffold_state = { sound_dots: phase === "guided" };
    rec.narration_mode = narrator.mode;
    telemetry.item(rec);
    if (!item.review) planDone++;
    // M-13 (Otto 2026-11-22, decision 6): after two errors in a row, a word the child already read comes next.
    if (consecutiveErrors >= 2) {
      consecutiveErrors = 0;
      const k = [...known].filter((w) => w !== item.unit);
      if (k.length) queue.splice(1, 0, { id: `${k[0]}:review`, unit: k[0], attempt: 1, pass: 0, review: true });
    }
    persist();
    renderProgress(ui.progress, plannedTotal, Math.min(planDone, plannedTotal), Math.min(planDone, plannedTotal));
  }

  async function run() {
    telemetry.start({
      corpus_entry_id: "DEC-09",
      corpus_entry: "Decoding Knowledge › Speech › See, Say › See Word, Say Word",
      phase, heard_display: showHeard, speech_excluded: [...excluded], speech_excluded_version: excludedData.version, pattern: params.units ? null : pattern, units, passes, seed, resumes, word_bank: `words-cvc ${bank.version}`, lexicon: `word-reading-lexicon ${lexData.version}`,
      band: "K-1", latency_multiplier: 1.5, acceptable_ms: timing.acceptableMs, timeout_ms: timing.windowMs,
      response_mode: tapReason ? "tap" : "speech",
      corpus_deviations: tapReason ? [{ rule: "SR-9", reason: tapReason, replaces: "speech production", with: "Decoding › See, Hear, Tap (3 spoken words)" }] : [],
      recognizer: tapReason ? null : "Web Speech API (browser cloud service), continuous, half-duplex",
      narration_mode: narrator.mode, narration_missing: preload.missing, sounds_missing: soundLoad.missing,
      word_voice: "kokoro af_heart (shared with hear-build-words; to be replaced by Otto's recordings)", letter_sound_voice: "otto",
      hand: params.hand === "left" ? "left" : "right",
    });
    persist();
    if (!saved) { await narrator.say(tapReason ? "intro_tap" : "intro"); await sleep(timing.postPromptPauseMs); }
    while (queue.length) {
      if (activeMs >= timing.ceilingActiveMs) return complete("ceiling"); // AC-3
      await runItem(queue[0]);
      queue.shift();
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
    const record = telemetry.end(status, { active_ms: Math.round(activeMs), planned_items: plannedTotal, items_done: planDone, response_mode_end: tapReason ? "tap" : "speech", tap_reason: tapReason, speech_events: speechLog.slice(-200) });
    RunState.clear(ACTIVITY_ID, runKey);
    const doneKey = status === "completed" && narrator.has(`done.${units.length}`) ? `done.${units.length}` : "stop_now";
    showComplete(root, { letters: units, line: narrator.text(doneKey), doneLabel: "Done", onDone: () => { telemetry.clear(); exitToHost(params); } });
    await narrator.say(doneKey); // factual, no praise (TN-2, TN-3)
    if (debug) drawer.log(record);
  }

  window.addEventListener("pagehide", () => {
    listener?.dispose();
    if (started && queue.length && telemetry.record?.status === "in_progress") { telemetry.record.status = "interrupted"; telemetry._save(); }
  });
}

function hash(s) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }

main().catch((err) => {
  console.error(err);
  const root = document.getElementById("activity");
  root.innerHTML = `<div style="padding:32px;max-width:640px;margin:0 auto;font-size:20px"><p>This activity could not start.</p><pre style="white-space:pre-wrap;font-size:14px;color:#6d665e">${String(err.message || err)}</pre></div>`;
});
