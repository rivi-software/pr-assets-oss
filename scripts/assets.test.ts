import assert from "node:assert/strict";
import { test } from "node:test";

import { planCleanup } from "./plan.ts";
import {
  assetPath,
  assetUrl,
  contentHash,
  markdownFor,
  repoFromRemote,
  safeSegment,
} from "./pr-assets.ts";

test("safeSegment keeps letters, digits, dots and dashes, and never comes back empty", () => {
  assert.equal(safeSegment("feat/pr-asset-uploads"), "feat-pr-asset-uploads");
  assert.equal(
    safeSegment("Schermafbeelding 2026-11-13 om 14.02"),
    "Schermafbeelding-2026-11-13-om-14.02"
  );
  assert.equal(safeSegment("../"), "..");
  assert.equal(safeSegment("///"), "asset");
});

test("repoFromRemote reads owner and name from GitHub remotes only", () => {
  for (const url of [
    "https://github.com/rivi-software/ecoquery.git",
    "https://github.com/rivi-software/ecoquery",
    "git@github.com:rivi-software/ecoquery.git",
    "ssh://git@github.com/rivi-software/ecoquery.git\n",
  ]) {
    assert.equal(repoFromRemote(url), "rivi-software/ecoquery", url);
  }
  assert.equal(
    repoFromRemote("https://github.com/rivi-software/agentic-seo-check.js.git"),
    "rivi-software/agentic-seo-check.js"
  );
  assert.equal(repoFromRemote("https://gitlab.com/o/r.git"), undefined);
});

test("assetPath files by owner, repository and branch and names the file by its content", () => {
  assert.equal(
    assetPath({
      branch: "feat/hosted-report",
      fileName: "/tmp/shots/Report Before.PNG",
      hash: "0123456789ab",
      sourceRepo: "rivi-software/agentic-seo-check",
    }),
    "assets/rivi-software/agentic-seo-check/feat-hosted-report/0123456789ab-Report-Before.png"
  );
});

test("contentHash is the same for the same bytes and differs for other bytes", () => {
  const bytes = new TextEncoder().encode("screenshot");
  assert.equal(
    contentHash(bytes),
    contentHash(new TextEncoder().encode("screenshot"))
  );
  assert.notEqual(
    contentHash(bytes),
    contentHash(new TextEncoder().encode("other"))
  );
  assert.equal(contentHash(bytes).length, 12);
});

test("assetUrl links the file on the asset repository's branch, escaping each segment", () => {
  assert.equal(
    assetUrl("rivi-software/pr-assets-oss", "assets/o/r/main/ff-a b.png"),
    "https://github.com/rivi-software/pr-assets-oss/raw/main/assets/o/r/main/ff-a%20b.png"
  );
});

test("markdownFor embeds an image and links anything else", () => {
  const url = "https://github.com/o/r/raw/c/p";
  assert.equal(
    markdownFor({ fileName: "a/before.png", url }),
    `![before.png](${url})`
  );
  assert.equal(
    markdownFor({ alt: "Report [after]", fileName: "after.webp", url }),
    `![Report \\[after\\]](${url})`
  );
  assert.equal(
    markdownFor({ fileName: "flow.mp4", url }),
    `[flow.mp4](${url})`
  );
});

const NOW = new Date("2026-11-13T12:00:00Z");
const SOURCE = "rivi-software/ecoquery";
const ROOT = "assets/rivi-software/ecoquery";

const daysAgo = (days: number) =>
  new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

const plan = (
  folder: string,
  lastUpload: Date,
  pulls: Parameters<typeof planCleanup>[0]["pulls"]
) =>
  planCleanup({
    folders: [{ lastUpload, path: folder }],
    now: NOW,
    pulls,
    retentionDays: 30,
    sourceRepo: SOURCE,
  })[0];

test("planCleanup keeps a branch's assets while a pull request from it is open", () => {
  const decision = plan(`${ROOT}/feat-dashboard`, daysAgo(400), [
    {
      closedAt: daysAgo(200).toISOString(),
      headRefName: "feat/dashboard",
      state: "CLOSED",
    },
    { closedAt: null, headRefName: "feat/dashboard", state: "OPEN" },
  ]);

  assert.equal(decision?.remove, false);
  assert.equal(decision?.reason, "a pull request is open");
});

test("planCleanup removes them once the retention has passed since the last pull request closed", () => {
  const merged = (days: number) => ({
    closedAt: daysAgo(days).toISOString(),
    headRefName: "feat/dashboard",
    state: "MERGED" as const,
  });
  const folder = `${ROOT}/feat-dashboard`;

  assert.equal(plan(folder, daysAgo(40), [merged(29)])?.remove, false);
  assert.equal(plan(folder, daysAgo(40), [merged(30)])?.remove, true);
  // An upload after the merge (a follow-up's screenshot) counts as activity.
  assert.equal(plan(folder, daysAgo(5), [merged(60)])?.remove, false);
});

test("planCleanup gives a branch without a pull request the retention from its last upload", () => {
  assert.equal(plan(`${ROOT}/spike`, daysAgo(29), [])?.remove, false);
  assert.deepEqual(plan(`${ROOT}/spike`, daysAgo(31), []), {
    folder: `${ROOT}/spike`,
    reason: "no pull request, last upload 31 days ago",
    remove: true,
  });
});

test("planCleanup matches a pull request's branch to the folder it was filed under", () => {
  // `feat/x` and `feat-x` share a folder: an open pull request from either keeps it.
  const decision = plan(`${ROOT}/feat-x`, daysAgo(90), [
    { closedAt: null, headRefName: "feat/x", state: "OPEN" },
  ]);

  assert.equal(decision?.remove, false);
});
