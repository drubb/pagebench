import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  compareSemver,
  computeNextVersion,
  extractChangelogSection,
  setChangelogDate,
  setVersionHistoryDate,
} from "../../scripts/release.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("release version helper", () => {
  it("computes patch, minor, major, and explicit semver bumps", () => {
    assert.equal(computeNextVersion("1.0.0", "patch"), "1.0.1");
    assert.equal(computeNextVersion("1.0.0", "minor"), "1.1.0");
    assert.equal(computeNextVersion("1.0.0", "major"), "2.0.0");
    assert.equal(computeNextVersion("1.0.0", "1.2.3"), "1.2.3");
  });

  it("rejects non-increasing or malformed target versions", () => {
    assert.throws(() => computeNextVersion("1.2.0", "1.2.0"), /strictly greater/);
    assert.throws(() => computeNextVersion("1.2.0", "1.1.9"), /strictly greater/);
    assert.throws(() => computeNextVersion("1.2.0", "v1.3.0"), /Invalid version target/);
  });

  it("compares semver strings numerically", () => {
    assert.ok(compareSemver("1.10.0", "1.2.0") > 0);
    assert.equal(compareSemver("1.0.0", "1.0.0"), 0);
    assert.ok(compareSemver("0.9.9", "1.0.0") < 0);
  });

  it("extracts matching version notes from CHANGELOG.md", () => {
    const sample = [
      "# Changelog",
      "",
      "## [Unreleased]",
      "",
      "## [1.1.0] - 2026-12-31",
      "",
      "### Added",
      "- New feature",
      "",
      "### Fixed",
      "- Bug fix",
      "",
      "## [1.0.0] - 2026-12-30",
      "",
      "### Added",
      "- Initial release",
    ].join("\n");

    assert.equal(
      extractChangelogSection(sample, "1.1.0"),
      "### Added\n- New feature\n\n### Fixed\n- Bug fix"
    );
    assert.equal(extractChangelogSection(sample, "v1.0.0"), "### Added\n- Initial release");
    assert.equal(extractChangelogSection(sample, "2.0.0"), "");
    assert.equal(extractChangelogSection(sample, "1a0b0"), "");
  });

  it("sets the date of one version only", () => {
    const changelog = [
      "## [1.0.10] - 2026-12-31",
      "- Since 2026-12-31",
      "## [1.0.1] - 2026-12-30",
      "- Since 2026-12-30",
    ].join("\n");
    assert.equal(
      setChangelogDate(changelog, "1.0.1", "2027-01-05"),
      changelog.replace("[1.0.1] - 2026-12-30", "[1.0.1] - 2027-01-05")
    );
    assert.equal(setChangelogDate(changelog, "1.0.2", "2027-01-05"), changelog);

    const table = [
      "| 1.0.10 | 2026-12-31 | Fixes. | Draft |",
      "| 1.0.1 | 2026-12-30 | Since 2026-12-30. | Draft |",
    ].join("\n");
    assert.equal(
      setVersionHistoryDate(table, "1.0.1", "2027-01-05"),
      table.replace("| 2026-12-30 |", "| 2027-01-05 |")
    );
    assert.equal(setVersionHistoryDate(table, "1.0.2", "2027-01-05"), table);
  });

  it("finds the dates of the current version in the repo files", () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
    const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8");
    assert.ok(
      setChangelogDate(read("CHANGELOG.md"), version, "2099-01-01").includes(
        `## [${version}] - 2099-01-01`
      )
    );
    assert.ok(
      setVersionHistoryDate(read("CHROMEWEBSTORE.md"), version, "2099-01-01").includes(
        `| ${version} | 2099-01-01 |`
      )
    );
  });

  it("extracts current manifest version notes from repo CHANGELOG.md", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
    const changelog = fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8");
    const notes = extractChangelogSection(changelog, manifest.version);
    assert.ok(notes.length > 0, `CHANGELOG.md should contain notes for ${manifest.version}`);
    // A release with only corrections has no "Added" section
    assert.match(notes, /^### (Added|Changed|Deprecated|Removed|Fixed|Security)\n- /m);
  });
});
