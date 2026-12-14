#!/usr/bin/env node
// Headless browser test for hear-build-words (ENC-10), Playwright + Chromium. A scripted child builds words with
// letter tiles: right first time, a vowel substitution, a reversal, an extra tile, a c/k spelling, and a silence.
// Asserts the flow, the F-10 classification in telemetry, partial state (R-8), the repair loop, requeue, no
// printed word in the caption, the model phase, touch-target sizes, decoded audio and a clean console.
//   node tools/test/hear-build-words.mjs [--headed]
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const headed = process.argv.includes("--headed");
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

const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`); };

async function open(browser, base, query) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  const events = [], errors = [], captions = new Set();
  const stream = []; page.__states = stream; page.__cursor = 0; // every build-state change, in order (no polling races)
  await page.exposeFunction("__olState", (st) => stream.push(st));
  await page.exposeFunction("__olEvent", (m) => events.push(m));
  await page.exposeFunction("__olCaption", (t) => captions.add(t));
  if (process.env.OL_TEST_VERBOSE) { await page.addInitScript(() => { window.__olVerbose = true; }); page.on("console", (m) => { if (m.text().startsWith("[state]")) console.log("   ", m.text()); }); }
  await page.addInitScript(() => {
    for (const t of ["activity:start", "activity:item", "activity:complete"]) window.addEventListener(t, (e) => window.__olEvent(e.detail));
    if (window.__olVerbose) { let last = ""; setInterval(() => { const s = (document.querySelector(".ol-build")?.dataset.state || "-") + " | " + (document.querySelector(".ol-caption")?.textContent || "") + " | " + [...document.querySelectorAll(".ol-line .ol-tile")].map((t) => t.dataset.letter).join(""); if (s !== last) { last = s; console.log("[state] " + s); } }, 20); }
    new MutationObserver((ms) => { for (const m of ms) if (m.attributeName === "data-state" && m.target.classList.contains("ol-build") && m.oldValue !== m.target.dataset.state) window.__olState(m.target.dataset.state); })
      .observe(document, { subtree: true, attributes: true, attributeFilter: ["data-state"], attributeOldValue: true });
    new MutationObserver(() => { const c = document.querySelector(".ol-caption"); if (c) window.__olCaption(c.textContent); })
      .observe(document, { subtree: true, childList: true, characterData: true });
  });
  page.on("console", (m) => { if ((m.type() === "error" || m.type() === "warning") && !m.text().startsWith("[state]")) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${base}/hear-build-words/index.html?${query}`);
  await page.waitForSelector(".ol-start__btn:not([disabled])", { timeout: 30000 });
  await page.click(".ol-start__btn");
  return { page, events, errors, captions };
}

/** Poll the build state (rAF-based waits proved unreliable here while audio plays). Resolves with the state, or "complete". */
async function waitState(page, states, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await page.$(".ol-complete.is-shown")) return "complete";
    while (page.__cursor < page.__states.length) {
      const st = page.__states[page.__cursor++];
      if (states.includes(st)) return st;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`state ${states} not reached`);
}

/** Wait until the child may build (or the run is over); returns the current target word from the run state. */
async function waitForBuild(page, state = "building") {
  try {
    await waitState(page, [state]);
  } catch (e) {
    const st = await page.evaluate(() => ({ state: document.querySelector(".ol-build")?.dataset.state, caption: document.querySelector(".ol-caption")?.textContent,
      line: [...document.querySelectorAll(".ol-line .ol-tile")].map((t) => t.dataset.letter + ":" + t.className), tray: [...document.querySelectorAll(".ol-tray .ol-tile")].map((t) => t.dataset.letter + ":" + t.className),
      done: document.querySelector(".ol-done")?.hidden }));
    throw new Error("waitForBuild timed out: " + JSON.stringify(st));
  }
  if (await page.$(".ol-complete.is-shown")) return null;
  return page.evaluate(() => {
    const k = Object.keys(sessionStorage).find((k) => k.startsWith("ol:state:enc-10"));
    return JSON.parse(sessionStorage.getItem(k)).queue[0].unit;
  });
}
const tap = async (page, sel) => {
  await page.dispatchEvent(sel, "pointerdown", { pointerId: 1, isPrimary: true, pointerType: "touch" });
  await page.dispatchEvent(sel, "pointerup", { pointerId: 1, isPrimary: true, pointerType: "touch" });
};
async function build(page, letters) {
  for (const l of letters) {
    await tap(page, `.ol-tray .ol-tile[data-letter="${l}"]`);
    await page.waitForTimeout(40);
  }
}
async function finish(page) { await page.waitForSelector(".ol-done:not([hidden])", { timeout: 5000 }); page.__cursor = page.__states.length; await page.click(".ol-done"); }
async function together(page) { // follow the highlighted tile until the word is done
  await waitState(page, ["together"]);
  while ((await page.evaluate(() => document.querySelector(".ol-build")?.dataset.state)) === "together") {
    page.__cursor = page.__states.length;
    await page.evaluate(() => { // tap whatever tile is highlighted right now, if any (no gap between check and tap)
      const t = document.querySelector(".ol-tray .ol-tile.is-highlight");
      if (t) for (const type of ["pointerdown", "pointerup"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, pointerType: "touch" }));
    });
    await page.waitForTimeout(40);
  }
}

// ---- F-10 rule set and tray, in Node ----
console.log("— F-10 classification and tray (Node) —");
{
  const { classifyBuild, buildTray, VOWELS } = await import("../../hear-build-words/scoring.js");
  const { makeRng } = await import("../../shared/js/rng.js");
  const cases = [
    ["cat", "cat", null, null], ["mup", "map", "substitution", "middle"], ["bat", "cat", "substitution", "first"],
    ["cap", "cat", "substitution", "last"], ["kat", "cat", "plausible", "first"], ["cid", "kid", "plausible", "first"],
    ["pat", "tap", "order", null], ["tca", "cat", "order", null], ["ct", "cat", "omission", "middle"], ["ca", "cat", "omission", "last"],
    ["cart", "cat", "insertion", null], ["sadd", "sad", "insertion", null], ["dog", "cat", "substitution_multiple", "first"],
    ["cu", "cat", "omission_substitution", "middle"], ["ta", "at", "order", null], ["it", "at", "substitution", "first"],
  ];
  for (const [built, target, cls, pos] of cases) {
    const c = classifyBuild(built, target);
    check(`${built} for ${target} → ${cls ?? "correct"}${pos ? ` (${pos})` : ""}`, c.error_class === cls && c.position === pos && c.correct === (cls === null), JSON.stringify(c));
  }
  check("partial: mup/map 2 of 3, dog/cat not partial", classifyBuild("mup", "map").partial === true && classifyBuild("dog", "cat").partial === false);
  const letters = [..."abcdefghijklmnoprstuvwyz"];
  let ok = true, detail = "";
  for (let s = 1; s < 200; s++) for (const [phase, n] of [["guided", 2], ["independent", 4], ["model", 1]]) {
    for (const w of ["cat", "dad", "mom", "us", "yes", "web"]) {
      const t = buildTray(w, phase, makeRng(s), letters);
      const own = new Set(w).size;
      if (t.length !== own + n || new Set(t).size !== t.length || ![...w].every((c) => t.includes(c))) { ok = false; detail = `${phase} ${w} ${t}`; }
      if (phase !== "model" && t.filter((c) => VOWELS.has(c) && !w.includes(c)).length < 1) { ok = false; detail = `no vowel distractor ${phase} ${w} ${t}`; }
    }
  }
  check("tray: every letter of the word once, plus 2 (guided) / 4 (independent) / 1 (model) distractors incl. a vowel", ok, detail);
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: !headed, args: ["--autoplay-policy=no-user-gesture-required"] });
const { server, base } = await serve();
try {
  // ---- independent: errors of every F-10 class ----
  console.log("\n— independent: correct, vowel substitution, reversal, extra tile, then the requeued words —");
  {
    const { page, events, errors, captions } = await open(browser, base, "phase=independent&units=cat,map,tap,sad&seed=7&run=i1&fast=1");
    const plan = { cat: [..."cat"], map: [..."mup"], tap: [..."pat"], sad: [..."sadd"] };
    const sizes = []; let guard = 0;
    while (guard++ < 30) {
      const w = await waitForBuild(page);
      if (!w) break;
      if (!sizes.length) sizes.push(...await page.$$eval(".ol-tile, .ol-replay", (els) => els.map((e) => Math.round(Math.min(e.getBoundingClientRect().width, e.getBoundingClientRect().height)))));
      const items = events.filter((e) => e.type === "activity:item").length;
      const repairing = await page.evaluate(() => (document.querySelector(".ol-caption")?.textContent || "") === "Your turn.");
      const first = plan[w] && !repairing ? plan[w] : [...w];
      if (plan[w] && !repairing) delete plan[w];
      await build(page, first); await finish(page);
      await page.waitForTimeout(120);
    }
    await page.waitForSelector(".ol-complete.is-shown", { timeout: 30000 });
    const items = events.filter((e) => e.type === "activity:item").map((e) => e.payload);
    const by = (u, a = 1) => items.find((i) => i.unit === u && i.attempt === a);
    check("tiles and replay >= 60px", sizes.every((s) => s >= 60), JSON.stringify(sizes));
    check("cat correct first time, eligible for mastery (no boxes in independent)", by("cat")?.outcome === "correct" && by("cat")?.eligible_for_mastery === true);
    check("mup for map: substitution, middle, partial (R-8)", by("map")?.error_class === "substitution" && by("map")?.error_position === "middle" && by("map")?.outcome === "partial" && by("map")?.positions_correct === 2, JSON.stringify(by("map")));
    check("pat for tap: order (reversal)", by("tap")?.error_class === "order", by("tap")?.error_class);
    check("sadd for sad: insertion", by("sad")?.error_class === "insertion", by("sad")?.error_class);
    check("missed words reproduced and requeued", ["map", "tap", "sad"].every((u) => by(u)?.repair?.reproduced && by(u)?.requeued && by(u, 2)));
    check("requeued words scored on their second attempt", ["map", "tap", "sad"].every((u) => by(u, 2)?.outcome === "correct" && by(u, 2)?.eligible_for_mastery === false));
    check("rule lines spoken", ["Listen to your tiles.", "Listen for the middle sound.", "Check the order of the sounds.", "There is an extra sound.", "Watch me build it."].every((c) => captions.has(c)), [...captions].join(" | "));
    check("dictated word never printed in the caption", !["cat", "map", "tap", "sad"].some((w) => captions.has(w)));
    const start = events.find((e) => e.type === "activity:start")?.payload;
    check("all narration and sounds decoded", start && start.narration_missing.length === 0 && start.sounds_missing.length === 0, JSON.stringify([start?.narration_missing, start?.sounds_missing]));
    check("completion event", events.some((e) => e.type === "activity:complete" && e.payload.status === "completed"));
    check("clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }

  // ---- guided: sound boxes, wrong vowel, a silence, two misses → together ----
  console.log("\n— guided: sound boxes, wrong vowel, silence, second miss → together —");
  {
    const { page, events, errors } = await open(browser, base, "phase=guided&units=cat,kid,pig&seed=3&run=g1&fast=1");
    const done = new Set(); let guard = 0;
    const wrongVowel = (w) => page.$$eval(".ol-tray .ol-tile", (ts, w) => ts.map((t) => t.dataset.letter).find((l) => "aeiou".includes(l) && !w.includes(l)), w);
    while (guard++ < 30) {
      const w = await waitForBuild(page);
      if (!w) break;
      const boxes = await page.$$eval(".ol-slot", (e) => e.length);
      const cap = await page.evaluate(() => document.querySelector(".ol-caption")?.textContent || "");
      if (!done.has("boxes")) { check("guided shows one box per sound", boxes === w.length, `${boxes} for ${w}`); done.add("boxes"); }
      const repairing = cap === "Your turn.";
      if (process.env.OL_TEST_VERBOSE) console.log("   build:", w, [...done].join(","), JSON.stringify(cap));
      if (w === "pig" && !done.has("pig")) { done.add("pig"); await together(page); }
      else if (w === "kid" && !done.has("kid")) { done.add("kid"); const v = await wrongVowel(w); await build(page, ["k", v, "d"]); await finish(page); done.add("kid2"); }
      else if (w === "kid" && done.has("kid2")) { done.delete("kid2"); const v = await wrongVowel(w); await build(page, ["k", v, "d"]); await finish(page); await together(page); }
      else { await build(page, [...w]); await finish(page); }
      await page.waitForTimeout(120);
    }
    await page.waitForSelector(".ol-complete.is-shown", { timeout: 30000 });
    const items = events.filter((e) => e.type === "activity:item").map((e) => e.payload);
    const by = (u, a = 1) => items.find((i) => i.unit === u && i.attempt === a);
    check("silence on pig: two re-prompts, no_response, built together, requeued", by("pig")?.outcome === "no_response" && by("pig")?.reprompts === 2 && by("pig")?.repair?.together && by("pig")?.requeued, JSON.stringify(by("pig")));
    check("wrong vowel in kid: middle substitution, partial", by("kid")?.error_class === "substitution" && by("kid")?.error_position === "middle" && by("kid")?.outcome === "partial");
    check("second miss on kid goes to together", by("kid")?.repair?.together === true && by("kid")?.repair?.reproduced === true, JSON.stringify(by("kid")?.repair));
    check("guided correct words carry the sound-box scaffold (not mastery-eligible)", items.filter((i) => i.outcome === "correct").length > 0 && items.filter((i) => i.outcome === "correct").every((i) => i.scaffold === "sound_boxes" && !i.eligible_for_mastery));
    check("clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }

  // ---- model ----
  console.log("\n— model: watch, then build with each tile pointed out —");
  {
    const { page, events, errors } = await open(browser, base, "phase=model&units=hop,bug,web&seed=1&run=m1&fast=1");
    for (let i = 0; i < 3; i++) await together(page);
    await page.waitForSelector(".ol-complete.is-shown", { timeout: 30000 });
    const items = events.filter((e) => e.type === "activity:item").map((e) => e.payload);
    check("model: three presentations", items.length === 3 && items.every((i) => i.outcome === "presentation"));
    check("clean console", errors.length === 0, errors.join(" | "));
    await page.close();
  }

  // ---- resume + pattern selector ----
  console.log("\n— pattern selector and resume —");
  {
    const { page, events } = await open(browser, base, "phase=independent&pattern=cvc-u&count=4&seed=11&run=r1&fast=1");
    const w = await waitForBuild(page);
    await build(page, [...w]); await finish(page);
    await page.waitForFunction(() => document.querySelector(".ol-build")?.dataset.state === "building", null, { timeout: 30000 });
    const start = events.find((e) => e.type === "activity:start").payload;
    check("4 words drawn from short u", start.units.length === 4 && start.units.every((u) => u.includes("u")), start.units.join(","));
    await page.reload();
    await page.waitForSelector(".ol-start__btn:not([disabled])"); 
    const label = await page.$eval(".ol-start__btn", (b) => b.textContent);
    check("reload offers to continue", /continue/.test(label), label);
    await page.click(".ol-start__btn");
    await waitForBuild(page);
    const prog = await page.$$eval(".ol-progress__dot.is-done", (d) => d.length);
    check("resumed run keeps progress", prog === 1, String(prog));
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
