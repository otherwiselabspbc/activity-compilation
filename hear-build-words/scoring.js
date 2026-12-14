// Pure functions for hear-build-words (ENC-10): queue, tray, and the F-10 classification of a built spelling.
// Kept apart from activity.js so they can be tested in Node (tools/test/hear-build-words.mjs) without a browser.

// Distractor tiles (PEDAGOGY F-9): letters a child plausibly confuses with the target's, by shape (b d p),
// by sound (m n, f v, s z, short-vowel neighbours), or by voicing at the end of the word (d t, b p, g k).
export const CONFUSABLE = {
  a: ["e", "u", "o"], e: ["i", "a"], i: ["e", "a"], o: ["u", "a"], u: ["o", "a"],
  b: ["d", "p"], d: ["b", "t"], p: ["b", "d"], m: ["n"], n: ["m"], f: ["v"], v: ["f"], s: ["z"], z: ["s"],
  t: ["d"], g: ["k", "j"], c: ["k", "g"], k: ["c", "g"], j: ["g"], w: ["y"], y: ["w"], h: ["n"], l: ["r"], r: ["l", "w"],
};
export const VOWELS = new Set(["a", "e", "i", "o", "u"]);
// Phonetically plausible spellings within Groups 1–2: /k/ is spelled c or k.
const SAME_SOUND = [["c", "k"]];

export function buildQueue(units, passes, rng) {
  const items = [];
  let prev = null;
  for (let p = 0; p < passes; p++) {
    const order = rng.shuffle(units);
    if (units.length > 1 && order[0] === prev) order.push(order.shift());
    for (const u of order) items.push({ id: `${p}:${u}`, unit: u, attempt: 1, pass: p + 1 });
    prev = order[order.length - 1];
  }
  return items;
}

/** Tray: one tile per distinct letter in the word, plus diagnostic distractors (F-9), shuffled (P-14). */
export function buildTray(word, phase, rng, allLetters) {
  const own = [...new Set(word)];
  const vowels = phase === "independent" ? 2 : 1;
  const consonants = phase === "independent" ? 2 : 1;
  const pick = (cands, n) => {
    const out = [];
    for (const c of rng.shuffle(cands)) if (out.length < n && !own.includes(c) && !out.includes(c)) out.push(c);
    return out;
  };
  const wordVowels = own.filter((c) => VOWELS.has(c));
  const vowelCands = [...wordVowels.flatMap((v) => CONFUSABLE[v] || []), ...rng.shuffle([...VOWELS])];
  const consCands = [...own.filter((c) => !VOWELS.has(c)).flatMap((c) => CONFUSABLE[c] || [])];
  const extraVowels = pick(vowelCands, phase === "model" ? 0 : vowels);
  let extraCons = pick(consCands, phase === "model" ? 1 : consonants);
  if (extraCons.length < (phase === "model" ? 1 : consonants)) {
    extraCons = [...extraCons, ...pick(allLetters.filter((c) => !VOWELS.has(c) && !extraCons.includes(c)), (phase === "model" ? 1 : consonants) - extraCons.length)];
  }
  return rng.shuffle([...own, ...extraVowels, ...extraCons]);
}

const posName = (i, len) => (i === 0 ? "first" : i === len - 1 ? "last" : "middle");
const isSubsequence = (small, big) => { let j = 0; for (const c of big) if (c === small[j]) j++; return j === small.length; };

/**
 * PEDAGOGY F-10: classify a built spelling by rule, not by lookup. Returns
 * { correct, partial, positions_correct, positions_total, error_class, position, line }.
 * error_class: order | omission | insertion | plausible | substitution | substitution_multiple | unclassified.
 * `line` is the narration key of the ONE elaboration that rule routes to (F-1: verification + one elaboration).
 */
export function classifyBuild(built, target) {
  const b = [...built], t = [...target];
  let positions = 0;
  for (let i = 0; i < Math.min(b.length, t.length); i++) if (b[i] === t[i]) positions++;
  const base = { correct: built === target, positions_correct: positions, positions_total: t.length };
  base.partial = !base.correct && positions > 0;
  if (base.correct) return { ...base, error_class: null, position: null, line: null };
  const sorted = (a) => a.slice().sort().join("");
  if (b.length === t.length && sorted(b) === sorted(t)) return { ...base, error_class: "order", position: null, line: "check_order" };
  if (b.length < t.length) {
    const missing = t.findIndex((c, i) => b[i] !== c);
    return { ...base, error_class: isSubsequence(b, t) ? "omission" : "omission_substitution", position: posName(missing, t.length), line: "missing" };
  }
  if (b.length > t.length) {
    return { ...base, error_class: isSubsequence(t, b) ? "insertion" : "insertion_substitution", position: null, line: "extra" };
  }
  const diffs = t.map((c, i) => (b[i] !== c ? i : -1)).filter((i) => i >= 0);
  const i = diffs[0];
  if (diffs.length === 1 && SAME_SOUND.some((pair) => pair.includes(b[i]) && pair.includes(t[i]))) {
    return { ...base, error_class: "plausible", phonetically_plausible: true, position: posName(i, t.length), line: `plausible.${t[i]}` };
  }
  const confusable = (CONFUSABLE[t[i]] || []).includes(b[i]);
  return {
    ...base,
    error_class: diffs.length === 1 ? "substitution" : "substitution_multiple",
    position: posName(i, t.length),
    vowel: VOWELS.has(t[i]),
    confusable,
    line: `check_${posName(i, t.length)}`,
    target_sound_letter: t[i],
  };
}

