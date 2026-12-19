# See the Word, Say the Word (DEC-09)

Activity Corpus **DEC-09 See Word, Say Word** (Decoding Knowledge › Speech › See, Say).
Word Units: the 143 VC/CVC short-vowel words in `shared/data/words-cvc.json` (approved by Otto 2026-11-22; no q, no x).
This replaces the October standalone build (`activities/see-say-decodable-words`, never published): same corpus entry,
now on the shared library, the approved word bank, the shared speech listener and the recorded voices.

## What the tutor does, and what the page does

| Tutor with word cards | This page |
|---|---|
| Holds up "cat" | Shows the word. In guided, a sound dot sits under each letter and tapping a letter plays its sound (Otto's voice; logged as a hint). The microphone turns on (green microphone); nothing is said, so the child's reading is never talked over. |
| Child reads it | The word is accepted from any interim or final result at any rank, including "the cat", "cot… cat" (self-correction), or sounded out then blended ("c-a-t, cat"). Confirmation: tone and a sage card. |
| Silence | "Read the word." once after 9 s, then a no-response: "Listen to the sounds.", each letter lights with its sound, the word, "Your turn." Never an error and not requeued (pedagogy decision 2). |
| Child sounds it out but doesn't blend | "Say the whole word." once (a hint, R-8). |
| Child misreads | First miss: "Say it again." (neutral, because one capture can't tell a misreading from a misheard word). If the second try hears the **same** word: "That's cot." (or "Look at every letter." for a first-letter guess or a word outside the lexicon), "Listen to the sounds." tap-through with the misread letter ringed in marigold, then "Read it again." (F-12). |
| Second miss | "Let's do it together.", the tap-through and the word, "Your turn." (the echo is logged, not scored). The word comes back later in the run. |
| Unclear | Two tries that disagree, or a contrast speakers and recognizers blur (hid/hit, pen/pin), are **uncertain**, never an error: the tap step follows. |

**Tap step** (the family's declared fallback, SR-9): three round speaker discs, never printed. Each lights in turn as
its word is spoken, then "Tap the word you see." A tap commits on touch-down (tactile spec). Options are the word plus
two bank neighbours one letter away (vowel, first or last sound, b/d/p), never an ambiguous pair. A wrong tap gets the
tap-through and "Tap it." The whole run taps when the link says `speech=off`, the browser has no recognizer, the
microphone is refused, the recognizer reports a fatal error, or two items in a row end unclear (SR-8).

After two misreadings in a row a word the child already read comes next (M-13, decision 6). Ceiling 3 minutes (AC-3).

**Show what was heard** (`heard=1`, guided only, Otto 2026-12-16): a dashed box beside the card shows the word the
scorer read from each interim and final result, letters that differ from the printed word underlined (dashed). It turns
sage when the reading matches; sounded-out letters show as "c a t". It clears when the microphone opens for a new try.
`heard_display: true` is stamped on the start record and every item.

**Words speech can't catch.** Targets never include words in `shared/data/speech-excluded-words.json` (let, lit so
far; Otto 2026-12-19), whether drawn or listed in `units=`. They stay in the lexicon and can still be spoken tap options.

## Scoring (shared/js/speech-capture.js, word section)

- `wordTokens`: lower case, punctuation dropped, digits as words, recognizer variants mapped (son→sun, 10→ten, U.S.→us,
  and→an, caught→cot…; list in `shared/data/word-reading-lexicon.json`).
- `readWordAlternative`: the reading is the last non-filler word; two or more single letters with no word = segmented.
- `classifyMisreading`: vowel, initial, final, reversal (b/d/p, tip→pit), insertion, omission, first-letter guess,
  unrelated; `ambiguous` for final voicing and e/i before m or n.
- `decideWordItem`: correct on either try; incorrect only when both tries heard the same real word and the contrast is
  not ambiguous; silence twice = no-response; anything else uncertain.
- `attemptWith`: the half-duplex try from the speech spec, with a pluggable scorer; continuous recognizer sessions
  (Otto's Chrome run returned no text for single-utterance sessions).

## Run it

```
see-say-words/?phase=guided                 # 5 words across the five short vowels
see-say-words/?phase=independent&pattern=cvc-i
see-say-words/?units=cat,dig,hen,sun&phase=guided
see-say-words/?speech=off                   # tap version, no microphone
see-say-words/?phase=guided&heard=1         # guided + a box showing the word the recognizer heard
```

Narration: `node tools/build-narration-see-say-words.mjs`, then `node tools/generate-narration.mjs --activity see-say-words`
(Kokoro af_heart 0.9, misaki phonemes). "That's cot." is one clip per lexicon word (NA-7, never stitched). The words
themselves are hear-build-words' clips, so one recording per word serves both activities.
Test: `node tools/test/see-say-words.mjs` (scorer in Node, then six browser runs with a scripted recognizer).

## Not verified

The recognizer is scripted in the tests. Nothing here shows how well Chrome hears a child, or Otto, reading short
words; that needs a real run in Chrome. The new "That's …" clips have not been heard by a person.

## Open for Otto

1. The neutral first retry ("Say it again.") instead of naming the misreading at once.
2. The 202-word lexicon and the variant list (draft; grow it from real runs).
3. Speaker discs commit on touch-down; the October build played a word on the first tap and chose on the second.
4. Guided sound dots count as a scaffold, so guided items are never mastery-eligible (same rule as ENC-10's boxes).
