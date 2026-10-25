# Repository rules

## Language

Everything in this repository is English: code, comments, commit messages, issues, documentation and config
comments. The only exception is user-facing copy that gets translated, which lives under an `i18n`/`locales` path and
is skipped by `scripts/check-language.ts`. Do not add German text anywhere else; the check fails the gate on
German-specific characters and a small list of German words.

## Definition of done

`bun run gate` must pass before a commit. It runs, in order and stopping at the first failure:

| Step         | What it proves                                                    |
| ------------ | ----------------------------------------------------------------- |
| `format`     | `bun fmt --check` — 120 columns, no semicolons                    |
| `types`      | `bun check` over `tsc`'s project view                             |
| `language`   | no German in tracked files                                        |
| `tests`      | `bun test --coverage`, with floors of 85% lines and 90% functions |
| `aislop`     | `WARN=ERR bun x aislop scan` at a score of 80 or better           |
| `gitleaks`   | no secrets in the commit history                                  |
| `trufflehog` | no verified secrets in the commit history                         |

`bun run verify` is the fast inner loop: types, format, language and tests, without coverage floors, scanners or
aislop. `bun run secrets:deep` also reports unverified secret candidates, which is noisy by design and therefore not
part of the gate.

The gate needs `gitleaks` and `trufflehog` on `PATH`; it fails rather than silently skipping them.

**Do not rely on `coverageThreshold` in `bunfig.toml`.** Bun 1.4 accepts the setting and never applies it, so the
floors live in `scripts/gate.ts`, which reads the summary Bun prints.

## Layout

- `tui.tsx` stays at the repository root: a locally installed directory plugin is resolved as
  `path.resolve(dir, "tui")`, which ignores `exports`. `package.json` maps `./tui` to the same file for npm installs.
- `src/` holds logic that can be tested without a host: chart maths, pace projection, payload parsers, credential
  reading. Host-dependent rendering lives in `tui.tsx` (sidebar block) and `src/page.tsx` (full page).
- `types/opencode-plugin-tui.d.ts` is a vendored mirror of the v2 TUI plugin API, which is not published to npm.
  When it ships, delete the stub and import the real types instead.

## Host API and data

- `@opencode/plugin/tui` is provided by the host at runtime. Never add it as a dependency, and never import a second
  copy from `node_modules` — the plugin would then hold a different Solid context than the host.
- OpenCode Console endpoints (`/api/usage/*`, `/zen/go/v1/usage`, `/api/policies/current-budgets`) are undocumented and
  may change. A failure must hide the affected block and keep the local one working.
- Never invent a dollar cap for OpenCode Go: its allowances are per model. The burn chart draws a cap only for a real
  budget whose reset matches the monthly meter.
- Money from the local database is catalog list price; money from the Console is what was billed. Keep the two
  labelled as such; do not add them or present either as the other.
- A pace is only projected from a baseline older than five minutes and only when the limit lands before the reset that
  would clear it.

## Release

Publishing on npm is two steps since npm CLI 11.15: `bun run stage` submits the version to the staging queue, and a
maintainer approves it with 2FA — `bunx npm@11 stage approve <stage-id>` or under Account → Staged Packages on
npmjs.com. Nothing is installable until the approval.

- `npm stage publish` needs no 2FA, approving does. That is why staging can run unattended while the release cannot.
- Staged publishing needs **npm CLI 11.15 or newer**; `scripts/stage.ts` runs the real npm through `bunx npm@11`
  because `npm` on this host is a Bun alias and `bun publish` has no staging support.
- A `npm login` session lasts **two hours** and is written to `~/.npmrc`. Classic tokens no longer exist, so an
  expired session — not a missing token — is the usual failure. Log in again right before staging.

## Style

- The code style is the formatted result of `bun fmt` (120 columns, no semicolons, double quotes). Run it, do not
  hand-match it.
- Prefer early returns over `else`, `const` over `let`, and array methods over loops with accumulators.
- Dates and times follow the **system time locale**, read from `LC_ALL` → `LC_TIME` → `LANG` (`timeLocale()` in
  `src/format.ts`). Bun's Intl default is hardcoded to `en-US` — `Intl.DateTimeFormat().resolvedOptions().locale`
  reports `en-US` even with `LC_ALL=de_DE.UTF-8` — so passing `undefined` would give every host 12-hour times.
  Numbers and money stay `en-US` so columns line up. Normalise the narrow no-break space some locales put before AM/PM.
- Comments explain constraints and surprises, not what the next line does.
- Suppress an `aislop` finding only with a reason: `// aislop-ignore-next-line <rule> -- <why>`.
