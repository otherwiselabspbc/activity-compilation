# Hear the Sound, Tap the Letter (ENC-01)

Activity Corpus **ENC-01 Hear Letter Sound, Touch Letter** (Encoding Knowledge › Tactile, Audio › Hear, Touch). Middle K.
Units: Letter-Sounds : Letter-Symbols, every Group 1 letter but q (c and k share /k/, x is /ks/). Default set: s a t p i n.
The child never has to speak.

## What the tutor does, and what the page does

| Tutor with letter cards | This page |
|---|---|
| Lays out a few cards and says a sound: "/m/." | Shows 3 cards (guided) or 4 (independent) and plays the sound in Otto's recorded voice, on its own. The speaker button plays it again, unlimited. |
| Child points to a card | The first tap is the answer (E-SELECT). |
| Right: the tutor confirms | Tone, and the sound again while the card is marked. |
| Wrong: says what the chosen card says, says why they're close, points to the right card and says its sound, child points again | "Listen to the letter you tapped." and that letter's sound; then ONE line: "Those two sounds are close." / "Those two letters look alike." / "They look alike and sound alike."; then "Listen to this letter." with the pointer on the right card and its sound; then "Your turn." and the sound. A second miss becomes "Let's do it together." with only the right card live. The sound comes back later in the run. |

No line ever names a letter: a letter name in an activity about letter sounds is a distraction, and the card already shows the symbol.

Phases (the corpus family has guided and independent only):

- **guided**: 3 cards; distractors far from the target (neither look-alike nor sound-alike) whenever the unit set allows.
- **independent**: 4 cards; look-alike and sound-alike letters weighted up so the choice is diagnostic (PEDAGOGY F-9).

Letters that share a sound (c, k) are never shown together, because both would be right. After two misses in a row, the next
item starts with a demonstration (M-13). Silence: the sound again after 6 s, then a demonstration after 6 s more (R-9, never
scored as an error). A tap faster than 0.9 s that is wrong is treated as a guess: the pace slows and there is no elaboration (F-11).

## Error taxonomy (PEDAGOGY F-8)

| Class | Example | Elaboration |
|---|---|---|
| sound | /m/ → n, /e/ → i | "Those two sounds are close." |
| visual | /n/ → h | "Those two letters look alike." |
| visual_sound | /b/ → p, /b/ → d | "They look alike and sound alike." |
| other | /s/ → a | none (verification and demonstration only) |

Sound confusions are a draft in `shared/data/letter-sound-confusions.json` (voicing pairs b/p d/t g/k f/v s/z, m/n, neighbouring
short vowels, r/w/l). Shape confusions come from `shared/data/letters-group1.json`, as in ORT-17.

## Voices and audio

- Letter sounds (the stimulus): Otto's own recordings, quick form, level-matched, in `shared/sounds/otto/`. This activity added
  `ph_ks.mp3` for x from Otto's approved clip, matched to the others' level; it sits under `letter_more` in the sound manifest
  so hear-build-words' tile trays don't change.
- Tutor lines: Kokoro-82M, af_heart, speed 0.9, misaki phonemes (14 lines). `narration/generated.json` lists the phonemes.

## Build

```sh
node tools/build-narration-hear-sound-tap-letters.mjs                          # manifest
(cd tools && node generate-narration.mjs --activity hear-sound-tap-letters)   # missing clips only
node tools/check-narration.mjs --activity hear-sound-tap-letters
node tools/test/hear-sound-tap-letters.mjs                                     # Node + headless Chromium
```

## Not yet checked

- Nobody has listened to the 14 Kokoro lines or to the x clip in place. The phonemes look right; a human must check by ear.
- The sound-confusion pairs and the default letters (s a t p i n) are drafts for Otto to confirm.
- Tested in headless Chromium with simulated taps, not on a tablet with a finger.
- Cards use Andika, not the ball-and-stick stroke files (the shared display module isn't built yet).
