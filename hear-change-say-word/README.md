# Change a Sound, Say the New Word (PHO-27, PHO-26, PHO-25)

Activity Corpus **Hear Word, Hear Change, Say Word** (Phonological Knowledge › Audio, Speech › Hear, Hear, Say), three
entries on one page. Audio only: no letters are shown.

| `op=` | Corpus entry | The page says | The child says |
|---|---|---|---|
| `substitute` (default) | PHO-27 Substituting Phonemes | "Say sun. Change /s/ to /r/." | run |
| `add` | PHO-26 Adding Phonemes | "Say top. Add /s/ to the start." (or "to the end.") | stop |
| `delete` | PHO-25 Deleting Phonemes | "Say mat. Say it without /m/." | at |

Add and delete use the same word pairs in opposite directions: a word and the word with one more sound at the start
(at → cat, top → stop, end → bend; 73 pairs) or at the end (pan → pant, ten → tend; 9 pairs). The added or removed
sound is never one that is also elsewhere in the word. In the demonstration a plum bead grows in (add) or a bead fades
away (delete). `change=first` (default), `last` or `mixed`; `pattern=cvc` keeps both words to 2–3 sounds.

The rest of this page describes substitution; add and delete run the same way.

Units are word pairs built at run time from `shared/data/words-cvc.json` and `shared/data/words-blends.json`: two
words with the same number of sounds that differ in exactly one sound (sun → run). A pair is left out when the changed
sound appears twice in the word ("Change /p/" in pop), when it involves x (/ks/), when the recognizer can't tell the
two words apart (final voicing, f/v at the start, e/i before m/n), or when either word is on
`shared/data/speech-excluded-words.json`.

`change=first` (default, the corpus's Late K start), `vowel`, `last` or `mixed`. `pattern=cvc` (default, VC/CVC),
`longer` (VCC/CCVC/CVCC/CCVCC) or `any`. `units=sun>run,map>mop` picks the pairs.

## What the tutor does, and what the page does

| Tutor | This page |
|---|---|
| "Say sun." Child: "sun." | Guided: "Say" + the word; the microphone opens for the child to say it (rehearsal, logged, never scored). Independent: just the word. |
| "Change /s/ to /r/." | "Change", Otto's /s/, "to", Otto's /r/. The word bubble gets a coloured edge. Then "What's the new word?" and the microphone opens. |
| Child says "run" | Tone, and the page says "run". |
| Child says "sun" again (family error pattern) | First miss: "Say it again." Same old word twice: "That's sun." then the change shown with beads (below). |
| Other wrong word | "That's bun." then the same demonstration. |
| Demonstration (family: "restate the change, model with tokens"; "segment the word first") | "Listen." the word; one bead per sound as Otto's sounds play; "Change /s/ to /r/." while that bead turns plum; the new sounds; "The new word is run." "Your turn." |
| Second miss | "Let's do it together." The word comes back later in the run. |
| Unclear | Never an error: three discs say the new word, the old word and one more change; "Tap the new word." |
| Silence | "What's the new word?" once; then the demonstration and "Your turn." No requeue. |

Phases (corpus family): **model** (the page does the demonstration, then the child says the new word, logged only),
**guided** (the child says the first word before the change; the speaker button gives the word and change again,
logged as a hint), **independent** (no rehearsal; replays logged). The completion screen shows the new words written
out. `heard=1` in guided adds the "heard" box from see-say-words.

## Run it

```
hear-change-say-word/?phase=guided
hear-change-say-word/?phase=guided&heard=1
hear-change-say-word/?phase=independent&change=mixed
hear-change-say-word/?phase=model
hear-change-say-word/?phase=guided&pattern=longer
hear-change-say-word/?speech=off
hear-change-say-word/?op=add&phase=guided
hear-change-say-word/?op=add&change=last
hear-change-say-word/?op=delete&phase=guided
hear-change-say-word/?op=delete&phase=independent&change=mixed
```

Tests: `node tools/test/hear-change-say-word.mjs` (scripted recognizer: proves the flow, not recognition quality).
Narration: `node tools/build-narration-hear-change-say-word.mjs` then `node tools/generate-narration.mjs --activity hear-change-say-word`.
28 Kokoro tutor lines (8 added for add/delete); words and "That's …" lines are shared clips. "Say", "Change", "to", "Add", "to the start.", "to the end.", "Say it without" and "The new word is"
are short pieces joined with a word or one of Otto's sounds.
