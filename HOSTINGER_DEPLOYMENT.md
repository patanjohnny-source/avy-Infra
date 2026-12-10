# AVY INFRA — Hostinger Node.js Deployment

## Before deployment

1. Back up the current Hostinger application files and database.
2. Upload the complete contents of this repository to the Node.js application's application root. `package.json`, `server.js`, `server.ts`, `vite.config.ts`, `src/`, `server/` and `database/` must be in that root.
3. Use Node.js 24.x in Hostinger if available (Node.js 22.12+ is the minimum declared by this project).
4. Use npm as the package manager and `server.js` as the startup file.

## Install and build

Run in the Hostinger application terminal, if available:

```bash
npm install
npm run build
```

The build must create `dist/index.html`. Do not run `vite build` from inside the Express server startup. Hostinger's startup command should be `node server.js` (or use `npm start` if the panel asks for a start command).

If Hostinger provides a build command field, set it to `npm run build`. If not, run the build manually in the application terminal after installing dependencies and before restarting the app.

## Environment variables

Configure these in Hostinger hPanel → Node.js application → Environment variables. Use the actual values from your Hostinger database page; do not copy placeholders literally.

```dotenv
NODE_ENV=production
APP_URL=https://YOUR-DOMAIN
PORT=3000
MYSQL_HOST=YOUR_HOSTINGER_MYSQL_HOST
MYSQL_PORT=3306
MYSQL_DATABASE=YOUR_DATABASE_NAME
MYSQL_USER=YOUR_DATABASE_USER
MYSQL_PASSWORD=YOUR_DATABASE_PASSWORD
MYSQL_SSL=false
SESSION_SECRET=GENERATE_A_LONG_RANDOM_SECRET
DEVSEC_SESSION_SECRET=GENERATE_ANOTHER_LONG_RANDOM_SECRET
DEVSEC_BACKUP_KEY=GENERATE_ANOTHER_LONG_RANDOM_SECRET
GEMINI_API_KEY=YOUR_GEMINI_API_KEY
GEMINI_MODEL=gemini-2.5-flash
GOOGLE_MAPS_API_KEY=YOUR_GOOGLE_MAPS_API_KEY
```

`PORT` is normally assigned by Hostinger; do not force a different port if the panel injects one. `MYSQL_HOST` must be the exact host shown by Hostinger, not automatically `localhost`. Set `MYSQL_SSL=true` only if Hostinger requires SSL. `DATABASE_URL` is optional; if supplied, it must be a MySQL URL such as `mysql://user:password@host:3306/database`, not a filesystem path.

`VITE_GOOGLE_MAPS_API_KEY` is a build-time browser variable and should only be used if the frontend build requires it. Restrict the Google Maps key by HTTP referrer and enabled APIs. The `/api/maps/config` endpoint also reads `GOOGLE_MAPS_API_KEY` and returns it to the browser, so it is a public browser key, not a secret.

## MySQL schema

The existing `server/mysqlDb.ts` creates the tables listed in `HOSTINGER_MYSQL_SCHEMA_STATEMENTS` when the database connection is first established. The repository also includes `database/hostinger_mysql_schema.sql` for manual import if needed. Back up the database first. Do not drop tables or import destructive SQL over production data.

## Start and verify

1. Restart the Node.js application in Hostinger.
2. Open `https://YOUR-DOMAIN/api/health`. Expected response includes `ok: true`.
3. Open `https://YOUR-DOMAIN/api/db/status`. Confirm `mysqlConfigured: true` and `connected: true`.
4. Open the website root and test login and core workflows.
5. Test OCR and billing AI only after adding a valid `GEMINI_API_KEY`.
6. Review Hostinger runtime logs if any endpoint fails.

## Troubleshooting

- **503 / application failed:** inspect runtime logs first. Confirm `server.js` is the startup file, Node is 22.12+ (prefer 24.x), `npm install` completed and `dist/index.html` exists.
- **`tsx/esm/api` module not found:** ensure production dependencies were installed with `npm install` and `tsx` is present under `dependencies`.
- **`dist/index.html` missing:** run `npm run build` from the application root.
- **MySQL not connected:** compare the host, database name, username, password and SSL setting with Hostinger's MySQL page. Never share passwords in screenshots.
- **Gemini endpoint unavailable:** verify `GEMINI_API_KEY`, account/model access and Hostinger outbound network access.
- **Maps not loading:** check the browser-restricted key, Maps JavaScript API enablement, billing and allowed referrers.

## Important data and security notes

- Never commit `.env`, database passwords, API keys, session secrets, tokens, employee personal data or production backups.
- Rotate any credentials that were previously exposed in screenshots or chat.
- Back up both application files and MySQL before each deployment.
- The AI endpoints return draft/extracted data only; a human must review and approve records or invoices.
