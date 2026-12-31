#!/usr/bin/env node
// Build hear-change-say-word/narration/manifest.json (PHO-27/26/25 Hear Word, Hear Change, Say Word: substitute, add, delete).
// Tutor lines: Kokoro af_heart 0.9, misaki (same as the other activities). Words are hear-build-words' clips and
// "That's cot." lines are see-say-words' clips, referenced by path so one recording serves every activity.
// The sounds in "Change /s/ to /r/" are Otto's recordings (shared/sounds), played between "Change" and "to".
//   node tools/build-narration-hear-change-say-word.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const words = read("hear-build-words/narration/manifest.json");
const ssw = read("see-say-words/narration/manifest.json");
const outPath = path.join(root, "hear-change-say-word/narration/manifest.json");

const line = (key, text, contexts, group = "generic") => ({ key, text, tts_text: text, audio: `audio/${key.replace(/\./g, "_")}.mp3`, source: "kokoro", contexts, group });
const NUM = ["", "", "", "three", "four", "five", "six", "seven"];
const utterances = [
  line("intro", "Change one sound. Say the new word.", ["activity start (guided, independent)"]),
  line("intro_model", "Listen. I change one sound.", ["activity start (model)"]),
  line("say", "Say", ["guided: 'Say' + the first word; the child says it (rehearsal, not scored)"]),
  // Kokoro's own "ʧˈAnʤ" swallows the final /dʒ/ ("chain"); d + ʒ written apart sounds whole (Otto chose it 2026-12-22).
  { ...line("change", "Change", ["the change: 'Change' + old sound (Otto) + 'to' + new sound (Otto)"]), phonemes_override: "ʧˈAndʒ", phonemes_raw: true },
  line("to", "to", ["the change: between the old and the new sound"]),
  line("intro_add", "Add one sound. Say the new word.", ["activity start, op=add (PHO-26)"]),
  line("intro_model_add", "Listen. I add one sound.", ["activity start, op=add, model"]),
  line("intro_delete", "Take away one sound. Say the new word.", ["activity start, op=delete (PHO-25)"]),
  line("intro_model_delete", "Listen. I take away one sound.", ["activity start, op=delete, model"]),
  line("add", "Add", ["op=add: 'Add' + the new sound (Otto) + 'to the start.' / 'to the end.'"]),
  line("to_start", "to the start.", ["op=add: after the new sound"]),
  line("to_end", "to the end.", ["op=add: after the new sound"]),
  line("without", "Say it without", ["op=delete: 'Say it without' + the sound (Otto)"]),
  line("prompt", "What's the new word?", ["after the change; re-prompt after a silent window (R-9); identical wording every time (A-8)"]),
  line("again", "Say it again.", ["first try not recognised: a neutral retry (SR-2)"]),
  line("listen", "Listen.", ["demonstration with beads: the word, its sounds, the change, the new sounds"]),
  line("new_word_is", "The new word is", ["demonstration and model: before the new word"]),
  line("together", "Let's do it together.", ["second miss (M-13, TN language bank)"]),
  line("your_turn", "Your turn.", ["after a demonstration: the child says the new word"]),
  line("tap_prompt", "Tap the new word.", ["tap step (R-7, SR-9), after the three words"]),
  line("tap_it", "Tap it.", ["tap step, after a wrong tap and the demonstration"]),
  line("switch_tap", "We'll tap the words instead.", ["the run switches to tapping (SR-8)"]),
  line("stop_now", "That's all for now.", ["3-minute ceiling (AC-3)"]),
  ...[3, 4, 5, 6, 7].map((n) => line(`done.${n}`, `That's all ${NUM[n]}.`, ["activity complete; factual, no praise (TN-2, TN-3)"])),
];
for (const u of words.utterances.filter((u) => u.key.startsWith("word.")))
  utterances.push({ key: u.key, text: u.text, tts_text: u.tts_text, audio: `../../hear-build-words/narration/${u.audio}`, source: u.source, shared_from: "hear-build-words", contexts: ["first word, new word, tap option"], group: "word", caption: false });
for (const u of ssw.utterances.filter((u) => u.key.startsWith("heard.")))
  utterances.push({ ...u, audio: `../../see-say-words/narration/${u.audio}`, shared_from: "see-say-words", contexts: ["agreed wrong word: names the word said"] });
const manifest = {
  schema: "narration/v1", activity: "hear-change-say-word", version: "1.1.0", language: "en-US",
  voice: { engine: "Kokoro-82M v1.0 (ONNX, q8), generated offline by tools/generate-narration.mjs", voice: "af_heart", speed: 0.9, phonemes: "misaki",
    note: "Tutor lines only. Sounds are Otto's recordings (shared/sounds); words and 'That's …' lines are shared clips." },
  rules: ["NA-1", "NA-6", "NA-7", "NA-8", "NA-10", "TN-9", "A-8"],
  utterances,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(`${utterances.length} utterances → ${path.relative(root, outPath)}`);
