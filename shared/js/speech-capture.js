// Speech capture — shared listener and letter-name scorer (Vision §5.4 SR-1..SR-10; Pedagogy §6 R-1..R-12).
// Spec: "Speech Capture Module Spec" (reviewed by Otto 2026-11-22).
//
//  * The recognizer is the browser's Web Speech API (cloud). Audio is never stored by the page (SR-10, PL-9).
//  * Default turn-taking is half-duplex: the recognizer is OFF while narration plays, and starts the moment the
//    prompt ends, so nothing is thrown away by timing.
//  * A correct answer is accepted from interim or final results, at any rank.
//  * Sessions run in continuous mode, opened after the prompt and closed when the try ends: Otto's Chrome run
//    (2026-11-22) returned no text at all for single-utterance sessions on isolated letters.
//  * "Incorrect" needs the same wrong answer on both attempts (R-1, R-2); everything else unclear is `uncertain`.
//  * No separate held microphone stream by default; `holdStream` exists for hosts that re-ask on every start.
//  * attemptLegacy() reproduces ORT-22's listen-through-narration flow for the speech bench comparison ONLY.

const now = () => performance.now();

// ---------------------------------------------------------------- lexicon

export async function loadLetterNames(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`letter-name variants: HTTP ${res.status}`);
  return compileLexicon(await res.json());
}

export function compileLexicon(data) {
  const tokenToLetter = new Map(), tokenToSound = new Map(), dup = [];
  for (const [ch, toks] of Object.entries(data.names)) for (const t of toks) {
    if (tokenToLetter.has(t) && tokenToLetter.get(t) !== ch) dup.push(t);
    tokenToLetter.set(t, ch);
  }
  for (const [ch, toks] of Object.entries(data.sounds || {})) for (const t of toks) {
    if (tokenToLetter.has(t) || (tokenToSound.has(t) && tokenToSound.get(t) !== ch)) dup.push(t);
    tokenToSound.set(t, ch);
  }
  const weak = new Map(Object.entries(data.weak || {}));
  for (const t of weak.keys()) if (tokenToLetter.has(t) || tokenToSound.has(t)) dup.push(t);
  if (dup.length) throw new Error("letter-name variants: a token belongs to two entries: " + dup.join(", "));
  const familyOf = {};
  for (const [fam, s] of Object.entries(data.families || {})) for (const ch of s) familyOf[ch] = fam;
  return { tokenToLetter, tokenToSound, weak, fillers: new Set(data.fillers || []), phrases: data.phrases || {}, familyOf, names: data.names };
}

/** Read one recognizer alternative. kind: letter | weak | sound | multi | fillers | none */
export function readAlternative(text, lex) {
  let s = String(text ?? "").toLowerCase().replace(/['’]/g, "").replace(/-/g, " ").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  for (const [ph, tok] of Object.entries(lex.phrases)) s = s.split(ph).join(tok);
  const toks = s ? s.split(" ") : [];
  const letters = new Set(), sounds = new Set(), weak = [], unknown = [];
  let leadingUnknown = null;                     // ORT-22 stops scoring at the first unknown word
  for (const t of toks) {
    if (lex.fillers.has(t)) continue;
    if (lex.weak.has(t)) { weak.push(lex.weak.get(t)); continue; }
    if (leadingUnknown === null) leadingUnknown = !lex.tokenToLetter.has(t) && !lex.tokenToSound.has(t);
    if (lex.tokenToLetter.has(t)) { letters.add(lex.tokenToLetter.get(t)); continue; }
    if (lex.tokenToSound.has(t)) { sounds.add(lex.tokenToSound.get(t)); continue; }
    unknown.push(t);
  }
  const out = { text: s, letter: null, sound: null, kind: "none", unknown, leadingUnknown: !!leadingUnknown };
  if (!toks.length) return out;
  if (letters.size === 1 && !sounds.size) { out.kind = "letter"; out.letter = [...letters][0]; }
  else if (letters.size > 1 || (letters.size && sounds.size)) out.kind = "multi";
  else if (sounds.size === 1) { out.kind = "sound"; out.sound = [...sounds][0]; }
  else if (sounds.size > 1) out.kind = "multi";
  else if (weak.length === 1 && !unknown.length) { out.kind = "weak"; out.letter = weak[0]; }   // a sole "a", "oh", "the"
  else if (!unknown.length) out.kind = "fillers";
  return out;
}

// ---------------------------------------------------------------- scoring (spec: "Scoring a letter name")

/**
 * Score one attempt from all of its captures ({final, alts:[{transcript, confidence}]}).
 * Returns { score, heard, heard_sound, rank, confidence } with score one of:
 *   correct | different | same-family | sound | multi | no-letter | silence
 */
export function scoreLetterAttempt(captures, target, lex) {
  if (!captures.length) return { score: "silence", heard: null };
  for (const c of captures) {
    for (let i = 0; i < c.alts.length; i++) {
      const r = readAlternative(c.alts[i].transcript, lex);
      if ((r.kind === "letter" || r.kind === "weak") && r.letter === target)
        return { score: "correct", heard: target, rank: i + 1, from: c.final ? "final" : "interim", confidence: num(c.alts[i].confidence) };
    }
  }
  // Not correct: judge by the last final (or the last interim if no final came), best mapped alternative.
  const finals = captures.filter((c) => c.final);
  const c = finals.length ? finals[finals.length - 1] : captures[captures.length - 1];
  for (const a of c.alts) {
    const r = readAlternative(a.transcript, lex);
    if (r.kind === "letter" || (r.kind === "weak" && lex.familyOf[r.letter] === lex.familyOf[target])) {
      const same = lex.familyOf[r.letter] === lex.familyOf[target];
      return { score: same ? "same-family" : "different", heard: r.letter, confidence: num(a.confidence) };
    }
    if (r.kind === "sound") return { score: "sound", heard: null, heard_sound: r.sound, confidence: num(a.confidence) };
    if (r.kind === "multi") return { score: "multi", heard: null, confidence: num(a.confidence) };
  }
  return { score: "no-letter", heard: null, transcript: (c.alts[0]?.transcript || "").slice(0, 40) };
}

/** Item outcome from 1–2 attempt scores (spec: item flow steps 4–7). */
export function decideItem(attempts, target) {
  const [a1, a2] = attempts;
  if (a1?.score === "correct") return { outcome: "correct", attempt: 1 };
  if (!a2) return { outcome: "retry" };
  if (a2.score === "correct") return { outcome: "correct", attempt: 2 };
  if (a1.score === "different" && a2.score === "different" && a1.heard === a2.heard) return { outcome: "incorrect", heard: a2.heard, reason: "agreed" };
  if (a1.score === "sound" && a2.score === "sound" && a1.heard_sound === target && a2.heard_sound === target) return { outcome: "incorrect", reason: "sound-for-name" };
  if (a1.score === "silence" && a2.score === "silence") return { outcome: "no-response" };
  return { outcome: "uncertain", heard: a2.heard || a1.heard || null, next: "tap" };
}

/** ORT-22's rules (its scoreTranscript, without the unit-set rule), for bench comparison only. */
export function legacyScore(alts, target, lex) {
  const mapped = alts.map((a) => ({ r: readAlternative(a.transcript, lex), c: num(a.confidence) }))
    .filter((m) => !m.r.leadingUnknown).filter((m) => m.r.kind === "letter" || m.r.kind === "sound" || (m.r.kind === "weak" && (m.r.letter === target || lex.familyOf[m.r.letter] === lex.familyOf[target])));
  if (!mapped.length) return { score: "uncertain", reason: "no-letter" };
  const top = mapped[0];
  if (top.r.kind === "sound") return top.r.sound === target && top.c > 0 ? { score: "incorrect", reason: "sound-for-name" } : { score: "uncertain", reason: "sound" };
  const L = top.r.letter;
  if (L === target) return { score: "correct", reason: "match" };
  if (lex.familyOf[L] === lex.familyOf[target]) return { score: "uncertain", reason: "ambiguous-name", heard: L };
  if (mapped.some((m) => m.r.letter === target)) return { score: "uncertain", reason: "low-rank", heard: L };
  if (top.c != null && top.c >= 0.5) return { score: "incorrect", reason: "cross-family", heard: L };
  return { score: "uncertain", reason: "low-confidence", heard: L };
}

const num = (x) => (typeof x === "number" ? Math.round(x * 1000) / 1000 : null);

// ---------------------------------------------------------------- listener

export const SR = typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition || null : null;

export function speechSupported() { return !!SR && !!window.isSecureContext; }

/** Chrome's on-device recognizer for a language: available | downloadable | downloading | unavailable | unsupported. */
export async function onDeviceStatus(lang = "en-US") {
  if (!SR || typeof SR.available !== "function") return "unsupported";
  try { return String(await SR.available({ langs: [lang], processLocally: true })); } catch (e) { return "unsupported:" + (e?.name || ""); }
}
/** Ask Chrome to download the on-device model. Resolves true when it is installed. */
export async function installOnDevice(lang = "en-US") {
  if (!SR || typeof SR.install !== "function") return false;
  try { return !!(await SR.install({ langs: [lang], processLocally: true })); } catch { return false; }
}

export function phrasesSupported() {
  if (!SR || typeof window.SpeechRecognitionPhrase !== "function") return false;
  try { return "phrases" in new SR(); } catch { return false; }
}

/**
 * One recognizer that restarts itself while open (silence ends a session; the next one starts).
 * opts: { lang, continuous, holdStream, phrases: [string] | null, onEvent(ev) }
 * Events: { type: start|audiostart|speechstart|speechend|interim|final|error|end, t, alts?, error? }
 */
export class Listener {
  constructor({ lang = "en-US", continuous = false, holdStream = false, phrases = null, processLocally = false, onEvent } = {}) {
    Object.assign(this, { lang, continuous, holdStream, phrases, processLocally, onEvent: onEvent || (() => {}) });
    this.rec = null; this.wanted = false; this.active = false; this.gen = 0; this.stream = null;
    this.audioSource = null; this.phrasesApplied = false; this.ended = Promise.resolve();
  }

  /** Call inside the tap that starts a run. With holdStream, asks for the microphone once and keeps it. */
  async prepare() {
    if (!this.holdStream || this.stream) return { ok: true };
    try { this.stream = await navigator.mediaDevices.getUserMedia({ audio: true }); return { ok: true }; }
    catch (e) { return { ok: false, reason: e?.name || "error" }; }
  }

  /** Stop for good: later open() calls do nothing (a trial cut short cannot reopen the microphone). */
  dispose() { this.disposed = true; this.close(); this.release(); }

  release() { if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; } }

  async open() {
    if (this.disposed) return;
    this.wanted = true;
    await this.ended;
    if (this.wanted && !this.active && !this.disposed) this._start();
  }

  close() {
    this.wanted = false;
    if (this.rec && this.active) { try { this.rec.abort(); } catch {} }
    return this.ended;
  }

  _emit(type, extra = {}) { this.onEvent({ type, t: now(), ...extra }); }

  _start() {
    const g = ++this.gen; const r = new SR();
    r.lang = this.lang; r.interimResults = true; r.maxAlternatives = 5; r.continuous = this.continuous;
    if (this.processLocally && "processLocally" in r) r.processLocally = true;   // Chrome on-device recognizer
    if (this.phrases && typeof window.SpeechRecognitionPhrase === "function") {
      try { r.phrases = this.phrases.map((p) => new window.SpeechRecognitionPhrase(p, 3.0)); this.phrasesApplied = true; }
      catch { this.phrasesApplied = false; }
    }
    let resolveEnded; this.ended = new Promise((res) => (resolveEnded = res));
    const mine = () => g === this.gen;
    r.onstart = () => mine() && this._emit("start");
    r.onaudiostart = () => mine() && this._emit("audiostart");
    r.onspeechstart = () => mine() && this._emit("speechstart");
    r.onspeechend = () => mine() && this._emit("speechend");
    r.onresult = (ev) => {
      if (!mine()) return;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i]; const alts = [];
        for (let k = 0; k < res.length; k++) alts.push({ transcript: res[k].transcript, confidence: res[k].confidence });
        this._emit(res.isFinal ? "final" : "interim", { alts });
      }
    };
    r.onerror = (ev) => mine() && this._emit("error", { error: ev?.error || "unknown" });
    r.onend = () => {
      this.active = false; resolveEnded();
      if (!mine()) return;
      this._emit("end");
      if (this.wanted) setTimeout(() => { if (this.wanted && !this.active && mine()) this._start(); }, 60);
    };
    this.rec = r; this.active = true;
    const track = this.stream?.getAudioTracks()[0];
    try {
      if (track && track.readyState === "live") {
        try { r.start(track); this.audioSource = "held-stream-track"; }
        catch (e) { if (e?.name === "TypeError" || e?.name === "NotSupportedError") { r.start(); this.audioSource = "default-mic (track refused)"; } else throw e; }
      } else { r.start(); this.audioSource = "default-mic"; }
    } catch (e) { this.active = false; resolveEnded(); this._emit("error", { error: "start-failed:" + (e?.name || "") }); }
  }
}

// ---------------------------------------------------------------- one attempt

/**
 * New default (half-duplex). The listener must be closed; speak() plays the prompt with the mic off.
 * Resolves on a correct capture (interim or final), on the first final, or when the window ends.
 */
export async function attemptHalfDuplex({ listener, speak, windowMs = 6000, target, lex, log = () => {} }) {
  await listener.close();
  if (speak) await speak();
  return new Promise((resolve) => {
    const caps = []; let onset = null; let done = false; let extended = false; const t0 = now();
    const finish = (why) => {
      if (done) return; done = true; clearTimeout(timer); listener.onEvent = () => {}; listener.close();
      // Speech was detected but no text came back: a capture failure, so unclear, never "no response" (R-1, SR-6).
      const score = !caps.length && onset != null ? { score: "no-letter", heard: null, reason: "speech-without-result" } : scoreLetterAttempt(caps, target, lex);
      resolve({ captures: caps, onset_ms: onset == null ? null : Math.round(onset - t0), end: why, score });
    };
    const expire = () => { if (!extended && caps.length && !caps.some((c) => c.final)) { extended = true; timer = setTimeout(expire, 2000); return; } finish("window"); };
    let timer = setTimeout(expire, windowMs);
    listener.onEvent = (ev) => {
      log(ev);
      if ((ev.type === "speechstart" || ev.type === "interim") && onset == null) onset = ev.t;
      if (ev.type === "interim" || ev.type === "final") {
        caps.push({ final: ev.type === "final", alts: ev.alts, t_ms: Math.round(ev.t - t0) });
        if (scoreLetterAttempt([caps[caps.length - 1]], target, lex).score === "correct") return finish("correct");
        if (ev.type === "final") return finish("final");
      }
      if (ev.type === "error" && ev.error !== "no-speech" && ev.error !== "aborted") caps.length || finish("error:" + ev.error);
    };
    listener.open();
  });
}

/**
 * ORT-22's flow, for the bench only: the (continuous) listener is already open and stays open while speak()
 * plays; a final whose speech began during narration (or within 300 ms after) is discarded; only finals count.
 */
export function attemptLegacy({ listener, speak, windowMs = 6000, target, lex, log = () => {} }) {
  return new Promise((resolve) => {
    const caps = [], discarded = []; let kept = null, onset = null, onsetInNarr = false, narrating = false, narrEnd = 0, done = false, timer = null;
    const t0 = now();
    const inWindow = (t) => narrating || t - narrEnd < 300;
    const finish = (why, score) => {
      if (done) return; done = true; clearTimeout(timer); clearTimeout(watchdog); listener.onEvent = () => {};
      resolve({ captures: caps, discarded, onset_ms: kept == null ? null : Math.round(kept - t0), end: why, legacy: score || { score: "uncertain", reason: why }, score: scoreLetterAttempt(caps, target, lex) });
    };
    let watchdog = null;
    listener.onEvent = (ev) => {
      log(ev);
      if (done) return;
      if ((ev.type === "speechstart" || ev.type === "interim") && onset == null) {
        onset = ev.t; onsetInNarr = inWindow(ev.t); clearTimeout(timer);
        clearTimeout(watchdog); watchdog = setTimeout(() => finish("watchdog"), 8000);
      }
      if (ev.type === "final") {
        clearTimeout(watchdog);
        const cap = { final: true, alts: ev.alts, t_ms: Math.round(ev.t - t0) };
        if (onsetInNarr) { discarded.push(cap); onset = null; onsetInNarr = false; if (!narrating) arm(); return; }
        caps.push(cap); kept = onset; onset = null;
        const s = legacyScore(ev.alts, target, lex);
        return finish("final", s);
      }
    };
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish("window"), windowMs); };
    (async () => {
      narrating = true;
      if (speak) await speak();
      narrating = false; narrEnd = now();
      if (onset == null) arm();
    })();
  });
}

// ---------------------------------------------------------------- whole words (DEC-09 family)
// Spec: Speech Capture Module Spec, applied to word reading. Whole words are the tractable case (Vision SR-1):
// the browser's recognizer is built for words, so the target is accepted from any interim or final result at any
// rank, and a misreading is named only when both attempts heard the same real word (R-1, R-2; Otto 2026-11-22).

export async function loadWordLexicon(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`word lexicon: HTTP ${res.status}`);
  return compileWordLexicon(await res.json());
}

export function compileWordLexicon(data) {
  const words = new Set(data.words);
  const variants = new Map(Object.entries(data.variants || {}));
  for (const [v, w] of variants) if (!words.has(w)) throw new Error(`word lexicon: variant ${v} → ${w} is not a lexicon word`);
  const amb = data.ambiguous || {};
  const voicing = new Set((amb.final_voicing || []).flatMap(([a, b]) => [a + b, b + a]));
  const initial = new Set((amb.initial || []).flatMap(([a, b]) => [a + b, b + a]));
  return { words, variants, fillers: new Set(data.fillers || []), voicing, initial, eiNasal: !!amb.e_i_before_nasal };
}

const NUMBER_WORDS = { 10: "ten", 6: "six", 1: "one", 2: "two", 4: "four", 8: "eight" };

/** Normalise one alternative into tokens: lower case, no punctuation, digits as words, variants mapped. */
export function wordTokens(text, lex) {
  const s = String(text ?? "").toLowerCase().replace(/\b([a-z])\.(?=[a-z]\.)/g, "$1").replace(/['’]/g, "")
    .replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return [];
  return s.split(" ").map((t) => NUMBER_WORDS[t] || t).map((t) => lex.variants.get(t) || t);
}

/**
 * Read one alternative. kind:
 *   word       one reading (the last lexicon or unknown word that is not a filler): { word, known }
 *   segmented  two or more single letters ("c a t") and no word: sounded out or spelled, not blended
 *   fillers    only fillers ("um")
 *   none       empty
 */
export function readWordAlternative(text, target, lex) {
  const toks = wordTokens(text, lex);
  if (!toks.length) return { kind: "none", tokens: toks };
  if (toks.includes(target) && toks[toks.length - 1] === target) return { kind: "word", word: target, known: true, tokens: toks, sounded: toks.length > 1 && toks.slice(0, -1).every((t) => t.length === 1) };
  const content = toks.filter((t) => t === target || !lex.fillers.has(t));
  const singles = content.filter((t) => t.length === 1 && t !== target);
  if (singles.length >= 2 && singles.length === content.length) return { kind: "segmented", tokens: toks };
  if (!content.length) return { kind: "fillers", tokens: toks };
  // Self-corrections end on the reading the child settled on: take the last word.
  const known = [...content].reverse().find((t) => lex.words.has(t));
  const word = known || content[content.length - 1];
  return { kind: "word", word, known: !!known, tokens: toks, many: content.length > 1 };
}

/**
 * How a misreading differs from the target, position by position (graphemes are single letters in VC/CVC).
 * Returns { kind, position } with kind one of vowel | initial | final | reversal | insertion | omission |
 * first_letter_guess | unrelated, and ambiguous: true for contrasts that are never scored as errors (R-5).
 */
export function classifyMisreading(heard, target, lex) {
  const t = [...target], h = [...heard];
  const VOWELS = new Set(["a", "e", "i", "o", "u"]);
  const REV = new Set(["bd", "db", "bp", "pb", "dp", "pd", "qp", "pq", "bq", "qb", "dq", "qd"]);
  if (h.length !== t.length) {
    const kind = h.length > t.length ? "insertion" : "omission";
    // The shorter must be the longer with one letter added/removed, otherwise it is a different word.
    const [long, short] = h.length > t.length ? [h, t] : [t, h];
    if (long.length - short.length === 1) for (let i = 0; i < long.length; i++) {
      if ([...long.slice(0, i), ...long.slice(i + 1)].join("") === short.join("")) return { kind, position: i, ambiguous: false };
    }
    if (h[0] === t[0]) return { kind: "first_letter_guess", position: 1, ambiguous: false };
    return { kind: "unrelated", position: null, ambiguous: false };
  }
  const diff = t.map((c, i) => (c === h[i] ? -1 : i)).filter((i) => i >= 0);
  if (diff.length === 0) return { kind: "same", position: null, ambiguous: false };
  if (diff.length === 1) {
    const i = diff[0];
    const pair = t[i] + h[i];
    const last = i === t.length - 1;
    const ambiguous = (last && lex.voicing.has(pair)) || (i === 0 && !!lex.initial?.has(pair)) ||
      (lex.eiNasal && VOWELS.has(t[i]) && ((t[i] === "e" && h[i] === "i") || (t[i] === "i" && h[i] === "e")) && ["m", "n"].includes(t[i + 1]));
    if (REV.has(pair)) return { kind: "reversal", position: i, ambiguous };
    if (VOWELS.has(t[i])) return { kind: "vowel", position: i, ambiguous };
    return { kind: i === 0 ? "initial" : "final", position: i, ambiguous };
  }
  if (diff.length === 2 && t.length === 3 && t[0] === h[2] && t[2] === h[0] && t[1] === h[1]) return { kind: "reversal", position: 0, ambiguous: false }; // tip → pit
  if (h[0] === t[0]) return { kind: "first_letter_guess", position: diff[0], ambiguous: false };
  return { kind: "unrelated", position: null, ambiguous: false };
}

/**
 * Score one attempt at reading `target` from all its captures. Returns { score, heard?, rank?, from?, confidence?,
 * sounded? } with score one of: correct | different | segmented | no-word | silence.
 */
export function scoreWordAttempt(captures, target, lex) {
  if (!captures.length) return { score: "silence", heard: null };
  for (const c of captures) for (let i = 0; i < c.alts.length; i++) {
    const r = readWordAlternative(c.alts[i].transcript, target, lex);
    if (r.kind === "word" && r.word === target) return { score: "correct", heard: target, rank: i + 1, from: c.final ? "final" : "interim", confidence: num(c.alts[i].confidence), sounded: !!r.sounded };
  }
  const finals = captures.filter((c) => c.final);
  const c = finals.length ? finals[finals.length - 1] : captures[captures.length - 1];
  const top = c.alts[0] ? readWordAlternative(c.alts[0].transcript, target, lex) : { kind: "none" };
  if (top.kind === "segmented") return { score: "segmented", heard: null };
  if (top.kind === "word") return { score: "different", heard: top.word, known: top.known, confidence: num(c.alts[0].confidence), from: c.final ? "final" : "interim" };
  return { score: "no-word", heard: null, transcript: (c.alts[0]?.transcript || "").slice(0, 40) };
}

/**
 * Item decision from the scored speech attempts (item flow: attempt, neutral retry, decide).
 *   correct      on either attempt
 *   incorrect    both attempts heard the same real word, and the contrast is not an ambiguous one
 *   no-response  silence on both
 *   uncertain    anything else (never an error; the tap step follows) (R-1..R-4, SR-2)
 */
export function decideWordItem(attempts, target, lex) {
  const [a1, a2] = attempts;
  if (a1?.score === "correct") return { outcome: "correct", attempt: 1 };
  if (!a2) return { outcome: "retry" };
  if (a2.score === "correct") return { outcome: "correct", attempt: 2 };
  if (a1.score === "different" && a2.score === "different" && a1.heard === a2.heard) {
    const m = classifyMisreading(a2.heard, target, lex);
    if (m.ambiguous) return { outcome: "uncertain", heard: a2.heard, reason: "ambiguous-contrast", misreading: m };
    if (m.kind === "unrelated" && !a2.known) return { outcome: "uncertain", heard: a2.heard, reason: "out-of-set", misreading: m };
    return { outcome: "incorrect", heard: a2.heard, known: !!a2.known, misreading: m, reason: "agreed" };
  }
  if (a1.score === "silence" && a2.score === "silence") return { outcome: "no-response" };
  return { outcome: "uncertain", heard: a2.heard || a1.heard || null, reason: [a1.score, a2.score].join("+") };
}

/**
 * One half-duplex attempt with a custom scorer (words, later phrases). Same turn-taking as attemptHalfDuplex:
 * the listener is closed while speak() plays and opens the moment it ends; the try ends on a correct capture
 * (interim or final), on the first final, on a fatal error, or when the window ends (+2 s once if an interim is
 * still open). `interrupt` resolves early (a hint tap) with end "interrupted".
 */
export async function attemptWith({ listener, speak, windowMs = 9000, score, isCorrect, log = () => {}, onOpen, interrupt }) {
  await listener.close();
  if (speak) await speak();
  return new Promise((resolve) => {
    const caps = []; let onset = null; let done = false; let extended = false; let t0 = now();
    const finish = (why) => {
      if (done) return; done = true; clearTimeout(timer); listener.onEvent = () => {}; listener.close();
      const s = !caps.length && onset != null && why !== "interrupted" ? { score: "no-word", heard: null, reason: "speech-without-result" } : score(caps);
      resolve({ captures: caps, onset_ms: onset == null ? null : Math.round(onset - t0), end: why, score: s, fatal: why.startsWith("error:") ? why.slice(6) : null });
    };
    const expire = () => { if (!extended && caps.length && !caps.some((c) => c.final)) { extended = true; timer = setTimeout(expire, 2000); return; } finish("window"); };
    let timer = setTimeout(expire, windowMs);
    interrupt?.then?.(() => finish("interrupted"));
    listener.onEvent = (ev) => {
      log(ev);
      if (ev.type === "start" && !caps.length && onset == null) { t0 = ev.t; onOpen?.(); }
      if ((ev.type === "speechstart" || ev.type === "interim") && onset == null) onset = ev.t;
      if (ev.type === "interim" || ev.type === "final") {
        caps.push({ final: ev.type === "final", alts: ev.alts, t_ms: Math.round(ev.t - t0) });
        if (isCorrect(caps[caps.length - 1])) return finish("correct");
        if (ev.type === "final") return finish("final");
      }
      if (ev.type === "error" && FATAL.has(ev.error)) finish("error:" + ev.error);
    };
    listener.open();
  });
}
const FATAL = new Set(["not-allowed", "service-not-allowed", "audio-capture", "network", "language-not-supported"]);
