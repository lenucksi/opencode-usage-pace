# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.10] - 2026-12-04

_0.2.8 and 0.2.9 were tagged during a release that was stopped before publishing; their fixes ship here._

### Fixed

- Each Go block folds on its own. The sidebar kept one global flag, so collapsing one account collapsed every account;
  the choice is stored per credential id now, with the old flag as the default.
- A folded Go heading names the most urgent window — highest pressure, then highest percentage — instead of always
  `rolling`, so an exhausted weekly or monthly allowance stays visible while collapsed.

### Changed

- The README burn chart now shows the overshoot beyond 100 % in the warning colour, after the exhaustion marker.

## [0.2.7] - 2026-12-03

### Added

- A Help section that maps the sidebar: each element on the left, its meaning and source on the right, followed by
  About, the sections, keys and documentation.
- The documentation links open in the system browser.

### Changed

- Every step of the pressure scale has a colour (green, green-yellow, yellow, orange, red) instead of a grey band. The
  percentage carries the usage colour and the projection its own; a leading `»` marks a row made urgent by the pace.

## [0.2.6] - 2026-12-03

### Added

- README images for the Models and Value sections, rendered from the real components with fixture data. The harness
  refuses to write a frame that matches a path, token prefix or mail address.

## [0.2.5] - 2026-12-03

### Added

- A **Models** section on the page: the public Go catalog with context, input/output, cache read, peak factor and the
  monthly dollar allowance per plan.
- A **Value** section: the selected range's token mix priced on every Go model, the cache-read saving and what the
  current pace still buys.
- A per-account assumed Go plan (`go`, `go-plus`, `go-teams`) for the dollar math; the percentages never depend on it.
- Click-to-sort headers and click-to-highlight rows in the Models and Value tables.
- Models are separated by purpose (coding, embedding, decisions, other); filters exclude training contributors,
  non-ZDR/high-retention models, non-free models and the documented Global-region models.
- A retention column (ZDR, 30/55 days, `?` when undocumented) and an explanation block under Value that states the
  formula, inputs, assumptions and how to read the table.

### Changed

- The Go allowance reads the documented `/inference/go/v1/usage` and falls back to the legacy `/zen/go/v1/usage`.

## [0.2.4] - 2026-12-02

### Added

- Rendered README images: the sidebar with two accounts, the full page with account tabs, and a social preview. They
  come from the real components through the OpenTUI test renderer (`scripts/readme-shots.tsx`) and are rasterised with
  Pango (`scripts/render-frame.ts`), so they can be regenerated instead of hand-cropped.

## [0.2.3] - 2026-12-02

### Changed

- The README now matches the shipped UI: the local block shows tokens (not dollars), the hero shows two accounts with
  the active marker, and `switch account ›` and the green star are documented.
- Package metadata gains `repository`, `homepage` and `bugs`, so the npm page links back to the repository and resolves
  the README images.

### Added

- A logo (`assets/logo-burn.svg`, a burn chart: actual bars green, projected bars blue) plus raster exports for the
  README and the repository avatar.

### Fixed

- Removed claims that no longer hold: staged-only publishing, two undocumented endpoints, `comparison=true`, the 90-day
  export range, and the API key being unable to read billed data.
- The `switch account ›` link is actually wired to the picker: 0.2.2 shipped the link but not its handler.

## [0.2.2] - 2026-12-02

### Fixed

- The `switch account ›` link opens the account picker on mouse release; the dialog backdrop no longer closes it with
  the same click.

## [0.2.1] - 2026-12-02

### Added

- A green star marks the Console account that is currently in use. It follows `credential.switched` immediately and only
  appears while the session's model is served by the Console (`opencode` or `opencode-go`).

### Fixed

- The pace test no longer depends on two `Date.now()` calls landing in the same millisecond.

## [0.2.0] - 2026-12-01

### Added

- One Console client per credential: every request carries that account's own auth — an OAuth access token with the org
  headers, or an API key with only the bearer.
- One tab per Console account on the page. Billed totals, burn chart, models, providers, requests and the session split
  are rendered by a shared panel.
- `switch account ›` next to `details ›` opens the account picker and activates the chosen credential.
- A local token block with per-provider shares, scaled to the exact `session.stats` headline so the rows add up. The
  input/output/reasoning/cache breakdown stays in the expandable rows.
- Billed rows are labelled with their account and compare the Console amount with the catalog list price of this
  machine's tokens, marked with `~`.
- The documented `/api/v2/usage/export` CSV is the primary source for the daily series and today; the web routes are
  fallbacks.

### Changed

- `/api/activity/go` is no longer read. A `403` or `[]` on budgets means "no dollar policy" and is not reported as an
  error.
- The local block shows tokens only: a Go subscription stores `cost = 0` in the message table, so a local money column
  would be a lie.

### Fixed

- An account switch no longer shows one account's numbers beside another account's warning, and a missing response from
  the active account no longer borrows the first account's data.

## [0.1.0] - 2026-10-25

### Added

- Sidebar block and full page for local usage, billed cost and the OpenCode Go allowance, with pace projection, burn
  chart and cache economics.
