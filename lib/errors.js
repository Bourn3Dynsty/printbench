/** An error whose message is meant for the person using the app. `confirm` names a check they may override, `second` asks for the code of two-step sign-in. */
export class UserError extends Error {
  constructor(message, { status = 400, confirm, second } = {}) { super(message); this.status = status; this.confirm = confirm; if (second) this.second = true; }
}
