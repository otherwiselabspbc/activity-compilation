// Hear Sounds, Say Word (Blending Phonemes) — Activity Corpus PHO-17 (Phonological Knowledge › Audio, Speech › Hear, Say).
// Units: spoken VC/CVC words from shared/data/words-cvc.json, by phoneme count (2 → 3), continuous sounds first.
//
// The tutor's exercise this digitizes: the oral blending warm-up. "Listen: /m/ /a/ /n/. What's the word?" The child
// says "man"; the tutor says it smoothly back. If the child says the parts without merging, the tutor models
// "smooth it together"; a wrong vowel gets the vowel again on its own, then the blend; otherwise the tutor says
// the sounds and the word, the child repeats it, and the word comes back later (Vision FI-1, FI-4).
//
// It is AUDIO ONLY: no letters are shown (phonological knowledge). Each sound lights a bead as it plays (the
// tutor's finger taps); a correct blend slides the beads together. Sounds are Otto's recordings (stimulus voice),
// tutor lines are Kokoro af_heart (echo voice), words are hear-build-words' clips.
//
// Speech: Speech Capture Module Spec, half-duplex (the microphone is off while the page plays sounds or talks),
// the word scorer shared with see-say-words. Unclear is never an error; the family's fallback is three spoken
// words to tap (R-7, SR-9).

import { makeRng, randomSeed } from "../shared/js/rng.js";
import { Narrator, loadManifest } from "../shared/js/narration.js";
import { Telemetry } from "../shared/js/telemetry.js";
import { readParams, parseUnits, runKeyFor, RunState, exitToHost } from "../shared/js/host.js";
import { buildShell, renderProgress, showStart, showComplete, makeTone, debugDrawer, Icons, el } from "../shared/js/components.js";
import { SoundPlayer } from "../shared/js/tiles.js";
import {
  Listener, speechSupported, compileWordLexicon, readWordAlternative, scoreWordAttempt, decideWordItem, classifyMisreading, attemptWith,
} from "../shared/js/speech-capture.js";

export const ACTIVITY_ID = "pho-17-hear-sounds-say-word-cvc";
export const VERSION = "1.0.0";

export const TIMING = {
  soundGapMs: 500,         // corpus: separate phonemes with ~0.5 s gaps
  slowGapMs: 850,          // guided: "the system replays the parts slowly on request"
  acceptableMs: 4500,      // PEDAGOGY M-6 (3 s) x1.5 for K–1 (AC-11)
  windowMs: 9000,          // R-9: 2x acceptable
  betweenStepsMs: 1000,    // pedagogy decision 5
  optionGapMs: 600,
  postPromptPauseMs: 800,
  confirmHoldMs: 650,
  betweenItemsMs: 400,
  tapTimeoutMs: 15000,
  ceilingActiveMs: 180000, // AC-3
  perItemActiveCapMs: 45000,
};

const DEFAULTS = {
  phase: "guided", pattern: "cvc", onset: "continuous", units: "", count: "5", passes: "1", seed: "", sfx: "1", hand: "right",
  speech: "", heard: "0", narration: "", debug: "0", return: "",
};
const PHASES = new Set(["model", "guided", "independent"]); // Hear, Say family: model, guided, independent
// Sounds that can be held (continuous) are easier to blend than stops: the corpus starts with them (/m/ /a/ /n/).
const CONTINUOUS = new Set(["a", "e", "i", "o", "u", "f", "l", "m", "n", "r", "s", "v", "z", "w", "y"]);
const VOWELS = new Set(["a", "e", "i", "o", "u"]);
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

  const [cvcBank, blendBank, soundManifest, lexData, excludedData] = await Promise.all([
    fetch("../shared/data/words-cvc.json").then((r) => r.json()),
    fetch("../shared/data/words-blends.json").then((r) => r.json()),
    fetch("../shared/sounds/manifest.json").then((r) => r.json()),
    fetch("../shared/data/word-reading-lexicon.json").then((r) => r.json()),
    fetch("../shared/data/speech-excluded-words.json").then((r) => r.json()),
  ]);
  const lex = compileWordLexicon(lexData);
  // One bank view over the short-vowel CVC words and the longer words (blends, final clusters; approved 2026-12-21).
  const bank = { words: { ...cvcBank.words, ...blendBank.words }, patterns: { ...cvcBank.patterns, ...blendBank.patterns }, version: `cvc ${cvcBank.version} + blends ${blendBank.version}` };
  // Mixed-vowel families: "cvc", "ccvc", "cvcc" draw round-robin across their short-vowel groups.
  const FAMILIES = { cvc: "cvc-", ccvc: "ccvc-", cvcc: "cvcc-" };
  // The child must SAY the word, so words the speech set-up can't catch are never targets (Otto 2026-12-19).
  const excluded = new Set(Object.keys(excludedData.words));
  const allowed = new Set(Object.keys(bank.words).filter((w) => !excluded.has(w)));
  const phase = PHASES.has(params.phase) ? params.phase : "guided";
  const showHeard = params.heard === "1" && phase === "guided"; // grown-up demonstration aid, as in see-say-words
  const pattern = FAMILIES[params.pattern] || bank.patterns[params.pattern] ? params.pattern : "cvc";
  const onsetRule = params.onset === "any" ? "any" : "continuous";
  const count = Math.max(3, Math.min(7, Number(params.count) || 5)); // AC-1
  const patternOf = (w) => Object.keys(bank.patterns).find((p) => bank.patterns[p].words.includes(w));
  const usable = (w) => allowed.has(w) && (onsetRule === "any" || CONTINUOUS.has(w[0]));
  const patternWords = (p) => bank.patterns[p].words.filter(usable);
  const familyPatterns = (f) => Object.keys(bank.patterns).filter((p) => p.startsWith(FAMILIES[f]));

  const runKey = runKeyFor({ ...params, phase, pattern });
  const saved = RunState.load(ACTIVITY_ID, runKey);
  const seed = saved?.seed ?? (params.seed ? Number(params.seed) >>> 0 : randomSeed());
  const rng = makeRng(saved ? (seed ^ ((saved.resumes + 1) * 0x9e3779b9)) >>> 0 : seed);

  function drawUnits() {
    const r = makeRng(seed);
    if (!FAMILIES[pattern]) return r.shuffle(patternWords(pattern)).slice(0, count);
    const pools = r.shuffle(familyPatterns(pattern)).map((p) => r.shuffle(patternWords(p))).filter((p) => p.length);
    const out = [];
    for (let i = 0; out.length < count && i < 40; i++) { const w = pools[i % pools.length][Math.floor(i / pools.length)]; if (w) out.push(w); }
    return out;
  }
  const units = saved?.units ?? (params.units ? parseUnits(params.units, allowed, { min: 3, max: 7 }) : drawUnits());
  const passes = Math.max(1, Math.min(2, Number(params.passes) || 1));
  const soundsOf = (w) => bank.words[w].sounds;

  let sfxOn = params.sfx !== "0";
  let replayRequest = null;
  const ui = buildShell(root, {
    hand: params.hand === "left" ? "left" : "right",
    lines: "0",
    sfxOn,
    onReplay: () => { if (started && replayRequest) replayRequest(); }, // the sounds again (NA-2)
    onToggleSfx: () => { sfxOn = !sfxOn; ui.setSfx(sfxOn); },
  });
  ui.replayBtn.setAttribute("aria-label", "Hear the sounds again");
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
  if (phase === "model") tapReason = null; // the model phase never scores; the echo uses the mic when there is one
  const speechLog = [];
  const listener = !tapReason && params.speech !== "off" && speechSupported() ? new Listener({ continuous: true, onEvent: () => {} }) : null;

  const telemetry = new Telemetry({
    activityId: ACTIVITY_ID, version: VERSION, runKey,
    host: drawer ? { onMessage: (m) => drawer.log(`${m.type} ${JSON.stringify(m.payload).slice(0, 400)}`) } : null,
  });

  const keysForRun = ["intro", "intro_model", "together_model", "prompt", "again", "smooth", "vowel", "listen", "together", "your_turn",
    "tap_prompt", "tap_it", "switch_tap", "stop_now", `done.${units.length}`];
  // Tap options are bank words of the same length as a run word; "That's …" lines cover lexicon words one letter
  // either side. Preloading only those keeps a run to a few MB.
  const lens = new Set(units.flatMap((w) => [w.length - 1, w.length, w.length + 1]));
  for (const w of Object.keys(bank.words)) if (lens.has(w.length)) keysForRun.push(`word.${w}`);
  for (const w of lexData.words) if (lens.has(w.length)) keysForRun.push(`heard.${w}`);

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
      if (listener && !tapReason && navigator.mediaDevices?.getUserMedia) {
        try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); }
        catch (e) { tapReason = "microphone-" + (e?.name || "denied"); }
      }
      start.hide();
      run();
    },
  });
  const [preload, soundLoad] = await Promise.all([
    narrator.preload([...new Set(keysForRun)], (d, t) => start.setHint(d < t ? `Getting ready… ${d}/${t}` : "")),
    sounds.preload(Object.keys(soundManifest.sounds)),
  ]);
  start.setHint(tapReason === "no-recognizer" ? "This browser can't listen, so the words will be tapped. Chrome or Edge can listen." : "");
  if (preload.missing.length) console.warn(`[${ACTIVITY_ID}] narration missing; falling back (recorded as a deviation):`, preload.missing);
  start.ready();

  // ---- Beads: one per sound, no letters (audio only) ----
  const area = el("div", { class: "hsw-area" });
  const beadsEl = el("div", { class: "hsw-beads", "aria-hidden": "true" });
  const mic = el("div", { class: "hsw-mic", "aria-hidden": "true" }, [MIC_ICON()]);
  const discs = el("div", { class: "hsw-options", "aria-label": "Words to choose from" });
  const heardWord = el("div", { class: "hsw-heard__word", "aria-live": "polite" });
  const heardBox = el("div", { class: "hsw-heard", "aria-label": "Word heard" }, [el("div", { class: "hsw-heard__label", text: "heard" }), heardWord]);
  area.append(beadsEl, showHeard ? heardBox : null, mic, discs);
  let beads = [];
  let currentWord = "";

  function setState(s) { area.dataset.state = s; }
  function setListening(on) { mic.classList.toggle("is-on", on); }
  function setHeard(text, kind = "word") {
    if (!showHeard) return;
    heardBox.dataset.kind = text ? kind : "empty";
    heardWord.textContent = text || "";
  }
  function heardFromCapture(cap, word) {
    if (scoreWordAttempt([cap], word, lex).score === "correct") return setHeard(word, "match");
    const r = readWordAlternative(cap.alts[0]?.transcript, word, lex);
    if (r.kind === "word") setHeard(r.word); else if (r.kind === "segmented") setHeard(r.tokens.join(" "), "segmented");
  }

  function showItem(word) {
    currentWord = word;
    beads = soundsOf(word).map(() => el("span", { class: "hsw-bead" }));
    beadsEl.className = "hsw-beads";
    if (fast) beadsEl.dataset.testWord = word; // test hook only (the scripted recognizer needs the target); never set with children
    beadsEl.replaceChildren(...beads);
    discs.replaceChildren();
    setHeard("");
    ui.cards.replaceChildren(area);
  }

  /** The sounds one at a time, each bead lighting as it plays (corpus: ~0.5 s gaps). */
  async function playSounds(word, { gapMs = timing.soundGapMs } = {}) {
    beadsEl.classList.remove("is-blended", "is-confirm");
    const ids = soundsOf(word);
    for (let i = 0; i < ids.length; i++) {
      beads[i]?.classList.add("is-sounding");
      await sounds.play(ids[i]);
      beads[i]?.classList.remove("is-sounding");
      beads[i]?.classList.add("is-heard");
      if (i < ids.length - 1) await sleep(gapMs);
    }
  }
  /** The word said smoothly: the beads slide together (corpus: "hear the word said smoothly as confirmation"). */
  async function sayBlended(word) {
    beadsEl.classList.add("is-blended");
    await narrator.say(`word.${word}`);
  }
  async function confirm(word) {
    beadsEl.classList.add("is-confirm");
    if (sfxOn) playTone();
    await sayBlended(word);
    await sleep(timing.confirmHoldMs);
  }

  // ---- One spoken try; the replay button plays the sounds again (guided: slowly) without using up the try ----
  async function listenOnce(word, { before = null, rec }) {
    let speak = before;
    while (true) {
      let interruptWith; const interrupt = new Promise((r) => (interruptWith = r));
      replayRequest = () => { interruptWith(); };
      setState("listening-wait");
      const r = await attemptWith({
        listener, speak, windowMs: timing.windowMs,
        score: (caps) => scoreWordAttempt(caps, word, lex),
        isCorrect: (cap) => scoreWordAttempt([cap], word, lex).score === "correct",
        onOpen: () => { setListening(true); setState("listening"); setHeard(""); },
        interrupt,
        log: (ev) => { if (ev.type === "interim" || ev.type === "final") heardFromCapture(ev, word); if (ev.type !== "interim") speechLog.push({ unit: word, ...ev, t: Math.round(ev.t) }); if (debug) drawer.log(`sr ${ev.type} ${ev.alts ? ev.alts.map((a) => a.transcript).join(" | ") : ev.error || ""}`); },
      });
      setListening(false); replayRequest = null;
      setState("busy");
      if (r.end !== "interrupted") return r;
      // Replay: guided = the slow replay the family describes (a hint, logged); independent = same speed, logged.
      rec.replays++;
      if (phase === "guided") rec.hint_count++;
      speak = () => playSounds(word, { gapMs: phase === "guided" ? timing.slowGapMs : timing.soundGapMs });
    }
  }
  const say = (key) => async () => { await narrator.say(key, { prompt: true }); await sleep(timing.postPromptPauseMs * 0.5); };

  /** One try, with at most one re-prompt on silence and one "Smooth the sounds together." on a segmented try. */
  async function speechAttempt(word, rec, { before = null } = {}) {
    let r = await listenOnce(word, { before, rec });
    if (r.fatal) return r;
    if (r.score.score === "silence") { rec.reprompts++; r = await listenOnce(word, { before: async () => { await say("prompt")(); }, rec }); if (r.fatal) return r; }
    if (r.score.score === "segmented" && !rec.smooth_hint) { // says the parts without merging (family error pattern)
      rec.smooth_hint = true; rec.hint_count++;
      r = await listenOnce(word, { before: async () => { await narrator.say("smooth"); await sleep(250); await playSounds(word, { gapMs: Math.round(timing.soundGapMs * 0.4) }); }, rec });
    }
    rec.captures.push(summarize(r));
    return r;
  }
  const summarize = (r) => ({ score: r.score.score, heard: r.score.heard ?? null, rank: r.score.rank ?? null, from: r.score.from ?? null, confidence: r.score.confidence ?? null, onset_ms: r.onset_ms, end: r.end,
    alts: r.captures.filter((c) => c.final).slice(-1)[0]?.alts.slice(0, 3).map((a) => a.transcript.slice(0, 30)) ?? [] });

  // ---- Tap step (R-7, SR-9): three discs each say a word; the child taps the word the sounds make ----
  const optionCache = new Map();
  function optionsFor(word, heard) {
    const key = `${word}|${heard || ""}`;
    if (optionCache.has(key)) return optionCache.get(key);
    const pool = Object.keys(bank.words).filter((w) => w !== word && w.length === word.length);
    const ok = (w) => { const m = classifyMisreading(w, word, lex); return !m.ambiguous && ["vowel", "initial", "final"].includes(m.kind) ? m : null; };
    const r = makeRng((seed ^ hash(word)) >>> 0);
    const picks = [];
    if (heard && heard !== word && bank.words[heard] && ok(heard)) picks.push(heard);
    for (const kind of ["vowel", "initial", "final"]) {
      if (picks.length >= 2) break;
      const c = r.shuffle(pool.filter((w) => !picks.includes(w) && ok(w)?.kind === kind && !picks.some((p) => ok(p)?.kind === kind)));
      if (c.length) picks.push(c[0]);
    }
    for (const w of r.shuffle(pool)) { if (picks.length >= 2) break; if (!picks.includes(w)) picks.push(w); }
    const out = r.shuffle([word, ...picks.slice(0, 2)]);
    optionCache.set(key, out);
    return out;
  }

  async function tapStep(word, rec, heard) {
    const options = optionsFor(word, heard);
    rec.tap = { options, target_position: options.indexOf(word), choice: null, outcome: null, latency_ms: null, corrected: false };
    let onPick = null;
    const discEls = options.map((w, i) => {
      const d = el("button", { class: "hsw-disc", type: "button", "aria-label": `word ${i + 1}`, "data-test-word": fast ? w : null }, [Icons.speaker()]);
      d.addEventListener("pointerdown", (e) => { e.preventDefault(); onPick?.(i); }); // commit on touch-down (tactile spec)
      d.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick?.(i); } });
      return d;
    });
    discs.replaceChildren(...discEls);
    const speakOptions = async () => {
      await playSounds(word);
      await sleep(timing.optionGapMs);
      for (let i = 0; i < options.length; i++) {
        discEls[i].classList.add("is-sounding");
        await narrator.say(`word.${options[i]}`);
        discEls[i].classList.remove("is-sounding");
        await sleep(timing.optionGapMs);
      }
      await narrator.say("tap_prompt");
    };
    const pick = (only = null) => new Promise((resolve) => { onPick = (i) => { if (only != null && i !== only) return; narrator.stop(); sounds.stop(); onPick = null; resolve(i); }; });
    setState("busy");
    await speakOptions();
    replayRequest = function again() { rec.replays++; replayRequest = null; speakOptions().finally(() => { if (onPick) replayRequest = again; }); };
    setState("tapping");
    const t0 = performance.now();
    let i = await Promise.race([pick(), sleep(timing.tapTimeoutMs).then(() => null)]);
    if (i === null) { rec.reprompts++; await speakOptions(); i = await Promise.race([pick(), sleep(timing.tapTimeoutMs).then(() => null)]); }
    replayRequest = null; onPick = null; setState("busy");
    if (i === null) { rec.tap.outcome = "no_response"; await narrator.say("listen"); await playSounds(word); await sleep(250); await sayBlended(word); return "no_response"; }
    rec.tap.latency_ms = Math.round(performance.now() - t0);
    rec.tap.choice = options[i];
    if (options[i] === word) { rec.tap.outcome = "correct"; discEls[i].classList.add("is-confirm"); await confirm(word); return "correct"; }
    rec.tap.outcome = "incorrect";
    rec.tap.error_class = classifyMisreading(options[i], word, lex).kind;
    discEls[i].classList.add("is-noted");
    await narrator.say("listen");
    await playSounds(word); await sleep(250); await sayBlended(word);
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
    return "incorrect";
  }

  // ---- One item ----
  async function runItem(item) {
    const t0 = performance.now();
    const word = item.unit;
    showItem(word);
    if (!item.review) renderProgress(ui.progress, plannedTotal, planDone, planDone);
    const rec = {
      unit: word, unit_id: bank.words[word].id, sounds: soundsOf(word), phonemes: soundsOf(word).length, pattern: patternOf(word),
      onset_continuous: CONTINUOUS.has(word[0]), phase, attempt: item.attempt, pass: item.pass, review: !!item.review,
      response_mode: phase === "model" ? "echo" : tapReason ? "tap" : "speech", deviation: tapReason && phase !== "model" ? { rule: "SR-9", reason: tapReason } : null,
      outcome: null, final_outcome: null, heard: null, error_class: null, error_position: null, decision_reason: null,
      latency_ms: null, slow: null, hint_count: 0, smooth_hint: false, reprompts: 0, replays: 0, heard_display: showHeard,
      scaffold: phase === "model" ? "model" : phase === "guided" ? "slow_replay" : "none", captures: [], repair: null, tap: null,
      requeued: false, eligible_for_mastery: false,
    };

    if (phase === "model") { // the system blends aloud, then the child says it (presentation, not scored)
      await playSounds(word);
      await sleep(timing.soundGapMs);
      await narrator.say("together_model");
      await sayBlended(word);
      await sleep(timing.betweenStepsMs * 0.4);
      rec.outcome = "presentation"; rec.final_outcome = "presentation";
      await echo(word, rec, { before: async () => { await narrator.say("your_turn"); await sleep(200); await playSounds(word); } });
      return finishItem(item, rec, t0);
    }

    if (tapReason) {
      const o = await tapStep(word, rec, null);
      rec.outcome = o; rec.final_outcome = o;
      if (o === "correct") known.add(word); else requeue(item, rec);
      return finishItem(item, rec, t0);
    }

    const a1 = await speechAttempt(word, rec, { before: () => playSounds(word) });
    if (a1.fatal) return switchToTap(item, rec, t0, "recognizer-" + a1.fatal);
    rec.latency_ms = a1.onset_ms; rec.slow = a1.onset_ms != null ? a1.onset_ms > timing.acceptableMs : null;
    const attempts = [a1.score];
    let decision = decideWordItem(attempts, word, lex);
    if (decision.outcome === "retry" && a1.score.score !== "silence") {
      const a2 = await speechAttempt(word, rec, { before: say("again") });
      if (a2.fatal) return switchToTap(item, rec, t0, "recognizer-" + a2.fatal);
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
      rec.final_outcome = "correct";
      rec.correct_on_try = decision.attempt;
      rec.eligible_for_mastery = decision.attempt === 1 && item.attempt === 1 && rec.hint_count === 0 && !item.review && phase === "independent";
      consecutiveErrors = 0; consecutiveUnclear = 0; known.add(word);
      await confirm(word);
      return finishItem(item, rec, t0);
    }

    if (decision.outcome === "incorrect") {
      consecutiveErrors++; consecutiveUnclear = 0;
      const m = decision.misreading;
      Object.assign(rec, { error_class: m.kind, error_position: m.position });
      const named = decision.known && narrator.has(`heard.${decision.heard}`);
      if (named) { await narrator.say(`heard.${decision.heard}`); await sleep(timing.betweenStepsMs * 0.3); }
      let before;
      if (m.kind === "vowel" && VOWELS.has(word[m.position])) {
        // Family error pattern: wrong vowel → replay the vowel alone, then blend.
        rec.repair_kind = "vowel_alone";
        before = async () => { await narrator.say("vowel"); await sleep(250); await sounds.play(soundsOf(word)[m.position]); await sleep(timing.soundGapMs); await playSounds(word); };
      } else {
        // Demonstration: the sounds, then the word, then the child says it (corpus: failure → demonstration + reattempt).
        rec.repair_kind = "demonstration";
        before = async () => { await narrator.say("listen"); await playSounds(word); await sleep(250); await sayBlended(word); await narrator.say("your_turn"); };
      }
      const r = await speechAttempt(word, rec, { before });
      rec.repair = { kind: rec.repair_kind, reattempt: r.score?.score ?? null, heard: r.score?.heard ?? null, together: false };
      if (!r.fatal && r.score.score === "correct") { rec.final_outcome = "repaired"; await confirm(word); }
      else { await together(word, rec); rec.final_outcome = "together"; }
      requeue(item, rec);
      return finishItem(item, rec, t0);
    }

    if (decision.outcome === "no-response") { // never an error; show the way, no requeue (pedagogy decision 2)
      rec.final_outcome = "shown";
      await echo(word, rec, { before: async () => { await narrator.say("listen"); await playSounds(word); await sleep(250); await sayBlended(word); await narrator.say("your_turn"); } });
      consecutiveUnclear = 0;
      return finishItem(item, rec, t0);
    }

    consecutiveUnclear++;
    rec.response_mode = "speech+tap";
    rec.deviation = { rule: "SR-9", reason: "uncertain" };
    const o = await tapStep(word, rec, decision.heard);
    rec.final_outcome = `tap_${o}`;
    if (o === "correct") known.add(word); else requeue(item, rec);
    if (consecutiveUnclear >= 2) { tapReason = "unclear-capture"; await narrator.say("switch_tap"); } // SR-8
    return finishItem(item, rec, t0);
  }

  async function together(word, rec) { // second miss: "Let's do it together."
    rec.repair.together = true;
    await narrator.say("together");
    await playSounds(word);
    await sleep(250);
    await sayBlended(word);
    await echo(word, rec, { before: say("your_turn") });
  }

  async function echo(word, rec, { before }) { // the child says the word after the model; logged, not scored
    if (!listener || tapReason) { await before(); await sleep(timing.betweenStepsMs * 1.5); rec.echo = null; return; }
    const r = await listenOnce(word, { before, rec });
    rec.echo = r.fatal ? null : r.score.score;
    if (!r.fatal && r.score.score === "correct") { beadsEl.classList.add("is-confirm"); if (sfxOn) playTone(); await sleep(timing.confirmHoldMs); }
  }

  async function switchToTap(item, rec, t0, reason) {
    tapReason = reason;
    rec.captures.push({ score: "error", reason });
    await narrator.say("switch_tap");
    rec.response_mode = "tap"; rec.deviation = { rule: "SR-9", reason };
    const o = await tapStep(item.unit, rec, null);
    rec.outcome = "uncertain"; rec.final_outcome = `tap_${o}`;
    if (o !== "correct") requeue(item, rec);
    return finishItem(item, rec, t0);
  }

  function requeue(item, rec) { // the item returns later in the activity, once
    if (item.attempt !== 1 || item.review) return;
    queue.splice(Math.min(3, queue.length), 0, { ...item, id: `${item.id}:again`, attempt: 2 });
    rec.requeued = true;
  }

  function finishItem(item, rec, t0) {
    const elapsed = performance.now() - t0;
    activeMs += Math.min(elapsed, timing.perItemActiveCapMs);
    rec.elapsed_ms = Math.round(elapsed);
    rec.narration_mode = narrator.mode;
    telemetry.item(rec);
    if (!item.review) planDone++;
    if (consecutiveErrors >= 2) { // M-13 (decision 6): a word the child already blended comes next
      consecutiveErrors = 0;
      const k = [...known].filter((w) => w !== item.unit);
      if (k.length) queue.splice(1, 0, { id: `${k[0]}:review`, unit: k[0], attempt: 1, pass: 0, review: true });
    }
    persist();
    renderProgress(ui.progress, plannedTotal, Math.min(planDone, plannedTotal), Math.min(planDone, plannedTotal));
  }

  async function run() {
    telemetry.start({
      corpus_entry_id: "PHO-17",
      corpus_entry: "Phonological Knowledge › Audio, Speech › Hear, Say › Hear Sounds, Say Word (Blending Phonemes)",
      phase, heard_display: showHeard, pattern: params.units ? null : pattern, onset: onsetRule, units, passes, seed, resumes,
      word_bank: bank.version, lexicon: `word-reading-lexicon ${lexData.version}`,
      speech_excluded: [...excluded], speech_excluded_version: excludedData.version,
      band: "K-1", latency_multiplier: 1.5, acceptable_ms: timing.acceptableMs, timeout_ms: timing.windowMs, sound_gap_ms: timing.soundGapMs,
      response_mode: phase === "model" ? "echo" : tapReason ? "tap" : "speech",
      corpus_deviations: tapReason && phase !== "model" ? [{ rule: "SR-9", reason: tapReason, replaces: "speech production", with: "constrained choice: three spoken words (R-7)" }] : [],
      narration_mode: narrator.mode, narration_missing: preload.missing, sounds_missing: soundLoad.missing,
      sound_voice: "otto", word_voice: "kokoro af_heart (shared with hear-build-words)",
      hand: params.hand === "left" ? "left" : "right",
    });
    persist();
    if (!saved) { await narrator.say(phase === "model" ? "intro_model" : "intro"); await sleep(timing.postPromptPauseMs); }
    while (queue.length) {
      if (activeMs >= timing.ceilingActiveMs) return complete("ceiling");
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
    // The completion screen shows the words the child blended, written out (Otto 2026-12-21), like the other activities.
    showComplete(root, { letters: units, line: narrator.text(doneKey), doneLabel: "Done", onDone: () => { telemetry.clear(); exitToHost(params); } });
    await narrator.say(doneKey);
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
