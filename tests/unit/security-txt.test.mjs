import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  checkSecurityTxt,
  parseSecurityTxt,
  rateSecurityTxt,
} from "../../popup/tools/security-txt.js";

const URL_NEW = "https://example.com/.well-known/security.txt";
const URL_OLD = "https://example.com/security.txt";
const NOW = Date.parse("2027-01-01T00:00:00Z");
const makeFile = (text, changes = {}) => ({
  url: URL_NEW,
  finalUrl: URL_NEW,
  status: 200,
  type: "text/plain",
  text,
  ...changes,
});
const GOOD = "Contact: mailto:security@example.com\nExpires: 2027-12-31T23:00:00.000Z\n";
const typesOf = (text, changes) =>
  rateSecurityTxt(makeFile(text, changes), NOW).problems.map(({ type }) => type);

describe("security.txt", () => {
  it("accepts a complete file", () => {
    assert.deepEqual(typesOf(GOOD), []);
    assert.deepEqual(
      typesOf(`# Comment\r\n${GOOD}Canonical: ${URL_NEW}\r\nPolicy: https://x.de/`),
      []
    );
    assert.deepEqual(
      typesOf("contact: tel:+49-1\nCONTACT: https://x.de/\nexpires: 2027-02-01t00:00:00+01:00"),
      []
    );
  });

  it("finds missing and wrong fields", () => {
    assert.deepEqual(typesOf("Policy: https://x.de/"), ["noContact", "noExpires"]);
    assert.deepEqual(typesOf(GOOD.replace("mailto:", "")), ["contact"]);
    assert.deepEqual(typesOf(GOOD.replace("mailto:security@", "http://")), ["contact"]);
    assert.deepEqual(typesOf(`${GOOD}Expires: 2028-01-01T00:00:00Z`), ["severalExpires"]);
    assert.deepEqual(typesOf(GOOD.replace(/T.*Z/, "")), ["badExpires"]);
    assert.deepEqual(typesOf(GOOD.replace("2027", "2026")), ["expired"]);
    assert.deepEqual(typesOf(GOOD, { type: "application/octet-stream" }), ["type"]);
    assert.deepEqual(typesOf(`${GOOD}Canonical: https://other.example/`), ["canonical"]);
  });

  it("reads a signed file", () => {
    const signed = `-----BEGIN PGP SIGNED MESSAGE-----\r\nHash: SHA512\r\n\r\n${GOOD}- - x\n-----BEGIN PGP SIGNATURE-----\nContact: http://no\n-----END PGP SIGNATURE-----`;
    assert.equal(parseSecurityTxt(signed).contact.length, 1);
    assert.deepEqual(typesOf(signed), []);
  });

  it("looks at the old address only if the file is missing", async () => {
    const run = async (files) => {
      const requests = [];
      const load = async (url) => {
        requests.push(url);
        const text = files[url];
        return makeFile(text ?? "", { url, finalUrl: url, status: text === undefined ? 404 : 200 });
      };
      const { state } = await checkSecurityTxt("https://example.com/a/b", load);
      return [state, requests.length];
    };
    assert.deepEqual(await run({ [URL_NEW]: GOOD }), ["found", 1]);
    assert.deepEqual(await run({ [URL_OLD]: GOOD }), ["oldPlace", 2]);
    assert.deepEqual(await run({}), ["missing", 2]);
    assert.deepEqual(await run({ [URL_NEW]: "<html>", [URL_OLD]: "<html>" }), ["html", 2]);
    assert.deepEqual(await run({ [URL_NEW]: "OK", [URL_OLD]: "OK" }), ["missing", 2]);
  });
});
