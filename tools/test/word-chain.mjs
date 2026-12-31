#!/usr/bin/env node
// Test for word-chain (DEC-23): headless Chromium with a scripted recognizer (no microphone here).
// Proves the flow and telemetry, NOT recognition quality. The word scorer itself is tested in see-say-words.mjs.
//   node tools/test/word-chain.mjs [--headed]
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
      const word = document.querySelector(".wch-card")?.dataset.testWord || "";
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
  await page.goto(`${base}/word-chain/index.html?${query}`);
  await page.waitForSelector(".ol-start__btn:not([disabled])", { timeout: 60000 });
  await page.click(".ol-start__btn");
  return { page, events, errors };
}
const done = (page, t = 90000) => page.waitForSelector(".ol-complete.is-shown", { timeout: t });
const items = (events) => events.filter((e) => e.type === "activity:item").map((e) => e.payload);
const startOf = (events) => events.find((e) => e.type === "activity:start")?.payload;

const changedAt = (a, b) => { const d = [...a].map((c, i) => (c !== b[i] ? i : -1)).filter((i) => i >= 0); return a.length === b.length && d.length === 1 ? d[0] : -1; };
/** Drives the taps: the changed letter (wrong first for words in wrongChange) and the word discs (wrong first in wrongDisc). */
async function driver(page, chainOf, { wrongChange = [], wrongDisc = [] } = {}) {
  const done1 = new Set(), done2 = new Set();
  while (!(await page.$(".ol-complete.is-shown"))) {
    const st = await page.$eval(".wch-area", (a) => a.dataset.state).catch(() => null);
    const word = await page.$eval(".wch-card", (c) => c.dataset.testWord).catch(() => "");
    if (st === "tap-letter") {
      const chain = chainOf(); const k = chain.indexOf(word);
      let i = changedAt(chain[k - 1], word);
      if (wrongChange.includes(word) && !done1.has(word)) { done1.add(word); i = (i + 1) % word.length; }
      await page.locator(".wch-letter").nth(i).dispatchEvent("pointerdown");
      await page.waitForTimeout(120);
    } else if (st === "tapping") {
      const discs = await page.$$eval(".wch-disc", (ds) => ds.map((d) => d.dataset.testWord));
      let i = discs.indexOf(word);
      if (wrongDisc.includes(word) && !done2.has(word)) { done2.add(word); i = discs.findIndex((w) => w !== word); }
      await page.locator(".wch-disc").nth(i).dispatchEvent("pointerdown");
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(30);
  }
}

const { chromium } = await loadPlaywright();
const { server, base } = await serve();
const browser = await chromium.launch({ headless: !headed, args: ["--autoplay-policy=no-user-gesture-required"] });
const Q = "fast=1&narration=text&seed=7";
const excluded = Object.keys(JSON.parse(fs.readFileSync(path.join(root, "shared/data/speech-excluded-words.json"), "utf8")).words);
try {
  // A. Guided chain sat → sit → sip → tip → top: a wrong changed-letter tap; reads the previous word twice → the changed
  //    letter ringed and sounded → repaired; review at the end; unclear then right.
  {
    const chain = ["sat", "sit", "sip", "tip", "top"];
    const { page, events, errors } = await open(browser, base, `${Q}&phase=guided&heard=1&units=${chain.join(",")}`, {
      sat: ["sat"], sit: ["sat", "sat", "sit"], sip: ["sip"], tip: ["um", "tip"], top: ["top"],
    });
    let sawTrail = 0;
    const watch = (async () => { while (!(await page.$(".ol-complete.is-shown"))) { sawTrail = Math.max(sawTrail, (await page.$$(".wch-trail__word")).length); await page.waitForTimeout(25); } })();
    await Promise.all([driver(page, () => chain, { wrongChange: ["sit"] }), done(page)]); await watch;
    const it = items(events); const by = (w) => it.filter((r) => r.unit === w);
    const s = startOf(events);
    check("A: start cites DEC-23 with the chain", s?.corpus_entry_id === "DEC-23" && JSON.stringify(s?.chain) === JSON.stringify(chain));
    check("A: first word read, no change tap", by("sat")[0]?.kind === "first" && by("sat")[0]?.outcome === "correct" && by("sat")[0]?.change_tap === null);
    const t = by("sit")[0];
    check("A: sit: wrong changed-letter tap logged incorrect", t?.change_tap?.outcome === "incorrect" && t?.change?.position === 1 && t?.change?.from === "a" && t?.change?.to === "i", JSON.stringify(t?.change_tap));
    check("A: sit read as sat twice → previous_word → changed letter shown → repaired", t?.error_class === "previous_word" && t?.repair_kind === "changed_letter" && t?.final_outcome === "repaired", JSON.stringify(t && [t.error_class, t.repair_kind, t.final_outcome]));
    check("A: sit comes back in the review at the end", by("sit").length === 2 && by("sit")[1].kind === "review" && by("sit")[1].outcome === "correct");
    check("A: sip changed-letter tap correct, read correct", by("sip")[0]?.change_tap?.outcome === "correct" && by("sip")[0]?.outcome === "correct");
    check("A: tip unclear then right → correct on try 2", by("tip")[0]?.correct_on_try === 2);
    check("A: the trail shows the words read so far", sawTrail >= 4, String(sawTrail));
    check("A: completion shows the chain", JSON.stringify(await page.$$eval(".ol-complete__letter", (l) => l.map((x) => x.textContent))) === JSON.stringify(chain));
    check("A: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // B. Independent: unclear twice → tap step offers the previous word; wrong disc → corrected; silence → shown.
  {
    const chain = ["man", "map", "mop", "hop", "hot"];
    const { page, events, errors } = await open(browser, base, `${Q}&phase=independent&units=${chain.join(",")}`, {
      man: ["man"], map: ["banana", "pizza"], mop: [null, null, null], hop: ["hop"], hot: ["hot"],
    });
    await Promise.all([driver(page, () => chain, { wrongDisc: ["map"] }), done(page)]);
    const it = items(events); const by = (w) => it.filter((r) => r.unit === w);
    const m = by("map")[0];
    check("B: map unclear → tap step with map and the previous word man", m?.outcome === "uncertain" && m?.tap?.options.includes("map") && m?.tap?.options.includes("man"), JSON.stringify(m?.tap?.options));
    check("B: wrong disc (previous word) → corrected", m?.tap?.outcome === "incorrect" && m?.tap?.corrected, JSON.stringify(m?.tap));
    check("B: mop silence → no_response, shown, not reviewed", by("mop")[0]?.outcome === "no_response" && by("mop").length === 1);
    check("B: independent first-try correct with a correct change tap is mastery-eligible", by("hop")[0]?.eligible_for_mastery === true);
    check("B: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // C. Model: presentations, echo logged.
  {
    const chain = ["sun", "run", "rug"];
    const { page, events, errors } = await open(browser, base, `${Q}&phase=model&units=${chain.join(",")}`, { sun: ["sun"], run: ["run"], rug: [null] });
    await done(page);
    const it = items(events);
    check("C: model items are presentations with the echo logged", it.length === 3 && it.every((r) => r.outcome === "presentation") && it[1].echo === "correct", JSON.stringify(it.map((r) => [r.outcome, r.echo])));
    check("C: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // D. Drawn chains: requested length, one letter per link, the position moves, no excluded word; pattern=longer.
  {
    const got = [];
    for (const [seed, q] of [[1, ""], [2, "&length=8"], [3, ""], [4, "&pattern=longer"], [5, "&pattern=longer&length=5"]]) {
      const { page, events } = await open(browser, base, `fast=1&narration=text&seed=${seed}&phase=guided${q}`, {});
      for (let i = 0; i < 100 && !startOf(events); i++) await page.waitForTimeout(50);
      got.push([q, startOf(events)?.chain || []]);
      await page.close();
    }
    const want = (q) => (q.includes("length=8") ? 8 : q.includes("length=5") ? 5 : 6);
    check("D: chains have the requested length", got.every(([q, c]) => c.length === want(q)), JSON.stringify(got));
    check("D: each link changes exactly one letter", got.every(([, c]) => c.every((w, i) => i === 0 || changedAt(c[i - 1], w) >= 0)));
    check("D: the changed position moves (never the same twice in a row)", got.every(([, c]) => c.every((w, i) => i < 2 || changedAt(c[i - 1], w) !== changedAt(c[i - 2], c[i - 1]))), JSON.stringify(got.map(([, c]) => c.map((w, i) => (i ? changedAt(c[i - 1], w) : "-")).join(""))));
    check("D: pattern=longer uses 4–5 letter words", got.filter(([q]) => q.includes("longer")).every(([, c]) => c.every((w) => w.length >= 4 && blends.words[w])));
    check("D: no excluded word, no repeats", got.every(([, c]) => new Set(c).size === c.length && !c.some((w) => excluded.includes(w))));
  }
  // E. Microphone refused → tap run with real audio decoding.
  {
    const { page, events, errors } = await open(browser, base, `fast=1&seed=3&phase=guided&length=5`, {}, { denyMic: true });
    let chain = [];
    const getChain = () => chain;
    const w = (async () => { for (let i = 0; i < 200 && !startOf(events); i++) await page.waitForTimeout(50); chain = startOf(events)?.chain || []; })();
    await w;
    await Promise.all([driver(page, getChain), done(page, 150000)]);
    const s = startOf(events);
    check("E: microphone refused → tap run, SR-9 declared; all clips decoded", s?.response_mode === "tap" && s?.corpus_deviations[0]?.rule === "SR-9" && s?.narration_missing.length === 0 && s?.sounds_missing.length === 0, JSON.stringify([s?.response_mode, s?.narration_missing, s?.sounds_missing]));
    check("E: every link logged its change tap", items(events).filter((r) => r.kind === "link").every((r) => r.change_tap?.outcome === "correct"));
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
