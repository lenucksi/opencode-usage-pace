#!/usr/bin/env bun
/**
 * One command for everything that has to pass before a commit:
 *
 *   format · types · language · tests + coverage · aislop · gitleaks · trufflehog
 *
 * Steps run in order and stop at the first failure, so the cheapest fix comes first. Secret scanners are not
 * optional: a gate that silently skips them would report success without checking anything.
 */
import { existsSync } from "node:fs"

type Step = {
  readonly name: string
  readonly command: ReadonlyArray<string>
  readonly env?: Readonly<Record<string, string>>
  /** Capture stdout instead of streaming it, for steps whose output is machine readable. */
  /** Capture the combined output instead of streaming it, for steps whose output is machine readable. */
  readonly capture?: boolean
  /** Reject the step even when the command succeeded, given its captured stdout. */
  readonly require?: (stdout: string) => string | undefined
  /** Print the captured output when the step succeeds; failures always print it. */
  readonly show?: boolean
  /** Turn the captured output into the one line worth printing. */
  readonly report?: (output: string) => string | undefined
}

/**
 * Coverage floors. Bun 1.4 accepts `coverageThreshold` in `bunfig.toml` but never enforces it, so the gate reads the
 * summary it prints instead of trusting a setting that does nothing.
 */
const MIN_LINES = 0.85
const MIN_FUNCTIONS = 0.9

const gitleaks = ["gitleaks", "git", ".", "--no-banner", "--redact", "--exit-code", "1", "-l", "error"]
const trufflehog = ["trufflehog", "git", "file://.", "--no-update", "--only-verified", "--fail"]

/** The `All files` row of Bun's coverage table: functions first, then lines. */
function coverage(stdout: string) {
  const row = stdout.split("\n").find((line) => line.trimStart().startsWith("All files"))
  const columns = row?.split("|").map((column) => Number(column.trim()))
  const functions = columns?.[1]
  const lines = columns?.[2]
  if (functions === undefined || lines === undefined || Number.isNaN(functions) || Number.isNaN(lines)) return
  return { functions: functions / 100, lines: lines / 100 }
}

const steps: ReadonlyArray<Step> = [
  { name: "format", command: ["bun", "fmt", "--check"] },
  { name: "types", command: ["bun", "check"] },
  { name: "language", command: ["bun", "scripts/check-language.ts"] },
  {
    name: "tests",
    command: ["bun", "test", "--coverage"],
    capture: true,
    show: true,
    require: (stdout) => {
      const summary = coverage(stdout)
      if (!summary) return "could not read coverage from the test output"
      if (summary.lines < MIN_LINES)
        return `line coverage ${(summary.lines * 100).toFixed(1)}% is below ${MIN_LINES * 100}%`
      if (summary.functions < MIN_FUNCTIONS)
        return `function coverage ${(summary.functions * 100).toFixed(1)}% is below ${MIN_FUNCTIONS * 100}%`
    },
    report: (stdout) => {
      const summary = coverage(stdout)
      const passed = /(\d+) pass/.exec(stdout)?.[1] ?? "?"
      return summary
        ? `${passed} pass · ${(summary.lines * 100).toFixed(1)}% lines · ${(summary.functions * 100).toFixed(1)}% functions`
        : `${passed} pass`
    },
  },
  {
    name: "aislop",
    // Pinned: an unpinned `bun x aislop` resolves a different release on every runner, and its output format has
    // already changed once.
    command: ["bun", "x", "aislop@0.24.0", "scan", "--json"],
    env: { WARN: "ERR" },
    capture: true,
    report: (stdout) => {
      // `bun x` may print install lines before the report; the root object is the last one that starts at column 0.
      const root = stdout.lastIndexOf("\n{")
      const json = stdout.slice(root === -1 ? stdout.indexOf("{") : root + 1)
      const report = JSON.parse(json) as {
        score?: number
        diagnostics?: ReadonlyArray<unknown>
      }
      return `score ${report.score ?? "?"}, ${report.diagnostics?.length ?? 0} diagnostics`
    },
  },
  { name: "gitleaks", command: gitleaks, capture: true, report: () => "no leaks found" },
  { name: "trufflehog", command: trufflehog, capture: true, report: () => "no verified secrets" },
]

/** Tools this gate shells out to; a missing one is a failure, not a note. */
function missing(): ReadonlyArray<string> {
  return [gitleaks[0]!, trufflehog[0]!].filter((tool) => Bun.which(tool) === null)
}

async function run(step: Step) {
  const started = performance.now()
  const proc = Bun.spawn([...step.command], {
    cwd: import.meta.dir + "/..",
    env: { ...process.env, ...step.env },
    stdout: step.capture ? "pipe" : "inherit",
    stderr: step.capture ? "pipe" : "inherit",
  })
  // Bun prints its coverage table to stderr, so a captured step has to read both streams.
  const [stdout, stderr, exit] = await Promise.all([
    step.capture ? new Response(proc.stdout).text() : Promise.resolve(""),
    step.capture ? new Response(proc.stderr).text() : Promise.resolve(""),
    proc.exited,
  ])
  const output = stdout + stderr
  const elapsed = ((performance.now() - started) / 1000).toFixed(1)
  if (step.capture && (step.show || exit !== 0) && output) process.stdout.write(output)
  if (exit !== 0) return { name: step.name, ok: false as const, detail: `exit ${exit} after ${elapsed}s` }
  const rejected = step.require?.(output)
  if (rejected) return { name: step.name, ok: false as const, detail: rejected }
  return { name: step.name, ok: true as const, detail: step.report?.(output) ?? `${elapsed}s` }
}

const absent = missing()
if (absent.length > 0) {
  console.error(
    `The gate needs ${absent.join(" and ")} for secret scanning.\n` +
      `  gitleaks:   https://github.com/gitleaks/gitleaks#installing\n` +
      `  trufflehog: https://github.com/trufflesecurity/trufflehog#installation`,
  )
  process.exit(1)
}
if (!existsSync("package.json")) {
  console.error("Run the gate from the repository root.")
  process.exit(1)
}

const results = []
for (const step of steps) {
  process.stdout.write(`▸ ${step.name}\n`)
  const result = await run(step)
  results.push(result)
  if (!result.ok) break
}

process.stdout.write("\n")
for (const result of results) {
  process.stdout.write(`  ${result.ok ? "ok  " : "FAIL"}  ${result.name.padEnd(11)}${result.detail}\n`)
}

const failed = results.find((result) => !result.ok)
if (failed) {
  process.stdout.write(`\ngate failed at: ${failed.name}\n`)
  process.exit(1)
}
process.stdout.write(`\ngate passed: ${results.length} checks\n`)
