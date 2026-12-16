#!/usr/bin/env node
// Build see-say-words/narration/manifest.json (DEC-09 See Word, Say Word).
// Tutor lines and "That's cot." (one per lexicon word, NA-7: a whole sentence per clip, never stitched) are Kokoro
// af_heart at 0.9 with misaki phonemes, like hear-build-words. The words themselves are NOT re-recorded here: the
// tap step and the demonstration play hear-build-words' word clips, so when Otto records a word it changes in both.
//   node tools/build-narration-see-say-words.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bank = JSON.parse(fs.readFileSync(path.join(root, "shared/data/words-cvc.json"), "utf8"));
const lexicon = JSON.parse(fs.readFileSync(path.join(root, "shared/data/word-reading-lexicon.json"), "utf8"));
const wordsManifest = JSON.parse(fs.readFileSync(path.join(root, "hear-build-words/narration/manifest.json"), "utf8"));
const outPath = path.join(root, "see-say-words/narration/manifest.json");

const line = (key, text, contexts, group = "generic", extra = {}) => ({
  key, text, tts_text: extra.tts_text || text, audio: `audio/${key.replace(/\./g, "_")}.mp3`, source: "kokoro", contexts, group, ...extra,
});
const NUM = ["", "", "", "three", "four", "five", "six", "seven"];
const utterances = [
  line("intro", "Read each word out loud.", ["activity start, speech"]),
  line("intro_tap", "Listen, then tap the word you see.", ["activity start, no microphone (SR-9 fallback for the whole run)"]),
  line("prompt", "Read the word.", ["re-prompt after a silent first window (R-9); identical wording every time (A-8)"]),
  line("again", "Say it again.", ["first try not recognised as the word: a neutral retry that claims nothing (SR-2)"]),
  line("whole", "Say the whole word.", ["sounded out or spelled, not blended: a hint, not an error (R-8)"]),
  line("look", "Look at every letter.", ["agreed misreading that is not a lexicon word, or a first-letter guess"], "rule"),
  line("listen", "Listen to the sounds.", ["before the tap-through: each letter lights with its sound, then the word (F-12)"]),
  line("reread", "Read it again.", ["after the tap-through: the child re-reads (F-12 reproduction)"]),
  line("together", "Let's do it together.", ["second miss on the same word (PEDAGOGY M-13, Vision TN language bank)"]),
  line("your_turn", "Your turn.", ["after the word is modelled: the child says it (not scored)"]),
  line("tap_prompt", "Tap the word you see.", ["tap step, after the three words are spoken (SR-9)"]),
  line("tap_it", "Tap it.", ["tap step, after a wrong tap and the correction"]),
  line("switch_tap", "We'll tap the words instead.", ["the run switches to tapping (no microphone, or too many unclear tries; SR-8)"]),
  line("stop_now", "That's all for now.", ["3-minute ceiling reached (Vision AC-3)"]),
  ...[3, 4, 5, 6, 7].map((n) => line(`done.${n}`, `That's all ${NUM[n]}.`, ["activity complete; factual, no praise (TN-2, TN-3)"])),
];
for (const w of lexicon.words) utterances.push(line(`heard.${w}`, `That's ${w}.`, ["agreed misreading: names the word the child read (F-1 verification)"], "heard", { caption: false }));
// Word clips: borrowed from hear-build-words (one recording per word for the whole compilation).
const wordLines = new Map(wordsManifest.utterances.filter((u) => u.key.startsWith("word.")).map((u) => [u.key, u]));
for (const [p, def] of Object.entries(bank.patterns)) for (const w of def.words) {
  const src = wordLines.get(`word.${w}`);
  if (!src) throw new Error(`hear-build-words has no clip for ${w}`);
  utterances.push({ key: `word.${w}`, text: w, tts_text: src.tts_text, audio: `../../hear-build-words/narration/${src.audio}`, source: src.source, shared_from: "hear-build-words", contexts: [`the word itself: tap-step option, demonstration (${p})`], group: "word", pattern: p, caption: false });
}
const manifest = {
  schema: "narration/v1",
  activity: "see-say-words",
  version: "1.0.0",
  language: "en-US",
  voice: {
    engine: "Kokoro-82M v1.0 (ONNX, q8), generated offline by tools/generate-narration.mjs",
    voice: "af_heart",
    speed: 0.9,
    phonemes: "misaki",
    note: "Same voice and speed as hear-build-words. Word clips are shared with hear-build-words (Kokoro until Otto records them). Letter sounds are Otto's recordings in shared/sounds/.",
  },
  rules: ["NA-1", "NA-6", "NA-7", "NA-8", "NA-10", "TN-9", "A-8"],
  utterances,
};
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(`${utterances.length} utterances → ${path.relative(root, outPath)}`);
