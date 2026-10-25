#!/usr/bin/env bun
/**
 * The repository is written in English: code, comments, commits, docs, config comments. Translated user-facing strings
 * are the one exception, which is why `i18n` paths and locale files are skipped.
 *
 * This is a heuristic, not a spell checker. Umlauts and ß are unmistakable, so they fail outright. The word list holds
 * only German words that are rare enough in English prose and code to be worth flagging; deliberate false positives
 * (a German word inside a quoted example) can be allowed per line with `language-allow`.
 */
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"

const WORD = new RegExp(
  String.raw`\b(und|oder|nicht|wenn|wird|werden|sind|für|über|auch|noch|nur|dann|aber|muss|müssen|eine|einen|einem|einer|dieser|diese|dieses|zum|zur|vom|beim|kann|können|soll|sollen|wurde|wurden|haben|hatte|gibt|keine|kein|mehr|schon|jetzt|hier|ohne|gegen|zwischen|während|deshalb|außerdem|allerdings)\b`,
  "i",
)
const UMLAUT = /[äöüÄÖÜß]/

/** Only files that can carry prose; binaries and lockfiles are noise. */
const TEXT = /\.(ts|tsx|js|mjs|json|jsonc|md|ya?ml|toml|sh|css)$/
/** i18n copy is exempt, and so is this detector: it necessarily contains the words it looks for. */
const SKIP = /(^|\/)(i18n|locales?)(\/|$)|\.(po|pot)$|^scripts\/check-language\.ts$/

// Tracked files plus new ones that are not ignored, so a German file fails before its first commit.
const files = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
if (files.status !== 0) {
  console.error("language check needs a git repository: git ls-files failed")
  process.exit(1)
}

const findings: string[] = []
for (const file of files.stdout.split("\0").filter(Boolean)) {
  // A path that is still tracked but already deleted cannot be read.
  if (!TEXT.test(file) || SKIP.test(file) || !existsSync(file)) continue
  const lines = readFileSync(file, "utf8").split("\n")
  for (const [index, line] of lines.entries()) {
    if (line.includes("language-allow")) continue
    const umlaut = UMLAUT.exec(line)
    if (umlaut) findings.push(`${file}:${index + 1}  "${umlaut[0]}"  ${line.trim().slice(0, 90)}`)
    const word = WORD.exec(line.replace(UMLAUT, ""))
    if (word) findings.push(`${file}:${index + 1}  "${word[0]}"  ${line.trim().slice(0, 90)}`)
  }
}

if (findings.length === 0) {
  process.stdout.write(`language: ${files.stdout.split("\0").filter(Boolean).length} tracked files, English only\n`)
  process.exit(0)
}

console.error(`language: ${findings.length} non-English line(s). The repository is English only.`)
for (const finding of findings) console.error(`  ${finding}`)
process.exit(1)
