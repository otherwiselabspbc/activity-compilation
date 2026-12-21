#!/usr/bin/env node
// Test for hear-sounds-say-word (PHO-17): headless Chromium with a scripted recognizer (no microphone here).
// Proves the flow and telemetry, NOT recognition quality. The word scorer itself is tested in see-say-words.mjs.
//   node tools/test/hear-sounds-say-word.mjs [--headed]
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const headed = process.argv.includes("--headed");
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`); };
const cvc = JSON.parse(fs.readFileSync(path.join(root, "shared/data/words-cvc.json"), "utf8"));
const blends = JSON.parse(fs.readFileSync(path.join(root, "shared/data/words-blends.json"), "utf8"));
const bank = { words: { ...cvc.words, ...blends.words } };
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
      const word = document.querySelector(".hsw-beads")?.dataset.testWord || "";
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
  await page.goto(`${base}/hear-sounds-say-word/index.html?${query}`);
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
      const st = await page.$eval(".hsw-area", (a) => a.dataset.state).catch(() => null);
      if (st === "tapping") {
        const word = await page.$eval(".hsw-beads", (c) => c.dataset.testWord);
        const discs = await page.$$eval(".hsw-disc", (ds) => ds.map((d) => ({ w: d.dataset.testWord, dim: d.classList.contains("is-dim") })));
        let i = discs.findIndex((d) => d.w === word);
        if (wrongFor.includes(word) && !wronged.has(word)) { wronged.add(word); i = discs.findIndex((d) => d.w !== word); }
        await page.locator(".hsw-disc").nth(i).dispatchEvent("pointerdown");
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
  // A. Guided: right first time; wrong vowel twice (man→men… use mop→map) → vowel alone → repaired; unclear then right; segmented → smooth.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&phase=guided&units=man,mop,sun,fin`, {
      man: ["man"], mop: ["map", "map", "mop"], sun: ["um", "sun"], fin: ["f i n", "fin"],
    });
    await done(page);
    const it = items(events); const by = (w) => it.filter((r) => r.unit === w);
    const s = startOf(events);
    check("A: start cites PHO-17, speech, continuous onsets, 0.5 s gap", s?.corpus_entry_id === "PHO-17" && s?.response_mode === "speech" && s?.onset === "continuous" && s?.sound_gap_ms === 50);
    check("A: man correct on try 1 with its three sounds", by("man")[0]?.outcome === "correct" && by("man")[0]?.correct_on_try === 1 && by("man")[0]?.phonemes === 3);
    const m = by("mop")[0];
    check("A: mop heard as map twice → incorrect vowel → vowel alone → repaired, requeued", m?.outcome === "incorrect" && m?.error_class === "vowel" && m?.repair_kind === "vowel_alone" && m?.final_outcome === "repaired" && m?.requeued, JSON.stringify(m && { o: m.outcome, e: m.error_class, k: m.repair_kind, f: m.final_outcome }));
    check("A: mop came back later", by("mop").length === 2 && by("mop")[1].attempt === 2);
    check("A: sun unclear then right → correct on try 2", by("sun")[0]?.correct_on_try === 2);
    check("A: fin said in parts → 'Smooth the sounds together.' → correct", by("fin")[0]?.outcome === "correct" && by("fin")[0]?.smooth_hint === true);
    check("A: completion shows the words written out", JSON.stringify(await page.$$eval(".ol-complete__letter", (l) => l.map((x) => x.textContent).sort())) === JSON.stringify(["fin", "man", "mop", "sun"]));
    check("A: no letters on screen", (await page.$$eval(".hsw-area", (a) => a.map((x) => x.textContent.trim()).join(""))) === "");
    check("A: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // B. Independent: a non-vowel agreed error → demonstration; unclear twice → tap step; silence → shown, not requeued.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&phase=independent&units=sat,net,rug`, {
      sat: ["mat", "mat", "sat"], net: ["banana", "pizza"], rug: [null, null, null],
    });
    const tapper = autoTap(page, { wrongFor: ["net"] });
    await done(page); await tapper;
    const it = items(events); const by = (w) => it.filter((r) => r.unit === w);
    const s0 = by("sat")[0];
    check("B: sat heard as mat twice → initial error → demonstration → repaired", s0?.error_class === "initial" && s0?.repair_kind === "demonstration" && s0?.final_outcome === "repaired", JSON.stringify(s0 && { e: s0.error_class, k: s0.repair_kind, f: s0.final_outcome }));
    check("B: independent first-try correct (sat again) is mastery-eligible only on first presentation", by("sat")[1]?.eligible_for_mastery === false);
    const n = by("net")[0];
    check("B: unclear twice → tap step with three spoken options incl. the word", n?.outcome === "uncertain" && n?.tap?.options.length === 3 && n.tap.options.includes("net") && n.tap.options.every((w) => bank.words[w]));
    check("B: wrong tap corrected, requeued", n?.tap?.outcome === "incorrect" && n?.tap?.corrected && n?.requeued);
    const r = by("rug")[0];
    check("B: silence twice → no_response, shown, not requeued", r?.outcome === "no_response" && r?.final_outcome === "shown" && !r?.requeued, JSON.stringify(r && { o: r.outcome, f: r.final_outcome }));
    check("B: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // C. Model: presentation, echo logged, nothing scored.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&phase=model&units=man,sun,fan`, { man: ["man"], sun: ["sun"], fan: [null] });
    await done(page);
    const it = items(events);
    check("C: model items are presentations with the echo logged", it.length === 3 && it.every((r) => r.outcome === "presentation") && it[0].echo === "correct", JSON.stringify(it.map((r) => [r.outcome, r.echo])));
    check("C: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // D. Default draw: continuous onsets only, never an excluded word; onset=any widens it.
  {
    const excluded = Object.keys(JSON.parse(fs.readFileSync(path.join(root, "shared/data/speech-excluded-words.json"), "utf8")).words);
    const CONT = new Set([..."aeioufl mnrsvzwy".replace(" ", "")]);
    let drawn = [], drawnAny = [];
    for (const [seed, onset] of [[1, ""], [2, ""], [3, ""], [4, "any"], [5, "any"], [6, "any"]]) {
      const { page, events } = await open(browser, base, `fast=1&narration=text&seed=${seed}&phase=guided&count=7${onset ? "&onset=any" : ""}`, {});
      for (let i = 0; i < 60 && !startOf(events); i++) await page.waitForTimeout(50);
      (onset ? drawnAny : drawn).push(...(startOf(events)?.units || []));
      await page.close();
    }
    check("D: default draw starts every word with a continuous sound", drawn.length > 0 && drawn.every((w) => CONT.has(w[0])), drawn.join(","));
    check("D: onset=any also draws stop-initial words", drawnAny.some((w) => !CONT.has(w[0])), drawnAny.join(","));
    check("D: excluded words never drawn", ![...drawn, ...drawnAny].some((w) => excluded.includes(w)));
  }
  // F. Longer words: a CCVC blend with four sounds; a CVCC misheard on its last sound → demonstration.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&phase=guided&units=frog,lamp,stamp`, { frog: ["frog"], lamp: ["lap", "lap", "lamp"], stamp: ["stamp"] });
    await done(page);
    const it = items(events); const by = (w) => it.filter((r) => r.unit === w);
    check("F: frog has 4 sounds, 4 beads, correct", by("frog")[0]?.phonemes === 4 && by("frog")[0]?.outcome === "correct");
    check("F: lamp heard as lap twice → omission → demonstration → repaired", by("lamp")[0]?.error_class === "omission" && by("lamp")[0]?.repair_kind === "demonstration" && by("lamp")[0]?.final_outcome === "repaired", JSON.stringify(by("lamp")[0] && [by("lamp")[0].error_class, by("lamp")[0].final_outcome]));
    check("F: stamp has 5 sounds", by("stamp")[0]?.phonemes === 5 && by("stamp")[0]?.outcome === "correct");
    check("F: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  {
    let drawn = [];
    for (const [seed, pat] of [[1, "ccvc"], [2, "cvcc"], [3, "ccvcc"]]) {
      const { page, events } = await open(browser, base, `fast=1&narration=text&seed=${seed}&phase=guided&count=5&pattern=${pat}`, {});
      for (let i = 0; i < 60 && !startOf(events); i++) await page.waitForTimeout(50);
      drawn.push([pat, startOf(events)?.units || []]);
      await page.close();
    }
    const shape = (w) => w.replace(/[aeiou]/g, "V").replace(/[^V]/g, "C");
    check("F: pattern=ccvc / cvcc / ccvcc draw the right shapes", drawn.every(([p, ws]) => ws.length === 5 && ws.every((w) => shape(w) === p.toUpperCase())), JSON.stringify(drawn));
  }
  // E. Microphone refused → tap run with real audio decoding.
  {
    const { page, events, errors } = await open(browser, base, `fast=1&seed=3&phase=guided&count=3`, {}, { denyMic: true });
    const tapper = autoTap(page); await done(page, 120000); await tapper;
    const s = startOf(events);
    check("E: microphone refused → tap run, SR-9 declared; all clips decoded", s?.response_mode === "tap" && s?.corpus_deviations[0]?.rule === "SR-9" && s?.narration_missing.length === 0 && s?.sounds_missing.length === 0, JSON.stringify([s?.response_mode, s?.narration_missing, s?.sounds_missing]));
    check("E: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
