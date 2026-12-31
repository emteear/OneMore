const TOKEN_URL = "https://www.strava.com/oauth/token";
const REVOKE_URL = "https://www.strava.com/oauth/revoke";
const REFRESH_WINDOW_SECONDS = 3600;
const encoder = new TextEncoder();

export const STRAVA_SCOPES = "read,activity:read_all";
export const STRAVA_AUTH_NAME = "athlete";

function configured(env) {
  return Boolean(env.STRAVA_CLIENT_ID && env.STRAVA_CLIENT_SECRET);
}

function publicStatus(tokens) {
  if (!tokens) return { connected: false };
  return {
    connected: true,
    athleteId: tokens.athleteId,
    athleteName: tokens.athleteName,
    scopes: tokens.scopes,
    expiresAt: tokens.expiresAt,
  };
}

function grantedScopes(scope) {
  return String(scope ?? "").split(/[,\s]+/).map((value) => value.trim()).filter(Boolean);
}

function hasActivityRead(scopes) {
  return scopes.includes("activity:read") || scopes.includes("activity:read_all");
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function tokenRecord(payload, previous = {}) {
  const athlete = payload.athlete ?? {};
  const scopes = grantedScopes(payload.scope ?? previous.scopes?.join(" "));
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? previous.refreshToken,
    expiresAt: payload.expires_at,
    athleteId: athlete.id_str ?? (athlete.id != null ? String(athlete.id) : previous.athleteId),
    athleteName: [athlete.firstname, athlete.lastname].filter(Boolean).join(" ") || previous.athleteName || null,
    scopes,
  };
}

async function postForm(url, body, headers = {}) {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(body),
  });
}

export function createMemoryStorage(initial = new Map()) {
  const data = initial;
  return {
    async get(key) { return data.has(key) ? data.get(key) : undefined; },
    async put(key, value) { data.set(key, value); },
    async delete(key) { data.delete(key); },
  };
}

export function createStravaAuth(storage, env) {
  let pending = Promise.resolve();
  const serialize = (work) => {
    const run = pending.then(work, work);
    pending = run.catch(() => {});
    return run;
  };

  async function load() {
    return (await storage.get("tokens")) ?? null;
  }

  async function save(tokens) {
    await storage.put("tokens", tokens);
  }

  async function refresh(tokens) {
    const response = await postForm(TOKEN_URL, {
      client_id: env.STRAVA_CLIENT_ID,
      client_secret: env.STRAVA_CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: tokens.refreshToken,
    });
    const payload = await readJson(response);
    if (!response.ok || !payload?.access_token || !payload?.refresh_token) {
      const error = new Error("Strava token refresh failed");
      error.code = response.status === 401 || payload?.message === "Bad Request" ? "reauthorize" : "refresh_failed";
      throw error;
    }
    const next = tokenRecord(payload, tokens);
    await save(next);
    return next;
  }

  return {
    status() {
      return serialize(async () => publicStatus(await load()));
    },

    putOAuthState(state) {
      return serialize(() => storage.put("oauth", state));
    },

    takeOAuthState(nonce) {
      return serialize(async () => {
        const saved = await storage.get("oauth");
        await storage.delete("oauth");
        return Boolean(saved && saved.nonce === nonce && saved.expiresAt >= Math.floor(Date.now() / 1000));
      });
    },

    saveFromCode(code, scope) {
      return serialize(async () => {
        if (!configured(env)) return { error: "not_configured" };
        const response = await postForm(TOKEN_URL, {
          client_id: env.STRAVA_CLIENT_ID,
          client_secret: env.STRAVA_CLIENT_SECRET,
          code,
          grant_type: "authorization_code",
        });
        const payload = await readJson(response);
        if (!response.ok || !payload?.access_token || !payload?.refresh_token) {
          return { error: "exchange_failed" };
        }
        const tokens = tokenRecord({ ...payload, scope: payload.scope ?? scope });
        if (!hasActivityRead(tokens.scopes)) return { error: "missing_scope", scopes: tokens.scopes };
        await save(tokens);
        return publicStatus(tokens);
      });
    },

    getAccessToken({ forceRefresh = false } = {}) {
      return serialize(async () => {
        if (!configured(env)) return { error: "not_configured" };
        const tokens = await load();
        if (!tokens) return { error: "not_connected" };
        const remaining = tokens.expiresAt - Math.floor(Date.now() / 1000);
        if (!forceRefresh && remaining > REFRESH_WINDOW_SECONDS) {
          return { accessToken: tokens.accessToken, athleteId: tokens.athleteId, scopes: tokens.scopes };
        }
        try {
          const next = await refresh(tokens);
          return { accessToken: next.accessToken, athleteId: next.athleteId, scopes: next.scopes };
        } catch (error) {
          return { error: error.code ?? "refresh_failed" };
        }
      });
    },

    disconnect() {
      return serialize(async () => {
        const tokens = await load();
        await storage.delete("tokens");
        await storage.delete("oauth");
        if (!tokens || !configured(env)) return { connected: false };
        try {
          const basic = btoa(`${env.STRAVA_CLIENT_ID}:${env.STRAVA_CLIENT_SECRET}`);
          await postForm(REVOKE_URL, { token: tokens.refreshToken, token_type_hint: "refresh_token" }, {
            Authorization: `Basic ${basic}`,
          });
        } catch {
          // Local tokens are already cleared.
        }
        return { connected: false };
      });
    },
  };
}

export function timingSafeEqual(left, right) {
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i] ^ b[i];
  return mismatch === 0;
}
