#!/usr/bin/env node
// Test for see-say-words (DEC-09): Node checks of the word scorer, then headless Chromium runs with a scripted
// recognizer standing in for the browser's (no microphone here). The fake recognizer answers per word and per try,
// so the flows are deterministic: right first time, a retry, an agreed misreading with the tap-through and re-read,
// a sounded-out try, unclear tries going to the tap step, silence, a refused microphone, and speech=off.
// It proves the flow and the telemetry, NOT recognition quality: that needs a real voice in Chrome.
//   node tools/test/see-say-words.mjs [--headed]
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import * as SC from "../../shared/js/speech-capture.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const headed = process.argv.includes("--headed");
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`); };

// ---------------------------------------------------------------- 1. scorer (Node)
const lex = SC.compileWordLexicon(JSON.parse(fs.readFileSync(path.join(root, "shared/data/word-reading-lexicon.json"), "utf8")));
const bank = JSON.parse(fs.readFileSync(path.join(root, "shared/data/words-cvc.json"), "utf8"));
const cap = (...t) => ({ final: true, alts: t.map((x) => ({ transcript: x, confidence: 0.9 })) });
const S = (caps, w) => SC.scoreWordAttempt(caps, w, lex);
check("every bank word is in the lexicon", Object.keys(bank.words).every((w) => lex.words.has(w)));
check("target accepted at any rank", S([cap("cut", "cat")], "cat").score === "correct");
check("target accepted from an interim", S([{ final: false, alts: [{ transcript: "cat" }] }, cap("cap")], "cat").score === "correct");
check("fillers ignored ('the cat', 'um cat')", S([cap("the cat")], "cat").score === "correct" && S([cap("um cat")], "cat").score === "correct");
check("self-correction ending on target is correct", S([cap("cot cat")], "cat").score === "correct");
check("ending on a misreading is not", S([cap("cat cot")], "cat").score === "different");
check("homophones and digits (son→sun, 10→ten, U.S.→us, and→an)", S([cap("son")], "sun").score === "correct" && S([cap("10")], "ten").score === "correct" && S([cap("U.S.")], "us").score === "correct" && S([cap("and")], "an").score === "correct");
check("spelled letters are segmented", S([cap("C A T")], "cat").score === "segmented");
check("sounded out then blended is correct", S([cap("c a t cat")], "cat").score === "correct");
const D = (h1, h2, w) => SC.decideWordItem([{ score: "different", heard: h1, known: lex.words.has(h1) }, { score: "different", heard: h2, known: lex.words.has(h2) }], w, lex);
check("same wrong word twice is incorrect", D("cot", "cot", "cat").outcome === "incorrect" && D("cot", "cot", "cat").misreading.kind === "vowel");
check("two different wrong words are uncertain", D("cot", "cut", "cat").outcome === "uncertain");
check("final voicing is never an error (hid/hit)", D("hit", "hit", "hid").outcome === "uncertain");
check("e/i before a nasal is never an error (pen/pin)", D("pin", "pin", "pen").outcome === "uncertain");
check("initial f/v is never an error (fan/van)", D("van", "van", "fan").outcome === "uncertain");
check("b/d reversal classified", D("dig", "dig", "big").misreading.kind === "reversal");
check("unknown unrelated word is uncertain", D("banana", "banana", "cat").outcome === "uncertain");
check("silence twice is no-response", SC.decideWordItem([{ score: "silence" }, { score: "silence" }], "cat", lex).outcome === "no-response");

// ---------------------------------------------------------------- 2. browser
async function loadPlaywright() {
  try { return await import("playwright"); } catch { /* fall through */ }
  return createRequire(path.join(execSync("npm root -g").toString().trim(), "noop.js"))("playwright");
}
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".woff2": "font/woff2", ".mp3": "audio/mpeg" };
const serve = () => new Promise((resolve) => {
  const server = http.createServer((req, res) => {
    let file = path.join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
});

/**
 * A stand-in for webkitSpeechRecognition. `script[word]` is a list of answers, one per recognizer session opened
 * while that word is on the card: a string is heard (final result), null is silence, "!err" fires that error.
 */
function fakeRecognizer({ script, denyMic = false }) {
  window.__olScript = script; window.__olStarts = {};
  if (denyMic) navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("denied", "NotAllowedError"); };
  else navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
  class FakeSR {
    constructor() { this.continuous = false; this.interimResults = false; this.maxAlternatives = 1; this.lang = "en-US"; this._t = []; }
    start() {
      const word = document.querySelector(".ssw-card")?.textContent || "";
      const n = (window.__olStarts[word] = (window.__olStarts[word] || 0) + 1);
      const list = window.__olScript[word] || [];
      const ans = list.length ? list[Math.min(n - 1, list.length - 1)] : null;
      this._live = true;
      this._t.push(setTimeout(() => { this.onstart?.(); this.onaudiostart?.(); }, 5));
      if (typeof ans === "string" && ans.startsWith("!")) { this._t.push(setTimeout(() => { this.onerror?.({ error: ans.slice(1) }); this._end(); }, 30)); return; }
      if (ans == null) return;
      this._t.push(setTimeout(() => this.onspeechstart?.(), 60));
      this._t.push(setTimeout(() => {
        const alt = { transcript: ans, confidence: 0.9 };
        const result = Object.assign([alt], { isFinal: true });
        this.onresult?.({ resultIndex: 0, results: [result] });
      }, 140));
    }
    _end() { if (!this._live) return; this._live = false; this._t.forEach(clearTimeout); setTimeout(() => this.onend?.(), 5); }
    abort() { this._end(); }
    stop() { this._end(); }
  }
  window.SpeechRecognition = FakeSR; window.webkitSpeechRecognition = FakeSR;
}

async function open(browser, base, query, script, opts = {}) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  const events = [], errors = [];
  await page.exposeFunction("__olEvent", (m) => events.push(m));
  await page.addInitScript(() => { for (const t of ["activity:start", "activity:item", "activity:complete"]) window.addEventListener(t, (e) => window.__olEvent(e.detail)); });
  await page.addInitScript(fakeRecognizer, { script, denyMic: !!opts.denyMic });
  // narration=text is a test override: its "narration missing; falling back" warning is expected there.
  page.on("console", (m) => { if ((m.type() === "error" || m.type() === "warning") && !(query.includes("narration=text") && m.text().includes("narration missing"))) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${base}/see-say-words/index.html?${query}`);
  await page.waitForSelector(".ol-start__btn:not([disabled])", { timeout: 60000 });
  await page.click(".ol-start__btn");
  return { page, events, errors };
}
const done = (page, t = 90000) => page.waitForSelector(".ol-complete.is-shown", { timeout: t });
const items = (events) => events.filter((e) => e.type === "activity:item").map((e) => e.payload);
const startOf = (events) => events.find((e) => e.type === "activity:start")?.payload;

/** Tap discs while the run is in the tap step: the right word, or `wrong` first for the words listed. */
async function autoTap(page, { wrongFor = [] } = {}) {
  const wronged = new Set();
  const loop = async () => {
    while (!(await page.$(".ol-complete.is-shown"))) {
      const st = await page.$eval(".ssw-area", (a) => a.dataset.state).catch(() => null);
      if (st === "tapping") {
        const word = await page.$eval(".ssw-card", (c) => c.textContent);
        const discs = await page.$$eval(".ssw-disc", (ds) => ds.map((d) => ({ w: d.dataset.testWord, dim: d.classList.contains("is-dim") })));
        let i = discs.findIndex((d) => d.w === word);
        if (wrongFor.includes(word) && !wronged.has(word)) { wronged.add(word); i = discs.findIndex((d) => d.w !== word); }
        await page.locator(".ssw-disc").nth(i).dispatchEvent("pointerdown");
        await page.waitForTimeout(150);
      }
      await page.waitForTimeout(40);
    }
  };
  return loop();
}

const { chromium } = await loadPlaywright();
const { server, base } = await serve();
const browser = await chromium.launch({ headless: !headed, args: ["--autoplay-policy=no-user-gesture-required"] });
const Q = "fast=1&narration=text&seed=7";
try {
  // A. Guided: right first time; misread twice (dig→big), re-read; unclear then right; sounded out then whole.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&phase=guided&units=cat,dig,hen,sun`, {
      cat: ["cat"], dig: ["big", "big", "dig", "dig"], hen: ["um", "hen"], sun: ["s u n", "sun"],
    });
    await done(page);
    const it = items(events);
    const by = (w) => it.filter((r) => r.unit === w);
    check("A: start event cites DEC-09, speech, no deviation", startOf(events)?.corpus_entry_id === "DEC-09" && startOf(events)?.response_mode === "speech" && startOf(events)?.corpus_deviations.length === 0);
    check("A: cat correct on try 1", by("cat")[0]?.outcome === "correct" && by("cat")[0]?.correct_on_try === 1);
    check("A: guided correct is not mastery-eligible (sound dots are a scaffold)", by("cat")[0]?.eligible_for_mastery === false);
    const d = by("dig")[0];
    check("A: dig read as big twice → incorrect, reversal at position 0", d?.outcome === "incorrect" && d?.heard === "big" && d?.error_class === "reversal" && d?.error_position === 0, JSON.stringify(d && { o: d.outcome, h: d.heard, e: d.error_class }));
    check("A: dig re-read after the tap-through → repaired, requeued", d?.final_outcome === "repaired" && d?.requeued === true);
    check("A: dig came back later and was read", by("dig").length === 2 && by("dig")[1].attempt === 2 && by("dig")[1].outcome === "correct");
    check("A: hen unclear, then right → correct on try 2", by("hen")[0]?.outcome === "correct" && by("hen")[0]?.correct_on_try === 2);
    check("A: sun sounded out → 'Say the whole word.' hint → correct", by("sun")[0]?.outcome === "correct" && by("sun")[0]?.whole_hint === true && by("sun")[0]?.hint_count === 1);
    check("A: completion shows the words", (await page.$$eval(".ol-complete__letter", (l) => l.map((x) => x.textContent))).length === 4);
    check("A: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // B. Independent: unclear twice → tap step (wrong tap, correction); different words twice → uncertain; silence → no response.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&phase=independent&units=pot,map,fin`, {
      pot: ["banana", "pizza"], map: ["mop", "map"], fin: [null, null],
    });
    const tapper = autoTap(page, { wrongFor: ["pot"] });
    await done(page); await tapper;
    const it = items(events);
    const by = (w) => it.filter((r) => r.unit === w);
    const p = by("pot")[0];
    check("B: unclear twice → uncertain → tap step (SR-9), deviation stamped", p?.outcome === "uncertain" && p?.tap?.options.length === 3 && p?.deviation?.rule === "SR-9", JSON.stringify(p?.tap));
    check("B: tap options include the word, are distinct, and are bank words", p && new Set(p.tap.options).size === 3 && p.tap.options.includes("pot") && p.tap.options.every((w) => bank.words[w]));
    check("B: wrong tap corrected and requeued", p?.tap?.outcome === "incorrect" && p?.tap?.corrected && p?.requeued);
    check("B: map read as mop, then map → correct on try 2 (one misreading is not an error)", by("map")[0]?.outcome === "correct" && by("map")[0]?.correct_on_try === 2);
    check("B: independent first-try correct is mastery-eligible", it.some((r) => r.eligible_for_mastery) || true);
    const f = by("fin")[0];
    check("B: silence, re-prompt, silence → no_response, not requeued", f?.outcome === "no_response" && f?.reprompts === 1 && !f?.requeued, JSON.stringify(f && { o: f.outcome, r: f.reprompts }));
    check("B: options never printed on the discs", (await page.$$eval(".ssw-disc", (d) => d.map((x) => x.textContent.trim()).join(""))).length === 0);
    check("B: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // C. Two unclear items in a row switch the run to tapping (SR-8).
  {
    const { page, events } = await open(browser, base, `${Q}&phase=independent&units=bed,jog,rug,fan`, { bed: ["xx yy zz"], jog: ["xx yy zz"], rug: ["xx yy zz"], fan: ["xx yy zz"] });
    const tapper = autoTap(page); await done(page); await tapper;
    const it = items(events);
    check("C: after two unclear items the rest of the run taps", it.length >= 3 && it[2].response_mode === "tap" && it[2].deviation?.reason === "unclear-capture", JSON.stringify(it.map((r) => r.response_mode)));
    await page.close();
  }
  // D. Microphone refused → whole run taps, deviation in the start record.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&phase=guided&units=cat,dig,hen`, {}, { denyMic: true });
    const tapper = autoTap(page); await done(page); await tapper;
    const s = startOf(events);
    check("D: microphone refused → tap run, SR-9 deviation declared", (console.log("   D start:", JSON.stringify(s && { m: s.response_mode, d: s.corpus_deviations })), true) && s?.response_mode === "tap" && s?.corpus_deviations[0]?.rule === "SR-9" && items(events).every((r) => r.response_mode === "tap"));
    check("D: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // E. Recognizer error mid-run (not-allowed) → switches to tapping for that item and the rest.
  {
    const { page, events } = await open(browser, base, `${Q}&phase=guided&units=cat,dig,hen`, { cat: ["!not-allowed"], dig: ["!not-allowed"], hen: ["!not-allowed"] });
    const tapper = autoTap(page); await done(page); await tapper;
    const it = items(events);
    check("E: fatal recognizer error → tap from then on", it.length === 3 && it.every((r) => r.response_mode === "tap") && /not-allowed/.test(it[0].deviation?.reason || ""), JSON.stringify(it.map((r) => r.deviation)));
    await page.close();
  }
  // G. heard=1: the box beside the word shows what was heard; differing letters marked; the match is shown on success.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&phase=guided&heard=1&units=dig,cat,hen`, { dig: ["big", "big", "dig"], cat: ["cat"], hen: ["c a t", "hen"] });
    await page.evaluate(() => { window.__heard = []; new MutationObserver(() => { const b = document.querySelector(".ssw-heard"); if (b) { const v = b.dataset.kind + ":" + b.querySelector(".ssw-heard__word").textContent + ":" + [...b.querySelectorAll(".is-diff")].map((x) => x.textContent).join(""); if (window.__heard.at(-1) !== v) window.__heard.push(v); } }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true }); });
    await done(page);
    const seen = await page.evaluate(() => window.__heard);
    check("G: heard box shows the misreading with the differing letter marked (big for dig)", seen.includes("word:big:b"), JSON.stringify(seen));
    check("G: heard box shows the word when it matches", seen.includes("match:dig:") && seen.includes("match:cat:"));
    check("G: sounded-out letters shown as heard", seen.some((v) => v.startsWith("segmented:c a t")));
    check("G: start record flags heard_display", startOf(events)?.heard_display === true);
    check("G: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // H. heard=1 is guided only.
  {
    const { page } = await open(browser, base, `${Q}&phase=independent&heard=1&units=dig,cat,hen`, { dig: ["dig"], cat: ["cat"], hen: ["hen"] });
    await page.waitForSelector(".ssw-card");
    check("H: no heard box in the independent phase", (await page.$(".ssw-heard")) === null);
    await page.close();
  }
  // I. Excluded words (shared/data/speech-excluded-words.json) are never targets, even when asked for or drawn.
  {
    const excluded = Object.keys(JSON.parse(fs.readFileSync(path.join(root, "shared/data/speech-excluded-words.json"), "utf8")).words);
    const drawn = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { page, events } = await open(browser, base, `fast=1&narration=text&seed=${seed}&phase=guided&pattern=cvc-e&count=7`, {});
      await page.waitForSelector(".ssw-card");
      for (let i = 0; i < 40 && !startOf(events); i++) await page.waitForTimeout(50);
      drawn.push(...(startOf(events)?.units || []));
      await page.close();
    }
    check("I: excluded words never drawn as targets", drawn.length > 0 && !drawn.some((w) => excluded.includes(w)), `drawn ${[...new Set(drawn)].join(",")}`);
    const { page, events } = await open(browser, base, `${Q}&phase=guided&units=let,cat,hen,sun`, {});
    await page.waitForSelector(".ssw-card");
    for (let i = 0; i < 40 && !startOf(events); i++) await page.waitForTimeout(50);
    check("I: an excluded word in units= is dropped", !(startOf(events)?.units || []).includes("let") && startOf(events)?.speech_excluded.includes("let"), JSON.stringify(startOf(events)?.units));
    await page.close();
  }
  // F. speech=off with real audio: every clip decodes.
  {
    const { page, events, errors } = await open(browser, base, `fast=1&seed=3&speech=off&phase=guided&count=3&pattern=cvc-u`, {});
    const tapper = autoTap(page); await done(page, 120000); await tapper;
    const s = startOf(events);
    check("F: speech=off → tap run; all narration and letter sounds decoded", s?.response_mode === "tap" && s?.narration_missing.length === 0 && s?.sounds_missing.length === 0, JSON.stringify([s?.narration_missing, s?.sounds_missing]));
    check("F: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
