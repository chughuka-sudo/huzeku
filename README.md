# Email Hub

Android-first installable PWA for reading several Gmail inboxes in one place, finding verification codes, searching across accounts and receiving new-mail notifications.

## Current implementation

- Google OAuth 2.0; no Gmail passwords are collected.
- Gmail API read-only access. The application does not send, delete or modify email.
- Multiple connected accounts; the Gmail Android app's five-account UI limit does not apply to this separate client. Actual Gmail API access remains subject to Google's OAuth consent and quota rules.
- Unified inbox, per-account filtering, message view, cross-account search and recent verification-code extraction.
- Optional web push notifications, using server-side polling while the app is running.
- SQLite database under the Amvera persistent mount at /data.
- OAuth tokens encrypted at rest with AES-256-GCM.
- Installable Android PWA; open the deployed URL in Chrome and use the browser's Install app / Add to Home screen action.

## Run locally

1. Install Node.js 22 or later.
2. Copy .env.example to .env and set all required values.
3. Run npm install.
4. Run npm run dev for the Vite UI and npm start for the API in a second terminal.

The Google OAuth redirect URI must exactly match GOOGLE_REDIRECT_URI.

## Google Cloud setup

1. Create or select a Google Cloud project.
2. Enable the Gmail API.
3. Configure the OAuth consent screen and add the Google accounts that will be used as test users while the app is in Testing.
4. Create an OAuth Client ID of type Web application.
5. Add the deployed callback URL to Authorized redirect URIs:
   https://YOUR-AMVERA-DOMAIN/auth/google/callback
6. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI as Amvera secrets.

The app requests gmail.readonly and userinfo.email only. Google may require additional consent-screen configuration or verification before unrestricted use.

## Amvera deployment

1. Create an application in Amvera.
2. Connect this GitHub repository using Amvera's Repository → GitHub integration.
3. Keep the root directory as the project root. The amvera.yml file builds the Vite client and starts the Express server on port 3000.
4. Enable the persistent storage mount at /data (already declared in amvera.yml).
5. Add the secrets listed below in the Amvera Variables / Secrets section.
6. Deploy, obtain the Amvera HTTPS domain, then update GOOGLE_REDIRECT_URI with that domain and save the same URL in the Google Cloud OAuth client.

### Required secrets

- APP_PASSWORD — a long unique password protecting the private Email Hub instance.
- SESSION_SECRET — a random secret used to sign the private app session cookie.
- TOKEN_ENCRYPTION_KEY — base64 encoding of exactly 32 random bytes.
- GOOGLE_CLIENT_ID
- GOOGLE_CLIENT_SECRET
- GOOGLE_REDIRECT_URI

### Optional push secrets

- VAPID_PUBLIC_KEY
- VAPID_PRIVATE_KEY
- VAPID_SUBJECT — for example mailto:owner@example.com

Generate a key pair with:
npx web-push generate-vapid-keys

Do not put real credentials, tokens, OAuth client secrets or passwords in GitHub. Add them only in Amvera's Secrets interface.

## Security notes

- The deployment is intended for one owner and requires APP_PASSWORD.
- OAuth refresh tokens are encrypted before being stored in SQLite.
- Email content is retrieved from Gmail on demand and is not copied into the database.
- Keep the repository free of .env files and secret values.
- Disconnect an account in Email Hub to remove its stored token; also revoke the app's access from the Google Account security page when retiring the integration.
- Push notifications are best-effort. The server checks for new mail every few minutes while it is running; this is not instant delivery.

## Animation sources

Selected components were adapted from the owner's animation repository:
https://github.com/chughuka-sudo/Motion.by.Huzeku

Used effects: Fade In, Toast In, Spinner, Drawer Left and the mobile taskbar's click-replay bounce animation. Keep their source attribution when modifying these styles.

## Status

This repository contains the app source and deployment configuration. A live Amvera URL and working Gmail connection require the owner's Google Cloud OAuth credentials and Amvera project configuration.