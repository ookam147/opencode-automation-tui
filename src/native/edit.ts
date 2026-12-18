import { clockTime, columns, fit } from "./format"
import { words, type Language } from "./i18n"
import { editableFields, needsApproval, wantsApproval, type Automation, type AutomationChanges, type EditField,
  type TimerTrigger } from "./model"

type Choice = { title: string; value: string; description?: string; footer?: string }

/** The host dialogs and calls the edit flow needs; the TUI passes its own, tests pass fakes. */
export type EditHost = {
  language(): Language
  select<Value extends string>(options: { title: string; current?: Value; options: (Choice & { value: Value })[] }): Promise<Value | undefined>
  prompt(options: { title: string; description?: string; value?: string }): Promise<string | undefined>
  confirm(options: { title: string; message: string }): Promise<boolean | undefined>
  toast(options: { variant: "info" | "success" | "warning" | "error"; title?: string; message: string }): void
  update(id: string, changes: AutomationChanges): Promise<Automation>
  /** Missing when the host cannot run a session command. */
  askAgent?(sessionID: string, text: string): Promise<void>
  /** After each saved change, so the window shows it. */
  changed(): void | Promise<void>
  openSession(sessionID: string): void
}

const TRIGGER_TYPES = ["at", "every", "cron"] as const
/**
 * Terminal columns for a value beside a field. The host never shrinks it and wraps it when long, which hides the field's
 * name and pushes the last choice out of the list, so a value stays well inside a narrow dialog's row.
 */
const SHORT = 24

const short = (value: string) => {
  const line = value.replace(/\s+/g, " ").trim()
  return columns(line) > SHORT ? fit(line, SHORT).trimEnd() : line
}
/** An instant with its offset, which OpenCode reads the same in any time zone. */
const instant = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z")
const triggerValue = (trigger: TimerTrigger) =>
  trigger.type === "at" ? trigger.at : trigger.type === "every" ? trigger.every : trigger.cron
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)

function current(row: Automation, field: EditField, language: Language) {
  const text = words(language)
  switch (field) {
    case "name": return short(row.name)
    case "trigger": return row.trigger.type === "event" ? "" : `${text.triggerTypes[row.trigger.type]} ${short(triggerValue(row.trigger))}`
    case "prompt": return row.action.type === "prompt" ? short(row.action.prompt) : ""
    case "command": return row.action.type === "shell" ? short(row.action.command) : ""
    case "code": return row.action.type === "code" ? short(row.action.code) : ""
    case "args": return row.action.type === "code" ? short(JSON.stringify(row.action.args ?? null)) : ""
    case "expires": return row.expires !== undefined ? clockTime(row.expires, Date.now(), language) : text.unlimited
    case "timeout": return row.timeout ?? text.noTimeout
    case "state": return short(JSON.stringify(row.state ?? null))
  }
}

/** Asks for one field's new value. Undefined when cancelled or unchanged. */
async function ask(host: EditHost, row: Automation, field: EditField): Promise<AutomationChanges | undefined> {
  const text = words(host.language())
  /** A text value where empty removes it: `false` for an expiry or timeout. */
  const optional = async (title: string, description: string, value: string | undefined) => {
    const answer = await host.prompt({ title, description, value: value ?? "" })
    if (answer === undefined) return undefined
    const next = answer.trim()
    if (!next) return value === undefined ? undefined : false as const
    return next === value ? undefined : next
  }
  switch (field) {
    case "name": {
      const name = (await host.prompt({ title: text.editFields.name, value: row.name }))?.trim()
      return name && name !== row.name ? { name } : undefined
    }
    case "trigger": {
      if (row.trigger.type === "event") return undefined
      const type = await host.select({
        title: text.editFields.trigger, current: row.trigger.type,
        options: TRIGGER_TYPES.map((value) => ({ value, title: text.triggerTypes[value], description: text.triggerHints[value] })),
      })
      if (!type) return undefined
      const value = (await host.prompt({
        title: text.triggerTypes[type], description: text.triggerHints[type],
        value: row.trigger.type === type ? triggerValue(row.trigger) : "",
      }))?.trim()
      if (!value) return undefined
      const answer = await host.prompt({ title: text.timeZone, description: text.tzHint, value: row.trigger.tz ?? row.tz })
      if (answer === undefined) return undefined
      const zone = answer.trim()
      // Keep "the configured zone" when it is still the zone in effect, so an unchanged trigger stays unchanged.
      const tz = zone && !(row.trigger.tz === undefined && zone === row.tz) ? zone : undefined
      const trigger = { type, [type]: value, ...(tz ? { tz } : {}) } as TimerTrigger
      const same = row.trigger.type === type && triggerValue(row.trigger) === value && row.trigger.tz === tz
      return same ? undefined : { trigger }
    }
    case "prompt": {
      if (row.action.type !== "prompt") return undefined
      const prompt = await host.prompt({ title: text.editFields.prompt, value: row.action.prompt })
      return prompt?.trim() && prompt !== row.action.prompt ? { action: { ...row.action, prompt } } : undefined
    }
    case "command": {
      if (row.action.type !== "shell") return undefined
      const command = (await host.prompt({ title: text.editFields.command, value: row.action.command }))?.trim()
      return command && command !== row.action.command ? { action: { type: "shell", command } } : undefined
    }
    case "code": {
      if (row.action.type !== "code") return undefined
      const code = await host.prompt({ title: text.editFields.code, value: row.action.code })
      return code?.trim() && code !== row.action.code ? { action: { ...row.action, code } } : undefined
    }
    case "args": {
      if (row.action.type !== "code") return undefined
      const action = row.action
      const args = await json(host, text.editFields.args, text.argsHint, action.args)
      return args === undefined ? undefined : { action: { type: "code", code: action.code, ...(args.value === null ? {} : { args: args.value }) } }
    }
    case "expires": {
      const expires = await optional(text.editFields.expires, text.expiresHint,
        row.expires === undefined ? undefined : instant(row.expires))
      return expires === undefined ? undefined : { expires }
    }
    case "timeout": {
      const timeout = await optional(text.editFields.timeout, text.timeoutHint, row.timeout)
      return timeout === undefined ? undefined : { timeout }
    }
    case "state": {
      const state = await json(host, text.editFields.state, text.stateHint, row.state)
      return state === undefined ? undefined : { state: state.value }
    }
  }
}

/** Asks for a JSON value where empty means null. Undefined when cancelled, unchanged or not JSON. */
async function json(host: EditHost, title: string, description: string, value: unknown): Promise<{ value: unknown } | undefined> {
  const text = words(host.language())
  const before = JSON.stringify(value ?? null)
  const answer = await host.prompt({ title, description, value: before })
  if (answer === undefined || answer.trim() === before) return undefined
  if (!answer.trim()) return value === undefined || value === null ? undefined : { value: null }
  try { return { value: JSON.parse(answer) } }
  catch { host.toast({ variant: "error", title: text.updateFailedTitle, message: text.invalidJson }); return undefined }
}

/** Sends a change to the agent in the creating session, which approves it there. True once sent. */
async function handOff(host: EditHost, row: Automation, change: string) {
  const text = words(host.language())
  if (!host.askAgent || !row.sessionID) { host.toast({ variant: "warning", message: text.noOwner }); return false }
  try {
    await host.askAgent(row.sessionID, text.handOffText(row.id, row.name || row.id, change))
  } catch (error) {
    host.toast({ variant: "error", title: text.updateFailedTitle, message: messageOf(error) })
    return false
  }
  host.toast({ variant: "success", message: text.handOffSent })
  host.openSession(row.sessionID)
  return true
}

/**
 * Edits an automation in place through OpenCode's update, one field at a time, until dismissed. What OpenCode must
 * approve again is offered to the agent in the creating session instead of being deleted and recreated.
 */
export async function editAutomation(host: EditHost, initial: Automation): Promise<void> {
  let row = initial
  let last: EditField | "agent" | undefined
  for (;;) {
    const language = host.language()
    const text = words(language)
    const canHandOff = !!host.askAgent && !!row.sessionID
    const choice = await host.select<EditField | "agent">({
      title: text.editTitle(row.name || row.id), current: last,
      options: [
        ...editableFields(row).map((field) => ({
          value: field, title: text.editFields[field], footer: current(row, field, language),
          ...(needsApproval(row, field) ? { description: text.approvalHint } : {}),
        })),
        ...(canHandOff ? [{ value: "agent" as const, title: text.editAgent, description: text.editAgentHint }] : []),
      ],
    })
    if (!choice) return
    last = choice
    if (choice === "agent") {
      const request = (await host.prompt({ title: text.handOffPromptTitle, description: text.handOffPromptHint }))?.trim()
      if (request && await handOff(host, row, request)) return
      continue
    }
    const changes = await ask(host, row, choice)
    if (!changes) continue
    try {
      row = await host.update(row.id, changes)
    } catch (error) {
      if (canHandOff && wantsApproval(error)) {
        const confirmed = await host.confirm({ title: text.handOffTitle, message: text.handOffMessage(messageOf(error)) })
        if (confirmed && await handOff(host, row, JSON.stringify(changes))) return
      } else host.toast({ variant: "error", title: text.updateFailedTitle, message: messageOf(error) })
      continue
    }
    host.toast({ variant: "success", message: `${text.updated}: ${text.editFields[choice]}` })
    await host.changed()
  }
}
