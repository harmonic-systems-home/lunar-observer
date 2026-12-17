# Lunar Observer

The spec is [docs/brief.md](docs/brief.md); discovery results, verified counts and
open questions are in [docs/phase0.md](docs/phase0.md). Work phase by phase and
stop after each for review.

## Rules

- This repo is public. Follow [docs/privacy.md](docs/privacy.md). Run
  `scripts/privacy-check.sh` before committing (hook: `git config core.hooksPath .githooks`).
- Private data lives in the data folder from `config/lunar-observer.local.toml`
  (currently on the Express drive under `Astrophotography/Lunar Observer/`). Never hard-code its path.
- The home site comes from Celestron-Workbench's `config/site.local.toml`. Never write coordinates into the repo, logs or public output.
- Official AL documents are in `<data>/reference/astroleague/` with `SOURCES.json`. Don't commit them or quote them at length.
- Never mark a requirement complete, sufficient or awarded automatically; never invent measurements or past observations.
- No automatic telescope steering to features or automatic feature identification.
- Ask Rick before publishing observations or images, installing launchd jobs, enabling paid APIs, or emailing coordinators.

## Roadmap

The roadmap for this project is `~/Library/Mobile Documents/com~apple~CloudDocs/Claude Roadmaps/lunar-observer/tasks.toml` (schema and rules: `~/Library/Mobile Documents/com~apple~CloudDocs/Claude Roadmaps/README.md`);
your tasks there have owner `main`. Update it when a task starts, finishes, slips
or blocks; add a line to `worklog.jsonl` beside it when something finishes; then run
`~/bin/rusty-gantt`. Name PRs as `lo #N`. Questions and approvals for Rick go
in `[[hold]]` entries. The Stop hook `~/bin/roadmap-check --hook` lists drift and
blocks a stop once per new finding: fix what it lists before finishing.
