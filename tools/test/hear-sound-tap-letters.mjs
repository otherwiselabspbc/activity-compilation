#!/usr/bin/env node
// Headless browser test for hear-sound-tap-letters (ENC-01), Playwright + Chromium. A scripted child hears a letter
// sound and taps letters: right first time, a wrong tap followed by the repair, a second wrong tap (together), and a
// silence. Asserts the option rules (c and k never together; guided far distractors; independent 4 cards), the
// error classes, requeue, the sounds actually played (Otto's clips, decoded), no letter name in any caption,
// resume after a reload, and a clean console.
//   node tools/test/hear-sound-tap-letters.mjs [--headed]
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

// ---- Option and error rules, in Node ----
console.log("— option and error rules (Node) —");
// activity.js starts the page on import, so the pure option/error functions are loaded from its source text.
const src = fs.readFileSync(path.join(root, "hear-sound-tap-letters/activity.js"), "utf8");
const pure = src.slice(src.indexOf("export function relation"), src.indexOf("async function main"));
const { makeRng } = await import("../../shared/js/rng.js");
const mod = await import("data:text/javascript;base64," + Buffer.from(pure.replace(/TIMING\.fastWrongMs/g, "900")).toString("base64"));
{
  const lettersData = JSON.parse(fs.readFileSync(path.join(root, "shared/data/letters-group1.json"), "utf8"));
  const conf = JSON.parse(fs.readFileSync(path.join(root, "shared/data/letter-sound-confusions.json"), "utf8"));
  const sm = JSON.parse(fs.readFileSync(path.join(root, "shared/sounds/manifest.json"), "utf8"));
  const ids = { ...sm.letter_default, x: sm.letter_more.x };
  const ctx = { letters: new Map(lettersData.letters.map((l) => [l.symbol, l])), soundOf: (l) => ids[l] || null, soundConf: conf.sound_confusions };
  const rng = makeRng(7);
  let ckTogether = 0, guidedNear = 0, guidedCount = 0, indepCount = 0;
  const pool = ["c", "k", "g", "s", "a", "t", "m", "b", "d", "p"];
  for (let i = 0; i < 400; i++) {
    for (const t of pool) {
      const g = mod.buildOptions(t, pool, "guided", rng, ctx);
      const ind = mod.buildOptions(t, pool, "independent", rng, ctx);
      for (const o of [g, ind]) if (o.includes("c") && o.includes("k")) ckTogether++;
      if (g.length === 3) guidedCount++;
      if (ind.length === 4) indepCount++;
      for (const d of g) if (d !== t) { const r = mod.relation(t, d, ctx); if (r.visual || r.sound) guidedNear++; }
    }
  }
  check("c and k never in the same item", ckTogether === 0, `${ckTogether}`);
  check("guided: 3 cards", guidedCount === 4000);
  check("guided: distractors are far when the pool allows", guidedNear === 0, `${guidedNear} near distractors`);
  check("independent: 4 cards", indepCount === 4000);
  check("error class: p for b is visual_sound", mod.classifyError("p", "b", ctx, 2000).error_class === "visual_sound");
  check("error class: i for e is sound", mod.classifyError("i", "e", ctx, 2000).error_class === "sound");
  check("error class: h for n is visual", mod.classifyError("h", "n", ctx, 2000).error_class === "visual");
  check("error class: s for a is other; fast tap is a guess", (() => { const r = mod.classifyError("s", "a", ctx, 300); return r.error_class === "other" && r.fast_wrong; })());
  check("every Group 1 letter but q has a sound", lettersData.letters.filter((l) => !ids[l.symbol]).map((l) => l.symbol).join("") === "q");
}

// ---- Browser ----
const { chromium } = await loadPlaywright();
const { server, base } = await serve();
const browser = await chromium.launch({ headless: !headed, args: ["--autoplay-policy=no-user-gesture-required"] });

async function open(query, { page: reuse } = {}) {
  const page = reuse || await browser.newPage({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  if (!reuse) {
    page.__events = []; page.__errors = []; page.__captions = new Set();
    await page.exposeFunction("__olEvent", (m) => page.__events.push(m));
    await page.exposeFunction("__olCaption", (t) => page.__captions.add(t));
    await page.addInitScript(() => {
      for (const t of ["activity:start", "activity:item", "activity:complete"]) window.addEventListener(t, (e) => window.__olEvent(e.detail));
      new MutationObserver(() => { const c = document.querySelector(".ol-caption"); if (c) window.__olCaption(c.textContent); })
        .observe(document, { subtree: true, childList: true, characterData: true });
    });
    page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") page.__errors.push(m.text()); });
    page.on("pageerror", (e) => page.__errors.push(String(e)));
  }
  await page.goto(`${base}/hear-sound-tap-letters/index.html?${query}`);
  await page.waitForSelector(".ol-start__btn:not([disabled])", { timeout: 30000 });
  await page.click(".ol-start__btn");
  return page;
}
/** Wait for an open response window; returns { target, options } or null when the run is complete. */
async function waitOpen(page, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await page.$(".ol-complete.is-shown")) return null;
    const st = await page.evaluate(() => {
      const row = document.querySelector(".ol-cards");
      if (!row || row.dataset.open !== "1") return null;
      const live = [...row.querySelectorAll(".ol-card")].filter((c) => !c.classList.contains("is-dim")).map((c) => c.dataset.letter);
      return { target: window.__olTarget(), options: [...row.querySelectorAll(".ol-card")].map((c) => c.dataset.letter), live, state: row.dataset.state };
    });
    if (st) return st;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("no open response window");
}
async function tap(page, letter) {
  await page.evaluate((l) => {
    const c = document.querySelector(`.ol-card[data-letter="${l}"]`);
    for (const type of ["pointerdown", "pointerup"]) c.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, pointerType: "touch" }));
  }, letter);
  await page.waitForFunction(() => document.querySelector(".ol-cards")?.dataset.open !== "1" || document.querySelector(".ol-complete.is-shown"));
}
const items = (page) => page.__events.filter((e) => e.type === "activity:item").map((e) => e.payload);
const LETTER_NAME = /\b(bee|cee|dee|ee|eff|gee|aitch|jay|kay|el|em|en|pee|cue|ess|tee|vee|double|ex|zee|zed)\b/i;

console.log("— guided run (s a t p i n, one pass) —");
{
  const page = await open("phase=guided&units=s,a,t,p,i,n&passes=1&seed=11&fast=1");
  let n = 0, wrongOnce = null, together = null, silent = null;
  while (true) {
    const st = await waitOpen(page);
    if (!st) break;
    n++;
    if (n === 1 && !wrongOnce) { // wrong, then the repair right
      wrongOnce = st.target;
      await tap(page, st.options.find((o) => o !== st.target));
      const r2 = await waitOpen(page);
      check("repair window: same target, cards still all live", r2.target === wrongOnce && r2.live.length === 3, JSON.stringify(r2));
      await tap(page, r2.target);
      continue;
    }
    if (n === 2 && !together) { // wrong twice: together
      together = st.target;
      const wrong = st.options.find((o) => o !== st.target);
      await tap(page, wrong);
      await waitOpen(page);
      await tap(page, wrong);
      const r3 = await waitOpen(page);
      check("together: only the target card stays live", r3.live.length === 1 && r3.live[0] === together, JSON.stringify(r3));
      await tap(page, together);
      continue;
    }
    if (n === 3 && !silent) { // two timeouts, then the right card
      silent = items(page).length; // index of this item's record
      await page.waitForTimeout(2600); // 2 x 600 ms timeouts in fast mode + the demonstration
      const r = await waitOpen(page);
      await tap(page, r.target);
      continue;
    }
    await tap(page, st.target);
  }
  const it = items(page);
  const start = page.__events.find((e) => e.type === "activity:start")?.payload;
  const done = page.__events.find((e) => e.type === "activity:complete");
  check("run completes", !!done);
  check("start: corpus ENC-01, no missing sounds or narration", start?.corpus_entry_id === "ENC-01" && start.sounds_missing.length === 0 && start.narration_missing.length === 0, JSON.stringify(start && { s: start.sounds_missing, n: start.narration_missing }));
  check("3 cards per item", it.every((r) => r.options.length === 3));
  const first = it.find((r) => r.unit === wrongOnce);
  check("wrong then repaired: incorrect, reproduced, requeued", first?.outcome === "incorrect" && first.repair?.reproduced && first.requeued);
  const tog = it.find((r) => r.unit === together);
  check("second wrong tap goes to together", tog?.outcome === "incorrect" && tog.repair?.together === true);
  const sil = it[silent];
  check("silence: no_response, never an error", sil?.outcome === "no_response" && sil.error_class === null, JSON.stringify(sil && { o: sil.outcome, rp: sil.reprompts }));
  const requeued = it.filter((r) => r.requeued).length;
  check("6 items + every requeued item once more", requeued >= 2 && it.length === 6 + requeued, `${it.length} items, ${requeued} requeued`);
  check("requeued items come back as attempt 2", it.filter((r) => r.attempt === 2).length === requeued);
  check("correct first-time items are eligible for mastery", it.filter((r) => r.outcome === "correct" && r.attempt === 1).every((r) => r.eligible_for_mastery));
  check("after two errors in a row the next item is modelled (M-13)", it.some((r) => r.scaffold === "model_support"));
  const played = await page.evaluate(() => window.__olSounds.slice());
  check("each target's sound was played", ["s", "a", "t", "p", "i", "n"].every((l) => played.includes(l)), played.join(""));
  check("audio decoded: narration mode is audio", done?.payload?.narration_mode === "audio", done?.payload?.narration_mode);
  const caps = [...page.__captions].filter(Boolean);
  check("no caption names or shows a letter", caps.every((c) => !LETTER_NAME.test(c) && !/\b[a-z]\b\.?$/.test(c.trim())), caps.join(" | "));
  check("clean console", page.__errors.length === 0, page.__errors.join(" | "));
  await page.close();
}

console.log("— independent run (b d p m n), with a reload mid-run —");
{
  const q = "phase=independent&units=b,d,p,m,n&passes=1&seed=5&fast=1";
  const page = await open(q);
  for (let i = 0; i < 2; i++) { const st = await waitOpen(page); await tap(page, st.target); }
  while (items(page).length < 2) await page.waitForTimeout(20);
  await page.waitForTimeout(150); // the queue shift is persisted just after the item event
  await open(q, { page }); // reload: same link resumes the same run
  const label = await page.evaluate(() => document.querySelector(".ol-start__btn")?.textContent || "");
  let n = 0;
  while (true) {
    const st = await waitOpen(page);
    if (!st) break;
    n++;
    check(`item ${n + 2}: 4 cards`, st.options.length === 4, st.options.join(""));
    await tap(page, st.target);
  }
  check("resumed run finished the remaining 3 items", n === 3, `${n} (start label "${label}")`);
  check("clean console", page.__errors.length === 0, page.__errors.join(" | "));
  await page.close();
}

console.log("— x and the c/k pair in the browser —");
{
  const page = await open("phase=independent&units=c,k,x,s,g&passes=2&seed=3&fast=1");
  let bad = 0, n = 0;
  while (true) {
    const st = await waitOpen(page);
    if (!st) break;
    n++;
    if (st.options.includes("c") && st.options.includes("k")) bad++;
    await tap(page, st.target);
  }
  const played = await page.evaluate(() => window.__olSounds.slice());
  check("c and k never shown together", bad === 0 && n === 10, `${bad} of ${n}`);
  check("x plays its /ks/ clip", played.includes("x"));
  const start = page.__events.find((e) => e.type === "activity:start")?.payload;
  check("no missing sounds", start?.sounds_missing.length === 0);
  await page.close();
}

console.log("— touch targets —");
{
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, hasTouch: true });
  await page.goto(`${base}/hear-sound-tap-letters/index.html?phase=independent&units=s,a,t,p&fast=1`);
  await page.waitForSelector(".ol-start__btn:not([disabled])");
  await page.click(".ol-start__btn");
  await page.waitForSelector(".ol-card");
  const sizes = await page.$$eval(".ol-card, .ol-replay", (els) => els.map((e) => { const r = e.getBoundingClientRect(); return Math.min(r.width, r.height); }));
  check("cards and replay ≥ 60 px on a 1024×768 tablet", sizes.every((s) => s >= 60), sizes.map(Math.round).join(","));
  await page.screenshot({ path: path.join(process.env.OL_SHOTS || "/tmp", "hear-sound-tap-letters.png") });
  await page.close();
}

await browser.close();
server.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} of ${results.length} checks pass`);
process.exit(failed ? 1 : 0);
