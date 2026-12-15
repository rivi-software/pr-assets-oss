// Removes the assets no pull request needs any more, from the branch and from its history, so the
// space comes back: `npm run cleanup [-- --apply]`. It covers every source repository under
// assets/; which branches lose theirs is planCleanup's call (plan.ts).
// .github/workflows/cleanup.yml runs it weekly. Without --apply it only lists what it would remove.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

import { DEFAULT_RETENTION_DAYS, planCleanup } from "./plan.ts";
import type { Decision, Folder, PullRequest } from "./plan.ts";
import { ASSET_BRANCH, ASSET_ROOT, DEFAULT_ASSET_REPO } from "./pr-assets.ts";

const HELP = `Usage: npm run cleanup [-- options]

Lists the branch folders under ${ASSET_ROOT}/<owner>/<repo>/ whose assets have outlived their pull
requests, and with --apply removes them from ${ASSET_BRANCH} and its history, then force-pushes it.
A branch keeps its assets while a pull request from it is open and for --days after the last one
closed, or after its last upload when it has none. A repository whose pull requests cannot be read
keeps everything.

Options:
  --apply              Remove them; without it, only list them
  --days <n>           Days to keep them (default ${DEFAULT_RETENTION_DAYS})
  --repo <owner/name>  Asset repository (default $PR_ASSETS_REPO or ${DEFAULT_ASSET_REPO})
  -h, --help           Show this help`;

const MAX_PULLS = 100_000;
const UPLOAD_LINE = /^@(?<seconds>\d+)$/u;
const SECONDS = 1000;
// assets/<owner>/<repo>/<branch>
const FOLDER_DEPTH = 4;

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const run = (
  command: string,
  args: string[],
  options: { what: string; env?: NodeJS.ProcessEnv }
): { ok: boolean; output: string } => {
  const result = spawnSync(command, args, {
    encoding: "utf-8",
    env: { ...process.env, ...options.env },
    maxBuffer: 256 * 1024 * 1024,
  });

  const ok = result.status === 0;

  return {
    ok,
    output: (ok
      ? result.stdout
      : `${options.what}: ${result.stderr}${result.error?.message ?? ""}`
    ).trim(),
  };
};

const runOrFail = (
  command: string,
  args: string[],
  options: { what: string; env?: NodeJS.ProcessEnv }
): string => {
  const { ok, output } = run(command, args, options);

  return ok ? output : fail(output);
};

const folderOf = (file: string): string | undefined => {
  const parts = file.split("/");

  return parts.length > FOLDER_DEPTH
    ? parts.slice(0, FOLDER_DEPTH).join("/")
    : undefined;
};

/** Each branch folder the branch still holds, with its newest upload, grouped by `owner/repo`. */
const readFolders = (checkout: string): Map<string, Folder[]> => {
  const git = (args: string[], what: string) =>
    runOrFail("git", ["-C", checkout, ...args], { what });

  const present = new Set(
    git(
      ["ls-tree", "-r", "--name-only", ASSET_BRANCH, `${ASSET_ROOT}/`],
      "Could not list the assets"
    )
      .split("\n")
      .flatMap((file) => folderOf(file) ?? [])
  );

  // Newest commit first, so the first time a folder shows is its last upload.
  const lastUpload = new Map<string, Date>();
  let when = new Date(0);

  for (const line of git(
    [
      "log",
      "--format=@%ct",
      "--name-only",
      ASSET_BRANCH,
      "--",
      `${ASSET_ROOT}/`,
    ],
    "Could not read the asset history"
  ).split("\n")) {
    const stamp = UPLOAD_LINE.exec(line);

    if (stamp) {
      when = new Date(Number(stamp.groups?.seconds) * SECONDS);
      continue;
    }

    const folder = folderOf(line);

    if (folder && present.has(folder) && !lastUpload.has(folder)) {
      lastUpload.set(folder, when);
    }
  }

  return Map.groupBy(
    [...lastUpload].map(([folder, date]) => ({
      lastUpload: date,
      path: folder,
    })),
    (folder) => folder.path.split("/").slice(1, 3).join("/")
  );
};

const readPulls = (source: string): PullRequest[] | undefined => {
  const { ok, output } = run(
    "gh",
    [
      "pr",
      "list",
      "--repo",
      source,
      "--state",
      "all",
      "--limit",
      String(MAX_PULLS),
      "--json",
      "headRefName,state,closedAt",
    ],
    { what: `Could not list the pull requests of ${source}` }
  );

  if (!ok) {
    console.error(`${output}\nKeeping all of ${source}'s assets.`);

    return undefined;
  }

  return JSON.parse(output) as PullRequest[];
};

/** Drops the folders from every commit, then pushes unless an upload moved the branch meanwhile. */
const removeFolders = (
  checkout: string,
  folders: string[],
  scratch: string
) => {
  const git = (args: string[], what: string, env: NodeJS.ProcessEnv = {}) =>
    runOrFail("git", ["-C", checkout, ...args], { env, what });

  const before = git(["rev-parse", ASSET_BRANCH], "Could not read the branch");
  const pathspecs = path.join(scratch, "remove.txt");

  writeFileSync(pathspecs, `${folders.join("\n")}\n`);

  git(
    [
      "filter-branch",
      "--force",
      "--prune-empty",
      "--index-filter",
      `git rm -r -q --cached --ignore-unmatch --pathspec-from-file='${pathspecs}'`,
      "--",
      ASSET_BRANCH,
    ],
    "Could not rewrite the asset history",
    { FILTER_BRANCH_SQUELCH_WARNING: "1" }
  );

  // The lease refuses the push when an upload landed after the clone; the next run tries again.
  git(
    [
      "push",
      "--quiet",
      `--force-with-lease=${ASSET_BRANCH}:${before}`,
      "origin",
      ASSET_BRANCH,
    ],
    "Could not push the cleaned history (did an upload land meanwhile? the next run tries again)"
  );
};

const main = () => {
  const { values } = parseArgs({
    options: {
      apply: { type: "boolean" },
      days: { type: "string" },
      help: { short: "h", type: "boolean" },
      repo: { type: "string" },
    },
  });

  if (values.help) {
    console.log(HELP);

    return;
  }

  const retentionDays = Number(values.days ?? DEFAULT_RETENTION_DAYS);

  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    fail(
      `--days takes a whole number of days, at least 1, not ${values.days}.`
    );
  }

  const repo = values.repo ?? process.env.PR_ASSETS_REPO ?? DEFAULT_ASSET_REPO;
  const scratch = mkdtempSync(path.join(tmpdir(), "pr-assets-"));
  const checkout = path.join(scratch, "repo");

  try {
    // A fresh clone through gh's credentials, so the rewrite never touches a working copy.
    runOrFail(
      "git",
      [
        "clone",
        "--quiet",
        "--branch",
        ASSET_BRANCH,
        "--config",
        "credential.helper=",
        "--config",
        "credential.helper=!gh auth git-credential",
        `https://github.com/${repo}.git`,
        checkout,
      ],
      { what: `Could not clone ${repo}` }
    );

    const now = new Date();
    const decisions: Decision[] = [];

    for (const [source, folders] of readFolders(checkout)) {
      const pulls = readPulls(source);

      decisions.push(
        ...(pulls
          ? planCleanup({
              folders,
              now,
              pulls,
              retentionDays,
              sourceRepo: source,
            })
          : folders.map((folder) => ({
              folder: folder.path,
              reason: "its pull requests could not be read",
              remove: false,
            })))
      );
    }

    for (const decision of decisions) {
      console.log(
        `${decision.remove ? "remove" : "keep  "}  ${decision.folder}  (${decision.reason})`
      );
    }

    const removals = decisions.filter((decision) => decision.remove);

    console.log(
      `${removals.length} of ${decisions.length} branch folders in ${repo} have outlived ${retentionDays} days.`
    );

    if (removals.length === 0) {
      return;
    }

    if (!values.apply) {
      console.log("Dry run: pass --apply to remove them.");

      return;
    }

    removeFolders(
      checkout,
      removals.map((decision) => decision.folder),
      scratch
    );

    console.log(`Removed them from ${repo}'s ${ASSET_BRANCH} and its history.`);
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
};

main();
