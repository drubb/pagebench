import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { canLookUpNetwork, lookUpNetwork, parseNetwork } from "../../popup/tools/hosting.js";

const realFetch = globalThis.fetch;

describe("lookup of the network operator", () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("offers no lookup for private addresses", () => {
    for (const ip of ["193.99.144.85", "2a01:4f8:1:3::2"]) assert.equal(canLookUpNetwork(ip), true);
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "192.168.0.10",
      "::1",
      "fd00::1",
      "::ffff:10.0.0.1",
      "example.com",
      "",
      null,
      undefined,
    ]) {
      assert.equal(canLookUpNetwork(ip), false, String(ip));
    }
  });

  it("reads the company from the answers of RIPEstat", () => {
    const nameOf = (holder) => parseNetwork({ asns: [{ asn: 1, holder }] }).operators[0].name;
    assert.equal(nameOf("HETZNER-AS Hetzner Online GmbH"), "Hetzner Online GmbH");
    assert.equal(nameOf("FASTLY - Fastly, Inc."), "Fastly, Inc.");
    assert.equal(nameOf("PLUSLINE Plus.line AG"), "Plus.line AG");
    assert.equal(nameOf("SINGLE"), "SINGLE");
    assert.equal(nameOf(null), "");

    assert.deepEqual(
      parseNetwork(
        { resource: "151.101.128.0/22", asns: [{ asn: 54113, holder: "FASTLY - Fastly, Inc." }] },
        { located_resources: [{ location: "US" }, { location: "US" }, { location: "ZZ" }] }
      ),
      {
        operators: [{ asn: 54113, name: "Fastly, Inc." }],
        range: "151.101.128.0/22",
        countries: ["US"],
        isCdn: true,
      }
    );
    const empty = { operators: [], range: "", countries: [], isCdn: false };
    assert.deepEqual(parseNetwork({ resource: "203.0.113.5", asns: [] }, null), empty);
    assert.deepEqual(parseNetwork(undefined, { located_resources: "x" }), empty);
  });

  it("sends only the address, and needs no country", async () => {
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      if (url.includes("country")) return new Response("", { status: 500 });
      return Response.json({ status: "ok", data: { resource: "2a01:4f8::/32", asns: [] } });
    };
    await lookUpNetwork("2a01:4f8::1");
    assert.deepEqual(
      calls.map(({ url }) => url),
      [
        "https://stat.ripe.net/data/prefix-overview/data.json?resource=2a01%3A4f8%3A%3A1",
        "https://stat.ripe.net/data/rir-stats-country/data.json?resource=2a01%3A4f8%3A%3A1",
      ]
    );
    for (const { options } of calls) {
      assert.equal(options.credentials, "omit");
      assert.equal(options.referrerPolicy, "no-referrer");
      assert.equal(options.headers, undefined);
    }

    calls.length = 0;
    await assert.rejects(lookUpNetwork("192.168.0.1"));
    assert.equal(calls.length, 0);
  });

  it("fails if the service gives no operator data", async () => {
    globalThis.fetch = async () => Response.json({ status: "error" });
    await assert.rejects(lookUpNetwork("193.99.144.85"));
  });
});
