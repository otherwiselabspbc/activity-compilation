#!/usr/bin/env node
// Build hear-sounds-say-word/narration/manifest.json (PHO-17 Hear Sounds, Say Word).
// Tutor lines: Kokoro af_heart 0.9, misaki (same as the other activities). Words are hear-build-words' clips and
// "That's cot." lines are see-say-words' clips, referenced by path so one recording serves every activity.
//   node tools/build-narration-hear-sounds-say-word.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const bank = read("shared/data/words-cvc.json");
const words = read("hear-build-words/narration/manifest.json");
const ssw = read("see-say-words/narration/manifest.json");
const outPath = path.join(root, "hear-sounds-say-word/narration/manifest.json");

const line = (key, text, contexts, group = "generic") => ({ key, text, tts_text: text, audio: `audio/${key.replace(/\./g, "_")}.mp3`, source: "kokoro", contexts, group });
const NUM = ["", "", "", "three", "four", "five", "six", "seven"];
const utterances = [
  line("intro", "Listen to the sounds. Say the word.", ["activity start (guided, independent)"]),
  line("intro_model", "Listen. I put the sounds together.", ["activity start (model)"]),
  line("together_model", "Now I put them together.", ["model phase: before the blended word"]),
  line("prompt", "What's the word?", ["re-prompt after a silent window (R-9); identical wording every time (A-8)"]),
  line("again", "Say it again.", ["first try not recognised: a neutral retry (SR-2)"]),
  line("smooth", "Smooth the sounds together.", ["says the parts without merging (family error pattern): then the sounds closer together"], "rule"),
  line("vowel", "Listen to this sound.", ["wrong vowel (family error pattern): the vowel alone, then the sounds"], "rule"),
  line("listen", "Listen again.", ["demonstration: the sounds, then the word"]),
  line("together", "Let's do it together.", ["second miss (M-13, TN language bank)"]),
  line("your_turn", "Your turn.", ["after the word is modelled: the child says it"]),
  line("tap_prompt", "Tap the word the sounds make.", ["tap step (R-7, SR-9), after the three words"]),
  line("tap_it", "Tap it.", ["tap step, after a wrong tap and the correction"]),
  line("switch_tap", "We'll tap the words instead.", ["the run switches to tapping (SR-8)"]),
  line("stop_now", "That's all for now.", ["3-minute ceiling (AC-3)"]),
  ...[3, 4, 5, 6, 7].map((n) => line(`done.${n}`, `That's all ${NUM[n]}.`, ["activity complete; factual, no praise (TN-2, TN-3)"])),
];
for (const u of words.utterances.filter((u) => u.key.startsWith("word.")))
  utterances.push({ key: u.key, text: u.text, tts_text: u.tts_text, audio: `../../hear-build-words/narration/${u.audio}`, source: u.source, shared_from: "hear-build-words", contexts: ["the blended word: confirmation, demonstration, tap option"], group: "word", caption: false });
for (const u of ssw.utterances.filter((u) => u.key.startsWith("heard.")))
  utterances.push({ ...u, audio: `../../see-say-words/narration/${u.audio}`, shared_from: "see-say-words", contexts: ["agreed wrong blend: names the word said"] });
const manifest = {
  schema: "narration/v1", activity: "hear-sounds-say-word", version: "1.0.0", language: "en-US",
  voice: { engine: "Kokoro-82M v1.0 (ONNX, q8), generated offline by tools/generate-narration.mjs", voice: "af_heart", speed: 0.9, phonemes: "misaki",
    note: "Tutor lines only. Sounds are Otto's recordings (shared/sounds); words and 'That's …' lines are shared clips." },
  rules: ["NA-1", "NA-6", "NA-7", "NA-8", "NA-10", "TN-9", "A-8"],
  utterances,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(`${utterances.length} utterances → ${path.relative(root, outPath)}`);
