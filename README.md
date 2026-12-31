# Activity Compilation

Digital versions of evidence-based reading activities for children aged 6–8 with or at risk for dyslexia. Each activity is one self-contained page that runs in the browser on a tablet or computer.

| Activity | Open it |
|---|---|
| See Letter, Trace Letter, Say Letter Name | [With speech](see-trace-name-letters/) · [Without speech](see-trace-name-letters/?speech=off) |
| See Letter, Trace Letter | [Open](see-trace-letters/) |
| See Letter, Touch Matching Letter | [Open](see-match-letters/) |
| Hear Letter Name, See Letter, Tap Letter | [Open](hear-see-tap-letters/) · [Choose letters and phase](hear-see-tap-letters/launcher.html) |
| Hear Word, Build Word from Letter Tiles | [Guided](hear-build-words/?phase=guided) · [Independent](hear-build-words/?phase=independent) · [Model](hear-build-words/?phase=model) |
| Hear Letter Sound, Tap Letter | [Guided](hear-sound-tap-letters/?phase=guided) · [Independent](hear-sound-tap-letters/?phase=independent) |
| See Word, Say Word | [Guided](see-say-words/?phase=guided) · [Guided, show what was heard](see-say-words/?phase=guided&heard=1) · [Independent](see-say-words/?phase=independent) · [Without speech](see-say-words/?speech=off) |
| Hear Sounds, Say Word | [Guided](hear-sounds-say-word/?phase=guided) · [Guided, show what was heard](hear-sounds-say-word/?phase=guided&heard=1) · [Independent](hear-sounds-say-word/?phase=independent) · [Model](hear-sounds-say-word/?phase=model) · [Longer words](hear-sounds-say-word/?phase=guided&pattern=ccvc) · [Without speech](hear-sounds-say-word/?speech=off) |
| Change a Sound, Say the New Word | [Guided](hear-change-say-word/?phase=guided) · [Guided, show what was heard](hear-change-say-word/?phase=guided&heard=1) · [Independent](hear-change-say-word/?phase=independent) · [Model](hear-change-say-word/?phase=model) · [Vowel](hear-change-say-word/?phase=guided&change=vowel) · [Last sound](hear-change-say-word/?phase=guided&change=last) · [Longer words](hear-change-say-word/?phase=guided&pattern=longer) · [Without speech](hear-change-say-word/?speech=off) |
| Add a Sound, Say the New Word | [Guided](hear-change-say-word/?op=add&phase=guided) · [Guided, show what was heard](hear-change-say-word/?op=add&phase=guided&heard=1) · [Independent](hear-change-say-word/?op=add&phase=independent) · [Model](hear-change-say-word/?op=add&phase=model) · [Sound at the end](hear-change-say-word/?op=add&phase=guided&change=last) · [Without speech](hear-change-say-word/?op=add&speech=off) |
| Take Away a Sound, Say the New Word | [Guided](hear-change-say-word/?op=delete&phase=guided) · [Guided, show what was heard](hear-change-say-word/?op=delete&phase=guided&heard=1) · [Independent](hear-change-say-word/?op=delete&phase=independent) · [Model](hear-change-say-word/?op=delete&phase=model) · [Sound at the end](hear-change-say-word/?op=delete&phase=guided&change=last) · [Without speech](hear-change-say-word/?op=delete&speech=off) |
| Word Chain: Change a Letter, Read the New Word | [Guided](word-chain/?phase=guided) · [Guided, show what was heard](word-chain/?phase=guided&heard=1) · [Independent](word-chain/?phase=independent) · [Model](word-chain/?phase=model) · [Longer words](word-chain/?phase=guided&pattern=longer) · [Without speech](word-chain/?speech=off) |
| Speech test bench (for grown-ups testing speech recognition; not an activity) | [Open](speech-bench/) |

**How it works.** In See Letter, Trace Letter the child sees one letter with numbered start dots and arrows and traces it; no letter names are spoken. In See Letter, Trace Letter, Say Letter Name the child sees one letter with numbered start dots and arrows, traces it with a finger, stylus, or mouse, and then says the letter's name. When the name can't be heard, the child taps it among three spoken choices instead.

In See Letter, Touch Matching Letter the child sees a letter on a card and touches the same letter among look-alikes (b with d and p); after a wrong touch the page shows what tells the letters apart and the child touches the match. No letter names are spoken.

In Hear Letter Name, See Letter, Tap Letter the child hears a letter name ("Tap the letter b.") and taps that letter among look-alike or sound-alike letters (b with d, or b with e). After a wrong tap the page names the letter that was tapped, says what tells the two apart, points to the right card, and the child taps it; the letter comes back later in the run. One letter at a time is the model phase, two letters the guided phase, three or four the independent phase. All of its narration is recorded in advance, so it needs no microphone and no speech service.

In Hear Word, Build Word from Letter Tiles the child hears a word ("cat") and builds it from letter tiles; each tile says its sound in a recorded human voice. When the child taps the check button, the page reads the tiles back sound by sound. After a mistake it names the kind of mistake ("Listen for the middle sound."), builds the word while the child watches, and the child builds it again. Add `&pattern=cvc-i` (or `vc`, `cvc-o`, `cvc-u`, `cvc-e`) to choose the vowel. It needs no microphone.

In Hear Letter Sound, Tap Letter the child hears a letter sound in a recorded human voice ("/m/") and taps the letter that spells it among three or four letters. After a wrong tap the page plays the sound of the letter that was tapped, says whether the two look or sound alike, points to the right letter with its sound, and the child taps it; the sound comes back later in the run. No letter names are spoken. Add `&units=m,s,f,a,t` to choose the letters. It needs no microphone.

In See Word, Say Word the child sees a short-vowel word ("cat") and reads it out loud. The microphone is off whenever the page talks. If the same wrong word is heard twice, the page says what it heard ("That's cot."), lights each letter with its sound, says the word, and the child reads it again; the word comes back later in the run. When the reading can't be made out, the child hears three words and taps the one on the card instead. Add `&pattern=cvc-i` (or `vc`, `cvc-a`, `cvc-o`, `cvc-u`, `cvc-e`) to choose the vowel. The "show what was heard" link puts a box beside the word with the word the page heard, its different letters underlined, so the reading and the printed word can be compared.

In Hear Sounds, Say Word no letters are shown: the child hears a word's sounds one at a time in a recorded human voice ("/m/ /a/ /n/") and says the whole word. A bead lights for each sound and the beads slide together when the word is said smoothly. A wrong vowel is played again on its own; a parts-only answer gets "Smooth the sounds together."

In Change a Sound, Say the New Word no letters are shown either: the child hears a word ("sun"), hears one sound change ("Change /s/ to /r/", the sounds in a recorded human voice) and says the new word ("run"). In the guided version the child first says the starting word, as with a tutor. If the child says the old word again, or another wrong word, the page shows the change with beads: one bead per sound, and the changed one turns a different colour. `change=vowel`, `last` or `mixed` move the change; `pattern=longer` uses the blend words.

Add a Sound and Take Away a Sound run on the same page (`op=add`, `op=delete`): "Say top. Add /s/ to the start." → stop, and "Say mat. Say it without /m/." → at. In the demonstration a new bead grows in, or a bead fades away.

In Word Chain the child reads a word, watches one letter turn over into a new letter, taps the letter that changed, and reads the new word (sat → sit → sip → tip → top). Reading the previous word again gets the changed letter ringed and sounded; missed words come back once at the end.

**Microphone.** The page asks for the microphone once, at the start of a run, and switches it off when the run ends. The page itself records nothing. Letter names are recognised by the browser's own speech service (Google's in Chrome), so audio goes to that service. The "Without speech" links never use the microphone, and neither do the hear-and-tap or build activities.

**For grown-ups.** The gear on the start screen chooses the letters (lower- or upper-case), the phase (model, guided, independent), and the hand, and makes a link for exactly that set. Works best in Chrome or Edge. For Hear Letter Name, See Letter, Tap Letter, the launcher page does the same job: it chooses the letters, the phase and the hand, makes the link, and shows each item's result as the child works.

**Building.** `BUILDING.md` describes the shared component library (`shared/`), the narration pipeline that records the spoken lines offline, the build check and the browser test (`tools/`), and how to add the next activity.
