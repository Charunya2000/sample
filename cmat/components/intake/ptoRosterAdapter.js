import { PC_ROSTER, QA_ROSTER } from "./referenceData.js";

const normalize = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const validDate = (value) => {
  const text = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === text;
};

function matchEmployee(event, roster) {
  const name = normalize(event.name);
  if (!name) return null;

  const exact = roster.filter((person) => normalize(person.n) === name);
  if (exact.length === 1) return exact[0].n;
  if (exact.length > 1) return null;

  const partial = roster.filter((person) => {
    const full = normalize(person.n);
    const parts = full.split(" ");
    return name === parts[0] || name === parts[parts.length - 1];
  });

  return partial.length === 1 ? partial[0].n : null;
}

function enrichRoster(roster, events) {
  const matches = new Map();
  const unmatched = [];

  for (const event of events) {
    if (!event || event.kind !== "pto") continue;
    if (!validDate(event.start) || !validDate(event.end)) continue;
    if (event.end < event.start) continue;

    const employee = matchEmployee(event, roster);

    if (!employee) {
      unmatched.push(event.id ?? null);
      continue;
    }

    const ranges = matches.get(employee) || [];
    ranges.push([
      event.start,
      event.end,
      String(event.title || "PTO"),
    ]);
    matches.set(employee, ranges);
  }

  return {
    roster: roster.map((person) => ({
      ...person,
      p: matches.get(person.n) || [],
    })),
    unmatched,
  };
}

/**
 * null/undefined: live PTO unavailable, preserve existing roster.
 * []: successful empty live PTO, clear hardcoded PTO.
 * [...] : replace hardcoded PTO with current live events.
 */
export function buildPtoEnrichedRosters(
  ptoEvents = null,
  {
    pcRoster = PC_ROSTER,
    qaRoster = QA_ROSTER,
  } = {}
) {
  if (ptoEvents == null) {
    return {
      pcRoster: pcRoster.map((person) => ({
        ...person,
        p: [...(person.p || [])],
      })),
      qaRoster: qaRoster.map((person) => ({
        ...person,
        p: [...(person.p || [])],
      })),
      live: false,
      unmatched: [],
    };
  }

  if (!Array.isArray(ptoEvents)) {
    throw new TypeError("ptoEvents must be an array or null.");
  }

  const pc = enrichRoster(pcRoster, ptoEvents);
  const qa = enrichRoster(qaRoster, ptoEvents);

  return {
    pcRoster: pc.roster,
    qaRoster: qa.roster,
    live: true,
    unmatched: [...new Set([...pc.unmatched, ...qa.unmatched])],
  };
}