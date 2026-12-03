/**
 * Vendored slice of the OpenCode v2 TUI plugin API.
 *
 * The v2 host modules are not published to npm yet: `@opencode/plugin` only exists inside the OpenCode monorepo, and
 * `@opencode-ai/plugin` on npm still ships the v1 TUI API. This declaration mirrors exactly what this plugin uses from
 * `packages/plugin/src/tui/{plugin,context}.ts`, so `bun check` works from a plain clone with no checkout on disk.
 *
 * At runtime the import resolves to the host's own copy — the host rewrites `@opencode/plugin/tui` to an internal
 * module — so this file never ships, and can never shadow the real API.
 */
declare module "@opencode/plugin/tui" {
  import type { RGBA } from "@opentui/core"
  import type { JSX } from "@opentui/solid"
  import type { Store } from "solid-js/store"
  import type { StatsClient } from "../src/data"

  export type TokenUsage = {
    readonly input: number
    readonly output: number
    readonly reasoning: number
    readonly cache: { readonly read: number; readonly write: number }
  }

  export type ModelCost = {
    readonly tier?: { readonly type: "context"; readonly size: number }
    readonly input: number
    readonly output: number
    readonly cache: { readonly read: number; readonly write: number }
  }

  export type ModelInfo = {
    readonly id: string
    readonly providerID: string
    readonly cost: ReadonlyArray<ModelCost>
  }

  export type LocationRef = { readonly directory: string }

  export type SessionMessage = {
    readonly type: string
    readonly model: { readonly providerID: string; readonly id: string }
    readonly tokens?: TokenUsage
    readonly cost?: number
  }

  export type SessionInfo = {
    readonly id: string
    readonly location?: LocationRef
    /** The model the session is set to; its provider decides whether the Console is involved at all. */
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string }
  }

  export type ThemeColor = RGBA

  export type Theme = {
    readonly text: {
      readonly base: ThemeColor
      readonly muted: ThemeColor
      readonly faint: ThemeColor
      readonly feedback: Readonly<
        Record<"error" | "warning" | "success" | "info", { readonly base: ThemeColor; readonly muted: ThemeColor }>
      >
    }
    readonly background: {
      readonly base: ThemeColor
      readonly raised: { readonly base: ThemeColor; readonly high: ThemeColor; readonly max: ThemeColor }
    }
    readonly categorical: ReadonlyArray<Readonly<Record<number, ThemeColor>>>
  }

  export type Storage = {
    store<Value extends object>(
      key: string,
      options: { readonly initial: Value },
    ): readonly [Store<Value>, (mutation: (draft: Value) => void) => Promise<void>]
    memory<Value extends object>(
      key: string,
      options: { readonly initial: Value },
    ): readonly [Store<Value>, (mutation: (draft: Value) => void) => void]
  }

  export type KeymapCommand = {
    readonly id?: string
    readonly bind?: string
    readonly title?: string
    readonly run: () => void | false | Promise<void>
  }

  export type KeymapLayer = {
    readonly commands?: ReadonlyArray<KeymapCommand>
    /** `global` matches in every mode; anything else matches only while the host is in that mode. */
    readonly mode?: "global" | (string & {})
    readonly enabled?: boolean | (() => boolean)
  }

  export type Keymap = {
    layer(factory: () => KeymapLayer): void
    readonly mode: { current(): string }
    readonly dispatch: (id: string, input?: string) => void
  }

  export type Page = {
    readonly name: string
    readonly render: (input: { readonly data?: Record<string, unknown> }) => JSX.Element
  }

  export type Route =
    | { readonly type: "home" }
    | { readonly type: "session"; readonly sessionID: string }
    | { readonly type: "plugin"; readonly id?: string; readonly name: string; readonly data?: Record<string, unknown> }

  export type SlotInput = { readonly sessionID: string }

  export type UI = {
    readonly slot: (claim: {
      readonly append: "sidebar.content" | "app"
      readonly render: (input: SlotInput) => JSX.Element | null
    }) => void
    readonly router: {
      readonly register: (page: Page) => () => void
      readonly navigate: (destination: Route) => void
      readonly current: () => Route
    }
    readonly dialog: {
      readonly clear: () => void
      readonly select: <Value>(options: {
        readonly title: string
        readonly current?: Value
        readonly options: ReadonlyArray<{
          readonly title: string
          readonly value: Value
          readonly description?: string
          readonly footer?: string
        }>
      }) => Promise<Value | undefined>
    }
    readonly toast: {
      readonly show: (options: {
        readonly message: string
        readonly variant?: "info" | "success" | "warning" | "error"
      }) => void
    }
  }

  /** A sign-in the host knows: the id is the credential row, the label is what `/connect` shows. */
  export type ConnectionInfo =
    | {
        readonly type: "credential"
        readonly id: string
        readonly label: string
        readonly method: "key" | "oauth" | "external"
      }
    | { readonly type: "env"; readonly name: string }

  export type IntegrationInfo = {
    readonly id: string
    readonly name: string
    readonly connections: ReadonlyArray<ConnectionInfo>
  }

  export type LocationCollection<Value> = {
    readonly list: (location?: LocationRef) => ReadonlyArray<Value> | undefined
    readonly sync: (location?: LocationRef) => Promise<void>
    readonly invalidate: (location?: LocationRef) => void
  }

  /** The events this plugin listens to, with the fields it reads. */
  export type PluginEvent =
    | { readonly type: "session.execution.succeeded" }
    | { readonly type: "session.usage.updated" }
    | {
        readonly type: "credential.switched"
        readonly data: { readonly integrationID: string; readonly credentialID: string | null }
      }
    | {
        readonly type: "credential.updated"
        readonly data: { readonly integrationID: string; readonly credentialID: string }
      }

  export type Data = {
    readonly session: {
      readonly get: (sessionID: string) => SessionInfo | undefined
      readonly message: { readonly list: (sessionID: string) => ReadonlyArray<SessionMessage> }
    }
    readonly location: {
      readonly model: { readonly list: (location?: LocationRef) => ReadonlyArray<ModelInfo> | undefined }
      readonly integration: LocationCollection<IntegrationInfo>
    }
    readonly on: (type: PluginEvent["type"], handler: (event: PluginEvent) => void) => () => void
  }

  /** The slice of the host client this plugin calls beyond session stats. */
  export type CredentialClient = {
    readonly credential: {
      readonly activate: (input: { readonly credentialID: string }) => Promise<void>
    }
  }

  export type Context = {
    readonly app: { readonly version: string; readonly channel: string }
    readonly location?: LocationRef
    readonly client: StatsClient & CredentialClient
    readonly theme: Theme
    readonly data: Data
    readonly keymap: Keymap
    readonly storage: Storage
    readonly ui: UI
  }

  export type Definition = {
    readonly id: string
    readonly setup: (context: Context) => Promise<void> | (() => void) | void
  }

  export namespace Plugin {
    export function define(definition: Definition): Definition
    export type { Context, Definition }
  }
}
