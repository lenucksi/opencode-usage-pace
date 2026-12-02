# opencode-usage-pace

![opencode usage pace](https://raw.githubusercontent.com/lenucksi/opencode-usage-pace/master/assets/logo-burn-128.png)

**See which of your OpenCode accounts is burning the Go allowance — and how soon it runs out — without leaving the TUI.**

[![npm version](https://img.shields.io/npm/v/@lenucksi/opencode-usage-pace)](https://www.npmjs.com/package/@lenucksi/opencode-usage-pace)
[![license](https://img.shields.io/npm/l/@lenucksi/opencode-usage-pace)](LICENSE)
[![last commit](https://img.shields.io/github/last-commit/lenucksi/opencode-usage-pace)](https://github.com/lenucksi/opencode-usage-pace/commits)

`ccusage`-style usage for [OpenCode](https://opencode.ai) v2: a sidebar block that keeps billed cost and the catalog list
price in separate columns, one Go block per connected account, and a full-screen page with the daily burn curve, the
projected exhaustion day, a per-model table and a per-session cache breakdown.

```
Tokens · local                     ← every provider, this machine
  today  ▶  29.1M tok
  7 days ▶ 403.5M tok
  30 days▶ 535.1M tok
  cache    20.4B read · 0 write
  14 days  ▁▂▄▅▃▆▇█▅▃▂▄▆▅
Billed · Personal OC Go2 Acc       ← Console billed · catalog list price
  24h      $3.11 441.2M · ~$0.42
  7 days   $8.84 13.7B · ~$3.10
  30 days  $10.40 19.4B · ~$9.71
  cache    97.5% of input · 18.9B
  14 days  ▃▄▆▇█·▂▃▄▆▇█·▂
Go · OpenCode Console
  rolling  10% · 15:49
  weekly   15% · Dec 7, 01:00
  monthly   7% · Dec 12, 16:51
Go · Personal OC Go2 Acc ★
  rolling  15% · 18:35
  weekly   16% · Dec 7, 01:00
  monthly   8% · Dec 24, 10:37
  today    441.2M console · 29.1M local
details ›   switch account ›
```

## Why not just the Console page?

- **Two accounts, two allowances.** A service-account API key and a device sign-in can be connected at once. Each gets its
  own Go block, its own billed totals and its own pace; the active one carries a green `★`. `switch account ›` flips
  between them without leaving the TUI.
- **Billed and catalog never mix.** The Console says what was charged; the catalog price of this machine's tokens sits
  next to it in a second colour with a `~`, and the two are never added. On a Go subscription the gap is the point.
- **Pace, not just percentage.** The block projects when the current slope reaches 100%, and refuses to project from a
  baseline younger than five minutes or past the reset that would clear it.

If you only want the Go percentages, [`opencode-go-meter`](https://github.com/LeonVeganMan/opencode-go-meter) is smaller
and forecasts the same thing without the billing half.

## Install

Requires OpenCode v2 (`opencode --version` → 2.x, whose plugins come from `@opencode/plugin/tui`).

```bash
opencode plugin add @lenucksi/opencode-usage-pace
opencode plugin list        # the package must appear before you restart
```

Restart OpenCode. To configure by hand instead, add it to `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": ["@lenucksi/opencode-usage-pace"],
}
```

For hacking on it, clone and point the plugin directory at the checkout — plugins are also discovered from
`~/.config/opencode/plugins/<name>/` and need no config entry:

```bash
git clone https://github.com/lenucksi/opencode-usage-pace ~/.config/opencode/plugins/opencode-usage-pace
```

Pick **one** of the two: a clone and an npm install of the same plugin load it twice, which duplicates the sidebar
block and the command-palette entry.

### What you need

- **For the local block:** nothing. It reads the session database OpenCode already writes.
- **For the billed block, the burn chart and the Go meters:** a sign-in to OpenCode Console (or an OpenCode Go
  subscription), done once with `/connect`. The plugin reads every `integration_id = opencode` credential from the
  databases in the OpenCode data directory ([`OPENCODE_DATA_DIR`](#limits)/[`OPENCODE_DB`](#limits) override it) and uses
  each one with the headers its method needs: a device sign-in (`type: oauth`) sends its access token plus the org
  headers, an API key (`type: key`) sends only the bearer. Both can be connected at once; each gets its own Go block.
- An API key reads the billed summary, the CSV export and the Go meters. Budgets and the Activity views answer `403` for
  a key; that is not a defect. `403` and `[]` both mean "no dollar policy", no cap is drawn, and today's tokens come
  from the export instead.

## Using it

|                    |                                                                                  |
| ------------------ | -------------------------------------------------------------------------------- |
| Sidebar            | One block per account, plus the local token block; each folds on click           |
| `details ›`        | Opens the full page (also: `/ccusage`, or the palette entry “Usage and billing”) |
| `switch account ›` | Opens the account picker; the chosen credential becomes active immediately       |
| `1` `2` `3`        | Switch the billed range on the page (chips are clickable too)                    |
| `esc` `q`          | Back to where you came from                                                      |

On the page, one tab per account holds its own Billed, Burn, Models, Requests, Projects and Go block; the tab marked
with `★` is the account in use. The star only appears while the session's model is served by OpenCode (`opencode` or
`opencode-go`) — a session on another provider owes no account a star.

<details>
<summary>Full page (<code>/ccusage</code>)</summary>

```
opencode / ccusage                        1 24h  2 7d  3 30d
★ Personal OC Go2 Acc    OpenCode Console

Billed · Personal OC Go2 Acc · 24h
$3.11 · 1,214 requests · in 10.8M · out 309.2K · cache 225M read / 0 write
cache explains 94.8% of input tokens · local ~$0.42

Burn · $8.84 · proj $33.37 · +$1.11/day · ~30% by reset · 23 days left
$40┤                        ┊
    ┤                        ┊        ░░░░
    ┤                   ░░░░░░░░░░░░░░
$20┤             ░░░░░░░░░░░░░░░░░░░
    ┤       █████░░░░░░░░░░░░░░░░░░░░
    ┤  ██████████░░░░░░░░░░░░░░░░░░░░
$0  ┤████████████░░░░░░░░░░░░░░░░░░░░
     Oct 24                    Nov 24

Models · 24h
model                            req      in     out  cache r  cache w     cost
hy4-flash                        739    7.3M  260.1K   199.8M        0    $1.19
deepseek-v4.1-flash              117    5.1M   51.4K    29.4M        0    $0.89

Providers · 24h · local DB
  opencode-go          100% · 29.1M
  opencode               0% · 0

Go allowance
rolling  15% of the 5-hour allowance · reaches it in 4h · resets 18:35
weekly   16% of the weekly allowance · resets Dec 7, 01:00
monthly   8% of the monthly allowance · resets Dec 24, 10:37
today    441.2M console · 29.1M local

1 24h · 2 7d · 3 30d · esc or q back
```

</details>

## How the numbers are made

Two sources, deliberately apart:

- **Tokens · local** — the host's `session.stats` over the local database, plus a per-provider share from the session
  table. Only tokens: a Go subscription stores `cost = 0` in every message, so a local money column would be a lie.
  Expanding a range shows the input/output/reasoning/cache split and the provider rows, whose shares are scaled to the
  exact headline so they add up.
- **Billed · <account>** — the Console's `/api/usage/summary` for the three ranges, labelled with the account it came
  from. The same row carries `~$x.xx`, the catalog list price of this machine's tokens, in a second colour: same row,
  two measurements, never added.

They disagree, and that disagreement is the point: on a Go subscription the catalog says $115 for a month that bills
$48. Showing only one of them hides either your real spend or your real token appetite. A Go model row the Console
prices at `0` shows `~$x.xx` instead: the catalog list price for those tokens, marked with `~` and never counted as
billed.

**Pace.** The three Go meters are shares of their own allowances — the Console documents a 5-hour window at 20% of the
monthly allowance, a week at 50% and a month at 100%. The plugin samples each meter on every refresh (persisted, capped
at 120 samples) and projects the current slope: `100% in 2h`. A projection needs a baseline older than five minutes, is
discarded when the window's reset changes underneath it, and is never shown if the limit would land _after_ the reset
that clears it. Only a pace that lands within the day outranks the percentage colour.

**Burn chart.** Cumulative billed spend for the current billing month, drawn from the daily series. Missing days are
filled from the calendar (the Console omits days you did not use), the projection extends the last seven-day average to
the reset, and `┊` marks the day the pace exhausts the monthly allowance — green before it, amber after. A real budget's
cap is drawn as `╌` only when its reset is within two days of the monthly meter; Go has per-model allowances, so no
dollar cap is invented for it.

**Colours.** A five-step pressure scale from theme tokens: green (< 30% used), grey (30–65%), yellow (65–85%), orange
(85–100%, or a pace that lands within the next 24 hours), red (rate-limited, exhausted, or under an hour left).

## Data sources

| Purpose                     | Endpoint                                                        |
| --------------------------- | --------------------------------------------------------------- |
| Local token totals          | host client `session.stats` (`session.stats` over the local DB) |
| Local per-provider share    | local `session_v2` table (`model`, `tokens_*`, `time_updated`)  |
| Billed totals               | `GET …/api/usage/summary?range=24h\|7d\|30d`                    |
| Daily billed series + today | `GET …/api/v2/usage/export?range=7d\|30d` (CSV)                 |
| Daily series fallback       | `GET …/api/usage/cost-by-day?range=30d&bucket=day`              |
| Per-model rows              | `GET …/api/usage/models?range=…&pageSize=100&page=N`            |
| Go allowance                | `GET https://opencode.ai/zen/go/v1/usage`                       |
| Workspace budgets           | `GET …/api/policies/current-budgets` (403/`[]` = no policy)     |
| Recent requests             | `GET …/api/request-logs?limit=20`                               |
| Project totals              | `GET …/api/usage/cost-by-project?range=…`                       |

The Console routes are undocumented apart from the CSV export and can change without notice. The plugin keeps showing
the local block and names a real break (`format changed`, `HTTP 5xx`) instead of drawing a plausible zero. The
documented CSV export is the primary source for the daily series and today, so a key and a device sign-in both work;
`cost-by-day` and `/api/usage/summary` are fallbacks or the billed source, respectively.

The summary also carries `services` (web search, agent sandbox and box, with requests and cost but no model tokens) and
the models endpoint tags `subscription` rows. Subscription requests from Claude Code and Codex on a member's own plan
count real tokens at $0; they are marked `(sub)` in the model table instead of being presented as free inference.
`/api/usage/cost-by-project` is not enabled in every workspace; the project section stays hidden when the Console
answers anything but 200.

If the local today row ever reads zero while the month's activity already counts today's steps, the plugin retries that
window once instead of caching a misleading zero for five minutes. The chevron on each of the local block's today, 7d
and 30d rows expands that range's input, output, reasoning and cache read/write counts directly beneath it; one range
is open at a time. The headline keeps fresh tokens so cache traffic does not dominate it.

## Limits

- The **per-session split is an estimate**: token counts are exact, the dollar split is the catalog's share of each
  category, scaled to what the turns recorded. The Console aggregates by day, model and user — never by session.
- The **per-provider share** comes from the session table, so a session that switched models counts towards its last
  model. The share is scaled to the exact `session.stats` headline, which keeps the rows adding up but makes the split
  approximate for very long sessions.
- **Pace needs five minutes** of samples before it projects anything; until then you see the reset time.
- **Cache-write tokens are usually zero on Go** (OpenAI-style caching does not charge writes). They only become
  interesting with providers that do, such as direct Anthropic.
- **Budgets and the Activity views are member-only.** A machine with only an API key gets the meters, the billed summary
  and the documented export, but no dollar policy cap.
- Every `*.db` in the OpenCode data directory is scanned for credentials; `OPENCODE_DATA_DIR` and `OPENCODE_DB` override
  the location. The plugin never writes to those databases.
- The type contract for the v2 TUI API is **vendored** in
  [`types/`](https://github.com/lenucksi/opencode-usage-pace/tree/master/types) because that API is not on npm yet;
  `bun check` therefore checks against a mirror of `packages/plugin/src/tui`, not the published package.

### When to use something else

- **Only want the Go percentages, nothing about money or cache?**
  [`opencode-go-usage`](https://github.com/ridho9/opencode-go-usage) and
  [`opencode-go-meter`](https://github.com/LeonVeganMan/opencode-go-meter) are smaller and do exactly that; the latter
  also forecasts where the current pace lands.
- **Want per-project reports rather than a live view?** `opencode stats --project . --models --cost` ships with
  OpenCode and prints the same local data as a shareable card.
- **Not using Console or Go at all?** The local block still works, but the pace and billed halves will stay hidden.

## Checks

One command runs everything that has to pass before a commit:

```bash
bun install
bun run gate
```

| Step         | What it proves                                               |
| ------------ | ------------------------------------------------------------ |
| `format`     | `bun fmt --check` — 120 columns, no semicolons               |
| `types`      | `bun check`                                                  |
| `language`   | no German in tracked files (this repository is English only) |
| `tests`      | `bun test --coverage`, floors at 85% lines and 90% functions |
| `aislop`     | `WARN=ERR bun x aislop scan`, score 80 or better             |
| `gitleaks`   | no secrets in the commit history                             |
| `trufflehog` | no verified secrets in the commit history                    |

`bun run verify` is the fast loop (types, format, language, tests). `bun run secrets:deep` additionally reports
unverified secret candidates. The gate needs [`gitleaks`](https://github.com/gitleaks/gitleaks#installing) and
[`trufflehog`](https://github.com/trufflesecurity/trufflehog#installation) on `PATH`, and fails rather than skipping
them.

Tests cover what broke in practice: month arithmetic across month ends, calendar gaps versus the UTC day keys the
Console uses, cap selection between budgets on different cycles, pace baselines across a window reset, credential
fallback between database files, and malformed payloads. See
[AGENTS.md](https://github.com/lenucksi/opencode-usage-pace/blob/master/AGENTS.md) for the repository rules.

## Status

Early, single-author. Seven Console route families are undocumented; the daily series and today come from the
documented CSV export, and the web routes are fallbacks. Every number is read from a file or an endpoint listed above,
and an estimate is labelled as one.

## License

[MIT](LICENSE)
