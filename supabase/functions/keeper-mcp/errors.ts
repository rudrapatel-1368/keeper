// A problem to explain to the person: what went wrong and what to do next. Never put other people's text in one.
export class ToolError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
// The sign-in is missing, expired or withdrawn.
export class AuthError extends Error {}
