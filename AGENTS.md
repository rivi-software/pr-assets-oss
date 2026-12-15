# pr-assets-oss: agent instructions

This repository stores pull request evidence (screenshots, recordings) for RIVI Software's open-source repositories; README.md explains the layout, the upload and the cleanup.

- Never commit assets by hand: they go in through `scripts/pr-assets.ts` from the source repository, which files them under `assets/<owner>/<repo>/<branch>/`.
- `scripts/pr-assets.ts` is copied verbatim into each repository the README lists. Keep it self-contained (Node built-ins only, TypeScript that Node runs without a build: no enums, namespaces or parameter properties), and after changing it, copy it to every one of them.
- Everything here is public, history included until the cleanup rewrites it. Upload nothing private.
- Run `npm test` before finishing.
