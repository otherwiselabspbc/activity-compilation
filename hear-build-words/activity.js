// Hear Word, Build Word from Letter Tiles — Activity Corpus ENC-10 (Encoding › Tactile, Audio › Hear, Build).
// Word Units: decodable VC/CVC words with short vowels (Grapheme : Phoneme Groups 1–2), shared/data/words-cvc.json.
//
// The tutor's exercise this digitizes: dictation with letter tiles. The tutor says a word ("cat"); the child pulls
// tiles down to spell it, saying each sound; the tutor reads back what the child built, exactly as written, so the
// child can hear the mismatch; then the tutor points to the sound that went wrong, builds the word with the child
// watching, and has the child build it again. The word comes back later in the lesson (Vision FI-1, FI-4).
//
// Rules cited inline by ID: Vision (FI, AC, NA, TN, GM, VZ, PL, RP) and PEDAGOGY (L, P, F, M, R, A).
// The response is constructed, not selected, so it is scored position by position with the F-10 rule set and a
// partly right spelling is its own state (R-8), not a plain failure.

import { makeRng, randomSeed } from "../shared/js/rng.js";
import { Narrator, loadManifest } from "../shared/js/narration.js";
import { Telemetry } from "../shared/js/telemetry.js";
import { readParams, parseUnits, runKeyFor, RunState, exitToHost } from "../shared/js/host.js";
import { buildShell, renderProgress, showStart, showComplete, makeTone, debugDrawer, Icons, el } from "../shared/js/components.js";
import { letterTile, SoundPlayer } from "../shared/js/tiles.js";
import { buildQueue, buildTray, classifyBuild } from "./scoring.js";

export const ACTIVITY_ID = "enc-10-hear-build-words-cvc";
export const VERSION = "1.0.0";

export const TIMING = {
  // PEDAGOGY M-6 has no figure for spelling a whole word; the first tile is the response onset. 5 s x AC-11's 1.5.
  acceptableMs: 7500,
  // R-9: 2x acceptable with no visible countdown, then the word again; a second timeout is a no-response.
  timeoutMs: 15000,
  postPromptPauseMs: 600, // NA-12
  // A Done faster than this after the word, with a wrong spelling, is treated as a guess (F-11: slow down).
  fastWrongMs: 2500,
  soundGapMs: 140, // between sounds in a read-back, so each tile is heard on its own
  confirmHoldMs: 700,
  demoStepMs: 420,
  betweenItemsMs: 450,
  slowPaceExtraMs: 900,
  ceilingActiveMs: 180000, // AC-3: hard ceiling 3 min, then end gracefully with partial results
  perItemActiveCapMs: 45000, // R-10: idle beyond this inside one item is not learner time
};

const PHASES = new Set(["model", "guided", "independent"]);
const MAX_LINE = 6; // room for one or more extra tiles (insertions) without the line running off the screen

const DEFAULTS = {
  phase: "guided",
  pattern: "cvc-a",
  units: "",
  count: "5",
  passes: "1",
  seed: "",
  sfx: "1",
  hand: "right",
  narration: "", // testing override: audio | tts | text
  debug: "0",
  return: "",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const root = document.getElementById("activity");
  const params = readParams(DEFAULTS);
  const debug = params.debug === "1";
  const fast = params.fast === "1"; // test hook: every wait x0.1. Never used with children.
  const timing = fast
    ? Object.fromEntries(Object.entries(TIMING).map(([k, v]) => [k, k === "ceilingActiveMs" || k === "perItemActiveCapMs" ? v : Math.max(30, Math.round(v * 0.1))]))
    : TIMING;

  const [bank, soundManifest] = await Promise.all([
    fetch("../shared/data/words-cvc.json").then((r) => r.json()),
    fetch("../shared/sounds/manifest.json").then((r) => r.json()),
  ]);
  const allowed = new Set(Object.keys(bank.words));
  const allLetters = Object.keys(soundManifest.letter_default);

  const phase = PHASES.has(params.phase) ? params.phase : "guided";
  const pattern = bank.patterns[params.pattern] ? params.pattern : "cvc-a";
  const count = Math.max(3, Math.min(7, Number(params.count) || 5)); // AC-1: 3–7 units

  const runKey = runKeyFor({ ...params, phase, pattern });
  const saved = RunState.load(ACTIVITY_ID, runKey);
  const seed = saved?.seed ?? (params.seed ? Number(params.seed) >>> 0 : randomSeed());
  const rng = makeRng(saved ? (seed ^ ((saved.resumes + 1) * 0x9e3779b9)) >>> 0 : seed);

  // Units: an explicit word list, or `count` words drawn from the pattern with the run's seed (selector, content banks spec).
  const units = saved?.units ?? (params.units
    ? parseUnits(params.units, allowed, { min: 3, max: 7 })
    : makeRng(seed).shuffle(bank.patterns[pattern].words).slice(0, count));
  const passes = Math.max(1, Math.min(3, Number(params.passes) || 1));
  const patternOf = (w) => Object.keys(bank.patterns).find((p) => bank.patterns[p].words.includes(w));

  let sfxOn = params.sfx !== "0";
  const ui = buildShell(root, {
    hand: params.hand === "left" ? "left" : "right",
    lines: "1",
    sfxOn,
    onReplay: () => { if (started) { sounds.stop(); narrator.replay(); } }, // NA-2: the word again, unlimited, never counted
    onToggleSfx: () => { sfxOn = !sfxOn; ui.setSfx(sfxOn); },
  });
  const drawer = debug ? debugDrawer(root) : null;

  // ---- Narration (Kokoro lines + dictated words) and letter sounds (Otto's recordings) ----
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

  const keysForRun = ["intro", "intro_model", "watch", "your_turn", "listen_tiles", "check_first", "check_middle", "check_last",
    "check_order", "missing", "extra", "plausible.c", "plausible.k", "together", "stop_now", `done.${units.length}`];
  for (const w of units) keysForRun.push(`word.${w}`);

  const telemetry = new Telemetry({
    activityId: ACTIVITY_ID, version: VERSION, runKey,
    host: drawer ? { onMessage: (m) => drawer.log(`${m.type} ${JSON.stringify(m.payload).slice(0, 400)}`) } : null,
  });

  let queue = saved?.queue ?? buildQueue(units, passes, rng);
  const plannedTotal = saved?.plannedTotal ?? queue.length;
  let planDone = saved?.planDone ?? 0;
  let consecutiveErrors = saved?.consecutiveErrors ?? 0;
  let pendingModelSupport = saved?.pendingModelSupport ?? false;
  let activeMs = saved?.activeMs ?? 0;
  const resumes = saved ? (saved.resumes + 1) : 0;
  let started = false;
  const persist = () => RunState.save(ACTIVITY_ID, runKey, { seed, units, queue, plannedTotal, planDone, consecutiveErrors, pendingModelSupport, activeMs, resumes });

  renderProgress(ui.progress, plannedTotal, planDone, planDone);

  const start = showStart(root, {
    label: saved ? "Tap to continue" : "Tap to start",
    onStart: async () => {
      if (started) return;
      started = true;
      await narrator.unlock();
      start.hide();
      run();
    },
  });
  const [preload, soundLoad] = await Promise.all([
    narrator.preload(keysForRun, (d, t) => start.setHint(d < t ? `Getting ready… ${d}/${t}` : "")),
    sounds.preload(Object.values(soundManifest.letter_default)),
  ]);
  start.setHint("");
  if (preload.missing.length) console.warn(`[${ACTIVITY_ID}] narration missing; falling back (recorded as a deviation):`, preload.missing);
  if (soundLoad.missing.length) console.warn(`[${ACTIVITY_ID}] letter sounds missing (tiles will be silent):`, soundLoad.missing);
  start.ready();

  // ---- Build area ----
  const area = el("div", { class: "ol-build" });
  const line = el("div", { class: "ol-line", "aria-label": "Your word" });
  const doneBtn = el("button", { class: "ol-done", type: "button", "aria-label": "Done", hidden: "" }, [Icons.check()]);
  const tray = el("div", { class: "ol-tray", "aria-label": "Letter tiles" });
  area.append(el("div", { class: "ol-build__row" }, [line, doneBtn]), tray);

  let built = [];           // letters on the line, left to right
  let lineMode = "open";    // "boxes" (guided: one box per sound) | "open" (independent)
  let lineLen = MAX_LINE;
  let trayTiles = new Map(); // letter -> tray tile
  let editable = false;     // the child may add/remove tiles
  let guideTarget = null;   // "together"/model: the next tile is highlighted and only it can be tapped
  let firstTapAt = null;
  let tileTaps = 0, removals = 0;
  let onFirstTap = null, onDone = null;

  function renderLine() {
    const tiles = built.map((l, i) => {
      const t = letterTile(l, { label: `${l}, tap to take it off`, onTap: () => removeAt(i) });
      t.classList.add("is-placed");
      return t;
    });
    const slots = lineMode === "boxes" ? Array.from({ length: Math.max(0, lineLen - built.length) }, () => el("div", { class: "ol-slot", "aria-hidden": "true" })) : [];
    line.replaceChildren(...tiles, ...slots);
    area.dataset.state = editable ? (guideTarget ? "together" : "building") : "busy"; // read by tests and hosts, not shown
    doneBtn.hidden = !(editable && built.length > 0 && (lineMode !== "boxes" || built.length === lineLen) && !guideTarget);
  }

  function setTray(letters) {
    trayTiles = new Map();
    tray.replaceChildren(...letters.map((l) => {
      const t = letterTile(l, { onTap: () => addTile(l) });
      t.append(el("span", { class: "ol-pointer", "aria-hidden": "true" }, [Icons.pointer()]));
      trayTiles.set(l, t);
      return t;
    }));
  }

  function addTile(letter) {
    if (!editable || built.length >= lineLen) return;
    if (guideTarget) {
      if (letter !== guideTarget.word[built.length]) return; // together: only the highlighted tile moves
    }
    narrator.stop(); // barge-in (NA-5)
    tileTaps++;
    if (firstTapAt === null) { firstTapAt = performance.now(); onFirstTap?.(); }
    built.push(letter);
    renderLine();
    [...line.children][built.length - 1]?.classList.add("is-new");
    sounds.playLetter(letter); // each placed tile plays its sound (corpus ENC-10)
    if (guideTarget) guideNext();
  }

  function removeAt(i) {
    if (!editable || guideTarget) return;
    narrator.stop();
    removals++;
    built.splice(i, 1);
    renderLine();
  }

  function guideNext() {
    for (const t of trayTiles.values()) t.classList.remove("is-highlight");
    if (built.length < guideTarget.word.length) {
      const next = guideTarget.word[built.length];
      for (const [l, t] of trayTiles) t.classList.toggle("is-dim", l !== next);
      trayTiles.get(next)?.classList.add("is-highlight");
    } else {
      for (const t of trayTiles.values()) t.classList.remove("is-dim");
      guideTarget.resolve();
    }
  }

  /** The child builds with the next tile highlighted, one at a time (model phase, and "Let's do it together"). */
  function buildTogether(word) {
    built = []; renderLine();
    return new Promise((resolve) => {
      guideTarget = { word, resolve };
      editable = true;
      renderLine();
      guideNext();
    }).then(() => { guideTarget = null; editable = false; renderLine(); });
  }

  /** Read the line back exactly as written, sound by sound, the tile lighting as its sound plays (F-1 verification). */
  async function readBack(letters, { tiles = [...line.children] } = {}) {
    for (let i = 0; i < letters.length; i++) {
      tiles[i]?.classList.add("is-sounding");
      await sounds.playLetter(letters[i]);
      tiles[i]?.classList.remove("is-sounding");
      await sleep(timing.soundGapMs);
    }
  }

  /** The tutor builds the word while the child watches: the tile is pointed at, moves down, and says its sound. */
  async function demonstrate(word) {
    editable = false;
    built = []; renderLine();
    await narrator.say("watch");
    for (const l of word) {
      const t = trayTiles.get(l);
      t?.classList.add("is-highlight");
      await sleep(timing.demoStepMs);
      t?.classList.remove("is-highlight");
      built.push(l); renderLine();
      [...line.children][built.length - 1]?.classList.add("is-new", "is-sounding");
      await sounds.playLetter(l);
      [...line.children][built.length - 1]?.classList.remove("is-sounding");
      await sleep(timing.soundGapMs);
    }
    await narrator.say(`word.${word}`);
    await sleep(timing.demoStepMs);
  }

  async function confirm(word) {
    editable = false; renderLine();
    for (const t of line.children) t.classList.add("is-confirm");
    if (sfxOn) playTone();
    await readBack([...word]);
    await narrator.say(`word.${word}`); // the blend: sounds, then the word (MM-5 pairing in time)
    await sleep(timing.confirmHoldMs);
  }

  /** One build attempt: open the tray, say the word, wait for the first tile (R-9 timeouts), then for Done. */
  async function buildAttempt(word, { allowTimeouts = true } = {}) {
    built = []; firstTapAt = null; tileTaps = 0; removals = 0;
    editable = true; renderLine();
    const onset = performance.now();
    const firstTap = new Promise((r) => { onFirstTap = r; });
    const done = new Promise((r) => { onDone = r; });
    await narrator.say(`word.${word}`, { prompt: true });
    let reprompts = 0, noResponse = false;
    if (firstTapAt === null) {
      while (true) {
        const got = await Promise.race([firstTap.then(() => true), sleep(allowTimeouts ? timing.timeoutMs : 1e9).then(() => false)]);
        if (got) break;
        reprompts++;
        if (reprompts === 1) { await narrator.say(`word.${word}`, { prompt: true }); continue; } // identical wording (A-8)
        noResponse = true; // second timeout: a no-response, never an error (R-9); show the way and wait (FI-5)
        break;
      }
    }
    if (noResponse) { editable = false; onFirstTap = null; return { noResponse, reprompts, latencyMs: null }; }
    const firstLatency = Math.round(firstTapAt - onset);
    await done;
    editable = false; onFirstTap = null; renderLine();
    return { noResponse, reprompts, latencyMs: firstLatency, doneMs: Math.round(performance.now() - onset), built: built.join(""), tileTaps, removals };
  }
  doneBtn.addEventListener("click", () => { if (editable && built.length) onDone?.(); });

  function setupItem(word) {
    lineMode = phase === "independent" ? "open" : "boxes";
    lineLen = lineMode === "boxes" ? word.length : MAX_LINE;
    line.dataset.mode = lineMode;
    built = []; editable = false; guideTarget = null;
    setTray(buildTray(word, phase, rng, allLetters));
    ui.cards.replaceChildren(area);
    renderLine();
  }

  async function runItem(item) {
    const t0 = performance.now();
    const word = item.unit;
    setupItem(word);
    renderProgress(ui.progress, plannedTotal, planDone, planDone);
    const rec = {
      unit: word, unit_id: bank.words[word].id, sounds: bank.words[word].sounds, pattern: patternOf(word), phase, attempt: item.attempt, pass: item.pass,
      response_mode: "tiles", tray: [...trayTiles.keys()], line_mode: lineMode,
      outcome: null, built: null, latency_ms: null, done_ms: null, tile_taps: 0, removals: 0,
      positions_correct: null, positions_total: word.length, error_class: null, error_position: null, phonetically_plausible: false,
      fast_wrong: false, hint_count: 0, scaffold: lineMode === "boxes" ? "sound_boxes" : "none", reprompts: 0,
      repair: null, requeued: false, capture_confidence: 1.0, eligible_for_mastery: false,
    };

    if (phase === "model") {
      // Model: the tutor builds it, then the child builds it with each next tile pointed out. Not scored (presentation).
      rec.scaffold = "model";
      await demonstrate(word);
      await narrator.say("your_turn");
      await narrator.say(`word.${word}`, { prompt: true });
      await buildTogether(word);
      rec.outcome = "presentation"; rec.built = word;
      await confirm(word);
      planDone++;
      return finishItem(rec, t0);
    }

    if (pendingModelSupport) { // M-13: after two errors in a row, model the next item first
      pendingModelSupport = false;
      rec.scaffold = "model_support";
      await demonstrate(word);
      await narrator.say("your_turn");
      built = []; renderLine();
    }

    const r = await buildAttempt(word);
    Object.assign(rec, { reprompts: r.reprompts, latency_ms: r.latencyMs, done_ms: r.doneMs ?? null, tile_taps: r.tileTaps ?? 0, removals: r.removals ?? 0 });

    if (r.noResponse) {
      rec.outcome = "no_response";
      await demonstrate(word);
      await narrator.say("your_turn");
      await narrator.say(`word.${word}`, { prompt: true });
      await buildTogether(word);
      rec.repair = { reproduced: true, together: true };
      await confirm(word);
      requeue(item, rec);
      planDone++;
      return finishItem(rec, t0);
    }

    rec.built = r.built;
    const c = classifyBuild(r.built, word);
    rec.positions_correct = c.positions_correct;
    if (c.correct) {
      rec.outcome = "correct";
      rec.eligible_for_mastery = item.attempt === 1 && rec.scaffold === "none"; // M-3; guided sound boxes are a scaffold
      consecutiveErrors = 0;
      await confirm(word);
      planDone++;
      return finishItem(rec, t0);
    }

    // ---- Not yet right: read back as written, ONE elaboration routed by rule, demonstrate, reproduce, requeue ----
    rec.outcome = c.partial ? "partial" : "incorrect"; // R-8: partly right is its own state
    Object.assign(rec, { error_class: c.error_class, error_position: c.position, phonetically_plausible: !!c.phonetically_plausible, confusable: c.confusable ?? null });
    // F-11: a very fast wrong spelling looks like a guess: slow the pace. The elaboration is still given, because a
    // built word is a production, not a pick among options, and the read-back alone may not show which sound went wrong.
    rec.fast_wrong = r.doneMs < timing.fastWrongMs;
    if (c.error_class === "substitution_multiple" || c.error_class.endsWith("_substitution")) rec.taxonomy_review = true; // F-10: logged for review
    consecutiveErrors++;

    const tiles = [...line.children];
    tiles.forEach((t, i) => { if (word[i] !== r.built[i]) t.classList.add("is-noted"); }); // neutral dashed mark, no red (TN-1)
    await narrator.say("listen_tiles");
    await readBack([...r.built], { tiles });
    if (rec.fast_wrong) await sleep(timing.slowPaceExtraMs);
    if (c.line) {
      await narrator.say(c.line);
      if (c.target_sound_letter) { // "Listen for the middle sound." then the word, then that sound on its own
        await narrator.say(`word.${word}`);
        await sleep(250);
        await sounds.playLetter(c.target_sound_letter);
      }
    }
    await demonstrate(word);

    // Reproduction (F-12): the child builds it again. Not credited.
    await narrator.say("your_turn");
    const r2 = await buildAttempt(word, { allowTimeouts: true });
    rec.repair = { reproduced: false, together: false, built: r2.built ?? null, latency_ms: r2.latencyMs };
    if (!r2.noResponse && r2.built === word) {
      rec.repair.reproduced = true;
      await confirm(word);
    } else {
      rec.repair.together = true; // second miss: "Let's do it together." (M-13, TN language bank)
      await narrator.say("together");
      await buildTogether(word);
      rec.repair.reproduced = true;
      await confirm(word);
    }
    requeue(item, rec);
    planDone++;
    return finishItem(rec, t0);
  }

  function requeue(item, rec) { // F-12: a missed word returns later in the activity, once
    if (item.attempt !== 1) return;
    queue.splice(Math.min(2, queue.length), 0, { ...item, id: `${item.id}:again`, attempt: 2 });
    rec.requeued = true;
  }

  function finishItem(rec, t0) {
    const elapsed = performance.now() - t0;
    activeMs += Math.min(elapsed, timing.perItemActiveCapMs);
    rec.elapsed_ms = Math.round(elapsed);
    rec.scaffold_state = { sound_boxes: lineMode === "boxes", model_support: rec.scaffold === "model_support", model: rec.scaffold === "model" };
    rec.narration_mode = narrator.mode;
    telemetry.item(rec);
    if (consecutiveErrors >= 2) { pendingModelSupport = true; consecutiveErrors = 0; }
    persist();
    renderProgress(ui.progress, plannedTotal, Math.min(planDone, plannedTotal), Math.min(planDone, plannedTotal));
  }

  async function run() {
    telemetry.start({
      corpus_entry_id: "ENC-10",
      corpus_entry: "Encoding Knowledge › Tactile, Audio › Hear, Build › Hear Word, Build Word from Letter Tiles",
      phase, pattern: params.units ? null : pattern, units, passes, seed, resumes, word_bank: `words-cvc ${bank.version}`,
      band: "K-1", latency_multiplier: 1.5, timeout_ms: timing.timeoutMs,
      narration_mode: narrator.mode, narration_missing: preload.missing, sounds_missing: soundLoad.missing,
      word_voice: "kokoro af_heart (to be replaced by Otto's recordings)", letter_sound_voice: "otto",
      hand: params.hand === "left" ? "left" : "right",
    });
    persist();
    if (!saved) { await narrator.say(phase === "model" ? "intro_model" : "intro"); await sleep(300); }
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
    ui.cards.replaceChildren();
    ui.setCaption("");
    telemetry.setNarrationMode(narrator.mode);
    const record = telemetry.end(status, { active_ms: Math.round(activeMs), planned_items: plannedTotal, items_done: planDone });
    RunState.clear(ACTIVITY_ID, runKey);
    const doneKey = status === "completed" && narrator.has(`done.${units.length}`) ? `done.${units.length}` : "stop_now";
    showComplete(root, { letters: units, line: narrator.text(doneKey), doneLabel: "Done", onDone: () => { telemetry.clear(); exitToHost(params); } });
    await narrator.say(doneKey); // factual, no praise (TN-2, TN-3)
    if (debug) drawer.log(record);
  }

  window.addEventListener("pagehide", () => {
    if (started && queue.length && telemetry.record?.status === "in_progress") { telemetry.record.status = "interrupted"; telemetry._save(); }
  });
}

main().catch((err) => {
  console.error(err);
  const root = document.getElementById("activity");
  root.innerHTML = `<div style="padding:32px;max-width:640px;margin:0 auto;font-size:20px"><p>This activity could not start.</p><pre style="white-space:pre-wrap;font-size:14px;color:#6d665e">${String(err.message || err)}</pre></div>`;
});
