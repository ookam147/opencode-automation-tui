import type { OpenCodeClient } from "@opencode/client"
import { targetSessionID, type Automation, type AutomationChanges, type AutomationRow, type AutomationSession } from "./model"

type AutomationAPI = Pick<OpenCodeClient["experimental"]["automation"], "list" | "pause" | "resume" | "run" | "delete">
  /** OpenCode 2.6+; a host before it has no such method. */
  & Partial<Pick<OpenCodeClient["experimental"]["automation"], "update">>
export type AutomationClientSource = {
  experimental: { automation: AutomationAPI }
  session?: Partial<Pick<OpenCodeClient["session"], "command">>
}
type AutomationInfo = Awaited<ReturnType<AutomationAPI["pause"]>>
type UpdateInput = Parameters<NonNullable<AutomationAPI["update"]>>[0]
/** Reads a session the host already holds; the window never fetches sessions itself. */
export type SessionLookup = (sessionID: string) => { id: string; title?: string } | undefined

function toAutomation(info: AutomationInfo): Automation {
  // Native timestamps are already milliseconds, including small/zero values.
  return info as Automation
}

/** Also cancel promptly when a transport does not settle on abort. */
function request<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
  signal?.throwIfAborted()
  if (!signal) return run()
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener("abort", abort, { once: true })
    Promise.resolve().then(() => {
      signal.throwIfAborted()
      return run()
    }).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
  })
}

export function createAutomationClient(client: AutomationClientSource, lookup: SessionLookup = () => undefined) {
  const api = client.experimental.automation
  const session = (id: string | undefined): AutomationSession | undefined => {
    if (!id) return undefined
    const info = lookup(id)
    return { id, ...(info?.title ? { title: info.title } : {}) }
  }
  return {
    /** Every automation the server lets this client see, oldest first, in one request. */
    async list(options: { signal?: AbortSignal } = {}): Promise<AutomationRow[]> {
      const { signal } = options
      const rows = await request(signal, () => api.list(undefined, { signal }))
      signal?.throwIfAborted()
      return rows.map((info) => {
        const row = toAutomation(info)
        const target = targetSessionID(row)
        return { ...row, session: session(row.sessionID), ...(target !== row.sessionID ? { target: session(target) } : {}) }
      })
    },
    async pause(id: string): Promise<Automation> {
      return toAutomation(await api.pause({ automationID: id }))
    },
    async resume(id: string): Promise<Automation> {
      return toAutomation(await api.resume({ automationID: id }))
    },
    /** Runs once right away; the schedule keeps its next slot. */
    async run(id: string): Promise<Automation> {
      return toAutomation(await api.run({ automationID: id }))
    },
    async remove(id: string): Promise<void> {
      await api.delete({ automationID: id })
    },
    /** Whether the host can edit in place (OpenCode 2.6+). */
    canUpdate: typeof api.update === "function",
    /** Edits in place, keeping the id, owning session, run count and, unless replaced, the saved state. */
    async update(id: string, changes: AutomationChanges): Promise<Automation> {
      if (!api.update) throw new Error("Editing automations needs OpenCode 2.6 or later")
      return toAutomation(await api.update({ automationID: id, ...changes } as UpdateInput))
    },
    /** Whether the host can hand a change to an agent through a session command. */
    canAskAgent: typeof client.session?.command === "function",
    /** Asks the agent in `sessionID`, through OpenCode's `/automation` command, for a change it must approve there. */
    async askAgent(sessionID: string, text: string): Promise<void> {
      if (!client.session?.command) throw new Error("This OpenCode cannot run session commands")
      await client.session.command({ sessionID, name: "automation", text })
    },
  }
}

export type AutomationClient = ReturnType<typeof createAutomationClient>
