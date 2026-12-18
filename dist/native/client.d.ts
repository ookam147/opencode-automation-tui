import type { OpenCodeClient } from "@opencode/client";
import { type Automation, type AutomationChanges, type AutomationRow } from "./model";
type AutomationAPI = Pick<OpenCodeClient["experimental"]["automation"], "list" | "pause" | "resume" | "run" | "delete">
/** OpenCode 2.6+; a host before it has no such method. */
 & Partial<Pick<OpenCodeClient["experimental"]["automation"], "update">>;
export type AutomationClientSource = {
    experimental: {
        automation: AutomationAPI;
    };
    session?: Partial<Pick<OpenCodeClient["session"], "command">>;
};
/** Reads a session the host already holds; the window never fetches sessions itself. */
export type SessionLookup = (sessionID: string) => {
    id: string;
    title?: string;
} | undefined;
export declare function createAutomationClient(client: AutomationClientSource, lookup?: SessionLookup): {
    /** Every automation the server lets this client see, oldest first, in one request. */
    list(options?: {
        signal?: AbortSignal;
    }): Promise<AutomationRow[]>;
    pause(id: string): Promise<Automation>;
    resume(id: string): Promise<Automation>;
    /** Runs once right away; the schedule keeps its next slot. */
    run(id: string): Promise<Automation>;
    remove(id: string): Promise<void>;
    /** Whether the host can edit in place (OpenCode 2.6+). */
    canUpdate: boolean;
    /** Edits in place, keeping the id, owning session, run count and, unless replaced, the saved state. */
    update(id: string, changes: AutomationChanges): Promise<Automation>;
    /** Whether the host can hand a change to an agent through a session command. */
    canAskAgent: boolean;
    /** Asks the agent in `sessionID`, through OpenCode's `/automation` command, for a change it must approve there. */
    askAgent(sessionID: string, text: string): Promise<void>;
};
export type AutomationClient = ReturnType<typeof createAutomationClient>;
export {};
