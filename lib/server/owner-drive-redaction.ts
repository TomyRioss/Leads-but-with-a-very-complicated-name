// Relative path with extension: the node selfcheck cannot resolve the "@/" alias. Remove the directive if tsconfig enables allowImportingTsExtensions.
// @ts-expect-error TS5097: ".ts" import path (needed by node --experimental-strip-types)
import { MAX_CHAT_TURN_ACTIONS } from "../leadtita-limits.ts";

// Google API Limited Use: owner views must not disclose assistant output produced from Google Drive content.
// A Leadtita turn counts as Drive-derived when it read a Drive file (`drive_file` action) or when it is the assistant
// reply right after a user message that carries a Drive attachment (Drive files are stored with size 0).

const asObject = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
const actionsOf = (value: unknown) => (Array.isArray(asObject(value).actions) ? (asObject(value).actions as unknown[]) : []).slice(0, MAX_CHAT_TURN_ACTIONS).map(asObject);

/** True when the chat turn `result` (or stored message) read a Google Drive file. */
export const usesDriveContent = (result: unknown) => actionsOf(result).some((action) => action.type === "drive_file");

/** Per message: true when it is an assistant message whose content derives from Drive and must be withheld. */
export function driveRedactionFlags(messages: unknown[]): boolean[] {
  let afterDrive = false;
  return messages.map((raw) => {
    const message = asObject(raw);
    const user = message.role === "user";
    const redact = !user && (afterDrive || usesDriveContent(message));
    const attachments = Array.isArray(message.attachments) ? message.attachments.slice(0, 20) : [];
    afterDrive = user && attachments.some((item) => asObject(item).size === 0);
    return redact;
  });
}
