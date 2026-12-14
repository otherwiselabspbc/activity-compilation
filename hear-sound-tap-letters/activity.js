// Hear Letter Sound, Tap Letter — Activity Corpus ENC-01 (Encoding Knowledge › Tactile, Audio › Hear, Touch ›
// Hear Letter Sound, Touch Letter). Units: Letter-Sounds : Letter-Symbols, Grapheme:Phoneme Group 1.
//
// The tutor's exercise this digitizes: the auditory drill of Orton-Gillingham lessons in recognition form. The
// tutor says a sound ("/m/") and the child points to the letter card that spells it. After a wrong point the tutor
// says the sound of the card the child chose, so the child hears the mismatch, says what makes the two close,
// points to the right card with its sound, and has the child point to it; the card comes back later in the drill.
//
// Built from hear-see-tap-letters (ORT-17) on the shared library. What changes:
//  * The stimulus is a letter SOUND in Otto's recorded voice (shared/sounds/), never a letter name and never device
//    speech: the sound is played on its own, as the tutor says it, and the replay control plays it again (NA-2).
//  * Instructions and feedback are Kokoro lines (af_heart, 0.9) that never name a letter, so a letter name is never
//    heard in an activity about letter sounds. Otto's voice is the stimulus, Kokoro is the tutor (Sound assets rule).
//  * Distractors and the error taxonomy use sound confusions (b/p, m/n, e/i …) next to the shape confusions.
//  * Letters that share a sound (c and k) are never shown together: both would be right.
//
// Rules cited inline by ID: Vision (FI, AC, NA, TN, GM, VZ, PL) and PEDAGOGY (L, P, F, M, R, A).

import { makeRng, randomSeed } from "../shared/js/rng.js";
import { Narrator, loadManifest } from "../shared/js/narration.js";
import { Telemetry } from "../shared/js/telemetry.js";
import { readParams, parseUnits, runKeyFor, RunState, exitToHost } from "../shared/js/host.js";
import { buildShell, renderProgress, letterCard, showStart, showComplete, makeTone, debugDrawer } from "../shared/js/components.js";
import { SoundPlayer } from "../shared/js/tiles.js";

export const ACTIVITY_ID = "enc-01-hear-sound-tap-letter-g1";
export const VERSION = "1.0.0";

export const TIMING = {
  // PEDAGOGY M-6 "acceptable" for a letter-sound = 2 s; Vision AC-11 multiplies by 1.5 for this population.
  acceptableMs: 3000,
  // R-9: wait 2x acceptable with no visible countdown, then a neutral re-prompt (the sound again); a second timeout
  // is a no-response (not an error). The clock starts when the sound has finished playing.
  timeoutMs: 6000,
  postPromptPauseMs: 800, // NA-12
  // A first tap faster than this is treated as a guess (F-11: fast-and-wrong -> slow the pace, do not reteach).
  fastWrongMs: 900,
  beforeSoundMs: 350,     // a short settle after the cards appear, so the sound is heard with the cards in view
  confirmHoldMs: 650,
  demoHoldMs: 900,
  soundGapMs: 250,        // between two sounds played for contrast
  betweenItemsMs: 380,
  slowPaceExtraMs: 900,
  ceilingActiveMs: 180000, // AC-3 hard ceiling
  perItemActiveCapMs: 20000,
};

// Corpus ENC-01 family: "Phases: Guided and independent." There is no model phase in this family (the single-card
// presentation of a sound with its letter belongs to the letter-sound introduction, not to this drill).
const PHASES = new Set(["guided", "independent"]);

const DEFAULTS = {
  phase: "guided",
  units: "s,a,t,p,i,n",
  pool: "",
  passes: "",
  seed: "",
  sfx: "1",
  hand: "right",
  lines: "1",
  narration: "", // testing override: audio | tts | text
  debug: "0",
  return: "",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One open "gate" per response window: the first tap through it is the scored response (E-SELECT). */
class TapGate {
  constructor(onChange = () => {}) { this.onChange = onChange; this.reset(); }
  reset() { this.value = null; this._resolve = null; this.promise = null; }
  open() {
    this.value = null;
    this.promise = new Promise((res) => { this._resolve = res; });
    this.onChange(true);
    return this.promise;
  }
  get isOpen() { return !!this._resolve; }
  tap(letter) {
    if (!this._resolve) return false;
    this.value = { letter, at: performance.now() };
    const r = this._resolve;
    this._resolve = null;
    this.onChange(false);
    r(this.value);
    return true;
  }
  close() { this._resolve = null; this.onChange(false); }
  waitFor(ms) {
    if (this.value) return Promise.resolve(this.value);
    return Promise.race([this.promise, sleep(ms).then(() => null)]);
  }
}

export function buildQueue(units, passes, rng) {
  const items = [];
  let prev = null;
  for (let p = 0; p < passes; p++) {
    const order = rng.shuffle(units);
    if (units.length > 1 && order[0] === prev) order.push(order.shift()); // never the same sound twice in a row
    for (const u of order) items.push({ id: `${p}:${u}`, unit: u, attempt: 1, pass: p + 1 });
    prev = order[order.length - 1];
  }
  return items;
}

/** Relations between two letters: { visual, sound, same } (same = they share one recorded sound, c and k). */
export function relation(a, b, { letters, soundOf, soundConf }) {
  const A = letters.get(a), B = letters.get(b);
  return {
    visual: !!(A?.visual_confusions.includes(b) || B?.visual_confusions.includes(a)),
    sound: !!(soundConf[a]?.includes(b) || soundConf[b]?.includes(a)),
    same: soundOf(a) === soundOf(b),
  };
}

/**
 * Options for one item (PEDAGOGY F-9, P-14). A letter that shares the target's sound is never shown.
 *  guided:      3 cards; distractors far from the target (neither look-alike nor sound-alike) whenever the pool
 *               allows, so the first discriminations are easy (systematic: far before near).
 *  independent: 3–4 cards; look-alike and sound-alike letters are weighted up so the choice is diagnostic, and
 *               every other pool letter stays possible so the set never becomes predictable.
 */
export function buildOptions(target, pool, phase, rng, ctx) {
  const count = phase === "guided" ? 3 : 4;
  const cands = pool.filter((c) => c !== target).map((c) => ({ c, r: relation(target, c, ctx) })).filter((x) => !x.r.same);
  // Two distractors must not share a sound with each other either (c and k in one item would be indistinguishable).
  const pickDistinct = (weighted, n) => {
    const out = [];
    let pool2 = weighted.slice();
    while (out.length < n && pool2.length) {
      const [v] = rng.weightedSample(pool2, 1);
      out.push(v);
      pool2 = pool2.filter((x) => x.value !== v && ctx.soundOf(x.value) !== ctx.soundOf(v));
    }
    return out;
  };
  let distractors;
  if (phase === "guided") {
    const far = cands.filter((x) => !x.r.visual && !x.r.sound).map((x) => ({ value: x.c, weight: 1 }));
    distractors = pickDistinct(far, count - 1);
    if (distractors.length < count - 1) {
      const rest = cands.filter((x) => !distractors.includes(x.c) && !distractors.some((d) => ctx.soundOf(d) === ctx.soundOf(x.c)))
        .map((x) => ({ value: x.c, weight: 1 }));
      distractors.push(...pickDistinct(rest, count - 1 - distractors.length));
    }
  } else {
    const weighted = cands.map((x) => ({ value: x.c, weight: 1 + (x.r.visual ? 2 : 0) + (x.r.sound ? 2 : 0) }));
    distractors = pickDistinct(weighted, count - 1);
  }
  return rng.shuffle([target, ...distractors]);
}

/** Error taxonomy (PEDAGOGY F-8) after the corpus family's error patterns: a near sound, a look-alike, or other. */
export function classifyError(tapped, target, ctx, latencyMs, fastMs = TIMING.fastWrongMs) {
  const r = relation(target, tapped, ctx);
  const cls = r.visual && r.sound ? "visual_sound" : r.sound ? "sound" : r.visual ? "visual" : "other";
  return { error_class: cls, fast_wrong: latencyMs < fastMs };
}

async function main() {
  const root = document.getElementById("activity");
  const params = readParams(DEFAULTS);
  const debug = params.debug === "1";
  // Test hook (?fast=1): scale every wait by 0.1 so a scripted run finishes in seconds. Never used with children.
  const fast = params.fast === "1";
  const timing = fast
    ? Object.fromEntries(Object.entries(TIMING).map(([k, v]) => [k, k === "ceilingActiveMs" || k === "perItemActiveCapMs" ? v : Math.max(30, Math.round(v * 0.1))]))
    : TIMING;

  const [letterData, confData, soundManifest] = await Promise.all([
    fetch("../shared/data/letters-group1.json").then((r) => r.json()),
    fetch("../shared/data/letter-sound-confusions.json").then((r) => r.json()),
    fetch("../shared/sounds/manifest.json").then((r) => r.json()),
  ]);
  const letters = new Map(letterData.letters.map((l) => [l.symbol, l]));
  const soundIds = { ...soundManifest.letter_default, ...Object.fromEntries(Object.entries(soundManifest.letter_more || {}).filter(([k]) => k.length === 1)) };
  const soundOf = (l) => soundIds[l] || null;
  const ctx = { letters, soundOf, soundConf: confData.sound_confusions };
  // Units: every Group 1 letter that has a recorded sound (q is left out: /kw/ is two sounds and was not recorded).
  const allowed = new Set([...letters.keys()].filter((l) => soundOf(l)));

  const phase = PHASES.has(params.phase) ? params.phase : "guided";
  const units = parseUnits(params.units, allowed, { min: 3, max: 7 }); // AC-1: 3–7 units
  const poolExtra = params.pool ? parseUnits(params.pool, allowed, { min: 1, max: 26 }) : [];
  const pool = [...new Set([...units, ...poolExtra])];
  const passes = Math.max(1, Math.min(4, Number(params.passes) || 2));

  const runKey = runKeyFor({ ...params, phase, units: units.join(",") });
  const saved = RunState.load(ACTIVITY_ID, runKey);
  const seed = saved?.seed ?? (params.seed ? Number(params.seed) >>> 0 : randomSeed());
  const rng = makeRng(saved ? (seed ^ ((saved.resumes + 1) * 0x9e3779b9)) >>> 0 : seed);

  // ---- Shell + components (shared library, VZ-8) ----
  let sfxOn = params.sfx !== "0";
  let currentTarget = null; // the sound the replay control plays
  const ui = buildShell(root, {
    hand: params.hand === "left" ? "left" : "right",
    lines: params.lines === "0" ? "0" : "1",
    sfxOn,
    onReplay: () => { if (started && currentTarget) { narrator.stop(); playSound(currentTarget); } }, // NA-2: unlimited, never counted
    onToggleSfx: () => { sfxOn = !sfxOn; ui.setSfx(sfxOn); },
  });
  const drawer = debug ? debugDrawer(root) : null;

  // ---- Narration (Kokoro tutor lines) and letter sounds (Otto's recordings, the stimulus) ----
  const manifest = await loadManifest("./narration/manifest.json");
  const narrator = new Narrator({
    manifest,
    baseUrl: new URL("./narration/", location.href).href,
    onCaption: (t) => ui.setCaption(t),
    onPlayingChange: (p) => ui.setPlaying(p),
    forceMode: ["audio", "tts", "text"].includes(params.narration) ? params.narration : null,
    textHoldScale: fast ? 0.1 : 1,
  });
  const sounds = new SoundPlayer({
    manifest: soundManifest,
    baseUrl: new URL("../shared/sounds/", location.href).href,
    getContext: () => narrator._ensureContext(),
  });
  const playTone = makeTone(() => narrator.ctx);
  const soundLog = []; // test/debug hook: every sound played, in order
  window.__olSounds = soundLog;
  window.__olTarget = () => currentTarget; // test hook only; nothing on screen shows the answer
  async function playSound(letter) {
    ui.setCaption("");
    ui.setPlaying(true);
    soundLog.push(letter);
    const r = await sounds.play(soundOf(letter));
    ui.setPlaying(false);
    // A missing sound cannot fall back to device speech (it would say a letter name). Hold for the length of a
    // sound so the timing stays the same; the run is marked sounds_missing.
    if (!r.played && sounds.missing.has(soundOf(letter))) await sleep(fast ? 50 : 500);
    return r;
  }

  const keysForRun = manifest.utterances.map((u) => u.key);

  // ---- Telemetry (RP-3, R-12) ----
  const telemetry = new Telemetry({
    activityId: ACTIVITY_ID, version: VERSION, runKey,
    host: drawer ? { onMessage: (m) => drawer.log(`${m.type} ${JSON.stringify(m.payload).slice(0, 400)}`) } : null,
  });

  // ---- Run state (AC-5) ----
  let queue = saved?.queue ?? buildQueue(units, passes, rng);
  const plannedTotal = saved?.plannedTotal ?? queue.length;
  let planDone = saved?.planDone ?? 0;
  let consecutiveErrors = saved?.consecutiveErrors ?? 0;
  let pendingModelSupport = saved?.pendingModelSupport ?? false;
  let activeMs = saved?.activeMs ?? 0;
  const resumes = saved ? (saved.resumes + 1) : 0;
  let started = false;

  const persist = () => RunState.save(ACTIVITY_ID, runKey, { seed, queue, plannedTotal, planDone, consecutiveErrors, pendingModelSupport, activeMs, resumes });

  renderProgress(ui.progress, plannedTotal, planDone, planDone);

  // ---- Start surface: the one gesture that unlocks audio on tablets ----
  const start = showStart(root, {
    label: saved ? "Tap to continue" : "Tap to start",
    hint: "",
    onStart: async () => {
      if (started) return;
      started = true;
      await narrator.unlock();
      start.hide();
      run();
    },
  });

  // Sound clips must decode into the same AudioContext the narrator uses; it exists before the gesture (suspended).
  const [preload, soundLoad] = await Promise.all([
    narrator.preload(keysForRun, (d, t) => start.setHint(d < t ? `Getting ready… ${d}/${t}` : "")),
    sounds.preload(pool.map(soundOf)),
  ]);
  start.setHint("");
  if (preload.missing.length) console.warn(`[${ACTIVITY_ID}] ${preload.missing.length} narration assets missing; falling back (recorded as a deviation):`, preload.missing);
  if (soundLoad.missing.length) console.warn(`[${ACTIVITY_ID}] letter sounds missing (those prompts will be silent):`, soundLoad.missing);
  start.ready();

  // ---- The activity ----
  // data-open on the card row says whether a tap is being listened for (styling hook and test hook).
  const gate = new TapGate((open) => { ui.cards.dataset.open = open ? "1" : "0"; });
  let cardsByLetter = new Map();

  function renderCards(options) {
    ui.cards.classList.toggle("is-single", options.length === 1);
    ui.cards.replaceChildren();
    setState("prompt");
    cardsByLetter = new Map();
    for (const letter of options) {
      const c = letterCard(letter, {
        onTap: (l) => {
          if (!gate.isOpen) return; // later taps earn nothing (E-SELECT); taps during feedback are ignored
          gate.tap(l);
          narrator.stop(); // barge-in (NA-5)
          sounds.stop();
        },
      });
      // A sound is not a name: the cards are labelled by letter for screen readers, which is fine for the adult
      // tester, and the child never hears a name.
      ui.cards.append(c);
      cardsByLetter.set(letter, c);
    }
  }
  const card = (l) => cardsByLetter.get(l);
  const setState = (state) => { ui.cards.dataset.state = state; };
  const clearStates = ({ keepDim = false } = {}) => {
    for (const c of cardsByLetter.values()) {
      c.classList.remove("is-highlight", "is-confirm", "is-noted");
      if (!keepDim) c.classList.remove("is-dim");
    }
  };

  /** The tutor points at the right card and says its sound: "Listen to this letter." /m/ */
  async function demonstrate(unit, { hold = timing.demoHoldMs, withLine = true } = {}) {
    clearStates({ keepDim: true });
    card(unit)?.classList.add("is-highlight");
    if (withLine) await narrator.say("this_one");
    await sleep(timing.soundGapMs);
    await playSound(unit);
    await sleep(hold);
    card(unit)?.classList.remove("is-highlight");
  }

  async function confirm(unit) {
    card(unit)?.classList.add("is-confirm");
    if (sfxOn) playTone();
    await sleep(120);
    await playSound(unit); // the sound again as the letter is confirmed (MM-5: symbol and sound paired in time)
    await sleep(timing.confirmHoldMs);
  }

  /**
   * Open the response window, play the sound, and wait for the FIRST tap with R-9 timeout handling.
   * `lead` is an optional Kokoro line spoken first ("Your turn.").
   */
  async function promptAndWait(unit, { allowTimeouts = true, lead = null } = {}) {
    currentTarget = unit;
    gate.open();
    const onset = performance.now();
    if (lead) await narrator.say(lead);
    if (!gate.value) await playSound(unit);
    if (!gate.value) await gate.waitFor(timing.postPromptPauseMs);
    let reprompts = 0, noResponse = false;
    while (true) {
      const tap = await gate.waitFor(allowTimeouts ? timing.timeoutMs : 1e9);
      if (tap) return { tap, latencyMs: Math.round(tap.at - onset), reprompts, noResponse };
      reprompts++;
      if (reprompts === 1) {
        await playSound(unit); // neutral re-prompt: the same sound again (A-8: identical stimulus)
      } else {
        // Second timeout: no-response (logged, never an error). Show the way and wait as long as it takes (FI-5).
        noResponse = true;
        gate.close();
        setState("after-no-response");
        await demonstrate(unit);
        gate.open();
        await narrator.say("your_turn");
        await playSound(unit);
        allowTimeouts = false;
      }
    }
  }

  async function runItem(item) {
    const t0 = performance.now();
    const unit = item.unit;
    const options = buildOptions(unit, pool, phase, rng, ctx);
    renderCards(options);
    renderProgress(ui.progress, plannedTotal, planDone, planDone);
    await sleep(timing.beforeSoundMs);

    const rec = {
      unit, sound_id: soundOf(unit), phase, attempt: item.attempt, pass: item.pass,
      response_mode: "tap", options, target_position: options.indexOf(unit),
      distractor_relations: Object.fromEntries(options.filter((o) => o !== unit).map((o) => {
        const r = relation(unit, o, ctx); return [o, r.visual && r.sound ? "visual_sound" : r.sound ? "sound" : r.visual ? "visual" : "far"];
      })),
      outcome: null, first_tap: null, latency_ms: null, error_class: null, fast_wrong: false,
      hint_count: 0, scaffold: phase === "guided" ? "far_distractors" : "none", reprompts: 0, no_response_first: false,
      repair: null, requeued: false, capture_confidence: 1.0, eligible_for_mastery: false,
    };

    if (pendingModelSupport) {
      // PEDAGOGY M-13: after two consecutive errors, return to modeling for the next item. Recorded as a scaffold.
      pendingModelSupport = false;
      rec.scaffold = "model_support";
      await demonstrate(unit);
    }

    const r = await promptAndWait(unit);
    rec.reprompts = r.reprompts; rec.no_response_first = r.noResponse;
    rec.latency_ms = r.latencyMs; rec.first_tap = r.tap.letter;
    gate.close();

    if (r.noResponse) {
      rec.outcome = "no_response";
      rec.repair = { reproduced: r.tap.letter === unit, taps: 1, together: false };
      if (r.tap.letter === unit) await confirm(unit);
      else await demonstrate(unit, { hold: 600 });
      requeue(item, rec);
      planDone++;
      return finishItem(rec, t0);
    }

    if (r.tap.letter === unit) {
      rec.outcome = "correct";
      // M-3: first attempt, unhinted. Guided items count too: far distractors change the difficulty, not the help.
      rec.eligible_for_mastery = item.attempt === 1 && rec.scaffold !== "model_support";
      consecutiveErrors = 0;
      await confirm(unit);
      planDone++;
      return finishItem(rec, t0);
    }

    // ---- Incorrect first tap: verification + ONE elaboration, demonstration, reproduction, requeue (F-1, F-12) ----
    rec.outcome = "incorrect";
    setState("feedback");
    Object.assign(rec, classifyError(r.tap.letter, unit, ctx, r.latencyMs, timing.fastWrongMs));
    consecutiveErrors++;
    const tapped = r.tap.letter;
    card(tapped)?.classList.add("is-noted"); // neutral mark: dashed outline, no red, no buzzer (TN-1)

    // Verification (F-1): the child hears what the letter they chose says, so the mismatch is heard, not told.
    await narrator.say("yours");
    await sleep(timing.soundGapMs);
    await playSound(tapped);
    await sleep(timing.soundGapMs);
    if (rec.fast_wrong) {
      await sleep(timing.slowPaceExtraMs); // guessing (F-11): slow the pace, no lecture
    } else if (rec.error_class === "sound") {
      await narrator.say("close_sound");   // "Those two sounds are close."
    } else if (rec.error_class === "visual") {
      await narrator.say("close_shape");   // "Those two letters look alike."
    } else if (rec.error_class === "visual_sound") {
      await narrator.say("close_both");    // "They look alike and sound alike."
    }
    await demonstrate(unit); // "Listen to this letter." + the target sound, pointer on the card

    // The child reproduces the correct response (F-12). Not credited (E-SELECT: first response only).
    clearStates();
    setState("repair");
    const r2 = await promptAndWait(unit, { lead: "your_turn" });
    gate.close();
    rec.repair = { reproduced: r2.tap.letter === unit, taps: 1, together: false, latency_ms: r2.latencyMs, reprompts: r2.reprompts };
    if (r2.tap.letter === unit) {
      await confirm(unit);
    } else {
      // Second error on the same item: "Let's do it together." Only the right card stays live (M-13).
      rec.repair.together = true;
      rec.repair.taps = 2;
      await narrator.say("together");
      clearStates();
      setState("together");
      for (const [l, c] of cardsByLetter) if (l !== unit) c.classList.add("is-dim");
      card(unit)?.classList.add("is-highlight");
      const r3 = await promptAndWait(unit);
      gate.close();
      rec.repair.taps = 3;
      rec.repair.reproduced = r3.tap.letter === unit;
      await confirm(unit);
    }
    requeue(item, rec);
    planDone++;
    return finishItem(rec, t0);
  }

  /** A missed item returns later in the activity (F-12), once, with at least one other item in between. */
  function requeue(item, rec) {
    if (item.attempt !== 1) return;
    const again = { ...item, id: `${item.id}:again`, attempt: 2 };
    queue.splice(Math.min(2, queue.length), 0, again);
    rec.requeued = true;
  }

  function finishItem(rec, t0) {
    currentTarget = null;
    const elapsed = performance.now() - t0;
    activeMs += Math.min(elapsed, timing.perItemActiveCapMs);
    rec.elapsed_ms = Math.round(elapsed);
    rec.scaffold_state = { far_distractors: phase === "guided", model_support: rec.scaffold === "model_support" };
    rec.narration_mode = narrator.mode;
    rec.sound_played = !sounds.missing.has(rec.sound_id);
    telemetry.item(rec);
    if (consecutiveErrors >= 2) { pendingModelSupport = true; consecutiveErrors = 0; }
    persist();
    renderProgress(ui.progress, plannedTotal, Math.min(planDone, plannedTotal), Math.min(planDone, plannedTotal));
  }

  async function run() {
    telemetry.start({
      corpus_entry_id: "ENC-01",
      corpus_entry: "Encoding Knowledge › Tactile, Audio › Hear, Touch › Hear Letter Sound, Touch Letter",
      phase, units, pool, passes, option_count: phase === "guided" ? 3 : 4, seed, resumes,
      band: "K-1", latency_multiplier: 1.5, timeout_ms: timing.timeoutMs,
      narration_mode: narrator.mode, narration_missing: preload.missing, sounds_missing: soundLoad.missing,
      letter_sound_voice: "otto", narration_voice: "kokoro af_heart 0.9",
      hand: params.hand === "left" ? "left" : "right",
    });

    if (!saved) {
      await narrator.say("intro"); // "Listen to the sound. Tap its letter."
      await sleep(300);
    }

    while (queue.length) {
      if (activeMs >= timing.ceilingActiveMs) return complete("ceiling"); // AC-3: end gracefully (R-11)
      await runItem(queue[0]);
      queue.shift();
      persist();
      clearStates();
      await sleep(timing.betweenItemsMs);
    }
    complete("completed");
  }

  async function complete(status) {
    ui.cards.replaceChildren();
    ui.setCaption("");
    telemetry.setNarrationMode(narrator.mode);
    const record = telemetry.end(status, { active_ms: Math.round(activeMs), planned_items: plannedTotal, items_done: planDone });
    RunState.clear(ACTIVITY_ID, runKey);
    const doneKey = status === "completed" && narrator.has(`done.${units.length}`) ? `done.${units.length}` : "stop_now";
    showComplete(root, {
      letters: units,
      line: narrator.text(doneKey),
      doneLabel: "Done",
      onDone: () => { telemetry.clear(); exitToHost(params); },
    });
    await narrator.say(doneKey); // "That's all six." — factual, no praise (TN-2, TN-3)
    if (debug) drawer.log(record);
  }

  window.addEventListener("pagehide", () => {
    if (started && queue.length && telemetry.record && telemetry.record.status === "in_progress") {
      telemetry.record.status = "interrupted";
      telemetry._save();
    }
  });
}

main().catch((err) => {
  console.error(err);
  const root = document.getElementById("activity");
  root.innerHTML = `<div style="padding:32px;max-width:640px;margin:0 auto;font-size:20px"><p>This activity could not start.</p><pre style="white-space:pre-wrap;font-size:14px;color:#6d665e">${String(err.message || err)}</pre></div>`;
});
