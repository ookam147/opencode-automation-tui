import { type Language } from "./i18n";
import { type Automation, type AutomationChanges } from "./model";
type Choice = {
    title: string;
    value: string;
    description?: string;
    footer?: string;
};
/** The host dialogs and calls the edit flow needs; the TUI passes its own, tests pass fakes. */
export type EditHost = {
    language(): Language;
    select<Value extends string>(options: {
        title: string;
        current?: Value;
        options: (Choice & {
            value: Value;
        })[];
    }): Promise<Value | undefined>;
    prompt(options: {
        title: string;
        description?: string;
        value?: string;
    }): Promise<string | undefined>;
    confirm(options: {
        title: string;
        message: string;
    }): Promise<boolean | undefined>;
    toast(options: {
        variant: "info" | "success" | "warning" | "error";
        title?: string;
        message: string;
    }): void;
    update(id: string, changes: AutomationChanges): Promise<Automation>;
    /** Missing when the host cannot run a session command. */
    askAgent?(sessionID: string, text: string): Promise<void>;
    /** After each saved change, so the window shows it. */
    changed(): void | Promise<void>;
    openSession(sessionID: string): void;
};
/**
 * Edits an automation in place through OpenCode's update, one field at a time, until dismissed. What OpenCode must
 * approve again is offered to the agent in the creating session instead of being deleted and recreated.
 */
export declare function editAutomation(host: EditHost, initial: Automation): Promise<void>;
export {};
