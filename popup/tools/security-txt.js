// Check of security.txt (RFC 9116) for the Security & CSP tool. It runs only after a click, because
// it requests a file that the page has not loaded. No DOM output and no texts.
import { fetchSiteFile, getFileState } from "./site-files.js";

// A signed file has the text between two PGP blocks
function unwrapSigned(text) {
  if (!text.trimStart().startsWith("-----BEGIN PGP SIGNED MESSAGE-----")) return text;
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/^[\s\S]*?\n\n/, "")
    .split("-----BEGIN PGP SIGNATURE-----")[0]
    .replace(/^- /gm, "");
}

export function parseSecurityTxt(text) {
  const fields = { contact: [], expires: [], canonical: [] };
  for (const line of unwrapSigned(text).split(/\r\n?|\n/)) {
    const [, name, value] = /^([a-z-]+)\s*:\s*(.*\S)\s*$/i.exec(line) ?? [];
    fields[name?.toLowerCase()]?.push(value);
  }
  return fields;
}

const DATE = /^\d{4}-\d\d-\d\dt\d\d:\d\d:\d\d(?:\.\d+)?(?:z|[+-]\d\d:\d\d)$/i;
// Any scheme is possible, but a web address must use https
const isContact = (value) => /^(?!http:)[a-z][a-z\d+.-]*:\S/i.test(value);

// Problems: noContact, contact, noExpires, severalExpires, badExpires, expired, type, canonical
export function rateSecurityTxt(file, now = Date.now()) {
  const { contact, expires, canonical } = parseSecurityTxt(file.text);
  const problems = [];
  if (contact.length === 0) problems.push({ type: "noContact" });
  for (const value of contact) if (!isContact(value)) problems.push({ type: "contact", value });

  const time = DATE.test(expires[0] ?? "") ? Date.parse(expires[0]) : Number.NaN;
  if (expires.length === 0) problems.push({ type: "noExpires" });
  else if (expires.length > 1) problems.push({ type: "severalExpires" });
  else if (Number.isNaN(time)) problems.push({ type: "badExpires", value: expires[0] });
  else if (time < now) problems.push({ type: "expired" });

  if (file.type !== "text/plain") problems.push({ type: "type", value: file.type });
  const addresses = [file.url, file.finalUrl];
  if (canonical.length > 0 && !canonical.some((value) => addresses.includes(value))) {
    problems.push({ type: "canonical" });
  }
  return { problems, expires: Number.isNaN(time) ? null : time };
}

// A text without any field is not this file. Some servers send the same text for each address.
const hasFields = (file) =>
  getFileState(file) === "found" &&
  Object.values(parseSecurityTxt(file.text)).some((values) => values.length > 0);

// state: the state of the file, or "oldPlace" if it is only at the old address /security.txt
export async function checkSecurityTxt(pageUrl, load = fetchSiteFile) {
  const { origin } = new URL(pageUrl);
  const file = await load(`${origin}/.well-known/security.txt`, { pageUrl });
  if (hasFields(file)) return { file, state: "found", ...rateSecurityTxt(file) };

  const state = getFileState(file);
  if (["found", "missing", "html"].includes(state)) {
    const oldFile = await load(`${origin}/security.txt`, { pageUrl });
    if (hasFields(oldFile)) {
      return { file: oldFile, state: "oldPlace", ...rateSecurityTxt(oldFile) };
    }
  }
  return { file, state: state === "found" ? "missing" : state, problems: [], expires: null };
}
