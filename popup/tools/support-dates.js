// End of support for the versions that the Tech Stack tool can see. No DOM output, no texts.
// Source: https://endoflife.date (2026-12-31). Dates in the future are fine: the tool compares them
// with the current day. Leave out versions without a fixed date.

// Per product: the oldest listed version, and the last day of support. Older versions have none.
const SUPPORT_END = {
  jQuery: { 1: "", 2: "" },
  Bootstrap: { 2: "2013-08-19", 3: "2019-07-24", 4: "2023-01-01" },
  "Vue.js": { 1: "", 2: "2023-12-31" },
  AngularJS: { 1: "2021-12-31" },
  Angular: {
    16: "2024-11-08",
    17: "2025-05-15",
    18: "2025-11-21",
    19: "2026-05-19",
    20: "2026-11-28",
    21: "2027-06-30",
    22: "2028-06-30",
  },
  Drupal: { 7: "2025-01-05", 8: "2021-11-02", 9: "2023-11-01", 10: "2026-12-11" },
  PHP: {
    7.4: "2022-11-28",
    "8.0": "2023-11-26",
    8.1: "2025-12-31",
    8.2: "2026-12-31",
    8.3: "2027-12-31",
    8.4: "2028-12-31",
    8.5: "2029-12-31",
    8.6: "2030-12-31",
  },
};

const compareVersions = (a, b) => {
  const [majorA, minorA = 0] = a.split(".").map(Number);
  const [majorB, minorB = 0] = b.split(".").map(Number);
  return majorA - majorB || minorA - minorB;
};

// Returns null if the version still has support or is not known, else { date }. The date is empty
// if the project gives none.
export function findEndedSupport(product, text, today = new Date()) {
  const versions = SUPPORT_END[product];
  const found = /(\d+)(?:\.(\d+))?/.exec(text || "");
  if (!versions || !found) return null;
  const listed = Object.keys(versions).sort(compareVersions);
  const hasMinor = listed.some((version) => version.includes("."));
  if (hasMinor && !found[2]) return null;
  const version = hasMinor ? `${found[1]}.${found[2]}` : found[1];
  if (compareVersions(version, listed[0]) < 0) return { date: "" };
  const date = versions[version];
  if (date === undefined) return null;
  // The last day still has support
  return date < today.toISOString().slice(0, 10) ? { date } : null;
}
