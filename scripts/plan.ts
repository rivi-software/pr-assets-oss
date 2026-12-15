// Which branch folders the weekly cleanup removes. Pure, so assets.test.ts covers it without the
// network; cleanup.ts reads the folders and pull requests and does the removing.
import { branchFolder } from "./pr-assets.ts";

// How long a branch's assets outlive its last pull request, or its last upload when it has none.
export const DEFAULT_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface PullRequest {
  headRefName: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  closedAt: string | null;
}

export interface Folder {
  /** `assets/<owner>/<repo>/<branch>`, as `branchFolder` names it. */
  path: string;
  /** The newest upload into it. */
  lastUpload: Date;
}

export interface Decision {
  folder: string;
  remove: boolean;
  reason: string;
}

const daysBetween = (from: Date, to: Date): number =>
  Math.floor((to.getTime() - from.getTime()) / DAY_MS);

/**
 * Keeps a branch's assets while one of its pull requests is open, and for `retentionDays` after
 * the last one closed or merged. A branch with no pull request keeps them for `retentionDays`
 * after its last upload, so an agent can upload before it opens one.
 */
export const planCleanup = (options: {
  sourceRepo: string;
  folders: Folder[];
  pulls: PullRequest[];
  now: Date;
  retentionDays: number;
}): Decision[] => {
  const pullsByFolder = Map.groupBy(options.pulls, (pull) =>
    branchFolder(options.sourceRepo, pull.headRefName)
  );

  return options.folders.map(({ path: folder, lastUpload }): Decision => {
    const pulls = pullsByFolder.get(folder) ?? [];

    if (pulls.some((pull) => pull.state === "OPEN")) {
      return { folder, reason: "a pull request is open", remove: false };
    }

    // The last pull request to close, or the last upload when that came later or none closed.
    const closings = pulls.flatMap((pull) =>
      pull.closedAt ? [new Date(pull.closedAt).getTime()] : []
    );

    const lastActivity = new Date(Math.max(lastUpload.getTime(), ...closings));
    const age = daysBetween(lastActivity, options.now);

    const what =
      pulls.length > 0
        ? "its pull requests closed, last activity"
        : "no pull request, last upload";

    return {
      folder,
      reason: `${what} ${age} days ago`,
      remove: age >= options.retentionDays,
    };
  });
};
