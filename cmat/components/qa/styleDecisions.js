// CMAT decisions on conflicts between the CMAT QA/Proofreading job aid and the KP Style Guide.
// Source: "CMAT QA Review Agent - Rule Conflicts" sheet. When a decision changes, update
// STYLE_DECISIONS and the matching check below (and CMAT_STYLE_DECISIONS in parser_server/parse_file.py).

export const STYLE_DECISIONS = Object.freeze([
  { id: 1, topic: "Order for introducing acronyms", follows: "CMAT job aid", rule: "Spell out the full term first, then the acronym in parentheses: health savings account (HSA)." },
  { id: 2, topic: "Minimum acronym reuse", follows: "CMAT decision", rule: "Only introduce (spell out) an acronym when it is used at least twice after it is introduced." },
  { id: 3, topic: "Member Services", follows: "KP Style Guide", rule: "Use \"Member Services\". Do not use \"Member Service Contact Center\" or \"customer service\"." },
  { id: 4, topic: "Use of \"KP\"", follows: "KP Style Guide", rule: "Spell out Kaiser Permanente. No exception for character limits or Excel spacing." },
  { id: 5, topic: "Markets vs. regions", follows: "CMAT job aid", rule: "Use \"markets\", not \"regions\"." },
  { id: 6, topic: "Kaiser Permanente HealthConnect®", follows: "CMAT job aid", rule: "Full name \"Kaiser Permanente HealthConnect®\" on first reference, \"KP HealthConnect\" after that." },
  { id: 7, topic: "Buyer instructions vs. CMAT formatting", follows: "Buyer", rule: "Explicit buyer instructions and locked buyer templates take precedence over CMAT formatting defaults (Arial 11, left alignment, 1.15 spacing, branded templates)." },
]);

const ACRONYM_STOPLIST = new Set(["II", "III", "IV", "VI", "VII", "VIII", "IX", "XI", "XII", "US", "USA", "OK", "AM", "PM", "ID", "TV"]);

// Letters an acronym could be built from: initials of each word plus capitals inside words (e.g. "GeoAccess").
function termLetters(term) {
  return String(term)
    .split(/[\s\-/]+/)
    .filter(Boolean)
    .map((word) => word.replace(/[^A-Za-z&]/g, ""))
    .filter(Boolean)
    .map((word) => (word[0] + word.slice(1).replace(/[^A-Z&]/g, "")).toUpperCase())
    .join("");
}

function isSubsequence(acronym, letters) {
  let i = 0;
  for (const ch of letters) if (ch === acronym[i]) i += 1;
  return i === acronym.length;
}

function snippetAt(text, index, length) {
  const start = Math.max(0, index - 45);
  const end = Math.min(text.length, index + length + 80);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

function countAfter(text, acronym, fromIndex) {
  const re = new RegExp(`\\b${acronym}s?\\b`, "g");
  re.lastIndex = fromIndex;
  let count = 0;
  while (re.exec(text)) count += 1;
  return count;
}

// Decisions 1 and 2: acronym order and reuse.
export function findAcronymIssues(text = "") {
  const acronymFirst = [];
  const underused = [];
  const seen = new Set();

  // "WIC (Women, Infants, and Children)" -> acronym first (decision 1).
  const acrFirst = /\b([A-Z][A-Z&]{1,7})s?\s*\(([A-Za-z][A-Za-z,&'\- ]{3,80}?)\)/g;
  let m;
  while ((m = acrFirst.exec(text))) {
    const [whole, acronym, term] = m;
    if (ACRONYM_STOPLIST.has(acronym) || /^[A-Z&\s]+$/.test(term)) continue;
    const letters = termLetters(term.replace(/\b(and|of|the|for|in|on|to|a|an)\b/gi, ""));
    if (letters[0] === acronym[0] && isSubsequence(acronym.replace(/&/g, ""), letters.replace(/&/g, ""))) {
      acronymFirst.push(snippetAt(text, m.index, whole.length));
      seen.add(acronym);
      const uses = countAfter(text, acronym, m.index + whole.length);
      if (uses < 2) underused.push(`${acronym}: used ${uses} time${uses === 1 ? "" : "s"} after it is introduced`);
    }
  }

  // "health savings account (HSA)" -> correct order; check reuse (decision 2).
  const fullFirst = /\(([A-Z][A-Z&]{1,7})s?\)/g;
  while ((m = fullFirst.exec(text))) {
    const acronym = m[1];
    if (seen.has(acronym) || ACRONYM_STOPLIST.has(acronym)) continue;
    const before = text.slice(Math.max(0, m.index - 120), m.index).split(/[.;:\n(]/).pop();
    const words = before.trim().split(/\s+/).slice(-Math.max(acronym.length + 3, 4)).join(" ");
    if (!isSubsequence(acronym.replace(/&/g, ""), termLetters(words).replace(/&/g, ""))) continue;
    seen.add(acronym);
    const uses = countAfter(text, acronym, m.index + m[0].length);
    if (uses < 2) underused.push(`${acronym}: used ${uses} time${uses === 1 ? "" : "s"} after it is introduced`);
  }

  return { acronymFirst: acronymFirst.slice(0, 3), underused: underused.slice(0, 3) };
}

// Decision 6: first reference must be the full product name.
export function findHealthConnectIssue(text = "") {
  const first = /\b(?:(Kaiser Permanente)\s+|(KP)\s+)?HealthConnect\b/.exec(text);
  if (!first || first[1]) return null;
  return snippetAt(text, first.index, first[0].length);
}

// Term rules (decisions 3, 4, 5). `pattern` must be global.
export const DECISION_TERM_RULES = [
  {
    decision: 4,
    severity: "Medium",
    pattern: /\bKP\b(?!\s+HealthConnect)/g,
    title: "Spell out Kaiser Permanente",
    detail: "CMAT decision (follows the KP Style Guide): spell out Kaiser Permanente in proposal responses. There is no exception for character limits or Excel spacing. \"KP HealthConnect\" after the first reference is allowed.",
  },
  {
    decision: 3,
    severity: "Medium",
    pattern: /\bMember Service Contact Center\b/gi,
    title: "Use \"Member Services\"",
    detail: "CMAT decision (follows the KP Style Guide): use \"Member Services\". \"Member Service Contact Center\" is a California name used before 2022.",
  },
  {
    decision: 3,
    severity: "Medium",
    pattern: /\bcustomer service\b/gi,
    title: "Use \"Member Services\" instead of \"customer service\"",
    detail: "The QA and Proofreading Overview and the KP Style Guide both prefer \"Member Services\" over \"customer service\".",
  },
  {
    decision: 5,
    severity: "Low",
    pattern: /\bregions?\b/gi,
    title: "Use \"markets\", not \"regions\"",
    detail: "CMAT decision (follows the QA and Proofreading Overview): refer to Kaiser Permanente areas as markets, not regions.",
  },
];

export const BUYER_PRECEDENCE_NOTE =
  "Explicit buyer instructions and locked buyer templates take precedence over CMAT formatting defaults (Arial 11, left alignment, 1.15 spacing, branded templates).";
