// Check for broken links. It runs only after a click, because it sends requests to other sites.
import { isAllowedImageFetchTarget } from "./shared.js";

export const MAX_LINK_CHECKS = 200;
const PARALLEL_CHECKS = 6;
const TIMEOUT_MS = 8000;
const REPORT_EVERY = 10;

// A request alone can already do something on the server, for example cancel a newsletter
const ACTION_WORDS =
  /(?:^|[^a-z])(?:log-?out|sign-?out|log-?off|abmeld\w*|unsubscribe|abbestell\w*|austragen|delete|remove|loesch\w*|cancel|confirm|activate|verify|bestaetig\w*|token|add-to-cart|warenkorb)(?:[^a-z]|$)/i;

// Addresses that the check leaves out: actions, and private hosts that the page itself is not on
export function isSkippedLink(url, pageUrl) {
  try {
    const { pathname, search } = new URL(url);
    return ACTION_WORDS.test(pathname + search) || !isAllowedImageFetchTarget(url, pageUrl);
  } catch {
    return true;
  }
}

// Only 404 and 410 say that a page does not exist. Many sites refuse automatic requests with other
// codes, so these results stay open.
export function rateLinkStatus(status) {
  if (status === 404 || status === 410) return "broken";
  return status >= 200 && status < 400 ? "ok" : "unknown";
}

export async function checkLink(url, signal) {
  const request = async (method) => {
    const stop = new AbortController();
    const res = await fetch(url, {
      method,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.any([signal, stop.signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    // The status is enough, so do not load the content
    stop.abort();
    return res.status;
  };
  let status = 0;
  try {
    status = await request("HEAD");
  } catch {
    // Some servers do not answer HEAD
  }
  if (rateLinkStatus(status) !== "ok" && !signal.aborted) {
    try {
      status = await request("GET");
    } catch {
      // Without an answer, the status of HEAD stays
    }
  }
  return { state: rateLinkStatus(status), status };
}

// Checks all addresses and reports the results in groups. onResults(results, done, total)
export async function checkLinks({ urls, pageUrl, signal, onResults, check = checkLink }) {
  const results = {};
  const queue = [];
  for (const url of urls) {
    if (queue.length >= MAX_LINK_CHECKS || isSkippedLink(url, pageUrl)) {
      results[url] = { state: "skipped", status: 0 };
    } else {
      queue.push(url);
    }
  }
  const total = queue.length;
  let done = 0;
  let pending = { ...results };
  const report = async () => {
    const batch = pending;
    pending = {};
    await onResults(batch, done, total);
  };
  await report();
  const work = async () => {
    while (queue.length > 0 && !signal.aborted) {
      const url = queue.shift();
      const result = await check(url, signal);
      if (signal.aborted) return;
      pending[url] = result;
      done++;
      if (done % REPORT_EVERY === 0) await report();
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_CHECKS }, work));
  await report();
}
