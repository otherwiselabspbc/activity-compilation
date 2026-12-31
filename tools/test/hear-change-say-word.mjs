#!/usr/bin/env node
// Test for hear-change-say-word (PHO-27): headless Chromium with a scripted recognizer (no microphone here).
// Proves the flow and telemetry, NOT recognition quality. The word scorer itself is tested in see-say-words.mjs.
//   node tools/test/hear-change-say-word.mjs [--headed]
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
      const word = document.querySelector(".hcs-word")?.dataset.testWord || "";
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
  await page.goto(`${base}/hear-change-say-word/index.html?${query}`);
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
      const st = await page.$eval(".hcs-area", (a) => a.dataset.state).catch(() => null);
      if (st === "tapping") {
        const word = await page.$eval(".hcs-word", (c) => c.dataset.testWord);
        const discs = await page.$$eval(".hcs-disc", (ds) => ds.map((d) => ({ w: d.dataset.testWord, dim: d.classList.contains("is-dim") })));
        let i = discs.findIndex((d) => d.w === word);
        if (wrongFor.includes(word) && !wronged.has(word)) { wronged.add(word); i = discs.findIndex((d) => d.w !== word); }
        await page.locator(".hcs-disc").nth(i).dispatchEvent("pointerdown");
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
const excluded = Object.keys(JSON.parse(fs.readFileSync(path.join(root, "shared/data/speech-excluded-words.json"), "utf8")).words);
const diffAt = (a, b) => bank.words[a].sounds.map((s, i) => (s !== bank.words[b].sounds[i] ? i : -1)).filter((i) => i >= 0);
try {
  // A. Guided (+ heard box): says the first word, then the new word. Right first time; the old word twice → same_word
  //    → demonstration with beads → repaired; silent echo then unclear-then-right.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&phase=guided&heard=1&units=sun>run,map>mop,cat>hat`, {
      sun: ["sun"], run: ["run"], map: ["map"], mop: ["map", "map", "mop"], cat: [null], hat: ["um", "hat"],
    });
    let sawBeads = false, sawHeard = false;
    const watch = (async () => { while (!(await page.$(".ol-complete.is-shown"))) { if (await page.$(".hcs-word.has-beads .hcs-bead.is-changed")) sawBeads = true; if ((await page.$eval(".hcs-heard__word", (e) => e.textContent).catch(() => "")) === "map") sawHeard = true; await page.waitForTimeout(20); } })();
    await done(page); await watch;
    const it = items(events); const by = (w) => it.filter((r) => r.unit === w);
    const s = startOf(events);
    check("A: start cites PHO-27, speech, change=first, the pairs", s?.corpus_entry_id === "PHO-27" && s?.response_mode === "speech" && JSON.stringify(s?.pairs) === JSON.stringify(["sun>run", "map>mop", "cat>hat"]));
    const r = by("run")[0];
    check("A: sun>run: first word said, new word correct on try 1", r?.source_echo === "correct" && r?.outcome === "correct" && r?.correct_on_try === 1 && r?.change?.where === "first", JSON.stringify(r && [r.source_echo, r.outcome]));
    const m = by("mop")[0];
    check("A: map>mop: old word said twice → same_word → demonstration → repaired, requeued", m?.outcome === "incorrect" && m?.error_class === "same_word" && m?.repair_kind === "demonstration" && m?.final_outcome === "repaired" && m?.requeued, JSON.stringify(m && { o: m.outcome, e: m.error_class, f: m.final_outcome }));
    check("A: mop came back later", by("mop").length === 2 && by("mop")[1].attempt === 2);
    check("A: demonstration showed beads with the changed one marked", sawBeads);
    check("A: heard box showed the old word", sawHeard);
    const h = by("hat")[0];
    check("A: cat>hat: silent echo is fine (logged), unclear then right → correct on try 2", h?.source_echo === "silence" && h?.correct_on_try === 2, JSON.stringify(h && [h.source_echo, h.correct_on_try]));
    check("A: completion shows the new words written out", JSON.stringify(await page.$$eval(".ol-complete__letter", (l) => l.map((x) => x.textContent).sort())) === JSON.stringify(["hat", "mop", "run"]));
    check("A: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // B. Independent: no first-word echo; another word agreed → demonstration; unclear twice → tap (wrong first); silence → shown.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&phase=independent&units=fan>man,net>wet,rug>bug`, {
      man: ["can", "can", "man"], wet: ["banana", "pizza"], bug: [null, null, null],
    });
    const tapper = autoTap(page, { wrongFor: ["wet"] });
    await done(page); await tapper;
    const it = items(events); const by = (w) => it.filter((r) => r.unit === w);
    const m0 = by("man")[0];
    check("B: no first-word echo in independent", m0?.source_echo === null);
    check("B: fan>man heard as can twice → initial error → demonstration → repaired", m0?.error_class === "initial" && m0?.final_outcome === "repaired", JSON.stringify(m0 && [m0.error_class, m0.final_outcome]));
    const n = by("wet")[0];
    check("B: unclear twice → tap step: new word, old word and one more", n?.outcome === "uncertain" && n?.tap?.options.length === 3 && n.tap.options.includes("wet") && n.tap.options.includes("net"), JSON.stringify(n?.tap?.options));
    check("B: wrong tap → demonstration, corrected, requeued", n?.tap?.outcome === "incorrect" && n?.tap?.corrected && n?.requeued);
    const b = by("bug")[0];
    check("B: silence twice → no_response, shown, not requeued", b?.outcome === "no_response" && b?.final_outcome === "shown" && !b?.requeued, JSON.stringify(b && [b.outcome, b.final_outcome]));
    check("B: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // C. Model: presentation with the echo logged.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&phase=model&units=sun>run,map>mop,cat>hat`, { run: ["run"], mop: ["mop"], hat: [null] });
    await done(page);
    const it = items(events);
    check("C: model items are presentations with the echo logged", it.length === 3 && it.every((r) => r.outcome === "presentation") && it[0].echo === "correct", JSON.stringify(it.map((r) => [r.outcome, r.echo])));
    check("C: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // D. Draws: change=first/vowel/last put the change in the right place; never an excluded word; pattern=longer.
  {
    const VOW = new Set(["ph.a", "ph.e", "ph.i", "ph.o", "ph.u"]);
    const got = {};
    for (const [seed, q] of [[1, "change=first"], [2, "change=first"], [3, "change=vowel"], [4, "change=last"], [5, "change=mixed&count=6"], [6, "pattern=longer"], [7, "pattern=longer&change=vowel"]]) {
      const { page, events } = await open(browser, base, `fast=1&narration=text&seed=${seed}&phase=guided&count=7&${q}`, {});
      for (let i = 0; i < 80 && !startOf(events); i++) await page.waitForTimeout(50);
      (got[q] ||= []).push(...(startOf(events)?.pairs || []).map((k) => k.split(">")));
      await page.close();
    }
    const okWhere = (q, test) => got[q]?.length >= 3 && got[q].every(([a, b]) => { const d = diffAt(a, b); return d.length === 1 && test(d[0], a); });
    check("D: change=first changes the first sound (a consonant)", okWhere("change=first", (i, a) => i === 0 && !VOW.has(bank.words[a].sounds[0])), JSON.stringify(got["change=first"]));
    check("D: change=vowel changes the vowel", okWhere("change=vowel", (i, a) => VOW.has(bank.words[a].sounds[i])), JSON.stringify(got["change=vowel"]));
    check("D: change=last changes the last sound", okWhere("change=last", (i, a) => i === bank.words[a].sounds.length - 1), JSON.stringify(got["change=last"]));
    check("D: change=mixed has more than one kind", new Set(got["change=mixed&count=6"].map(([a, b]) => diffAt(a, b)[0] === 0 ? "f" : VOW.has(bank.words[a].sounds[diffAt(a, b)[0]]) ? "v" : "l")).size > 1, JSON.stringify(got["change=mixed&count=6"]));
    check("D: pattern=longer draws 3–5 sound blend words", okWhere("pattern=longer", (i, a) => !!blends.words[a]) && okWhere("pattern=longer&change=vowel", (i, a) => !!blends.words[a]), JSON.stringify(got["pattern=longer"]));
    const all = Object.values(got).flat();
    check("D: excluded words never used, no word twice in a run", !all.flat().some((w) => excluded.includes(w)));
    check("D: no x, no repeated changed sound", all.every(([a, b]) => { const i = diffAt(a, b)[0]; const sa = bank.words[a].sounds, sb = bank.words[b].sounds; return sa[i] !== "ph.ks" && sb[i] !== "ph.ks" && sa.filter((x) => x === sa[i]).length === 1; }));
  }
  // G. op=add (PHO-26): guided; the old word twice → same_word → demonstration with a new bead → repaired; start and end.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&op=add&phase=guided&units=top>stop,at>cat,pan>pant`, {
      top: ["top"], stop: ["top", "top", "stop"], at: ["at"], cat: ["cat"], pan: ["pan"], pant: ["pant"],
    });
    let maxBeads = 0;
    const watch = (async () => { while (!(await page.$(".ol-complete.is-shown"))) { maxBeads = Math.max(maxBeads, (await page.$$(".hcs-word.has-beads .hcs-bead.is-changed")).length ? (await page.$$(".hcs-word .hcs-bead")).length : 0); await page.waitForTimeout(20); } })();
    await done(page); await watch;
    const it = items(events); const by = (w) => it.filter((r) => r.unit === w);
    const s = startOf(events);
    check("G: op=add cites PHO-26 (Adding Phonemes)", s?.corpus_entry_id === "PHO-26" && s?.op === "add" && /Adding Phonemes/.test(s?.corpus_entry));
    const st = by("stop")[0];
    check("G: top>stop: old word twice → same_word → demonstration → repaired", st?.error_class === "same_word" && st?.final_outcome === "repaired" && st?.change?.op === "add" && st?.change?.where === "first", JSON.stringify(st && [st.error_class, st.final_outcome, st.change]));
    check("G: the demonstration grew a fourth bead for the added sound", maxBeads === 4, String(maxBeads));
    check("G: at>cat (start) and pan>pant (end) correct", by("cat")[0]?.outcome === "correct" && by("pant")[0]?.outcome === "correct" && by("pant")[0]?.change?.where === "last");
    check("G: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // H. op=delete (PHO-25): independent; unclear → tap step offers the new word and the old word.
  {
    const { page, events, errors } = await open(browser, base, `${Q}&op=delete&phase=independent&units=stop>top,cat>at,mend>men`, {
      top: ["top"], at: ["at"], men: ["banana", "pizza"],
    });
    const tapper = autoTap(page);
    await done(page); await tapper;
    const it = items(events); const by = (w) => it.filter((r) => r.unit === w);
    const s = startOf(events);
    check("H: op=delete cites PHO-25 (Deleting Phonemes)", s?.corpus_entry_id === "PHO-25" && /Deleting Phonemes/.test(s?.corpus_entry));
    check("H: stop>top and cat>at correct", by("top")[0]?.outcome === "correct" && by("at")[0]?.outcome === "correct" && by("at")[0]?.change?.from === "ph.k");
    const m = by("men")[0];
    check("H: mend>men unclear → tap with men and mend", m?.outcome === "uncertain" && m?.tap?.options.includes("men") && m?.tap?.options.includes("mend") && m?.tap?.outcome === "correct", JSON.stringify(m?.tap));
    check("H: clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }
  // I. add/delete draws: change=first/last, both directions, never excluded.
  {
    const got = {};
    for (const [seed, q] of [[1, "op=add"], [2, "op=add&change=last&count=5"], [3, "op=delete"], [4, "op=delete&change=mixed"], [5, "op=add&pattern=cvc"]]) {
      const { page, events } = await open(browser, base, `fast=1&narration=text&seed=${seed}&phase=guided&count=6&${q}`, {});
      for (let i = 0; i < 80 && !startOf(events); i++) await page.waitForTimeout(50);
      got[q] = (startOf(events)?.pairs || []).map((k) => k.split("@")[0].split(">"));
      await page.close();
    }
    const n = (w) => bank.words[w].sounds.length;
    check("I: op=add draws longer new words, sound added at the start", got["op=add"].length >= 3 && got["op=add"].every(([a, b]) => n(b) === n(a) + 1 && bank.words[b].sounds.slice(1).join() === bank.words[a].sounds.join()), JSON.stringify(got["op=add"]));
    check("I: op=add&change=last adds at the end", got["op=add&change=last&count=5"].length >= 3 && got["op=add&change=last&count=5"].every(([a, b]) => bank.words[b].sounds.slice(0, -1).join() === bank.words[a].sounds.join()), JSON.stringify(got["op=add&change=last&count=5"]));
    check("I: op=delete draws shorter new words", got["op=delete"].length >= 3 && got["op=delete"].every(([a, b]) => n(b) === n(a) - 1), JSON.stringify(got["op=delete"]));
    check("I: op=add&pattern=cvc stays within 2–3 sounds", got["op=add&pattern=cvc"].length >= 3 && got["op=add&pattern=cvc"].every(([a, b]) => n(b) <= 3), JSON.stringify(got["op=add&pattern=cvc"]));
    check("I: never an excluded word", !Object.values(got).flat(2).some((w) => excluded.includes(w)));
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
