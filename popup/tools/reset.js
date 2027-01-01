// Quick State Reset tool UI module
// Selectively clears cookies, localStorage, sessionStorage, IndexedDB, Cache Storage, and service workers for the current origin.
import {
  cookieAppliesToHost,
  frameTarget,
  getSiteDomain,
  getTabCookieStoreId,
  hasOptionalPermission,
  isInjectableUrl as isHttpUrl,
  runInPage,
  t,
  tCount,
} from "./shared.js";
import { createSummary } from "./ui.js";

const AUTO_RELOAD_KEY = "quickResetAutoReload";

// Executed inside active tab's top frame to count current origin state
async function countOriginState(expectedOrigin) {
  if (window.location.origin !== expectedOrigin) return { originChanged: true };
  let localCount = 0;
  let sessionCount = 0;
  let idbCount = 0;
  let cacheCount = 0;
  let workerCount = 0;
  try {
    localCount = window.localStorage.length;
  } catch {}
  try {
    sessionCount = window.sessionStorage.length;
  } catch {}
  try {
    if (typeof indexedDB !== "undefined" && typeof indexedDB.databases === "function") {
      const dbs = await indexedDB.databases();
      idbCount = (dbs || []).length;
    }
  } catch {}
  try {
    if (typeof caches !== "undefined" && typeof caches.keys === "function") {
      const names = await caches.keys();
      cacheCount = (names || []).length;
    }
  } catch {}
  try {
    // Insecure origins have no service workers
    workerCount = (await navigator.serviceWorker?.getRegistrations())?.length ?? 0;
  } catch {}
  return { localCount, sessionCount, idbCount, cacheCount, workerCount };
}

// Executed inside active tab's top frame to clear selected origin storage
async function clearOriginState(opts, expectedOrigin) {
  // The page can redirect while the popup is open. Never clear an origin that is not on display.
  if (window.location.origin !== expectedOrigin) return { originChanged: true };
  const cleared = {};
  if (opts.local) {
    try {
      const n = window.localStorage.length;
      window.localStorage.clear();
      cleared.local = n;
    } catch {}
  }
  if (opts.session) {
    try {
      const n = window.sessionStorage.length;
      window.sessionStorage.clear();
      cleared.session = n;
    } catch {}
  }
  if (opts.idb) {
    try {
      if (typeof indexedDB !== "undefined" && typeof indexedDB.databases === "function") {
        const dbs = await indexedDB.databases();
        let removed = 0;
        let blocked = 0;
        for (const db of dbs || []) {
          if (!db?.name) continue;
          const result = await new Promise((resolve) => {
            const req = indexedDB.deleteDatabase(db.name);
            req.onsuccess = () => resolve("ok");
            req.onblocked = () => resolve("blocked");
            req.onerror = () => resolve("error");
          });
          if (result === "ok") removed++;
          else blocked++;
        }
        cleared.idb = { removed, blocked };
      }
    } catch {}
  }
  // Before the caches, because a service worker can fill them again
  if (opts.workers) {
    try {
      const isControlled = Boolean(navigator.serviceWorker?.controller);
      const registrations = (await navigator.serviceWorker?.getRegistrations()) ?? [];
      let removed = 0;
      for (const registration of registrations) {
        if (await registration.unregister()) removed++;
      }
      cleared.workers = { removed, isControlled: isControlled && removed > 0 };
    } catch {}
  }
  if (opts.caches) {
    try {
      if (typeof caches !== "undefined" && typeof caches.keys === "function") {
        const names = await caches.keys();
        let removed = 0;
        for (const name of names || []) {
          if (await caches.delete(name)) removed++;
        }
        cleared.caches = removed;
      }
    } catch {}
  }
  return cleared;
}

async function getCookiesForOrigin(tab, tabUrl) {
  const storeId = await getTabCookieStoreId(tab);
  const map = new Map();
  let targetHost = "";
  let siteDomain = "";
  let topLevelSite = "";
  try {
    const u = new URL(tabUrl);
    targetHost = u.hostname.toLowerCase();
    siteDomain = getSiteDomain(targetHost) || targetHost;
    topLevelSite = `${u.protocol}//${targetHost}`;
  } catch {
    return [];
  }
  const add = (list) => {
    for (const c of list || []) {
      if (!cookieAppliesToHost(c, targetHost)) continue;
      const key = `${c.storeId}|${c.partitionKey?.topLevelSite || ""}|${c.domain}|${c.path}|${c.name}`;
      if (!map.has(key)) map.set(key, c);
    }
  };
  // Query by site domain (plus host and url) so parent-domain path-scoped cookies (e.g. Domain=shop.test; Path=/auth) are included
  try {
    add(await chrome.cookies.getAll({ domain: siteDomain, storeId }));
  } catch {}
  if (siteDomain !== targetHost) {
    try {
      add(await chrome.cookies.getAll({ domain: targetHost, storeId }));
    } catch {}
  }
  try {
    add(await chrome.cookies.getAll({ url: tabUrl, storeId }));
  } catch {}
  try {
    add(
      await chrome.cookies.getAll({
        domain: siteDomain,
        partitionKey: { topLevelSite },
        storeId,
      })
    );
  } catch {}
  return Array.from(map.values());
}

export function createQuickReset(onSummaryChange) {
  const originEl = document.getElementById("reset-origin");
  const clearBtn = document.getElementById("reset-clear-btn");
  const statusEl = document.getElementById("reset-status");
  const autoReloadEl = document.getElementById("reset-auto-reload");
  const optCookies = document.getElementById("reset-opt-cookies");
  const optLocal = document.getElementById("reset-opt-local");
  const optSession = document.getElementById("reset-opt-session");
  const optIdb = document.getElementById("reset-opt-idb");
  const optCaches = document.getElementById("reset-opt-caches");
  const optWorkers = document.getElementById("reset-opt-workers");

  const cntCookies = document.getElementById("reset-cnt-cookies");
  const cntLocal = document.getElementById("reset-cnt-local");
  const cntSession = document.getElementById("reset-cnt-session");
  const cntIdb = document.getElementById("reset-cnt-idb");
  const cntCaches = document.getElementById("reset-cnt-caches");
  const cntWorkers = document.getElementById("reset-cnt-workers");

  let activeTab = null;
  let shownUrl = "";
  let hasCookiesPerm = false;

  const setSummary = createSummary(
    onSummaryChange,
    () => activeTab,
    t("badgeClear", undefined, "Clear")
  );

  function emitSummary(total = null) {
    if (typeof total !== "number") return setSummary();
    setSummary(tCount("commonCountItems", total, `${total} item`, `${total} items`), "muted");
  }

  async function refresh() {
    statusEl.hidden = true;
    if (!isHttpUrl(activeTab?.url)) {
      originEl.textContent = t("commonUnavailableTitle", undefined, "Unavailable on this page");
      clearBtn.disabled = true;
      emitSummary(null);
      return;
    }

    shownUrl = activeTab.url;
    const shownOrigin = new URL(shownUrl).origin;
    originEl.textContent = shownOrigin;
    clearBtn.disabled = false;

    hasCookiesPerm = await hasOptionalPermission("cookies");
    let cookieCount = 0;
    let cookiesReadable = hasCookiesPerm;
    if (hasCookiesPerm) {
      try {
        cookieCount = (await getCookiesForOrigin(activeTab, shownUrl)).length;
      } catch (err) {
        console.debug("Failed to read the cookies of the tab:", err);
        cookiesReadable = false;
      }
    }

    let counts = { localCount: 0, sessionCount: 0, idbCount: 0, cacheCount: 0, workerCount: 0 };
    try {
      const result = await runInPage(activeTab, countOriginState, { args: [shownOrigin] });
      if (result?.originChanged) throw new Error(originChangedText());
      if (result) counts = result;
    } catch (err) {
      const reason = err?.message || t("resetBlocked", undefined, "blocked");
      statusEl.textContent = t(
        "resetInspectError",
        [reason],
        `Could not inspect page storage: ${reason}`
      );
      statusEl.hidden = false;
    }

    cntCookies.textContent = cookiesReadable
      ? String(cookieCount)
      : hasCookiesPerm
        ? t("commonUnknown", undefined, "Unknown")
        : t("resetGrantOnClear", undefined, "Grant on clear");
    cntLocal.textContent = String(counts.localCount);
    cntSession.textContent = String(counts.sessionCount);
    cntIdb.textContent = String(counts.idbCount);
    cntCaches.textContent = String(counts.cacheCount);
    cntWorkers.textContent = String(counts.workerCount);

    emitSummary(
      cookieCount +
        counts.localCount +
        counts.sessionCount +
        counts.idbCount +
        counts.cacheCount +
        counts.workerCount
    );
  }

  function originChangedText() {
    return t(
      "resetOriginChanged",
      undefined,
      "the tab now shows a different site, open the popup again"
    );
  }

  function startClear() {
    if (!isHttpUrl(activeTab?.url)) return;

    const opts = {
      cookies: optCookies.checked,
      local: optLocal.checked,
      session: optSession.checked,
      idb: optIdb.checked,
      caches: optCaches.checked,
      workers: optWorkers.checked,
    };

    if (!Object.values(opts).some(Boolean)) {
      statusEl.textContent = t(
        "resetSelectOne",
        undefined,
        "Select at least one storage type to clear."
      );
      statusEl.hidden = false;
      return;
    }

    // Request optional cookies permission synchronously inside user gesture if needed
    const cookiePermPromise =
      opts.cookies && !hasCookiesPerm
        ? chrome.permissions.request({ permissions: ["cookies"] })
        : null;

    performClear(opts, cookiePermPromise);
  }

  async function performClear(opts, cookiePermPromise) {
    // Keep the address that the user saw, also if the page navigates in the meantime
    const targetUrl = shownUrl;
    clearBtn.disabled = true;
    const summaryParts = [];
    const errors = [];

    try {
      if (opts.cookies) {
        if (cookiePermPromise) {
          try {
            hasCookiesPerm = Boolean(await cookiePermPromise);
          } catch {
            hasCookiesPerm = false;
          }
        }
        if (hasCookiesPerm) {
          try {
            const cookies = await getCookiesForOrigin(activeTab, targetUrl);
            const activeHost = new URL(targetUrl).hostname.toLowerCase();
            let removed = 0;
            for (const c of cookies) {
              const protocol = c.secure ? "https:" : "http:";
              // Always remove via activeHost so parent-domain cookies are cleared without
              // accidentally deleting same-named host-only cookies on the parent domain.
              const url = `${protocol}//${activeHost}${c.path || "/"}`;
              const details = { url, name: c.name, storeId: c.storeId };
              if (c.partitionKey) details.partitionKey = c.partitionKey;
              try {
                const r = await chrome.cookies.remove(details);
                if (r) removed++;
              } catch {}
            }
            summaryParts.push(t("resetCountCookies", [String(removed)], `${removed} cookie(s)`));
          } catch (err) {
            const reason = err?.message || t("commonFail", undefined, "Fail");
            errors.push(t("resetErrCookies", [reason], `cookies: ${reason}`));
          }
        } else {
          errors.push(
            t("resetCookiesSkipped", undefined, "cookies skipped (optional permission declined)")
          );
        }
      }

      if (opts.local || opts.session || opts.idb || opts.caches || opts.workers) {
        try {
          const res = await chrome.scripting.executeScript({
            target: frameTarget(activeTab),
            func: clearOriginState,
            args: [opts, new URL(targetUrl).origin],
          });
          const cleared = res?.[0]?.result;
          if (cleared?.originChanged) throw new Error(originChangedText());
          if (cleared && typeof cleared === "object") {
            if (typeof cleared.local === "number")
              summaryParts.push(`${cleared.local} localStorage`);
            if (typeof cleared.session === "number") {
              summaryParts.push(`${cleared.session} sessionStorage`);
            }
            if (cleared.idb) {
              summaryParts.push(
                cleared.idb.blocked > 0
                  ? t(
                      "resetCountIdbBlocked",
                      [String(cleared.idb.removed), String(cleared.idb.blocked)],
                      `${cleared.idb.removed} IndexedDB (${cleared.idb.blocked} blocked/failed)`
                    )
                  : `${cleared.idb.removed} IndexedDB`
              );
            }
            if (typeof cleared.caches === "number") {
              summaryParts.push(
                t("resetCountCaches", [String(cleared.caches)], `${cleared.caches} cache(s)`)
              );
            }
            if (cleared.workers) {
              const count = String(cleared.workers.removed);
              summaryParts.push(t("resetCountWorkers", [count], `${count} service worker(s)`));
              if (cleared.workers.isControlled && !autoReloadEl.checked) {
                errors.push(
                  t(
                    "resetWorkerActive",
                    undefined,
                    "the removed service worker stays active in open tabs until you reload them"
                  )
                );
              }
            }
          }
        } catch (err) {
          const reason = err?.message || t("resetBlocked", undefined, "blocked");
          errors.push(t("resetErrPageStorage", [reason], `page storage: ${reason}`));
        }
      }

      const msg = [
        summaryParts.length > 0
          ? t(
              "resetClearedSummary",
              [summaryParts.join(", ")],
              `Cleared: ${summaryParts.join(", ")}.`
            )
          : t("resetNothingCleared", undefined, "Nothing cleared."),
        errors.length > 0
          ? t("resetNotesSummary", [errors.join("; ")], `Notes: ${errors.join("; ")}.`)
          : "",
      ]
        .filter(Boolean)
        .join(" ");

      statusEl.textContent = msg;
      statusEl.hidden = false;

      if (autoReloadEl.checked && summaryParts.length > 0) {
        await chrome.tabs.reload(activeTab.id);
      } else {
        await refresh();
        statusEl.textContent = msg;
        statusEl.hidden = false;
      }
    } finally {
      clearBtn.disabled = !isHttpUrl(activeTab?.url);
    }
  }

  async function load(tab) {
    activeTab = tab ?? null;
    try {
      const saved = await chrome.storage.local.get(AUTO_RELOAD_KEY);
      autoReloadEl.checked = Boolean(saved[AUTO_RELOAD_KEY]);
    } catch {
      autoReloadEl.checked = false;
    }
    if (!isHttpUrl(activeTab?.url)) {
      originEl.textContent = t("commonUnavailableTitle", undefined, "Unavailable on this page");
      clearBtn.disabled = true;
    }
    emitSummary(null);
  }

  clearBtn.addEventListener("click", () => startClear());
  autoReloadEl.addEventListener("change", async () => {
    try {
      await chrome.storage.local.set({ [AUTO_RELOAD_KEY]: autoReloadEl.checked });
    } catch {}
  });

  return { load, refresh };
}
