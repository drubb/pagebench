import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { t, tCount } from "../../popup/tools/shared.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "../..");

function loadLocale(code) {
  return JSON.parse(fs.readFileSync(path.join(root, "_locales", code, "messages.json"), "utf8"));
}

describe("chrome.i18n locale catalogs (en + de)", () => {
  const en = loadLocale("en");
  const de = loadLocale("de");

  it("keeps exact key parity between en and de with non-empty messages", () => {
    const enKeys = Object.keys(en).sort();
    const deKeys = Object.keys(de).sort();
    assert.deepEqual(deKeys, enKeys);

    for (const [localeName, catalog] of [
      ["en", en],
      ["de", de],
    ]) {
      for (const [key, entry] of Object.entries(catalog)) {
        assert.equal(typeof entry?.message, "string", `${localeName}.${key} missing message`);
        assert.ok(entry.message.trim().length > 0, `${localeName}.${key} message is empty`);
      }
    }
  });

  it("respects Chrome Web Store length limits for name and description in every locale", () => {
    for (const [localeName, catalog] of [
      ["en", en],
      ["de", de],
    ]) {
      assert.ok(catalog.extName.message.length <= 75, `${localeName}.extName exceeds 75 chars`);
      assert.ok(
        catalog.extDescription.message.length <= 132,
        `${localeName}.extDescription exceeds 132 chars`
      );
    }
  });

  it("uses the singular text only for the number 1", () => {
    const original = globalThis.chrome;
    try {
      for (const [catalog, texts] of [
        [en, ["0 fields", "1 field", "2 fields"]],
        [de, ["0 Felder", "1 Feld", "2 Felder"]],
      ]) {
        globalThis.chrome = {
          i18n: {
            getMessage: (key, [count]) => catalog[key]?.message.replace("$COUNT$", count) ?? "",
          },
        };
        const text = (n) => tCount("pillFieldsCount", n, "one", "many");
        assert.deepEqual([0, 1, 2].map(text), texts);
      }
    } finally {
      globalThis.chrome = original;
    }
    // Outside the extension, the English texts of the code are used
    assert.equal(tCount("missing", 1, "1 field", "1 fields"), "1 field");
  });

  it("has a German text for each message of the page overlays", () => {
    const dir = path.join(root, "content");
    const keys = new Set();
    for (const file of fs.readdirSync(dir)) {
      const source = fs.readFileSync(path.join(dir, file), "utf8");
      for (const [, key] of source.matchAll(/\bt\(\s*"(\w+)"/g)) keys.add(key);
      for (const [, key] of source.matchAll(/\btCount\(\s*"(\w+)"/g)) {
        keys.add(`${key}One`).add(`${key}Many`);
      }
    }
    assert.ok(keys.size > 150);
    const untranslated = [...keys].filter((key) => en[key].message === de[key].message);
    assert.deepEqual(untranslated, []);
  });

  it("falls back cleanly in t() when chrome.i18n is unavailable", () => {
    assert.equal(t("missingKey", undefined, "Fallback Label"), "Fallback Label");
    assert.equal(t("missingKey"), "missingKey");
  });
});
