#!/usr/bin/env node
// Build hear-sound-tap-letters/narration/manifest.json (ENC-01, Hear Letter Sound, Tap Letter).
//
// These are the tutor's lines only, in the Kokoro narration voice (af_heart, 0.9, misaki phonemes). The stimulus,
// each letter's sound, is NOT narration: it is Otto's recording in shared/sounds/ and is played on its own, never
// stitched into a sentence (NA-7). No line names a letter, so the child never hears a letter name in an activity
// about letter sounds; the same lines serve every letter (A-8: identical wording for an identical interaction).
//   node tools/build-narration-hear-sound-tap-letters.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outPath = path.join(root, "hear-sound-tap-letters/narration/manifest.json");

const line = (key, text, contexts, group = "generic") => ({
  key, text, tts_text: text, audio: `audio/${key.replace(/\./g, "_")}.mp3`, source: "kokoro", contexts, group,
});
const NUM = ["", "", "", "three", "four", "five", "six", "seven"];
const utterances = [
  line("intro", "Listen to the sound. Tap its letter.", ["activity start; the first sound follows on its own"]),
  line("yours", "Listen to the letter you tapped.", ["verification after a wrong tap: the tapped letter's sound follows (PEDAGOGY F-1)"], "feedback"),
  line("close_sound", "Those two sounds are close.", ["elaboration when the tapped letter's sound is near the target's (b/p, m/n, e/i)"], "feedback"),
  line("close_shape", "Those two letters look alike.", ["elaboration when the tapped letter looks like the target (b/d, n/h)"], "feedback"),
  line("close_both", "They look alike and sound alike.", ["elaboration when the tapped letter both looks and sounds like the target (b/p, b/d)"], "feedback"),
  line("this_one", "Listen to this letter.", ["demonstration: pointer on the right card, its sound follows (F-12)", "model support after two consecutive errors (M-13)", "after a second timeout (R-9)"], "feedback"),
  line("your_turn", "Your turn.", ["after a demonstration, before the sound is played again for the child to tap"]),
  line("together", "Let's do it together.", ["second error on the same item (PEDAGOGY M-13, Vision TN language bank)"]),
  line("stop_now", "That's all for now.", ["3-minute ceiling reached (Vision AC-3)"]),
  ...[3, 4, 5, 6, 7].map((n) => line(`done.${n}`, `That's all ${NUM[n]}.`, [`completion with ${n} units; factual, no praise (TN-2, TN-3)`])),
];
const manifest = {
  schema: "narration/v1",
  activity: "hear-sound-tap-letters",
  version: "1.0.0",
  language: "en-US",
  voice: {
    engine: "Kokoro-82M v1.0 (ONNX, q8), generated offline by tools/generate-narration.mjs",
    voice: "af_heart",
    speed: 0.9,
    phonemes: "misaki",
    note: "Same voice and speed as hear-see-tap-letters and hear-build-words. Letter sounds are not narration: they are Otto's recordings in shared/sounds/ (stimulus voice).",
  },
  rules: ["NA-1", "NA-6", "NA-7", "NA-8", "NA-10", "TN-9", "A-8"],
  utterances,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(`${utterances.length} utterances → ${path.relative(root, outPath)}`);
