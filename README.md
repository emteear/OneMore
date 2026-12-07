# OneMore

OneMore is a mobile-first activity tracker built with vanilla HTML, CSS, and JavaScript. There’s no account, backend, or build step.

- **Today:** Create activity tiles with their own name, group, and icon. Browse the emoji catalog or search by name or keyword, even offline. Icons can be reused. Each tap logs the configured amount (1–100) and the current time.
- **Activity groups:** Open the header gear → **Activity groups** to name each colour. Activities with the same colour are already in the same group. To move an activity, pick a different group in the tile’s settings; its past entries appear in the new group’s chart.
- **Targets:** Choose a **Goal** to reach or a **Limit** to stay strictly below, per day, week, or month. A limit of 8 is already reached at 8; entries can still be logged after that. Existing activities remain goals unless you change them.
- **Progress:** Chart a whole group, an individual activity, or all activities stacked by group. Choose the last 7, 30, or 90 days, or the last 12 months. You can also log any displayed activity from this page.
- **Activity history:** Open the list icon on a tile to see individual entries, add a missed entry with a date and time, or delete an incorrect entry. Use the tile’s gear to change its settings. Changes to the count per tap don’t rewrite old entries.
- **Backups:** Use the header gear to download one JSON file with all group names, activities, and entries. On another device, open the same settings, choose **Restore from backup**, and confirm. Restore replaces the destination’s data; export that device’s data first if you need to keep a copy.

Dates and goals use the device’s local time zone, weeks begin on Monday, and goals reset at the start of the next calendar period. Data is stored in this browser profile on this site; Chrome sign-in does **not** sync it between devices. Clearing site data removes entries, so keep a backup.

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
