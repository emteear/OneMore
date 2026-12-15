# OneMore

OneMore is a mobile-first activity tracker built with vanilla HTML, CSS, and JavaScript. There’s no account, backend, or build step.

- **Today:** Create activity tiles with their own name, group, and icon. Browse the emoji catalog or search by name or keyword, even offline. Icons can be reused. Each tap logs the configured amount (1–100) and the current time.
- **Activity groups:** Open the header gear → **Activity groups** to name each colour. Activities with the same colour are already in the same group. To move an activity, pick a different group in the tile’s settings; its past entries appear in the new group’s chart.
- **Targets:** Choose a **Goal** to reach or a **Limit** to stay strictly below, per day, week, or month. A limit of 8 is already reached at 8; entries can still be logged after that. Existing activities remain goals unless you change them.
- **Progress:** Chart a whole group, an individual activity, or all activities stacked by group. Choose the last 7, 30, or 90 days, or the last 12 months. You can also log any displayed activity from this page.
- **Activity history:** Open the list icon on a tile to see individual entries, add a missed entry with a date and time, or delete an incorrect entry. Use the tile’s gear to change its settings. Changes to the count per tap don’t rewrite old entries.
- **Backups:** Use the header gear to download one JSON file with all group names, activities, and entries. On another device, open the same settings, choose **Restore from backup**, and confirm. Restore replaces the destination’s data; export that device’s data first if you need to keep a copy.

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
5. Install the plugin, select it with `@` in a new chat, and ask it to call `get_activity` and report `connectionProbe`. It should return `mcp-orchid-51283`. No backups can be uploaded yet.

### Enable real backups

1. In `worker/`, run `npx wrangler kv namespace create BACKUPS`. Copy the printed `kv_namespaces` binding (name `BACKUPS` and namespace ID) into `wrangler.jsonc`, then run `npm run deploy`.
2. Generate **a different** random key using the command above. Run `npx wrangler secret put BACKUP_WRITE_KEY` and paste this second key at the prompt.
3. Publish the updated OneMore files to the same site you already use. Close and reopen OneMore after the service worker updates. Go to the gear → **Automatic backup** and enter your Worker’s base URL and the **upload** key. Select **Enable backup**. The app does not need the MCP read key, and neither key is included in backup files.
4. Once OneMore says the backup is up to date, ask ChatGPT to use `get_activity` for a month such as `2026-12`. Results use the backup’s time zone, with up to 100 entries per page. KV updates can take about a minute to appear at a different location.

Turning off automatic backup stops future uploads; it doesn’t delete the cloud copy. The Worker stores the latest copy only. Its tests run with `npm test` from `worker/` after `npm ci`.

## Run locally

```sh
python -m http.server 8000 --bind 127.0.0.1
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). Use a local web server, not `file://`, so the app can install its service worker. After the first successful online load, the app works offline. On Android use the browser’s install menu; on iPhone, use Safari’s **Share → Add to Home Screen**.

## Host on GitHub Pages

Push this directory to a GitHub repository. In **Settings → Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, then save. Use the HTTPS URL shown by Pages. Relative paths let the app work at both a dedicated domain root and a `/repository/` URL. The PNG icons are already included; there’s nothing to build or install on the host.

When deploying changes to the app shell, bump the version in `sw.js` so existing installations re-cache it. Once the new worker finishes installing, close the old tabs or app windows and reopen OneMore to pick it up.

## Develop

With Node.js 22 or later, use `npm test` for the model and offline-cache tests or `npm run icons` to regenerate the PNG icons. Neither command needs third-party packages.

The emoji catalog is bundled as a static file. To regenerate it, run `node scripts/generate-emoji.mjs <path-to-emojibase-data-package>` with `emojibase-data` 18.0.0 installed separately. See [Third-party notices](THIRD-PARTY-NOTICES.txt).
