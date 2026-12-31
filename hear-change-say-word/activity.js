// Hear Word, Hear Change, Say Word — Activity Corpus PHO-27 (Substituting Phonemes, op=substitute, default),
// PHO-26 (Adding Phonemes, op=add) and PHO-25 (Deleting Phonemes, op=delete)
// (Phonological Knowledge › Audio, Speech › Hear, Hear, Say). One engine: only the change differs.
//   substitute  "Say sun. Change /s/ to /r/."   → run
//   add         "Say top. Add /s/ to the start." → stop
//   delete      "Say mat. Say it without /m/."   → at
// Units: spoken short-vowel words (shared/data/words-cvc.json, words-blends.json) paired with a word that differs by
// one sound in one position: sun → run (first sound), map → mop (vowel), cat → cap (last sound).
//
// The tutor's exercise this digitizes: "Say sun. Change /s/ to /r/." The child says "run". If the child says the
// original word again, the tutor restates the change and shows it with tokens; any other wrong word gets the same
// demonstration: segment the word, swap the one sound, say the new word (family error patterns). A second miss is
// done together and the item comes back later (corpus: failure → demonstration + reattempt → requeue).
//
// It is AUDIO ONLY (Hear, Hear, Say family): no letters, and no tokens until a demonstration, where the beads show
// the sounds and the changed one swaps colour (the family's "model with tokens"). Sounds are Otto's recordings
// (stimulus voice), tutor lines are Kokoro af_heart (echo voice), words are hear-build-words' clips.
//
// Speech: half-duplex (the microphone is off while the page talks), the word scorer shared with see-say-words and
// hear-sounds-say-word. Unclear is never an error; the family's fallback is three spoken words to tap (R-7, SR-9).

import { makeRng, randomSeed } from "../shared/js/rng.js";
import { Narrator, loadManifest } from "../shared/js/narration.js";
import { Telemetry } from "../shared/js/telemetry.js";
import { readParams, runKeyFor, RunState, exitToHost } from "../shared/js/host.js";
import { buildShell, renderProgress, showStart, showComplete, makeTone, debugDrawer, Icons, el } from "../shared/js/components.js";
import { SoundPlayer } from "../shared/js/tiles.js";
import {
  Listener, speechSupported, compileWordLexicon, readWordAlternative, scoreWordAttempt, decideWordItem, classifyMisreading, attemptWith,
} from "../shared/js/speech-capture.js";

// One run-state id per corpus entry (substitute keeps the id it was published with).
const OPS = {
  substitute: { id: "pho-27-hear-change-say-word", corpus: "PHO-27", title: "Substituting Phonemes", intro: "intro", intro_model: "intro_model" },
  add: { id: "pho-26-hear-change-say-word-add", corpus: "PHO-26", title: "Adding Phonemes", intro: "intro_add", intro_model: "intro_model_add" },
  delete: { id: "pho-25-hear-change-say-word-delete", corpus: "PHO-25", title: "Deleting Phonemes", intro: "intro_delete", intro_model: "intro_model_delete" },
};
export const VERSION = "1.1.0";

export const TIMING = {
  changeGapMs: 350,        // between "Change", the old sound, "to", the new sound
  soundGapMs: 500,         // demonstration: sounds one at a time (as PHO-17)
  acceptableMs: 4500,      // PEDAGOGY M-6 (3 s) x1.5 for K–1 (AC-11)
  windowMs: 9000,          // R-9: 2x acceptable
  echoWindowMs: 5000,      // guided: the child says the first word (rehearsal, not scored)
  betweenStepsMs: 1000,    // pedagogy decision 5
  optionGapMs: 600,
  postPromptPauseMs: 800,
  confirmHoldMs: 650,
  betweenItemsMs: 400,
  tapTimeoutMs: 15000,
  ceilingActiveMs: 180000, // AC-3
  perItemActiveCapMs: 50000,
};

const DEFAULTS = {
  op: "substitute", phase: "guided", change: "first", pattern: "", units: "", count: "5", passes: "1", seed: "", sfx: "1", hand: "right",
  speech: "", heard: "0", narration: "", debug: "0", return: "",
};
const PHASES = new Set(["model", "guided", "independent"]); // Hear, Hear, Say family: model, guided, independent
// Where the change happens. Corpus grade levels: first sound Late K; vowel and last sound later (Grade 1–2).
const CHANGES = new Set(["first", "vowel", "last", "mixed"]);
const VOWEL_SOUNDS = new Set(["ph.a", "ph.e", "ph.i", "ph.o", "ph.u"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MIC_ICON = () => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
  s.innerHTML = '<rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M6 11a6 6 0 0 0 12 0M12 17v3.5M9 20.5h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
  return s;
};

/**
 * Every usable change pair in the bank: same number of sounds, exactly one sound different, that sound not repeated
 * in the word ("Change /p/" in pop would be unclear), no /ks/ (x), the new word sayable (not on the excluded list)
 * and the contrast not one the recognizer can't hear (final voicing, f/v onset, e/i before m/n).
 */
export function changePairs(words, lex, excluded, op = "substitute") {
  if (op !== "substitute") return addDeletePairs(words, excluded, op);
  const out = [];
  const list = Object.keys(words).filter((w) => !excluded.has(w));
  const byLen = new Map();
  for (const w of list) { const n = words[w].sounds.length; if (!byLen.has(n)) byLen.set(n, []); byLen.get(n).push(w); }
  for (const group of byLen.values()) for (const s of group) for (const t of group) {
    if (s === t) continue;
    const a = words[s].sounds, b = words[t].sounds;
    const diff = a.map((x, i) => (x !== b[i] ? i : -1)).filter((i) => i >= 0);
    if (diff.length !== 1) continue;
    const i = diff[0];
    if (a.filter((x) => x === a[i]).length > 1 || b.filter((x) => x === b[i]).length > 1) continue;
    if (a[i] === "ph.ks" || b[i] === "ph.ks") continue;
    if (classifyMisreading(s, t, lex).ambiguous || classifyMisreading(t, s, lex).ambiguous) continue;
    const vowel = VOWEL_SOUNDS.has(a[i]);
    if (vowel !== VOWEL_SOUNDS.has(b[i])) continue;
    const where = vowel ? "vowel" : i === 0 ? "first" : i === a.length - 1 ? "last" : "inner";
    out.push({ source: s, target: t, position: i, where, from: a[i], to: b[i] });
  }
  return out;
}

/**
 * Add/delete pairs: the longer word is the shorter one with one sound more at the start or the end (top → stop,
 * pan → pant). The added/removed sound is not elsewhere in the word ("say it without /p/" in pop would be unclear),
 * never /ks/, and neither word is speech-excluded. position = index of that sound in the longer word.
 */
function addDeletePairs(words, excluded, op) {
  const out = [];
  const list = Object.keys(words).filter((w) => !excluded.has(w));
  for (const short of list) for (const long of list) {
    const a = words[short].sounds, b = words[long].sounds;
    if (b.length !== a.length + 1) continue;
    for (const [i, where] of [[0, "first"], [b.length - 1, "last"]]) {
      const rest = where === "first" ? b.slice(1) : b.slice(0, -1);
      if (rest.join() !== a.join() || a.includes(b[i]) || b[i] === "ph.ks") continue;
      out.push(op === "add"
        ? { op, source: short, target: long, position: i, where, from: null, to: b[i] }
        : { op, source: long, target: short, position: i, where, from: b[i], to: null });
    }
  }
  return out;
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
  const bank = { words: { ...cvcBank.words, ...blendBank.words }, patterns: { ...cvcBank.patterns, ...blendBank.patterns }, version: `cvc ${cvcBank.version} + blends ${blendBank.version}` };
  // The child says both words (the first word in guided, the new word always), so words the speech set-up can't
  // catch are never used here (Otto 2026-12-19).
  const excluded = new Set(Object.keys(excludedData.words));
  const phase = PHASES.has(params.phase) ? params.phase : "guided";
  const showHeard = params.heard === "1" && phase === "guided"; // grown-up demonstration aid, as in see-say-words
  const op = OPS[params.op] ? params.op : "substitute";
  const OP = OPS[op];
  const ACTIVITY_ID = OP.id;
  // add/delete: the change is at the start or the end (no vowel option).
  const changeWhere = CHANGES.has(params.change) && !(op !== "substitute" && params.change === "vowel") ? params.change : "first";
  // pattern: cvc (VC/CVC, 2–3 sounds), longer (VCC/CCVC/CVCC/CCVCC, 3–5 sounds), any. Substitute defaults to cvc;
  // add/delete join a shorter and a longer word, so they default to any (cvc there = both words ≤ 3 sounds).
  const pattern = ["cvc", "longer", "any"].includes(params.pattern) ? params.pattern : op === "substitute" ? "cvc" : "any";
  const count = Math.max(3, Math.min(7, Number(params.count) || 5)); // AC-1
  const inPattern = (p) => {
    if (pattern === "any") return true;
    const cvcBoth = !!cvcBank.words[p.source] && !!cvcBank.words[p.target];
    return pattern === "cvc" ? cvcBoth : op === "substitute" ? !cvcBank.words[p.source] : !cvcBoth;
  };
  const allPairs = changePairs(bank.words, lex, excluded, op);
  const pairKey = (p) => `${p.source}>${p.target}${op === "substitute" ? "" : `@${p.where}`}`;
  const pairByKey = new Map(allPairs.map((p) => [pairKey(p), p]));
  const soundsOf = (w) => bank.words[w].sounds;

  const runKey = runKeyFor({ ...params, op, phase, change: changeWhere, pattern });
  const saved = RunState.load(ACTIVITY_ID, runKey);
  const seed = saved?.seed ?? (params.seed ? Number(params.seed) >>> 0 : randomSeed());
  const rng = makeRng(saved ? (seed ^ ((saved.resumes + 1) * 0x9e3779b9)) >>> 0 : seed);

  /** units=sun>run,map>mop (pairs must be in the bank and differ by one sound), otherwise a draw. */
  function parsePairs(s) {
    const find = (x) => { x = x.toLowerCase().replace("-", ">"); return pairByKey.get(x) || allPairs.find((p) => `${p.source}>${p.target}` === x); };
    const ps = s.split(/[,\s]+/).filter(Boolean).map(find).filter(Boolean);
    return ps.length >= 3 ? ps.slice(0, 7) : null;
  }
  function drawPairs() {
    const r = makeRng(seed);
    const wanted = changeWhere === "mixed" ? (op === "substitute" ? ["first", "vowel", "last"] : ["first", "last"]) : [changeWhere];
    const pools = wanted.map((w) => r.shuffle(allPairs.filter((p) => p.where === w && inPattern(p)))).filter((p) => p.length);
    const out = [], used = new Set(), sounds = new Map();
    for (let i = 0; out.length < count && i < 4000; i++) {
      const pool = pools[i % pools.length];
      const p = pool[Math.floor(i / pools.length) % Math.max(1, pool.length)];
      if (!p || used.has(p.source) || used.has(p.target)) continue;
      // Spread the changes: the same new sound at most twice in a run.
      const snd = p.to || p.from;
      if ((sounds.get(snd) || 0) >= 2 && i < 2000) continue;
      out.push(p); used.add(p.source); used.add(p.target); sounds.set(snd, (sounds.get(snd) || 0) + 1);
    }
    return out;
  }
  const pairs = (saved?.pairs ?? (params.units ? parsePairs(params.units) : null) ?? drawPairs()).map((p) => pairByKey.get(pairKey(p)) || p);
  const passes = Math.max(1, Math.min(2, Number(params.passes) || 1));

  let sfxOn = params.sfx !== "0";
  let replayRequest = null;
  const ui = buildShell(root, {
    hand: params.hand === "left" ? "left" : "right",
    lines: "0",
    sfxOn,
    onReplay: () => { if (started && replayRequest) replayRequest(); }, // the word and the change again (NA-2)
    onToggleSfx: () => { sfxOn = !sfxOn; ui.setSfx(sfxOn); },
  });
  ui.replayBtn.setAttribute("aria-label", "Hear the word and the change again");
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

  const keysForRun = [OP.intro, OP.intro_model, "say", "change", "to", "add", "to_start", "to_end", "without", "prompt", "again", "listen", "new_word_is", "together", "your_turn",
    "tap_prompt", "tap_it", "switch_tap", "stop_now", `done.${pairs.length}`];
  // Tap options are bank words the length of a run word; "That's …" lines cover lexicon words one letter either side.
  const lens = new Set(pairs.flatMap((p) => [p.target.length - 1, p.target.length, p.target.length + 1, p.source.length]));
  for (const w of Object.keys(bank.words)) if (lens.has(w.length)) keysForRun.push(`word.${w}`);
  for (const w of lexData.words) if (lens.has(w.length)) keysForRun.push(`heard.${w}`);

  let queue = saved?.queue ?? buildQueue();
  const plannedTotal = saved?.plannedTotal ?? queue.length;
  let planDone = saved?.planDone ?? 0;
  let consecutiveErrors = saved?.consecutiveErrors ?? 0;
  let consecutiveUnclear = saved?.consecutiveUnclear ?? 0;
  let activeMs = saved?.activeMs ?? 0;
  const known = new Set(saved?.known ?? []); // pair keys the child got right
  if (saved?.tapReason) tapReason = saved.tapReason;
  const resumes = saved ? saved.resumes + 1 : 0;
  let started = false;
  const persist = () => RunState.save(ACTIVITY_ID, runKey, { seed, pairs, queue, plannedTotal, planDone, consecutiveErrors, consecutiveUnclear, activeMs, known: [...known], tapReason, resumes });

  function buildQueue() {
    const q = [];
    for (let p = 1; p <= passes; p++) for (const pr of rng.shuffle(pairs)) q.push({ id: `${pairKey(pr)}:${p}`, key: pairKey(pr), attempt: 1, pass: p });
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
  if (pairs.length < 3) { start.setHint("Not enough word pairs for these settings."); return; }
  const [preload, soundLoad] = await Promise.all([
    narrator.preload([...new Set(keysForRun)], (d, t) => start.setHint(d < t ? `Getting ready… ${d}/${t}` : "")),
    sounds.preload(Object.keys(soundManifest.sounds)),
  ]);
  start.setHint(tapReason === "no-recognizer" ? "This browser can't listen, so the words will be tapped. Chrome or Edge can listen." : "");
  if (preload.missing.length) console.warn(`[${ACTIVITY_ID}] narration missing; falling back (recorded as a deviation):`, preload.missing);
  start.ready();

  // ---- Screen: one word bubble (no letters). Beads appear in it only for a demonstration. ----
  const area = el("div", { class: "hcs-area" });
  const bubble = el("div", { class: "hcs-word", "aria-hidden": "true" });
  const mic = el("div", { class: "hcs-mic", "aria-hidden": "true" }, [MIC_ICON()]);
  const discs = el("div", { class: "hcs-options", "aria-label": "Words to choose from" });
  const heardWord = el("div", { class: "hcs-heard__word", "aria-live": "polite" });
  const heardBox = el("div", { class: "hcs-heard", "aria-label": "Word heard" }, [el("div", { class: "hcs-heard__label", text: "heard" }), heardWord]);
  area.append(el("div", { class: "hcs-row" }, [bubble, showHeard ? heardBox : null]), mic, discs);
  let beads = [];

  function setState(s) { area.dataset.state = s; }
  function setListening(on) { mic.classList.toggle("is-on", on); }
  function setTestWord(w) { if (fast) bubble.dataset.testWord = w; } // test hook only (scripted recognizer); never set with children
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

  function showItem(pair) {
    bubble.className = "hcs-word";
    bubble.replaceChildren();
    beads = [];
    discs.replaceChildren();
    setHeard("");
    setTestWord(pair.target);
    ui.cards.replaceChildren(area);
  }
  async function sayWord(word, { cls = "is-sounding" } = {}) {
    bubble.classList.add(cls);
    await narrator.say(`word.${word}`);
    bubble.classList.remove(cls);
  }
  /**
   * The change, with Otto's sounds between short tutor words; in a demonstration the beads show it:
   *   substitute "Change /s/ to /r/."  the bead turns plum      add "Add /s/ to the start."  a plum bead appears
   *   delete "Say it without /m/."     the bead fades away
   */
  async function sayChange(pair) {
    const g = timing.changeGapMs;
    if (pair.op === "add") {
      await narrator.say("add");
      await sleep(g);
      if (beads.length) {
        const b = el("span", { class: "hcs-bead is-changed is-new is-sounding" });
        if (pair.position === 0) { bubble.prepend(b); beads.unshift(b); } else { bubble.append(b); beads.push(b); }
        requestAnimationFrame(() => b.classList.remove("is-new"));
      } else bubble.classList.add("is-changed");
      await sounds.play(pair.to);
      beads[pair.position]?.classList.remove("is-sounding");
      await sleep(g);
      await narrator.say(pair.position === 0 ? "to_start" : "to_end");
      return;
    }
    if (pair.op === "delete") {
      await narrator.say("without");
      await sleep(g);
      const b = beads[pair.position];
      b?.classList.add("is-sounding");
      if (!b) bubble.classList.add("is-changed");
      await sounds.play(pair.from);
      if (b) {
        b.classList.remove("is-sounding"); b.classList.add("is-gone");
        await sleep(Math.max(timing.changeGapMs, 320));
        b.remove(); beads.splice(pair.position, 1);
      }
      return;
    }
    await narrator.say("change");
    await sleep(g);
    beads[pair.position]?.classList.add("is-sounding");
    await sounds.play(pair.from);
    beads[pair.position]?.classList.remove("is-sounding");
    await sleep(g);
    await narrator.say("to");
    await sleep(g);
    if (beads.length) { beads[pair.position].classList.add("is-changed", "is-sounding"); }
    else bubble.classList.add("is-changed");
    await sounds.play(pair.to);
    beads[pair.position]?.classList.remove("is-sounding");
  }
  /** The stimulus: [Say] word, then the change. */
  async function present(pair, { withSay = true } = {}) {
    bubble.classList.remove("is-changed", "is-confirm");
    if (withSay) { await narrator.say("say"); await sleep(120); }
    await sayWord(pair.source);
    await sleep(timing.betweenStepsMs * 0.5);
    await sayChange(pair);
  }

  // ---- Demonstration with tokens (family error patterns: restate the change, model with tokens) ----
  function showBeads(word) {
    beads = soundsOf(word).map(() => el("span", { class: "hcs-bead" }));
    bubble.className = "hcs-word has-beads";
    bubble.replaceChildren(...beads);
  }
  async function playSounds(word) {
    const ids = soundsOf(word);
    bubble.classList.remove("is-blended");
    for (let i = 0; i < ids.length; i++) {
      beads[i]?.classList.add("is-sounding");
      await sounds.play(ids[i]);
      beads[i]?.classList.remove("is-sounding");
      beads[i]?.classList.add("is-heard");
      if (i < ids.length - 1) await sleep(timing.soundGapMs);
    }
  }
  async function demonstrate(pair) {
    showBeads(pair.source);
    await narrator.say("listen");
    await sayWord(pair.source);
    await sleep(250);
    await playSounds(pair.source);                // segment the word aloud first
    await sleep(timing.betweenStepsMs * 0.5);
    await sayChange(pair);                         // the one bead swaps colour
    await sleep(timing.betweenStepsMs * 0.5);
    for (const b of beads) b.classList.remove("is-heard");
    await playSounds(pair.target);                 // the new sounds
    await sleep(250);
    bubble.classList.add("is-blended");
    await narrator.say("new_word_is");
    await sayWord(pair.target);
  }
  async function confirm(pair) {
    bubble.classList.add("is-confirm");
    if (sfxOn) playTone();
    await sayWord(pair.target, { cls: "is-confirm" });
    await sleep(timing.confirmHoldMs);
  }

  // ---- One spoken try; the replay button gives the word and the change again without using up the try ----
  async function listenOnce(word, { before = null, rec, pair, windowMs = timing.windowMs }) {
    let speak = before;
    setTestWord(word);
    while (true) {
      let interruptWith; const interrupt = new Promise((r) => (interruptWith = r));
      replayRequest = pair ? () => { interruptWith(); } : null;
      setState("listening-wait");
      const r = await attemptWith({
        listener, speak, windowMs,
        score: (caps) => scoreWordAttempt(caps, word, lex),
        isCorrect: (cap) => scoreWordAttempt([cap], word, lex).score === "correct",
        onOpen: () => { setListening(true); setState("listening"); setHeard(""); },
        interrupt,
        log: (ev) => { if (ev.type === "interim" || ev.type === "final") heardFromCapture(ev, word); if (ev.type !== "interim") speechLog.push({ unit: word, ...ev, t: Math.round(ev.t) }); if (debug) drawer.log(`sr ${ev.type} ${ev.alts ? ev.alts.map((a) => a.transcript).join(" | ") : ev.error || ""}`); },
      });
      setListening(false); replayRequest = null;
      setState("busy");
      if (r.end !== "interrupted") return r;
      rec.replays++;
      if (phase === "guided") rec.hint_count++;
      speak = async () => { await present(pair, { withSay: false }); await say("prompt")(); };
    }
  }
  const say = (key) => async () => { await narrator.say(key, { prompt: true }); await sleep(timing.postPromptPauseMs * 0.5); };

  /** One try at the new word, with at most one re-prompt on silence. */
  async function speechAttempt(pair, rec, { before = null } = {}) {
    let r = await listenOnce(pair.target, { before, rec, pair });
    if (r.fatal) return r;
    if (r.score.score === "silence") { rec.reprompts++; r = await listenOnce(pair.target, { before: say("prompt"), rec, pair }); if (r.fatal) return r; }
    rec.captures.push(summarize(r));
    return r;
  }
  const summarize = (r) => ({ score: r.score.score, heard: r.score.heard ?? null, rank: r.score.rank ?? null, from: r.score.from ?? null, confidence: r.score.confidence ?? null, onset_ms: r.onset_ms, end: r.end,
    alts: r.captures.filter((c) => c.final).slice(-1)[0]?.alts.slice(0, 3).map((a) => a.transcript.slice(0, 30)) ?? [] });

  // ---- Tap step (R-7, SR-9): three discs say the new word, the old word, and one more change of the old word ----
  function optionsFor(pair) {
    const r = makeRng((seed ^ hash(pairKey(pair))) >>> 0);
    const s = soundsOf(pair.source);
    // A third word: one more change of the same kind if there is one, else a word one sound away from the new word.
    const near = (w) => Object.keys(bank.words).filter((x) => x !== pair.target && x !== pair.source && bank.words[x].sounds.length === soundsOf(w).length &&
      bank.words[x].sounds.filter((y, i) => y !== soundsOf(w)[i]).length === 1);
    const sameKind = pair.op === "substitute"
      ? near(pair.source).filter((x) => bank.words[x].sounds[pair.position] === s[pair.position])
      : allPairs.filter((p) => p.source === pair.source && p.target !== pair.target).map((p) => p.target);
    const third = r.shuffle(sameKind)[0] || r.shuffle(near(pair.target))[0] || r.shuffle(near(pair.source))[0];
    return r.shuffle([pair.target, pair.source, third].filter(Boolean));
  }

  async function tapStep(pair, rec) {
    const word = pair.target;
    const options = optionsFor(pair);
    rec.tap = { options, target_position: options.indexOf(word), choice: null, outcome: null, latency_ms: null, corrected: false };
    let onPick = null;
    const discEls = options.map((w, i) => {
      const d = el("button", { class: "hcs-disc", type: "button", "aria-label": `word ${i + 1}`, "data-test-word": fast ? w : null }, [Icons.speaker()]);
      d.addEventListener("pointerdown", (e) => { e.preventDefault(); onPick?.(i); }); // commit on touch-down (tactile spec)
      d.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick?.(i); } });
      return d;
    });
    discs.replaceChildren(...discEls);
    const speakOptions = async () => {
      await present(pair, { withSay: false });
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
    if (i === null) { rec.tap.outcome = "no_response"; discs.replaceChildren(); await demonstrate(pair); return "no_response"; }
    rec.tap.latency_ms = Math.round(performance.now() - t0);
    rec.tap.choice = options[i];
    if (options[i] === word) { rec.tap.outcome = "correct"; discEls[i].classList.add("is-confirm"); await confirm(pair); return "correct"; }
    rec.tap.outcome = "incorrect";
    rec.tap.error_class = options[i] === pair.source ? "same_word" : classifyMisreading(options[i], word, lex).kind;
    discEls[i].classList.add("is-noted");
    await demonstrate(pair);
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
    const pair = pairByKey.get(item.key);
    const word = pair.target;
    showItem(pair);
    if (!item.review) renderProgress(ui.progress, plannedTotal, planDone, planDone);
    const rec = {
      unit: word, unit_id: bank.words[word].id, source: pair.source, source_id: bank.words[pair.source].id,
      change: { op, where: pair.where, position: pair.position, from: pair.from, to: pair.to }, phonemes: soundsOf(word).length,
      phase, attempt: item.attempt, pass: item.pass, review: !!item.review,
      response_mode: phase === "model" ? "echo" : tapReason ? "tap" : "speech", deviation: tapReason && phase !== "model" ? { rule: "SR-9", reason: tapReason } : null,
      outcome: null, final_outcome: null, heard: null, error_class: null, error_position: null, decision_reason: null,
      latency_ms: null, slow: null, hint_count: 0, reprompts: 0, replays: 0, heard_display: showHeard, source_echo: null,
      scaffold: phase === "model" ? "model" : phase === "guided" ? "say_first_word" : "none", captures: [], repair: null, tap: null,
      requeued: false, eligible_for_mastery: false,
    };

    if (phase === "model") { // the page does the change with tokens, then the child says the new word (not scored)
      await demonstrate(pair);
      await sleep(timing.betweenStepsMs * 0.4);
      rec.outcome = "presentation"; rec.final_outcome = "presentation";
      await echo(pair, rec, { before: say("your_turn") });
      return finishItem(item, rec, t0);
    }

    if (tapReason) {
      const o = await tapStep(pair, rec);
      rec.outcome = o; rec.final_outcome = o;
      if (o === "correct") known.add(item.key); else requeue(item, rec);
      return finishItem(item, rec, t0);
    }

    // Guided: "Say sun." and the child says it (rehearsal, as a tutor does; logged, not scored).
    let before;
    if (phase === "guided") {
      const e = await listenOnce(pair.source, { before: async () => { await narrator.say("say"); await sleep(120); await sayWord(pair.source); }, rec, pair: null, windowMs: timing.echoWindowMs });
      if (e.fatal) return switchToTap(item, rec, t0, "recognizer-" + e.fatal);
      rec.source_echo = e.score.score;
      if (e.score.score === "correct") setHeard("");
      before = async () => { await sleep(timing.betweenStepsMs * 0.3); await sayChange(pair); await say("prompt")(); };
    } else {
      before = async () => { await present(pair, { withSay: false }); await say("prompt")(); };
    }

    const a1 = await speechAttempt(pair, rec, { before });
    if (a1.fatal) return switchToTap(item, rec, t0, "recognizer-" + a1.fatal);
    rec.latency_ms = a1.onset_ms; rec.slow = a1.onset_ms != null ? a1.onset_ms > timing.acceptableMs : null;
    const attempts = [a1.score];
    let decision = decideWordItem(attempts, word, lex);
    if (decision.outcome === "retry" && a1.score.score !== "silence") {
      const a2 = await speechAttempt(pair, rec, { before: say("again") });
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
      consecutiveErrors = 0; consecutiveUnclear = 0; known.add(item.key);
      await confirm(pair);
      return finishItem(item, rec, t0);
    }

    if (decision.outcome === "incorrect") {
      consecutiveErrors++; consecutiveUnclear = 0;
      const m = decision.misreading;
      // Family error pattern: the original word said again → restate the change with tokens.
      const same = decision.heard === pair.source;
      Object.assign(rec, { error_class: same ? "same_word" : m.kind, error_position: same ? null : m.position });
      const named = decision.known && narrator.has(`heard.${decision.heard}`);
      if (named) { await narrator.say(`heard.${decision.heard}`); await sleep(timing.betweenStepsMs * 0.3); }
      rec.repair_kind = "demonstration";
      const r = await speechAttempt(pair, rec, { before: async () => { await demonstrate(pair); await narrator.say("your_turn"); } });
      rec.repair = { kind: rec.repair_kind, reattempt: r.score?.score ?? null, heard: r.score?.heard ?? null, together: false };
      if (!r.fatal && r.score.score === "correct") { rec.final_outcome = "repaired"; await confirm(pair); }
      else { await together(pair, rec); rec.final_outcome = "together"; }
      requeue(item, rec);
      return finishItem(item, rec, t0);
    }

    if (decision.outcome === "no-response") { // never an error; show the way, no requeue (pedagogy decision 2)
      rec.final_outcome = "shown";
      await echo(pair, rec, { before: async () => { await demonstrate(pair); await narrator.say("your_turn"); } });
      consecutiveUnclear = 0;
      return finishItem(item, rec, t0);
    }

    consecutiveUnclear++;
    rec.response_mode = "speech+tap";
    rec.deviation = { rule: "SR-9", reason: "uncertain" };
    const o = await tapStep(pair, rec);
    rec.final_outcome = `tap_${o}`;
    if (o === "correct") known.add(item.key); else requeue(item, rec);
    if (consecutiveUnclear >= 2) { tapReason = "unclear-capture"; await narrator.say("switch_tap"); } // SR-8
    return finishItem(item, rec, t0);
  }

  async function together(pair, rec) { // second miss: "Let's do it together."
    rec.repair.together = true;
    await narrator.say("together");
    await present(pair, { withSay: false });
    await sleep(250);
    await sayWord(pair.target);
    await echo(pair, rec, { before: say("your_turn") });
  }

  async function echo(pair, rec, { before }) { // the child says the new word after the model; logged, not scored
    if (!listener || tapReason) { await before(); await sleep(timing.betweenStepsMs * 1.5); rec.echo = null; return; }
    const r = await listenOnce(pair.target, { before, rec, pair: null });
    rec.echo = r.fatal ? null : r.score.score;
    if (!r.fatal && r.score.score === "correct") { bubble.classList.add("is-confirm"); if (sfxOn) playTone(); await sleep(timing.confirmHoldMs); }
  }

  async function switchToTap(item, rec, t0, reason) {
    tapReason = reason;
    rec.captures.push({ score: "error", reason });
    await narrator.say("switch_tap");
    rec.response_mode = "tap"; rec.deviation = { rule: "SR-9", reason };
    const o = await tapStep(pairByKey.get(item.key), rec);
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
    if (consecutiveErrors >= 2) { // M-13 (decision 6): a change the child already made comes next
      consecutiveErrors = 0;
      const k = [...known].filter((x) => x !== item.key);
      if (k.length) queue.splice(1, 0, { id: `${k[0]}:review`, key: k[0], attempt: 1, pass: 0, review: true });
    }
    persist();
    renderProgress(ui.progress, plannedTotal, Math.min(planDone, plannedTotal), Math.min(planDone, plannedTotal));
  }

  async function run() {
    telemetry.start({
      corpus_entry_id: OP.corpus,
      corpus_entry: `Phonological Knowledge › Audio, Speech › Hear, Hear, Say › Hear Word, Hear Change, Say Word (${OP.title})`,
      op, phase, heard_display: showHeard, change: changeWhere, pattern: params.units ? null : pattern,
      units: pairs.map((p) => p.target), pairs: pairs.map(pairKey), passes, seed, resumes,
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
    if (!saved) { await narrator.say(phase === "model" ? OP.intro_model : OP.intro); await sleep(timing.postPromptPauseMs); }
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
    const doneKey = status === "completed" && narrator.has(`done.${pairs.length}`) ? `done.${pairs.length}` : "stop_now";
    // The completion screen shows the new words the child made, written out (as in hear-sounds-say-word).
    showComplete(root, { letters: pairs.map((p) => p.target), line: narrator.text(doneKey), doneLabel: "Done", onDone: () => { telemetry.clear(); exitToHost(params); } });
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
