# Word Chain: Change a Letter, Read the New Word (DEC-23)

Activity Corpus **DEC-23 See Word Chain, Tap Changed Grapheme, Say New Word** (Decoding › Visual, Tactile, Speech ›
See, Tap, Say), the Word Building routine (Beck & Beck; McCandliss et al., 2003).

The chain is built at run time from `shared/data/words-cvc.json` (or `words-blends.json` with `pattern=longer`): 5–8
words (`length=`, default 6), each one letter away from the last. The changed position moves around the word, and no two
changes in a row are in the same place when the word bank allows it. Words on `shared/data/speech-excluded-words.json`
are never used, and neither are links the recognizer can't tell apart (final voicing, f/v at the start, e/i before
m/n), since the child's main error is reading the previous word again. `units=sat,sit,sip,tip,top` sets the chain.

## What the tutor does, and what the page does

| Tutor | This page |
|---|---|
| Builds the first word; the child reads it | The word on a card: "Read the word." The microphone opens. |
| Swaps one letter tile | "Watch." One letter turns over and becomes the new letter. |
| "What changed?" The child points | "Tap the letter that changed." The first touch counts. Right: tone, and that letter's sound (Otto). Wrong or no tap: "This letter changed." It is ringed and sounded. |
| The child reads the new word | "Read the new word." Right: tone. |
| Reads the previous word (family error pattern) | First miss: "Say it again." Same old word twice: "That's sat." The changed letter is ringed and sounded. "Read it again." |
| Other misreading | "That's sap." "Listen to the sounds." Each letter is sounded with the misread one ringed, then the word. "Read it again." |
| Second miss | "Let's do it together." The word comes back once at the end ("Let's read these again."). |
| Unclear | Never an error: three discs say the new word, the previous word and one more, and the child taps "the word you see" (See, Hear, Tap fallback). |
| Silence | The prompt once more; then the letter sounds and the word, "Your turn." |

Phases (corpus family): **model** (the page shows and sounds the changed letter, then reads the new word; the child
says it, logged only), **guided** (a sound dot under each letter: while reading, a tap plays that letter's sound,
logged as a hint; the words read so far stay in a row above the card), **independent** (no dots, no row: the change is
spotted from memory, as with real tiles). `heard=1` in guided adds the "heard" box. The completion screen shows the
chain.

The active time ceiling is 4 minutes instead of AC-3's 3, because a 6–8 word chain plus the review takes longer
(declared in the manifests).

## Run it

```
word-chain/?phase=guided
word-chain/?phase=guided&heard=1
word-chain/?phase=independent
word-chain/?phase=model
word-chain/?phase=guided&pattern=longer
word-chain/?speech=off
```

Tests: `node tools/test/word-chain.mjs` (scripted recognizer: proves the flow, not recognition quality).
Narration: `node tools/build-narration-word-chain.mjs` then `node tools/generate-narration.mjs --activity word-chain`.
20 new Kokoro tutor lines; words and "That's …" lines are shared clips.
