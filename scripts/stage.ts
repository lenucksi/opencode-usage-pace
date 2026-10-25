#!/usr/bin/env bun
/**
 * Submit the current version to npm's staging queue.
 *
 * Publishing on npm is two steps since npm CLI 11.15: `npm stage publish` puts a version in the staging area without
 * 2FA, and a maintainer approves it with 2FA afterwards — in the CLI with `npm stage approve <id>` or under
 * "Staged Packages" on npmjs.com. Nothing is installable until that approval.
 *
 * The real npm CLI runs through bunx: `npm` on a Bun host is an alias, and `bun publish` has no staging support at all.
 * A `npm login` session lasts two hours, so an expired one is the usual reason staging fails.
 */
const NPM = ["bunx", "npm@11"]

const manifest = (await Bun.file(import.meta.dir + "/../package.json").json()) as {
  name: string
  version: string
}
const { name, version } = manifest

const run = (args: ReadonlyArray<string>, capture = false) => {
  const proc = Bun.spawn([...NPM, ...args], {
    cwd: import.meta.dir + "/..",
    stdout: capture ? "pipe" : "inherit",
    stderr: capture ? "pipe" : "inherit",
  })
  return Promise.all([
    capture ? new Response(proc.stdout).text() : Promise.resolve(""),
    capture ? new Response(proc.stderr).text() : Promise.resolve(""),
    proc.exited,
  ])
}

console.log(`staging ${name}@${version}`)
const [, , exit] = await run(["stage", "publish"])
if (exit !== 0) {
  console.error(
    `\nnpm refused to stage the package (exit ${exit}).\n` +
      `An expired session is the usual cause: run "bunx npm@11 login --auth-type=web" and try again.\n` +
      `Staging itself needs no 2FA; approving the staged version does.`,
  )
  process.exit(1)
}

// Prove it landed: the staging queue is the only place a staged version exists until someone approves it.
const [stdout, stderr] = await run(["stage", "list"], true)
const listing = stdout + stderr
const staged = listing.includes(version) && listing.includes(name.split("/").at(-1)!)
console.log(listing.trim())
if (!staged) {
  console.error(
    `\n${name}@${version} does not appear in the staging queue.\n` +
      `Do not trust the exit code alone — check "bunx npm@11 stage list" yourself.`,
  )
  process.exit(1)
}

console.log(
  `\n${name}@${version} is staged.\n` +
    `Approve it with 2FA to publish:  bunx npm@11 stage approve <stage-id>\n` +
    `or on npmjs.com under Account -> Staged Packages.`,
)
