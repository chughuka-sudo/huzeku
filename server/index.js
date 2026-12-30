import express from "express";
import cookieSession from "cookie-session";
import rateLimit from "express-rate-limit";
import Database from "better-sqlite3";
import { google } from "googleapis";
import webpush from "web-push";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = Number(process.env.PORT || 3000);
const isAmvera = process.env.AMVERA === "1";
const publicDir = path.resolve(__dirname, "../dist");
const dbPath = process.env.DB_PATH || (isAmvera ? "/data/emailhub.sqlite" : path.resolve(process.cwd(), "emailhub.sqlite"));

fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma("journal_mode = DELETE");
db.exec(`
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    tokens TEXT NOT NULL,
    last_checked INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    subscription_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS notified_messages (
    account_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, message_id)
  );
`);

const ephemeralSessionKey = crypto.randomBytes(32).toString("hex");
const sessionKey = process.env.SESSION_SECRET || ephemeralSessionKey;
const encryptionKey = (() => {
  if (!process.env.TOKEN_ENCRYPTION_KEY) return null;
  try {
    const value = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY, "base64");
    return value.length === 32 ? value : null;
  } catch {
    return null;
  }
})();

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "100kb" }));
app.use(cookieSession({
  name: "emailhub_session",
  keys: [sessionKey],
  maxAge: 14 * 24 * 60 * 60 * 1000,
  httpOnly: true,
  sameSite: "lax",
  secure: isAmvera
}));

const accountTable = db.prepare("SELECT id, email, last_checked, created_at FROM accounts ORDER BY created_at ASC");
const getAccountRow = db.prepare("SELECT * FROM accounts WHERE id = ?");
const updateTokens = db.prepare("UPDATE accounts SET tokens = ?, updated_at = ? WHERE id = ?");
const insertNotification = db.prepare("INSERT OR IGNORE INTO notified_messages (account_id, message_id, created_at) VALUES (?, ?, ?)");
const updateLastChecked = db.prepare("UPDATE accounts SET last_checked = ?, updated_at = ? WHERE id = ?");

function encryptText(plainText) {
  if (!encryptionKey) throw new Error("TOKEN_ENCRYPTION_KEY is not configured as a base64-encoded 32-byte key.");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64");
}

function decryptText(encoded) {
  if (!encryptionKey) throw new Error("TOKEN_ENCRYPTION_KEY is not configured.");
  const bytes = Buffer.from(encoded, "base64");
  const iv = bytes.subarray(0, 12);
  const tag = bytes.subarray(12, 28);
  const encrypted = bytes.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

function isGoogleConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REDIRECT_URI);
}

function oauthClient() {
  if (!isGoogleConfigured()) throw new Error("Google OAuth is not configured. Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI.");
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

function requireAuth(req, res, next) {
  if (req.session && req.session.authenticated === true) return next();
  return res.status(401).json({ error: "Требуется вход в Email Hub." });
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

function decodePart(data) {
  if (!data) return "";
  return Buffer.from(data, "base64url").toString("utf8");
}

function collectText(payload, result = { plain: "", html: "" }) {
  if (!payload) return result;
  const mime = String(payload.mimeType || "").toLowerCase();
  const data = payload.body && payload.body.data;
  if (data) {
    const decoded = decodePart(data);
    if (mime === "text/plain") result.plain += decoded + "\n";
    else if (mime === "text/html") result.html += decoded + "\n";
  }
  for (const part of payload.parts || []) collectText(part, result);
  return result;
}

function htmlToText(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n/g, "\n")
    .trim();
}

function headerMap(headers = []) {
  const map = {};
  for (const header of headers) {
    map[String(header.name || "").toLowerCase()] = header.value || "";
  }
  return map;
}

function messageView(message, account) {
  const headers = headerMap(message.payload && message.payload.headers);
  return {
    id: message.id,
    threadId: message.threadId,
    accountId: account.id,
    accountEmail: account.email,
    from: headers.from || "Неизвестный отправитель",
    to: headers.to || "",
    subject: headers.subject || "(без темы)",
    date: headers.date || "",
    internalDate: Number(message.internalDate || 0),
    snippet: message.snippet || "",
    unread: (message.labelIds || []).includes("UNREAD")
  };
}

function gmailForAccount(row) {
  if (!encryptionKey) throw new Error("Не настроен TOKEN_ENCRYPTION_KEY.");
  const auth = oauthClient();
  const tokens = JSON.parse(decryptText(row.tokens));
  auth.setCredentials(tokens);
  auth.on("tokens", (newTokens) => {
    try {
      const current = JSON.parse(decryptText(getAccountRow.get(row.id).tokens));
      updateTokens.run(encryptText(JSON.stringify({ ...current, ...newTokens })), Date.now(), row.id);
    } catch (error) {
      console.error("Не удалось обновить зашифрованные OAuth-токены:", error.message);
    }
  });
  return google.gmail({ version: "v1", auth });
}

async function loadMessage(gmail, id, format = "metadata") {
  const options = { userId: "me", id, format };
  if (format === "metadata") options.metadataHeaders = ["From", "To", "Subject", "Date"];
  const response = await gmail.users.messages.get(options);
  return response.data;
}

async function listAccountMessages(row, query, maxResults = 15, format = "metadata") {
  const gmail = gmailForAccount(row);
  const list = await gmail.users.messages.list({
    userId: "me",
    q: query || undefined,
    maxResults
  });
  const refs = list.data.messages || [];
  const full = await Promise.all(refs.map((item) => loadMessage(gmail, item.id, format)));
  const account = { id: row.id, email: row.email };
  return { account, messages: full.map((message) => messageView(message, account)), raw: full };
}

function configStatus() {
  const missing = [];
  if (!process.env.APP_PASSWORD) missing.push("APP_PASSWORD");
  if (!process.env.SESSION_SECRET) missing.push("SESSION_SECRET");
  if (!encryptionKey) missing.push("TOKEN_ENCRYPTION_KEY");
  if (!isGoogleConfigured()) missing.push("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI");
  return {
    appPasswordConfigured: Boolean(process.env.APP_PASSWORD),
    googleConfigured: isGoogleConfigured(),
    encryptionConfigured: Boolean(encryptionKey),
    pushConfigured: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
    missing
  };
}

app.get("/api/config", (_req, res) => {
  res.json(configStatus());
});

app.get("/api/me", (req, res) => {
  res.json({
    authenticated: Boolean(req.session && req.session.authenticated),
    accountCount: accountTable.all().length
  });
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Слишком много попыток. Попробуйте позже." }
});

app.post("/api/login", loginLimiter, (req, res) => {
  if (!process.env.APP_PASSWORD) {
    return res.status(503).json({ error: "Сначала задайте APP_PASSWORD в секретах Amvera." });
  }
  if (!safeEqual(req.body && req.body.password, process.env.APP_PASSWORD)) {
    return res.status(401).json({ error: "Неверный пароль." });
  }
  req.session = { authenticated: true };
  return res.json({ ok: true });
});

app.post("/api/logout", requireAuth, (req, res) => {
  req.session = null;
  res.json({ ok: true });
});

app.get("/api/auth/google/start", requireAuth, (req, res) => {
  try {
    if (!encryptionKey) return res.status(503).send("Add TOKEN_ENCRYPTION_KEY in Amvera secrets first.");
    const oauth = oauthClient();
    const state = crypto.randomBytes(24).toString("hex");
    req.session.oauthState = state;
    const url = oauth.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: true,
      state,
      scope: [
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/userinfo.email"
      ]
    });
    return res.redirect(url);
  } catch (error) {
    return res.status(503).send(error.message);
  }
});

app.get("/auth/google/callback", requireAuth, async (req, res) => {
  try {
    if (!req.query.code || !req.query.state || !req.session.oauthState || req.query.state !== req.session.oauthState) {
      return res.redirect("/?error=oauth_state");
    }
    delete req.session.oauthState;
    const oauth = oauthClient();
    const tokenResponse = await oauth.getToken(String(req.query.code));
    const tokens = tokenResponse.tokens || {};
    oauth.setCredentials(tokens);
    const gmail = google.gmail({ version: "v1", auth: oauth });
    const profile = await gmail.users.getProfile({ userId: "me" });
    const email = String(profile.data.emailAddress || "").trim().toLowerCase();
    if (!email) throw new Error("Google не вернул адрес Gmail.");
    const existing = db.prepare("SELECT id, tokens FROM accounts WHERE email = ?").get(email);
    let mergedTokens = tokens;
    if (existing && !tokens.refresh_token) {
      mergedTokens = { ...JSON.parse(decryptText(existing.tokens)), ...tokens };
    }
    if (!mergedTokens.refresh_token && !existing) {
      throw new Error("Google не выдал refresh token. Удалите доступ Email Hub в настройках Google Account и подключите адрес повторно.");
    }
    const id = existing ? existing.id : crypto.randomUUID();
    const now = Date.now();
    db.prepare(`
      INSERT INTO accounts (id, email, tokens, last_checked, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET tokens = excluded.tokens, last_checked = excluded.last_checked, updated_at = excluded.updated_at
    `).run(id, email, encryptText(JSON.stringify(mergedTokens)), now, now, now);
    return res.redirect("/?connected=1");
  } catch (error) {
    console.error("Google OAuth callback error:", error.message);
    return res.redirect("/?error=oauth_failed");
  }
});

app.get("/api/accounts", requireAuth, (_req, res) => {
  res.json({ accounts: accountTable.all() });
});

app.delete("/api/accounts/:id", requireAuth, async (req, res) => {
  const row = getAccountRow.get(req.params.id);
  if (!row) return res.status(404).json({ error: "Аккаунт не найден." });
  try {
    const tokens = JSON.parse(decryptText(row.tokens));
    const oauth = oauthClient();
    await oauth.revokeToken(tokens.refresh_token || tokens.access_token);
  } catch (error) {
    console.warn("Google token revocation did not complete:", error.message);
  }
  db.prepare("DELETE FROM accounts WHERE id = ?").run(req.params.id);
  db.prepare("DELETE FROM notified_messages WHERE account_id = ?").run(req.params.id);
  return res.json({ ok: true });
});

app.get("/api/inbox", requireAuth, async (_req, res) => {
  const accounts = accountTable.all();
  const results = await Promise.allSettled(accounts.map((row) => listAccountMessages(row, "in:inbox", 12, "metadata")));
  const messages = [];
  for (const result of results) {
    if (result.status === "fulfilled") messages.push(...result.value.messages);
    else console.warn("Inbox account read failed:", result.reason && result.reason.message);
  }
  messages.sort((a, b) => b.internalDate - a.internalDate);
  res.json({ messages: messages.slice(0, 80), accountCount: accounts.length });
});

app.get("/api/search", requireAuth, async (req, res) => {
  const query = String(req.query.q || "").trim().slice(0, 200);
  if (!query) return res.json({ messages: [] });
  const accounts = accountTable.all();
  const results = await Promise.allSettled(accounts.map((row) => listAccountMessages(row, query, 10, "metadata")));
  const messages = [];
  for (const result of results) {
    if (result.status === "fulfilled") messages.push(...result.value.messages);
    else console.warn("Search account read failed:", result.reason && result.reason.message);
  }
  messages.sort((a, b) => b.internalDate - a.internalDate);
  res.json({ messages: messages.slice(0, 80) });
});

app.get("/api/messages/:accountId/:messageId", requireAuth, async (req, res) => {
  try {
    const row = getAccountRow.get(req.params.accountId);
    if (!row) return res.status(404).json({ error: "Почтовый аккаунт не найден." });
    const gmail = gmailForAccount(row);
    const message = await loadMessage(gmail, req.params.messageId, "full");
    const textParts = collectText(message.payload);
    const bodyText = textParts.plain.trim() || htmlToText(textParts.html);
    const view = messageView(message, { id: row.id, email: row.email });
    return res.json({ message: { ...view, bodyText } });
  } catch (error) {
    console.error("Message read error:", error.message);
    return res.status(502).json({ error: "Не удалось открыть письмо. Проверьте подключение Gmail." });
  }
});

app.get("/api/codes", requireAuth, async (_req, res) => {
  const accounts = accountTable.all();
  const results = await Promise.allSettled(accounts.map((row) => listAccountMessages(row, "newer_than:7d", 12, "full")));
  const codes = [];
  const contextPattern = /(verification|verify|security|one.?time|passcode|otp|login|sign.?in|confirm|confirmation|code|код|подтвержден|вход|безопасност)/i;
  const codePattern = /(?:^|\D)(\d{4,8})(?!\d)/g;
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (let i = 0; i < result.value.raw.length; i += 1) {
      const message = result.value.raw[i];
      const summary = result.value.messages[i];
      const textParts = collectText(message.payload);
      const body = (textParts.plain || htmlToText(textParts.html)).slice(0, 12000);
      const codeText = [summary.subject, summary.snippet, body].join("\\n");
      const context = [summary.subject, summary.from, summary.snippet, body].join(" ");
      if (!contextPattern.test(context)) continue;
      const found = [];
      let match;
      while ((match = codePattern.exec(codeText)) !== null) {
        if (!found.includes(match[1])) found.push(match[1]);
        if (found.length >= 3) break;
      }
      codePattern.lastIndex = 0;
      if (found.length) {
        codes.push({
          id: summary.id,
          accountId: summary.accountId,
          accountEmail: summary.accountEmail,
          sender: summary.from,
          subject: summary.subject,
          date: summary.date,
          receivedAt: summary.internalDate,
          snippet: summary.snippet,
          code: found[0],
          messageId: summary.id
        });
      }
    }
  }
  codes.sort((a, b) => b.receivedAt - a.receivedAt);
  res.json({ codes: codes.slice(0, 60) });
});

app.get("/api/push/key", requireAuth, (_req, res) => {
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    return res.status(503).json({ error: "Push-уведомления пока не настроены." });
  }
  res.json({ publicKey: process.env.VAPID_PUBLIC_KEY });
});

app.post("/api/push/subscribe", requireAuth, (req, res) => {
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    return res.status(503).json({ error: "Добавьте VAPID-ключи в секреты Amvera." });
  }
  const subscription = req.body;
  if (!subscription || !subscription.endpoint || !subscription.keys) {
    return res.status(400).json({ error: "Некорректная push-подписка." });
  }
  db.prepare("INSERT OR REPLACE INTO push_subscriptions (endpoint, subscription_json, created_at) VALUES (?, ?, ?)").run(
    subscription.endpoint,
    JSON.stringify(subscription),
    Date.now()
  );
  res.json({ ok: true });
});

app.post("/api/push/unsubscribe", requireAuth, (req, res) => {
  const endpoint = String(req.body && req.body.endpoint || "");
  if (endpoint) db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint);
  res.json({ ok: true });
});

async function pollNewMail() {
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return;
  const subscriptions = db.prepare("SELECT endpoint, subscription_json FROM push_subscriptions").all();
  if (!subscriptions.length) return;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:owner@example.com",
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
  const accounts = db.prepare("SELECT * FROM accounts").all();
  for (const row of accounts) {
    try {
      const after = Math.floor(row.last_checked / 1000);
      const gmail = gmailForAccount(row);
      const response = await gmail.users.messages.list({
        userId: "me",
        q: "after:" + after,
        maxResults: 20
      });
      const refs = response.data.messages || [];
      for (const ref of refs) {
        const inserted = insertNotification.run(row.id, ref.id, Date.now());
        if (!inserted.changes) continue;
        const message = await loadMessage(gmail, ref.id, "metadata");
        const summary = messageView(message, { id: row.id, email: row.email });
        const payload = JSON.stringify({
          title: summary.from || "Новое письмо",
          body: summary.subject || "Получено новое письмо",
          tag: "email-" + ref.id,
          url: "/"
        });
        for (const item of subscriptions) {
          try {
            await webpush.sendNotification(JSON.parse(item.subscription_json), payload);
          } catch (error) {
            if (error.statusCode === 404 || error.statusCode === 410) {
              db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(item.endpoint);
            } else {
              console.warn("Push delivery failed:", error.message);
            }
          }
        }
      }
      updateLastChecked.run(Date.now(), Date.now(), row.id);
    } catch (error) {
      console.warn("Mail notification poll failed for account:", row.email, error.message);
    }
  }
}

setInterval(() => {
  pollNewMail().catch((error) => console.warn("Notification poll failed:", error.message));
}, 3 * 60 * 1000).unref();

if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir, { maxAge: "1h", index: false }));
}
app.get("/healthz", (_req, res) => res.json({ ok: true, app: "Email Hub" }));
app.use((req, res) => {
  if (req.method === "GET" && !req.path.startsWith("/api/") && !req.path.startsWith("/auth/") && fs.existsSync(path.join(publicDir, "index.html"))) {
    return res.sendFile(path.join(publicDir, "index.html"));
  }
  return res.status(404).json({ error: "Не найдено." });
});

app.listen(port, "0.0.0.0", () => {
  console.log("Email Hub listening on 0.0.0.0:" + port);
  if (isAmvera && !process.env.SESSION_SECRET) console.warn("Set SESSION_SECRET in Amvera secrets.");
  if (isAmvera && !encryptionKey) console.warn("Set TOKEN_ENCRYPTION_KEY before connecting Gmail accounts.");
});
