# Lunar Observer

A planner and photographic journal for the Astronomical League's **Lunar**,
**Lunar II** and **Lunar Evolution** observing programs. It keeps a local log
of observations and images, tracks progress separately for each certification
path (visual and imaging), and publishes a static journal to GitHub Pages.
Later it will suggest which outstanding targets to try, and when, from the
Moon's geometry and the weather forecast.

> **Status:** Phase 0 (discovery) done; see [docs/phase0.md](docs/phase0.md).
> Nothing here is an official record of progress or awards.

- The planner suggests what to observe and when. It never steers a telescope to
  a feature or identifies features automatically; the observer does that, as
  the Lunar II rules require.
- Credit is never inferred: each piece of evidence is linked to a requirement
  by hand and reviewed.

## Where the observing happens

Rick Wilson, Pleasanton CA, member of [Tri-Valley Stargazers](https://trivalleystargazers.org/).
Lunar observing doesn't need a dark site or an open horizon. These are the two spots used,
a townhouse patio and a shared lawn a few doors away, with trees and rooflines blocking the
sky up to about 20–28° in the southwest.

| Backyard patio (2026-12-12, crescent Moon in the gap) | Common lawn (2026-12-13) |
|---|---|
| <img src="site/images/setting/setting_home-backyard_2026-12-12.jpg" width="300" alt="DWARF 3 smart telescope on a townhouse patio at dusk, crescent Moon visible above the trees"> | <img src="site/images/setting/setting_common-lawn_2026-12-13.jpg" width="300" alt="DWARF 3 on a tripod on a shared lawn at night, Moon above the trees"> |

## Layout

| Path | Contents |
|---|---|
| [docs/brief.md](docs/brief.md) | The implementation brief |
| [docs/phase0.md](docs/phase0.md) | Discovery: sources, verified counts, open questions, Phase 1 plan |
| [docs/privacy.md](docs/privacy.md) | What stays out of this public repo |
| `config/` | `lunar-observer.example.toml`; copy to `lunar-observer.local.toml` (git-ignored) |
| `scripts/privacy-check.sh` | Scans files for private data; runs as a pre-commit hook and in CI |

## Private data

Observations, original images, the official worksheets and the home site live
outside the repo, in the data folder named in `config/lunar-observer.local.toml`.
Only approved, sanitized derivatives are published.

After cloning:

```sh
git config core.hooksPath .githooks
cp config/lunar-observer.example.toml config/lunar-observer.local.toml
```

## Sources

The program requirements come from the Astronomical League
([Lunar](https://www.astroleague.org/lunar-observing-program/),
[Lunar II](https://www.astroleague.org/lunar-ii-observing-program/),
[Lunar Evolution](https://www.astroleague.org/lunar-evolution-observing-program/)).
This project summarizes them in its own words and links to the originals; it
does not redistribute the checklists. Not affiliated with or endorsed by the
Astronomical League.

## License

MIT
