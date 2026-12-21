# Hear the Sounds, Say the Word (PHO-17)

Activity Corpus **PHO-17 Hear Sounds, Say Word (Blending Phonemes)** (Phonological Knowledge › Audio, Speech › Hear, Say).
Audio only: no letters are shown. Units are spoken words from `shared/data/words-cvc.json` (143 VC/CVC words) and
`shared/data/words-blends.json` (170 VCC/CCVC/CVCC/CCVCC words, approved by Otto 2026-12-21), minus
`shared/data/speech-excluded-words.json`. `pattern=cvc` (default), `ccvc` (4 sounds, blend first), `cvcc` (4 sounds,
cluster last) draw across the short vowels; `ccvcc` (5 sounds), `vcc`, or one group such as `ccvc-i` also work. By default the first sound can be held (m, s, f, l, n, r, v, z,
w, y, or a vowel), as the corpus says to start; `onset=any` adds words starting with stops (b, d, g, k, p, t, h, j).

## What the tutor does, and what the page does

| Tutor | This page |
|---|---|
| "/m/ … /a/ … /n/. What's the word?" | Otto's recorded sounds one at a time, 0.5 s apart; a bead lights for each (the tutor's finger taps). The microphone opens when the last sound ends. |
| Child says "man"; tutor says it smoothly | The beads slide together and the word plays; tone. |
| Child says the parts | "Smooth the sounds together." and the sounds again, closer together. Once; a hint, not an error. |
| Wrong vowel ("men") | First miss: "Say it again." If the same word twice: "That's men." "Listen to this sound." the vowel alone, then the sounds; the child blends again. |
| Other wrong word | "That's mat." "Listen again." the sounds and the word, "Your turn." |
| Second miss | "Let's do it together." sounds, word, the child says it (logged). The word comes back later. |
| Unclear | Never an error: the sounds, then three discs each say a word, "Tap the word the sounds make." |
| Silence | "What's the word?" once; then the sounds and the word, "Your turn." No requeue. |

Phases (corpus family): **model** (the page blends aloud: "Now I put them together.", then the child says it, logged
only), **guided** (the speaker button replays the sounds slowly, logged as a hint), **independent** (one presentation;
replays logged). The completion screen shows the run's words written out. `heard=1` in guided adds the "heard" box from see-say-words for grown-ups demonstrating it.

## Run it

```
hear-sounds-say-word/?phase=guided
hear-sounds-say-word/?phase=guided&heard=1
hear-sounds-say-word/?phase=independent&onset=any
hear-sounds-say-word/?phase=model
hear-sounds-say-word/?speech=off
hear-sounds-say-word/?phase=guided&pattern=ccvc     # 4 sounds: clap, frog, drum
hear-sounds-say-word/?phase=guided&pattern=cvcc     # 4 sounds: lamp, nest, jump
hear-sounds-say-word/?phase=guided&pattern=ccvcc    # 5 sounds: stamp, frost
```

Narration: `node tools/build-narration-hear-sounds-say-word.mjs` then `node tools/generate-narration.mjs --activity hear-sounds-say-word`
(19 new Kokoro lines; words and "That's …" lines are shared clips). Test: `node tools/test/hear-sounds-say-word.mjs`.

## Not verified / open for Otto

- Scripted recognizer only; not tried with a voice in Chrome. Nobody has listened to the 19 new lines.
- w and y count as continuous (Otto 2026-12-21); h does not.
- Model phase echo needs the microphone when the browser has one; it is never scored.
