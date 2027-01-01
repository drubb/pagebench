// Network operator of an IP address, for the Tech Stack tool. The lookup runs only after a click,
// because it sends the address to an external service (RIPEstat of the RIPE NCC).
import { isPrivateHostname } from "./shared.js";

const LOOKUP_URL = "https://stat.ripe.net/data";
const LOOKUP_TIMEOUT_MS = 10000;

// Networks of CDNs and protection services. The server of the site is behind them. Networks that also
// host websites themselves, such as those of Amazon or Google, do not belong here.
const CDN_NETWORKS = new Set([
  13335, // Cloudflare
  209242, // Cloudflare
  54113, // Fastly
  16625, // Akamai
  20940, // Akamai
  19551, // Imperva (Incapsula)
  30148, // Sucuri
  34309, // Link11
  60068, // CDN77
  200325, // bunny.net
]);

export function canLookUpNetwork(ip) {
  return typeof ip === "string" && /^[\da-f:.]+$/i.test(ip) && !isPrivateHostname(ip);
}

const cleanText = (value) => (typeof value === "string" ? value.trim().slice(0, 120) : "");

// "HETZNER-AS Hetzner Online GmbH" and "FASTLY - Fastly, Inc." start with the short network name
function getCompanyName(holder) {
  const text = cleanText(holder);
  return /^\S+\s+(?:-\s+)?(\S.*)$/.exec(text)?.[1] ?? text;
}

export function parseNetwork(overview, registration) {
  const networks = Array.isArray(overview?.asns) ? overview.asns : [];
  const operators = networks
    .filter((network) => Number.isInteger(network?.asn))
    .map(({ asn, holder }) => ({ asn, name: getCompanyName(holder) }));
  const places = Array.isArray(registration?.located_resources)
    ? registration.located_resources
    : [];
  const countries = new Set(
    places.map((place) => place?.location).filter((code) => /^(?!ZZ)[A-Z]{2}$/.test(code))
  );
  return {
    operators,
    range: operators.length > 0 ? cleanText(overview.resource) : "",
    countries: [...countries],
    isCdn: operators.some(({ asn }) => CDN_NETWORKS.has(asn)),
  };
}

async function fetchLookup(endpoint, ip) {
  const res = await fetch(
    `${LOOKUP_URL}/${endpoint}/data.json?resource=${encodeURIComponent(ip)}`,
    {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    }
  );
  if (!res.ok) throw new Error(`Lookup failed with status ${res.status}`);
  const answer = await res.json();
  if (answer?.status !== "ok") throw new Error("Lookup gave no data");
  return answer.data;
}

export async function lookUpNetwork(ip) {
  if (!canLookUpNetwork(ip)) throw new Error("No public IP address");
  const [overview, registration] = await Promise.all([
    fetchLookup("prefix-overview", ip),
    // The operator is useful also without the country
    fetchLookup("rir-stats-country", ip).catch(() => null),
  ]);
  return parseNetwork(overview, registration);
}
