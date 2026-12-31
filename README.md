# OneMore

OneMore is a mobile-first activity tracker built with vanilla HTML, CSS, and JavaScript. There’s no account, backend, or build step.

- **Today:** Create activity tiles with their own name, group, and icon. Browse the emoji catalog or search by name or keyword, even offline. Icons can be reused. Each tap logs the configured amount (1–100) and the current time. Use **+ Log** to add a free-text note for the day, such as why you skipped logging. Each tile also has a note button for context about that activity, including a missed day.
- **Activity groups:** Open the header gear → **Activity groups** to name each colour. Activities with the same colour are already in the same group. To move an activity, pick a different group in the tile’s settings; its past entries appear in the new group’s chart.
- **Targets:** Choose a **Goal** to reach or a **Limit** to stay strictly below, per day, week, or month. A limit of 8 is already reached at 8; entries can still be logged after that. Existing activities remain goals unless you change them. Each tile also shows the current streak of missed days and the longest missed streak in the last 30 days. A missed day is a day with nothing logged. For a goal, 7 or more current missed days shows a frown. For a limit, 7 or more current days with nothing logged shows a gold star. Today still counts as missed for a goal only after the day ends, unless something is already logged. Each tile also shows a flame and the number of consecutive weeks with at least one day logged.
- **Progress:** Chart a whole group, an individual activity, or all activities stacked by group. Choose the last 7, 30, or 90 days, or the last 12 months. You can also log any displayed activity from this page. A note icon marks days, weeks, or months that have notes, and **View chart data** lists the note text.
- **Activity history:** Open the list icon on a tile to see individual entries, add a missed entry with a date and time, or delete an incorrect entry. Notes for that activity appear on the matching day, including days with no entries. Use the tile’s gear to change its settings. Changes to the count per tap don’t rewrite old entries.
- **Backups:** Use the header gear to download one JSON file with all group names, activities, entries, and notes. On another device, open the same settings, choose **Restore from backup**, and confirm. Restore replaces the destination’s data; export that device’s data first if you need to keep a copy.

Dates and goals use the device’s local time zone, weeks begin on Monday, and goals reset at the start of the next calendar period. Data is stored in this browser profile on this site; Chrome sign-in does **not** sync it between devices. Clearing site data removes entries, so keep a backup.

## Automatic backup (optional)

OneMore saves locally first and uploads a copy to your Cloudflare Worker while the app is open. If you close it before the upload completes, reopen it when online. This is not device sync: use a separate Worker and KV namespace for each browser you back up. You can download the full cloud copy from **Automatic backup** and restore it from **App settings**.

### Test ChatGPT with no tracker data

1. In `worker/wrangler.jsonc`, set `name` to the name of the Cloudflare Worker you intend to deploy. The default `onemore-probe` replaces an existing Worker with that name in your account.
2. From the repository root, run:

   ```sh
   cd worker
   npm ci
   npx wrangler login
   npm run deploy
   ```

3. Generate a random read key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Run `npx wrangler secret put MCP_READ_KEY` and paste it at the prompt.
4. In ChatGPT, open **Plugins → + → Add custom MCP server**. Use **None** for authentication and enter `https://YOUR-WORKER.workers.dev/YOUR-READ-KEY/mcp`, using the full hostname printed by Wrangler and the key from step 3. Treat this URL as a password: anyone with the full URL can read activity through MCP. Don't put it in a chat message or publish the plugin.
5. Install the plugin, select it with `@` in a new chat, and ask it to call `get_activity` and report `connectionProbe`. It should return `mcp-orchid-51283`. No backups can be uploaded yet. After a backup exists, `get_activity_stats` returns the current gap, longest 30-day gap, week flame, and period progress for each activity.

### Enable real backups

1. In `worker/`, run `npx wrangler kv namespace create BACKUPS`. Copy the printed `kv_namespaces` binding (name `BACKUPS` and namespace ID) into `wrangler.jsonc`, then run `npm run deploy`.
2. Generate **a different** random key using the command above. Run `npx wrangler secret put BACKUP_WRITE_KEY` and paste this second key at the prompt.
3. Publish the updated OneMore files to the same site you already use. Close and reopen OneMore after the service worker updates. Go to the gear → **Automatic backup** and enter your Worker’s base URL and the **upload** key. Select **Enable backup**. The app does not need the MCP read key, and neither key is included in backup files.
4. Once OneMore says the backup is up to date, ask ChatGPT to use `get_activity` for a month such as `2026-12`. Results use the backup’s time zone, with up to 100 entries per page, and include that month’s day notes and activity notes. Ask for `get_activity_stats` to get the same gap, streak, and period figures the tiles show, computed at request time. KV updates can take about a minute to appear at a different location.

Turning off automatic backup stops future uploads; it doesn’t delete the cloud copy. The Worker stores the latest copy only. Its tests run with `npm test` from `worker/` after `npm ci`.

## Personal MCP server

The same Cloudflare Worker is a personal MCP server. It keeps the OneMore tools, uses stateless Streamable HTTP at `/{MCP_READ_KEY}/mcp`, and can add other integrations beside OneMore. ChatGPT, Claude, and Cursor all connect with that URL and **None** / no extra MCP authentication, because the read key is already in the path. Treat the full URL as a password.

- **ChatGPT:** Plugins → **+** → **Add custom MCP server**.
- **Claude:** Customize → Connectors → **+** → **Add custom connector**.
- **Cursor:** add the URL under `mcpServers` in `.cursor/mcp.json` or `~/.cursor/mcp.json`.

OneMore tools stay `get_activity` and `get_activity_stats`. Strava tools are listed below.

### Strava

Strava access is optional. OneMore MCP keeps working if you skip this section.

1. Open [Strava API settings](https://www.strava.com/settings/api) and create an application. A Strava subscription is required to register an app. New apps start in single-player mode, which is enough for your own account.
2. Set **Authorization Callback Domain** to the Worker hostname only, for example `shy-butterfly-1b9b.your-subdomain.workers.dev`. Do not include `https://` or a path.
3. Copy the Client ID and Client Secret. Store both as Worker secrets; do not put them in `wrangler.jsonc`, the OneMore app, or chat:

   ```sh
   cd worker
   npx wrangler secret put STRAVA_CLIENT_ID
   npx wrangler secret put STRAVA_CLIENT_SECRET
   ```

4. Deploy with `npm run deploy`. The first deploy creates a SQLite Durable Object that stores Strava tokens and serializes refresh. That stays on the Workers free plan for personal use.
5. Open `https://YOUR-WORKER.workers.dev/YOUR-READ-KEY/strava` in a private browser window. Choose **Connect Strava**, approve access, and confirm the page shows your name. Use **Reauthorise** to grant access again, or **Disconnect** to revoke the stored tokens.

The app requests the minimum read-only scopes `read` and `activity:read_all`. `activity:read_all` is needed for Only Me activities, privacy-zone data, and streams. Leave those boxes checked on the Strava consent screen. The callback URL registered with Strava is `https://YOUR-WORKER.workers.dev/strava/callback`.

Access tokens expire after six hours. The Worker refreshes them automatically when they have one hour or less remaining, stores the rotated refresh token, and runs only one refresh at a time. Tokens and the client secret are never returned by MCP tools or written to logs. Observability stays off in `wrangler.jsonc`.

Ask the assistant to use:

| Tool | Purpose |
| --- | --- |
| `strava_get_athlete` | Connected athlete profile |
| `strava_get_activities` | Paginated activities. Optional `after` / `before` ISO dates, `sportType` such as `Run` or `Ride`, `page`, and `perPage` (max 200) |
| `strava_get_activity` | One activity by ID, including laps when present |
| `strava_get_stats` | Recent (4 weeks), year-to-date, and all-time ride, run, and swim totals |
| `strava_get_activity_streams` | Time series for one activity. Defaults to time, distance, elevation, pace, heart rate, and cadence |

Distances are metres, elevation is metres, times are seconds, speed is metres per second, heart rate is bpm, and cadence is rpm. Stream pace is seconds per kilometre. Activity IDs are strings. `strava_get_stats` follows Strava’s rule and includes only activities visible to Everyone. If Strava returns HTTP 429, the tool reports the rate limit and a retry delay. Default read limits are 100 requests per 15 minutes and 1,000 per day.

The Worker currently calls `https://www.strava.com/api/v3` and sends the access token in the `Authorization` header. Strava’s new API host is scheduled to become available on 4 January 2027; keep using the documented v3 paths until you switch the base URL.

For local Worker development, put the same secret names in `worker/.dev.vars`. That file is gitignored.

## Run locally

```sh
npm run dev
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). The dev server turns off caching, skips the service worker on localhost, swaps CSS as you save, and refreshes the page when HTML or JavaScript changes. Use `localhost` or `127.0.0.1`, not `file://`.

To try the offline install on localhost, open [http://127.0.0.1:8000/?sw=1](http://127.0.0.1:8000/?sw=1). After the first successful online load from a hosted site, the app works offline. On Android use the browser’s install menu; on iPhone, use Safari’s **Share → Add to Home Screen**.

## Host on GitHub Pages

Push this directory to a GitHub repository. In **Settings → Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, then save. Use the HTTPS URL shown by Pages. Relative paths let the app work at both a dedicated domain root and a `/repository/` URL. The PNG icons are already included; there’s nothing to build or install on the host.

When deploying changes to the app shell, bump the version in `sw.js` so existing installations re-cache it. The app reloads onto the new version after the service worker updates.

## Develop

With Node.js 22 or later, use `npm run dev` for local live reload, `npm test` for the model and offline-cache tests, or `npm run icons` to regenerate the PNG icons. None of these commands need third-party packages.

The emoji catalog is bundled as a static file. To regenerate it, run `node scripts/generate-emoji.mjs <path-to-emojibase-data-package>` with `emojibase-data` 18.0.0 installed separately. See [Third-party notices](THIRD-PARTY-NOTICES.txt).
