/**
 * The shape the server decodes before it accepts a plugin. Mirrored here instead of imported from
 * `@opencode-ai/plugin` so this package installs with no dependencies at all — the entry only has to exist so the
 * server admits the package and reports its tui feature.
 */
type ServerPlugin = {
  readonly id: string
  readonly setup: () => void
}

const plugin: ServerPlugin = {
  id: "opencode.usage-pace.server",
  setup() {},
}

export default plugin
