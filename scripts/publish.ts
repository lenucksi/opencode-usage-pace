#!/usr/bin/env bun
/**
 * Publish under a dist-tag and prove it landed.
 *
 * `bun publish` exits 0 even when the registry refuses the upload, so its exit code says nothing about whether the
 * version exists afterwards. This wrapper publishes, then asks the registry for the tag and fails when the version is
 * missing — which is how an expired token or a missing 2FA code becomes visible.
 *
 *   bun scripts/publish.ts staging
 *   bun scripts/publish.ts latest
 */
const manifest = (await Bun.file(import.meta.dir + "/../package.json").json()) as {
  name: string
  version: string
}

const tag = Bun.argv[2] ?? "staging"
const name = manifest.name
const version = manifest.version

console.log(`publishing ${name}@${version} with tag "${tag}"`)

const publish = Bun.spawn(["bun", "publish", `--tag=${tag}`, "--access=public"], {
  cwd: import.meta.dir + "/..",
  stdout: "inherit",
  stderr: "inherit",
})
await publish.exited

const registry = `https://registry.npmjs.org/${encodeURIComponent(name)}`
const land = async () => {
  const response = await fetch(registry, { headers: { accept: "application/json" } })
  if (!response.ok) return undefined
  const body = (await response.json()) as { "dist-tags"?: Record<string, string> }
  return body["dist-tags"]?.[tag]
}

for (let attempt = 0; attempt < 15; attempt++) {
  const published = await land()
  if (published === version) {
    console.log(
      `\n${name}@${version} is live under the "${tag}" tag: https://www.npmjs.com/package/${name}/v/${version}`,
    )
    process.exit(0)
  }
  await Bun.sleep(2000)
}

console.error(
  `\n${name}@${version} is NOT on the registry under the "${tag}" tag.\n` +
    `bun publish reported success regardless, so trust this check, not its exit code.\n` +
    `The usual cause is a missing or expired token: run "npm login" (or write a fresh automation token to\n` +
    `~/.npmrc as //registry.npmjs.org/:_authToken=...) and run this script again.`,
)
process.exit(1)
