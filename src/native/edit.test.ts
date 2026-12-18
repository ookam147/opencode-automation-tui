import { describe, expect, test } from "bun:test"
import { editAutomation, type EditHost } from "./edit"
import { columns } from "./format"
import type { Automation, AutomationChanges } from "./model"

const base: Automation = {
  id: "aut_1", name: "Build check", sessionID: "ses_owner", directory: "/work", tz: "Asia/Shanghai", status: "active", runCount: 4,
  trigger: { type: "every", every: "1 hour" }, action: { type: "prompt", prompt: "check the build", to: { session: "ses_owner" } },
}

/** Answers each dialog in order; a missing answer dismisses it. */
function host(answers: unknown[], options: { fail?: Error[]; agent?: boolean; row?: Automation } = {}) {
  const updates: AutomationChanges[] = []
  const asked: { kind: string; title: string; value?: string; options?: { value: string; footer?: string; description?: string }[] }[] = []
  const toasts: { variant: string; message: string }[] = []
  const handed: [string, string][] = []
  const opened: string[] = []
  let changed = 0
  let row = options.row ?? base
  const next = () => answers.shift()
  const fake: EditHost = {
    language: () => "zh",
    select: async (input) => { asked.push({ kind: "select", title: input.title, options: input.options }); return next() as never },
    prompt: async (input) => { asked.push({ kind: "prompt", title: input.title, value: input.value }); return next() as string | undefined },
    confirm: async (input) => { asked.push({ kind: "confirm", title: input.title }); return next() as boolean | undefined },
    toast: (input) => { toasts.push(input) },
    update: async (_id, changes) => {
      const failure = options.fail?.shift()
      if (failure) throw failure
      updates.push(changes)
      row = { ...row, ...changes, expires: changes.expires === false ? undefined : row.expires } as Automation
      return row
    },
    ...(options.agent === false ? {} : { askAgent: async (sessionID: string, text: string) => { handed.push([sessionID, text]) } }),
    changed: () => { changed++ },
    openSession: (sessionID) => { opened.push(sessionID) },
  }
  return { fake, updates, asked, toasts, handed, opened, changed: () => changed }
}

describe("editing in place", () => {
  test("renames through update, keeps the list open, and reports the change", async () => {
    const h = host(["name", "Nightly build", undefined])
    await editAutomation(h.fake, base)
    expect(h.updates).toEqual([{ name: "Nightly build" }])
    expect(h.toasts).toEqual([{ variant: "success", message: "已更新: 名称" }])
    expect(h.changed()).toBe(1)
    // The list reopens on the field just edited.
    expect(h.asked.filter((item) => item.kind === "select")).toHaveLength(2)
  })
  test("an unchanged or cancelled answer sends nothing", async () => {
    const h = host(["name", "Build check", "prompt", undefined, undefined])
    await editAutomation(h.fake, base)
    expect(h.updates).toEqual([])
  })
  test("changes a schedule, keeping the configured zone when it is still the one in effect", async () => {
    const h = host(["trigger", "cron", "0 9 * * 1-5", "Asia/Shanghai", undefined])
    await editAutomation(h.fake, base)
    expect(h.updates).toEqual([{ trigger: { type: "cron", cron: "0 9 * * 1-5" } }])
    // The same type is prefilled with its value and the zone in effect.
    const again = host(["trigger", "every", "1 hour", "Asia/Shanghai", undefined])
    await editAutomation(again.fake, base)
    expect(again.asked.find((item) => item.title === "间隔")?.value).toBe("1 hour")
    expect(again.updates).toEqual([])
  })
  test("an explicit zone is sent with the trigger", async () => {
    const h = host(["trigger", "every", "2 hours", "UTC", undefined])
    await editAutomation(h.fake, base)
    expect(h.updates).toEqual([{ trigger: { type: "every", every: "2 hours", tz: "UTC" } }])
  })
  test("keeps a prompt's target when its text changes", async () => {
    const h = host(["prompt", "check the build\nand the tests", undefined])
    await editAutomation(h.fake, base)
    expect(h.updates).toEqual([{ action: { type: "prompt", prompt: "check the build\nand the tests", to: { session: "ses_owner" } } }])
  })
  test("changes a shell command, and a script and its args, keeping the rest of the action", async () => {
    const shell: Automation = { ...base, action: { type: "shell", command: "make" } }
    const h = host(["command", "make test", undefined], { row: shell })
    await editAutomation(h.fake, shell)
    expect(h.updates).toEqual([{ action: { type: "shell", command: "make test" } }])
    const code: Automation = { ...base, action: { type: "code", code: "return", args: { limit: 5 } } }
    const c = host(["code", "if (runs > 2) return { done: true }", "args", '{"limit":10}', "args", "", undefined], { row: code })
    await editAutomation(c.fake, code)
    // On one line: the host's prompt shows a single line, so indented JSON would hide all but its first.
    expect(c.asked.find((item) => item.title === "脚本参数")?.value).toBe('{"limit":5}')
    expect(c.updates).toEqual([
      { action: { type: "code", code: "if (runs > 2) return { done: true }", args: { limit: 5 } } },
      { action: { type: "code", code: "if (runs > 2) return { done: true }", args: { limit: 10 } } },
      // Empty passes no args.
      { action: { type: "code", code: "if (runs > 2) return { done: true }" } },
    ])
  })
  test("empty removes an expiry or a timeout with false", async () => {
    const shell: Automation = { ...base, action: { type: "shell", command: "make" }, expires: Date.UTC(2027, 0, 2, 1), timeout: "5 minutes" }
    const h = host(["expires", "", "timeout", "", undefined], { row: shell })
    await editAutomation(h.fake, shell)
    expect(h.asked.find((item) => item.title === "截止时间")?.value).toBe("2027-01-02T01:00:00Z")
    expect(h.updates).toEqual([{ expires: false }, { timeout: false }])
  })
  test("sets a timeout on a shell action and offers none on a prompt", async () => {
    const shell: Automation = { ...base, action: { type: "shell", command: "make" } }
    const h = host(["timeout", "10 minutes", undefined], { row: shell })
    await editAutomation(h.fake, shell)
    expect(h.updates).toEqual([{ timeout: "10 minutes" }])
    expect(h.asked[0]!.options!.find((item) => item.value === "timeout")?.footer).toBe("不限时")
    const prompt = host([undefined])
    await editAutomation(prompt.fake, base)
    expect(prompt.asked[0]!.options!.map((item) => item.value)).toEqual(["name", "trigger", "prompt", "expires", "agent"])
  })
  test("replaces a script's saved state with JSON, resets it with empty, and rejects invalid JSON", async () => {
    const code: Automation = { ...base, action: { type: "code", code: "return" }, state: { seen: 3 } }
    const h = host(["state", "{oops", "state", '{"seen":0}', "state", "", undefined], { row: code })
    await editAutomation(h.fake, code)
    expect(h.toasts[0]).toMatchObject({ variant: "error", message: "不是有效的 JSON" })
    expect(h.updates).toEqual([{ state: { seen: 0 } }, { state: null }])
  })
  test("an edit OpenCode must approve goes, on confirmation, to the owning session's agent", async () => {
    const shell: Automation = { ...base, action: { type: "shell", command: "make" } }
    const refusal = Object.assign(new Error("Permission bash needs approval, and nobody is present to give it"), { name: "ForbiddenError" })
    const h = host(["trigger", "every", "2 hours", "Asia/Shanghai", true], { fail: [refusal] })
    await editAutomation(h.fake, shell)
    expect(h.asked[0]!.options!.find((item) => item.value === "trigger")?.description).toBe("可能需审批")
    expect(h.asked.at(-1)).toMatchObject({ kind: "confirm", title: "需要在会话中审批" })
    expect(h.handed).toEqual([["ses_owner", '更新自动化任务 aut_1（「Build check」）：{"trigger":{"type":"every","every":"2 hours"}}']])
    expect(h.opened).toEqual(["ses_owner"])
    expect(h.updates).toEqual([])
  })
  test("other refusals are shown and the list stays open", async () => {
    const invalid = Object.assign(new Error("Invalid duration: soon"), { name: "InvalidRequestError" })
    const h = host(["trigger", "every", "soon", "Asia/Shanghai", undefined], { fail: [invalid] })
    await editAutomation(h.fake, base)
    expect(h.toasts).toEqual([{ variant: "error", title: "修改失败", message: "Invalid duration: soon" }])
    expect(h.handed).toEqual([])
  })
  test("asks the agent for any other change in the owning session", async () => {
    const h = host(["agent", "把命令改成 make test"])
    await editAutomation(h.fake, base)
    expect(h.handed).toEqual([["ses_owner", "更新自动化任务 aut_1（「Build check」）：把命令改成 make test"]])
    expect(h.opened).toEqual(["ses_owner"])
  })
  test("keeps a long Chinese value short enough to stay on its field's line", async () => {
    const long: Automation = { ...base, action: { type: "prompt", prompt: "提醒用户：下午三点了，该洗衣服了！请用中文提醒用户现在是洗衣服的时间。", to: { session: "ses_owner" } } }
    const h = host([undefined], { row: long })
    await editAutomation(h.fake, long)
    const options = h.asked[0]!.options!
    expect(columns(options.find((item) => item.value === "prompt")!.footer!)).toBeLessThanOrEqual(24)
    expect(options.find((item) => item.value === "prompt")!.footer).toBe("提醒用户：下午三点了，…")
    expect(options.at(-1)!.value).toBe("agent")
  })
  test("offers no hand-off without a session command or an owning session", async () => {
    const noCommand = host([undefined], { agent: false })
    await editAutomation(noCommand.fake, base)
    expect(noCommand.asked[0]!.options!.map((item) => item.value)).not.toContain("agent")
    const orphan = host([undefined])
    await editAutomation(orphan.fake, { ...base, sessionID: undefined })
    expect(orphan.asked[0]!.options!.map((item) => item.value)).not.toContain("agent")
  })
})
