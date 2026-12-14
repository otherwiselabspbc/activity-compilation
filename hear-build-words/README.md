# Hear the Word, Build the Word (ENC-10)

Activity Corpus **ENC-10 Hear Word, Build Word from Letter Tiles** (Encoding Knowledge › Tactile, Audio › Hear, Build).
Word Units: the 143 VC/CVC short-vowel words in `shared/data/words-cvc.json` (approved by Otto 2026-11-22; no q, no x).
The child never has to speak.

## What the tutor does, and what the page does

| Tutor with letter tiles | This page |
|---|---|
| Says the word: "cat." | Plays the word (no printed caption, so the spelling isn't given away). The speaker button replays it, unlimited. |
| Child pulls tiles down, saying each sound | Tapping a tray tile puts a copy on the line and plays its sound in Otto's voice. Tapping a tile on the line takes it off. |
| Child says "done" | The child taps the round check button. In guided, it appears once every box is filled. |
| Right: the tutor confirms | Tone, the tiles read back sound by sound, then the word. |
| Wrong: reads it back exactly as built, points to the sound that went wrong, builds it, child builds it again | "Listen to your tiles." with each tile's sound in turn, then ONE line chosen by the F-10 rule, then "Watch me build it." and a demonstration, then "Your turn." A second miss becomes "Let's do it together." (the next tile is pointed to). The word comes back later in the run. |

Phases: **model** (the page builds it, then the child builds it with each tile pointed to; not scored), **guided** (one box per sound,
5-tile tray), **independent** (open line, 7–8-tile tray). After two misses in a row, the next word is modeled first (M-13).
Silence: the word again after 15 s, then a demonstration and building together after 15 s more (R-9, never scored as an error).

## Error taxonomy (PEDAGOGY F-10, scored by rule in `scoring.js`)

| Class | Example (target cat) | Line after the read-back |
|---|---|---|
| substitution (first / middle / last) | bat, cut, cap | "Listen for the middle sound." then the word, then the sound alone |
| substitution_multiple | dog | first differing position, as above; flagged `taxonomy_review` |
| order (reversal / transposition) | tac, act | "Check the order of the sounds." |
| omission | ct | "A sound is missing." |
| insertion | catt | "There is an extra sound." |
| phonetically plausible | kat (and cid for kid) | "This word spells that sound with c." |

A spelling with at least one letter in the right place is `outcome: "partial"` (R-8), with `positions_correct` / `positions_total`.
A wrong spelling finished very fast is flagged `fast_wrong` and the pace slows (F-11), but the elaboration is still given.

## Voices and audio

- Instructions and dictated words: Kokoro-82M, af_heart, speed 0.9 (same as ORT-17 and ORT-11), with the espeak → misaki
  phoneme fix (`voice.phonemes: "misaki"`). `narration/generated.json` lists the phonemes each clip was made from.
- Letter sounds: Otto's own recordings (quick form), level-matched to the Kokoro narration, in `shared/sounds/otto/`.
- **Swapping in Otto's recordings of the words:** save each one over `narration/audio/word_<word>.mp3` and set
  `"source": "recording"` on that line in `narration/manifest.json`. The generator and the manifest builder never touch those lines.

## Build

```sh
node tools/build-narration-hear-build-words.mjs                         # manifest from the word bank
(cd tools && node generate-narration.mjs --activity hear-build-words)  # missing clips only
node tools/test/hear-build-words.mjs                                    # Node + headless Chromium
```

## Not yet checked

- Nobody has listened to the clips. The phoneme strings look right, but a human must check by ear.
- Tested in headless Chromium with simulated taps, not on a tablet with a finger.
- Tiles use Andika, not the ball-and-stick stroke files (the shared display module isn't built yet).
