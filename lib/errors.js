/** An error whose message is meant for the person using the app. `confirm` names a check they may override. */
export class UserError extends Error {
  constructor(message, { status = 400, confirm } = {}) { super(message); this.status = status; this.confirm = confirm; }
}
