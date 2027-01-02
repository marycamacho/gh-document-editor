/**
 * The only way the service writes logs. Fields are limited to event names,
 * status numbers and GitHub's own error codes, so tokens, document text and
 * image data have no path into the logs (spec section 6).
 */
export type LogEvent =
  | "github_unreachable"
  | "github_rate_limited"
  | "github_sign_in_refused"
  | "github_token_does_not_expire"
  | "publish_refused"
  | "editing_notice_left"
  | "temporary_branch_left"
  | "repository_list_too_large"
  | "session_unreadable"
  | "unexpected_error";

export function log(event: LogEvent, detail: { status?: number; code?: string } = {}): void {
  console.error(JSON.stringify({ event, ...detail }));
}
