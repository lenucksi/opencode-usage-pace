// aislop-ignore-next-line ai-slop/hallucinated-import -- provided by the OpenCode host at runtime, never installed
import { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { loadBilled, loadConsole } from "./src/console"
import { loadInference, type InferenceModel, type Plan } from "./src/inference"
import {
  consoleClient,
  credentials,
  loadLocal,
  midnight,
  usable,
  RANGES,
  WINDOWS,
  type Account,
  type ConsoleUsage,
  type LocalUsage,
  type Billed,
  type Range,
} from "./src/data"
import { CcusagePage } from "./src/page"
import { UsageBlock } from "./src/sidebar"
import { localSince, readLocalSessions, type LocalModelUsage } from "./src/local"

/** Three ranges against one large session database are expensive, so spend moves are batched and cached. */
const STATS_TTL = 5 * 60_000
const CONSOLE_TTL = 60_000
const DEBOUNCE = 3_000
const SAMPLE_LIMIT = 120

/** Keep the fetched billed totals per credential, so the page can pick the account's own record. */
function billedByCredential(
  accounts: ReadonlyArray<Account>,
  entries: ReadonlyArray<Record<Range, Billed> | undefined> | undefined,
) {
  if (entries === undefined) return undefined
  return Object.fromEntries(
    accounts.flatMap((account, index) => {
      const entry = entries[index]
      return entry === undefined ? [] : [[account.credential.id, entry] as const]
    }),
  )
}

export default Plugin.define({
  id: "opencode.usage-pace",
  setup(context) {
    const [local, setLocal] = createSignal<LocalUsage>()
    const [remote, setRemote] = createSignal<ConsoleUsage>()
    const [billed, setBilled] = createSignal<Record<string, Record<Range, Billed>>>()
    const [localModels, setLocalModels] = createSignal<Record<Range, LocalModelUsage[]>>()
    const [inference, setInference] = createSignal<ReadonlyArray<InferenceModel>>()
    const [plans, setPlans] = context.storage.store("plans", { initial: {} as Record<string, Plan> })
    const [accounts, setAccounts] = createSignal<readonly Account[]>([])
    const [range, setRange] = createSignal<Range>("24h")
    const [sampleStore, setSamples] = context.storage.store("samples", {
      initial: {
        at: [] as number[],
        resets: { rolling: [] as number[], weekly: [] as number[], monthly: [] as number[] },
        rolling: [] as number[],
        weekly: [] as number[],
        monthly: [] as number[],
      },
    })
    let statsAt = 0
    let consoleAt = 0
    let billedAt = 0
    let inferenceAt = 0
    let running = false
    let again = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const [stale, setStale] = createSignal(false)

    /**
     * Every Console account this machine can talk to: the credentials in the database, labelled with the names the host
     * shows in `/connect`. Two accounts can hold two Go allowances, so both are kept instead of picking one.
     */
    const consoleAccounts = (): Account[] => {
      const integration = context.data.location.integration.list()?.find((item) => item.id === "opencode")
      // The host fills its connection list asynchronously; ask once so the blocks show account names, not fallbacks.
      if (integration === undefined) void context.data.location.integration.sync().catch(() => undefined)
      const labels = new Map<string, string>(
        (integration?.connections ?? []).flatMap((connection) =>
          connection.type === "credential" ? [[connection.id, connection.label] as const] : [],
        ),
      )
      return credentials()
        .filter(usable)
        .map((credential) => ({
          credential,
          label: labels.get(credential.id) ?? (credential.kind === "oauth" ? "device sign-in" : "API key"),
          active: credential.active,
        }))
    }

    /** The local message table, split into the same three ranges the sidebar shows. */
    const localRanges = (): Record<Range, LocalModelUsage[]> => {
      const sessions = readLocalSessions(29)
      const since = (back: number) => midnight(back).getTime()
      return {
        "24h": localSince(sessions, since(0)),
        "7d": localSince(sessions, since(6)),
        "30d": localSince(sessions, since(29)),
      }
    }

    /** The sidebar shortcut into the account picker; the host's connect dialog does the same in more steps. */
    const switchAccount = async () => {
      const location = context.location
      const integration = context.data.location.integration.list(location)?.find((item) => item.id === "opencode")
      const options = (integration?.connections ?? []).flatMap((connection) =>
        connection.type === "credential"
          ? [{ title: connection.label, value: connection.id, footer: connection.method }]
          : [],
      )
      if (options.length < 2) return
      try {
        const current = credentials().find((item) => item.active)?.id
        const target = await context.ui.dialog.select<string>({
          title: "OpenCode account",
          options,
          ...(current === undefined ? {} : { current }),
        })
        if (target === undefined || target === current) return
        await context.client.credential.activate({ credentialID: target })
        // The server reorders connections itself; sync so the labels and the star agree even if the event is lost.
        await context.data.location.integration.sync(location)
      } catch (error) {
        context.ui.toast.show({
          message: `Account switch failed: ${error instanceof Error ? error.message : String(error)}`,
          variant: "error",
        })
      }
    }

    const refresh = async () => {
      // A trigger that arrives mid-refresh is remembered, not dropped: Console moves while a stats query runs.
      if (running) {
        again = true
        return
      }
      running = true
      const now = Date.now()
      const wantStats = now - statsAt > STATS_TTL
      const wantConsole = now - consoleAt > CONSOLE_TTL
      const wantBilled = now - billedAt > CONSOLE_TTL
      const wantInference = now - inferenceAt > 60 * 60_000
      try {
        // Keep the last good numbers on screen when a source fails; the next trigger retries after the cache window.
        const signIns = consoleAccounts()
        // aislop-ignore-next-line ai-slop/hardcoded-url -- the hosted Console is the documented default, not a hidden env
        const origin = signIns[0] === undefined ? "https://opencode.ai" : new URL(signIns[0].credential.server).origin
        const [nextLocal, consoles, billedEntries, nextInference] = await Promise.all([
          wantStats ? loadLocal(context.client).catch(() => undefined) : undefined,
          wantConsole
            ? Promise.all(
                signIns.map((account) => loadConsole(consoleClient(account.credential)).catch(() => undefined)),
              )
            : undefined,
          wantBilled
            ? Promise.all(
                signIns.map((account) => loadBilled(consoleClient(account.credential)).catch(() => undefined)),
              )
            : undefined,
          wantInference ? loadInference(origin).catch(() => undefined) : undefined,
        ])
        const nextAccounts =
          consoles === undefined ? undefined : signIns.map((account, index) => ({ ...account, usage: consoles[index] }))
        // The page follows the active account only: borrowing another account's numbers mixes two allowances.
        const nextConsole = nextAccounts?.find((account) => account.active)?.usage
        const nextBilled = billedByCredential(signIns, billedEntries)
        // A failed stats fetch must not burn the cache window: retry on the next trigger instead of holding a
        // possibly empty snapshot for five minutes.
        if (nextLocal !== undefined) {
          setLocal(nextLocal)
          statsAt = now
        }
        if (wantStats) setLocalModels(localRanges())
        if (nextInference !== undefined) {
          setInference(nextInference)
          inferenceAt = now
        }
        consoleAt = now
        billedAt = now
        // Only a fetch this cycle attempted and lost means the numbers on screen are older than they look.
        setStale((wantConsole && nextConsole === undefined) || (wantBilled && nextBilled === undefined))
        if (nextAccounts !== undefined) setAccounts(nextAccounts)
        if (nextConsole !== undefined) setRemote(nextConsole)
        if (nextBilled !== undefined && Object.keys(nextBilled).length > 0) setBilled(nextBilled)
        const go = nextConsole?.go
        if (go) {
          void setSamples((draft) => {
            // Samples persisted by an older plugin version carry a flat reset column; drop it and start over.
            if (!draft.resets || Array.isArray(draft.resets)) draft.resets = { rolling: [], weekly: [], monthly: [] }
            draft.at.push(now)
            draft.resets.rolling.push(go.rolling.resetsAt)
            draft.resets.weekly.push(go.weekly.resetsAt)
            draft.resets.monthly.push(go.monthly.resetsAt)
            draft.rolling.push(go.rolling.percent)
            draft.weekly.push(go.weekly.percent)
            draft.monthly.push(go.monthly.percent)
            const over = draft.at.length - SAMPLE_LIMIT
            if (over <= 0) return
            draft.at.splice(0, over)
            for (const window of WINDOWS) draft.resets[window].splice(0, over)
            draft.rolling.splice(0, over)
            draft.weekly.splice(0, over)
            draft.monthly.splice(0, over)
          }).catch(() => undefined)
        }
      } finally {
        running = false
      }
      if (again) {
        again = false
        schedule()
      }
    }

    const schedule = () => {
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => void refresh(), DEBOUNCE)
    }

    const [previous, setPrevious] = createSignal({ ...context.ui.router.current() })
    const onPage = () => {
      const current = context.ui.router.current()
      return current.type === "plugin" && current.name === "ccusage"
    }
    /** A dialog on top of the page owns the keyboard; its own escape must win, so the page declines. */
    const atRest = () => context.keymap.mode.current() === "base"
    const open = (sessionID?: string) => {
      const current = context.ui.router.current()
      if (current.type === "plugin" && current.name === "ccusage") return
      setPrevious({ ...current })
      context.ui.dialog.clear()
      context.ui.router.navigate({ type: "plugin", name: "ccusage", data: sessionID ? { sessionID } : undefined })
    }

    // Global, because a page mounted from a session inherits the composer's keymap mode and would never match a
    // mode-scoped layer. The commands decline while a dialog is open so the dialog keeps escape and digits.
    context.keymap.layer(() => ({
      mode: "global",
      enabled: onPage,
      commands: [
        {
          bind: "escape",
          title: "back",
          run: () => {
            if (!atRest()) return false
            context.ui.router.navigate(previous())
          },
        },
        {
          bind: "q",
          title: "back",
          run: () => {
            if (!atRest()) return false
            context.ui.router.navigate(previous())
          },
        },
        ...RANGES.map((value, index) => ({
          bind: String(index + 1),
          title: value,
          run: () => {
            if (!atRest()) return false
            setRange(value)
          },
        })),
      ],
    }))

    context.ui.router.register({
      name: "ccusage",
      render: (input) => (
        <CcusagePage
          context={context}
          sessionID={typeof input.data?.sessionID === "string" ? input.data.sessionID : undefined}
          accounts={accounts()}
          billed={billed()}
          local={local()}
          localModels={localModels()}
          inference={inference()}
          plans={plans}
          onPlan={(credentialID, plan) => {
            void setPlans((draft) => {
              draft[credentialID] = plan
            }).catch(() => undefined)
          }}
          samples={sampleStore}
          range={range()}
          onRange={setRange}
          stale={stale()}
          onClose={() => context.ui.router.navigate(previous())}
        />
      ),
    })

    context.ui.slot({
      append: "sidebar.content",
      render: (input) => (
        <UsageBlock
          context={context}
          sessionID={input.sessionID}
          local={local}
          remote={remote}
          accounts={accounts}
          billed={billed}
          localModels={localModels}
          samples={() => sampleStore}
          stale={stale}
          onOpen={() => open(input.sessionID)}
          onSwitchAccounts={() => void switchAccount()}
        />
      ),
    })

    context.ui.slot({
      append: "app",
      render() {
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "usage-pace.open",
              title: "Usage and billing",
              group: "System",
              slash: { name: "ccusage" },
              palette: true,
              run() {
                const current = context.ui.router.current()
                open(current.type === "session" ? current.sessionID : undefined)
              },
            },
          ],
        }))
        return null
      },
    })

    /** A switch changes which account spends the Go allowance, so cached numbers and pace samples no longer apply. */
    const switched = () => {
      consoleAt = 0
      billedAt = 0
      // The star must move now, not after the network refresh: re-read the credentials and keep the fetched usage.
      const previous = accounts()
      setAccounts(
        consoleAccounts().map((account) => ({
          ...account,
          usage: previous.find((item) => item.credential.id === account.credential.id)?.usage,
        })),
      )
      // The host's connection list carries the new labels; refresh it before the next render reads it.
      void context.data.location.integration.sync().catch(() => undefined)
      void setSamples((draft) => {
        draft.at.length = 0
        draft.rolling.length = 0
        draft.weekly.length = 0
        draft.monthly.length = 0
        for (const window of WINDOWS) draft.resets[window].length = 0
      }).catch(() => undefined)
      schedule()
    }

    const stops = [
      context.data.on("session.execution.succeeded", schedule),
      context.data.on("session.usage.updated", schedule),
      context.data.on("credential.switched", switched),
      context.data.on("credential.updated", switched),
    ]

    void refresh()
    const heartbeat = setInterval(schedule, CONSOLE_TTL)

    return () => {
      for (const stop of stops) stop()
      clearInterval(heartbeat)
      if (timer !== undefined) clearTimeout(timer)
    }
  },
})
