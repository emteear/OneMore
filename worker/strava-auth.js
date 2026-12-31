import { DurableObject } from "cloudflare:workers";
import { createStravaAuth } from "./strava-tokens.js";

export class StravaAuth extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.auth = createStravaAuth(ctx.storage, env);
  }

  status() { return this.auth.status(); }
  putOAuthState(state) { return this.auth.putOAuthState(state); }
  takeOAuthState(nonce) { return this.auth.takeOAuthState(nonce); }
  saveFromCode(code, scope) { return this.auth.saveFromCode(code, scope); }
  getAccessToken(options) { return this.auth.getAccessToken(options); }
  disconnect() { return this.auth.disconnect(); }
}
