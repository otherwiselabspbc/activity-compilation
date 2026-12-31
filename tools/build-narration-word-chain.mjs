#!/usr/bin/env node
// Build word-chain/narration/manifest.json (DEC-23 See Word Chain, Tap Changed Grapheme, Say New Word).
// Tutor lines: Kokoro af_heart 0.9, misaki (same as the other activities). Words are hear-build-words' clips and
// "That's cot." lines are see-say-words' clips, referenced by path so one recording serves every activity.
// Letter sounds are Otto's recordings (shared/sounds).
//   node tools/build-narration-word-chain.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const words = read("hear-build-words/narration/manifest.json");
const ssw = read("see-say-words/narration/manifest.json");
const outPath = path.join(root, "word-chain/narration/manifest.json");

const line = (key, text, contexts, group = "generic") => ({ key, text, tts_text: text, audio: `audio/${key.replace(/\./g, "_")}.mp3`, source: "kokoro", contexts, group });
const utterances = [
  line("intro", "Read each word. Watch one letter change.", ["activity start (guided, independent)"]),
  line("intro_model", "Watch. One letter changes each time.", ["activity start (model)"]),
  line("read_first", "Read the word.", ["first word of the chain; re-prompt after silence (A-8: same wording)"]),
  line("watch", "Watch.", ["before one letter changes"]),
  line("tap_changed", "Tap the letter that changed.", ["after the change (corpus: tap the changed grapheme)"]),
  line("this_changed", "This letter changed.", ["wrong or no tap on the changed letter; model phase: then its sound (Otto)"]),
  line("read_new", "Read the new word.", ["after the change; re-prompt after silence (A-8: same wording)"]),
  line("again", "Say it again.", ["first try not recognised: a neutral retry (SR-2)"]),
  line("whole", "Say the whole word.", ["read sound by sound without blending"]),
  line("listen", "Listen to the sounds.", ["tap-through: each letter's sound, then the word"]),
  line("reread", "Read it again.", ["after the changed letter is shown or the tap-through; review words"]),
  line("together", "Let's do it together.", ["second miss (M-13, TN language bank)"]),
  line("your_turn", "Your turn.", ["after a model: the child says the word"]),
  line("tap_prompt", "Tap the word you see.", ["tap step (R-7, SR-9), after the three words"]),
  line("tap_it", "Tap it.", ["tap step, after a wrong tap and the correction"]),
  line("switch_tap", "We'll tap the words instead.", ["the run switches to tapping (SR-8)"]),
  line("review", "Let's read these again.", ["end of the chain: missed words come back once"]),
  line("model_new", "Here is the new word.", ["model phase: before the new word's tap-through"]),
  line("stop_now", "That's all for now.", ["time ceiling"]),
  line("done", "That's the whole chain.", ["activity complete; factual, no praise (TN-2, TN-3)"]),
];
for (const u of words.utterances.filter((u) => u.key.startsWith("word.")))
  utterances.push({ key: u.key, text: u.text, tts_text: u.tts_text, audio: `../../hear-build-words/narration/${u.audio}`, source: u.source, shared_from: "hear-build-words", contexts: ["tap-through, tap option"], group: "word", caption: false });
for (const u of ssw.utterances.filter((u) => u.key.startsWith("heard.")))
  utterances.push({ ...u, audio: `../../see-say-words/narration/${u.audio}`, shared_from: "see-say-words", contexts: ["agreed misreading: names the word said"] });
const manifest = {
  schema: "narration/v1", activity: "word-chain", version: "1.0.0", language: "en-US",
  voice: { engine: "Kokoro-82M v1.0 (ONNX, q8), generated offline by tools/generate-narration.mjs", voice: "af_heart", speed: 0.9, phonemes: "misaki",
    note: "Tutor lines only. Letter sounds are Otto's recordings (shared/sounds); words and 'That's …' lines are shared clips." },
  rules: ["NA-1", "NA-6", "NA-7", "NA-8", "NA-10", "TN-9", "A-8"],
  utterances,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(`${utterances.length} utterances → ${path.relative(root, outPath)}`);
