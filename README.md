# pr-assets-oss

Screenshots, recordings and other evidence that AI agents upload for pull requests in RIVI Software's open-source repositories. An agent cannot attach a file through GitHub's editor, and evidence never belongs in a project's git history, so it lands here and the pull request embeds it by URL.

Readers of a public repository's pull requests can only see an image when this repository is public too. Treat everything here as published: no secrets, tokens, personal data, or screenshots of private sites and dashboards.

## Using it from a source repository

Each source repository carries an identical copy of [`scripts/pr-assets.ts`](scripts/pr-assets.ts) and a `pr-assets` package script. With [`gh`](https://cli.github.com) signed in as an account with write access here:

```bash
pnpm -s run pr-assets before.png after.png                # or: npm run -s pr-assets -- …
pnpm -s run pr-assets after.png --alt "Report, dark mode"  # one file, its own alt text
```

It prints one Markdown line per file to paste into the pull request body, a review comment or an issue: an image embeds, anything else (a video, a PDF, a trace) becomes a link. Uploading the same file again reuses the copy already here. Options: `--branch` (defaults to the current branch), `--source owner/name` (defaults to the `origin` remote), `--repo` or `$PR_ASSETS_REPO` (the asset repository).

Repositories using it: [agentic-seo-check](https://github.com/rivi-software/agentic-seo-check), [ecoquery](https://github.com/rivi-software/ecoquery).

### Adding a repository

1. Copy `scripts/pr-assets.ts` to the repository's `scripts/` unchanged.
2. Add `"pr-assets": "node scripts/pr-assets.ts"` to its `package.json` scripts (Node 22.18 or later; use `tsx` on older Node).
3. Tell its agents: a line in `AGENTS.md`, the pull request template or the open-PR skill, wherever screenshots are asked for.
4. Add it to the list above.

Nothing here needs configuring per repository: the cleanup finds each one under `assets/`.

## Layout

```text
assets/<owner>/<repo>/<branch>/<hash>-<file name>
```

Grouped by the branch the pull request comes from, so an agent can upload before the pull request exists and the cleanup can match folders to pull requests; named by the first 12 hex digits of the content's SHA-256, so a path never changes what it holds and two files of the same name never collide. Links point at `main`, not a commit, because the cleanup rewrites history. Branch and file names are reduced to letters, digits, `.`, `_` and `-` (`feat/x` becomes `feat-x`).

## Cleanup

[`.github/workflows/cleanup.yml`](.github/workflows/cleanup.yml) runs [`scripts/cleanup.ts`](scripts/cleanup.ts) every Monday. A branch keeps its assets while one of its pull requests is open and for 30 days after the last one closed, or 30 days after its last upload when it never had one. Expired folders are removed from `main` and from its history, and `main` is force-pushed with a lease, so a run that races an upload fails and the next one tries again. A repository whose pull requests cannot be read keeps everything.

The workflow only lists what it would remove until the repository variable `PR_ASSETS_CLEANUP_APPLY` is `true`. Locally: `npm run cleanup` (a dry run in a fresh clone) and `npm run cleanup -- --apply`.

Removing a file from history stops it being served from `main`, but anything already public may have been copied or cached. Do not rely on the cleanup to un-publish something.

## Development

Node 22.19 or later, no dependencies. `npm test` runs the tests of the path, URL, Markdown and retention logic. After changing `scripts/pr-assets.ts`, copy it to every repository listed above.
