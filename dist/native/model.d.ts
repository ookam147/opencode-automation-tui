/** Mirrors `Automation.Info` from OpenCode 2.6; timestamps are epoch milliseconds. */
export type AutomationTrigger = {
    type: "at";
    at: string;
    tz?: string;
} | {
    type: "every";
    every: string;
    tz?: string;
} | {
    type: "cron";
    cron: string;
    tz?: string;
} | {
    type: "event";
    server: string;
    event: string;
    args?: Record<string, unknown>;
};
export type AutomationTarget = {
    session: string;
    subagent?: never;
    model?: never;
}
/** `model` is `providerID/modelID[#variant]` for the child session; omitted, the agent's own model applies. */
 | {
    subagent: string;
    session?: never;
    model?: string;
};
export type AutomationAction = {
    type: "prompt";
    prompt: string;
    to: AutomationTarget;
} | {
    type: "code";
    code: string;
    args?: unknown;
} | {
    type: "shell";
    command: string;
};
export type AutomationActionType = AutomationAction["type"];
export type AutomationStatus = "active" | "paused" | "done";
export type AutomationOutcome = "fired" | "late" | "skipped" | "disabled" | "failed" | "expired";
export type Automation = {
    id: string;
    name: string;
    projectID?: string;
    /** The session that created it. Deleting that session does not delete the automation. */
    sessionID?: string;
    directory: string;
    trigger: AutomationTrigger;
    tz: string;
    action: AutomationAction;
    expires?: number;
    status: AutomationStatus;
    nextDueAt?: number;
    runCount: number;
    lastRunAt?: number;
    lastOutcome?: AutomationOutcome;
    lastOutput?: string;
    /** Longest a code or shell run may take, such as "10 minutes" (OpenCode 2.6+); unset means no limit. */
    timeout?: string;
    /** A run is still in progress in the server process that answered: any scheduled run, or a shell or code Run now. */
    running?: boolean;
    /** JSON a code action keeps between runs. */
    state?: unknown;
    time?: {
        created: number;
        updated: number;
    };
};
/** What the TUI already knows about a session; never fetched just for this window. */
export type AutomationSession = {
    id: string;
    title?: string;
};
export type AutomationRow = Automation & {
    session?: AutomationSession;
    target?: AutomationSession;
};
export type AutomationFilter = "all" | AutomationStatus;
/** `created` keeps the service's order (oldest first). */
export type AutomationSort = "created" | "next" | "name";
/** The session a prompt lands in: an explicit target, else the creator (code sends and subagent runs start there). */
export declare function targetSessionID(row: Automation): string | undefined;
/**
 * Whether a code action's last successful run woke an agent (returned `send`) or finished quietly.
 * Undefined for other actions, which always prompt (or never do), and for runs that did not succeed.
 */
export declare function codeWake(row: Pick<Automation, "action" | "lastOutcome" | "lastOutput">): "woke" | "quiet" | undefined;
/** "Run now" accepts only active timers; an event watch's action expects the event that triggered it. */
export declare function canRunNow(row: Pick<Automation, "status" | "trigger" | "running">): boolean;
/** A timer trigger, the only kind an update over HTTP may set. */
export type TimerTrigger = Exclude<AutomationTrigger, {
    type: "event";
}>;
/** Fields of `experimental.automation.update` (OpenCode 2.6+); `false` removes, `state: null` resets. */
export type AutomationChanges = {
    name?: string;
    trigger?: TimerTrigger;
    action?: AutomationAction;
    expires?: string | false;
    timeout?: string | false;
    state?: unknown;
};
export type EditField = "name" | "trigger" | "prompt" | "command" | "code" | "args" | "expires" | "timeout" | "state";
/**
 * What the window offers to edit in place. An update over HTTP runs unattended: what OpenCode approves again passes
 * only where config already allows it, and an event watch's trigger or action never changes there.
 */
export declare function editableFields(row: Pick<Automation, "trigger" | "action">): EditField[];
/** Edits OpenCode authorizes again: a shell or code action or schedule, or a subagent's prompt. They may need the agent. */
export declare function needsApproval(row: Pick<Automation, "action">, field: EditField): boolean;
/** Whether OpenCode refused an update for want of an approval only a tool call in the owning session can give. */
export declare function wantsApproval(error: unknown): boolean;
/** Whether an automation concerns a session: created there, or prompting it. */
export declare function belongsTo(row: Automation, sessionID: string | undefined): boolean;
/** The body of an action: its prompt, script or command. */
export declare function actionBody(action: AutomationAction): string;
export declare function describeTrigger(trigger: AutomationTrigger): string;
export declare function selectAutomations(rows: AutomationRow[], options?: {
    status?: AutomationFilter;
    sessionID?: string;
    query?: string;
}): AutomationRow[];
/** A sorted copy. Ties keep the service's creation order, since `Array.prototype.sort` is stable. */
export declare function sortAutomations<Row extends Automation>(rows: Row[], sort: AutomationSort, locale?: string): Row[];
export declare function countAutomations(rows: Automation[]): {
    all: number;
    active: number;
    paused: number;
    done: number;
};
