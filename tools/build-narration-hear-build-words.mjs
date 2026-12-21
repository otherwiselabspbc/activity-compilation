#!/usr/bin/env node
// Build hear-build-words/narration/manifest.json from the shared word bank (shared/data/words-cvc.json).
// Every line is one complete utterance (NA-7) with a stable key (NA-10). Word prompts are the bare word, as a
// tutor dictates it; they are Kokoro for now and are meant to be replaced one by one by Otto's own recordings
// (decided 2026-12-14): drop the recording at the same audio path and set "source": "recording" on that line.
// Re-running this script keeps any line already marked "source": "recording".
//   node tools/build-narration-hear-build-words.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bank = JSON.parse(fs.readFileSync(path.join(root, "shared/data/words-cvc.json"), "utf8"));
const outPath = path.join(root, "hear-build-words/narration/manifest.json");
let previous = new Map();
try { previous = new Map(JSON.parse(fs.readFileSync(outPath, "utf8")).utterances.map((u) => [u.key, u])); } catch { /* first build */ }

const line = (key, text, contexts, group = "generic", extra = {}) => ({
  key, text, tts_text: extra.tts_text || text, audio: `audio/${key.replace(/\./g, "_")}.mp3`, source: "kokoro", contexts, group, ...extra,
});
const NUM = ["", "", "", "three", "four", "five", "six", "seven"];
const utterances = [
  line("intro", "Listen, then build the word.", ["activity start (guided, independent)"]),
  line("intro_model", "Watch, then build the word.", ["activity start (model)"]),
  line("watch", "Watch me build it.", ["demonstration after an error, model phase (F-12)"]),
  line("your_turn", "Your turn.", ["after a demonstration, before the child builds again"]),
  line("listen_tiles", "Listen to your tiles.", ["verification: the child's spelling is read back as written, sound by sound (F-1)"]),
  line("check_first", "Listen for the first sound.", ["F-10 substitution in the first position"], "rule"),
  line("check_middle", "Listen for the middle sound.", ["F-10 substitution in the middle position"], "rule"),
  line("check_last", "Listen for the last sound.", ["F-10 substitution in the last position"], "rule"),
  line("check_order", "Check the order of the sounds.", ["F-10 reversal / transposition: right tiles, wrong order"], "rule"),
  line("missing", "A sound is missing.", ["F-10 omission"], "rule"),
  line("extra", "There is an extra sound.", ["F-10 insertion"], "rule"),
  line("plausible.c", "This word spells that sound with c.", ["F-10 phonetically plausible: k written for c"], "rule"),
  line("plausible.k", "This word spells that sound with k.", ["F-10 phonetically plausible: c written for k"], "rule"),
  line("together", "Let's do it together.", ["second error on the same item (PEDAGOGY M-13, Vision TN language bank)"]),
  line("stop_now", "That's all for now.", ["3-minute ceiling reached (Vision AC-3)"]),
  ...[3, 4, 5, 6, 7].map((n) => line(`done.${n}`, `That's all ${NUM[n]}.`, ["activity complete; factual, no praise (TN-2, TN-3)"])),
];
// Longer words (words-blends.json, approved 2026-12-21) live here too, so there is one recording per word for every
// activity; hear-build-words itself only dictates words from words-cvc.json.
const blends = JSON.parse(fs.readFileSync(path.join(root, "shared/data/words-blends.json"), "utf8"));
for (const [p, def] of [...Object.entries(bank.patterns), ...Object.entries(blends.patterns)]) {
  for (const w of def.words) utterances.push(line(`word.${w}`, w, [`dictated word, prompt and replay (${p})`], "word", { tts_text: `${w}.`, pattern: p, caption: false }));
}
for (const u of utterances) {
  const old = previous.get(u.key);
  if (old?.source === "recording") Object.assign(u, { source: "recording", audio: old.audio, recorded_by: old.recorded_by });
}
const manifest = {
  schema: "narration/v1",
  activity: "hear-build-words",
  version: "1.0.0",
  language: "en-US",
  voice: {
    engine: "Kokoro-82M v1.0 (ONNX, q8), generated offline by tools/generate-narration.mjs",
    voice: "af_heart",
    speed: 0.9,
    phonemes: "misaki",
    note: "Same voice and speed as hear-see-tap-letters. Words are Kokoro until Otto records them (source: recording). Letter sounds are not narration: they are Otto's recordings in shared/sounds/ (stimulus voice).",
  },
  rules: ["NA-1", "NA-6", "NA-7", "NA-8", "NA-10", "TN-9", "A-8"],
  utterances,
};
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(`${utterances.length} utterances → ${path.relative(root, outPath)}`);
