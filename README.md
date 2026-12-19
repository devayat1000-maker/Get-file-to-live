# CODEX AYAT File Site

Black + yellow file-sharing website, admin panel (`/admin`), file delivery via Telegram bot. Render free tier e deploy hoy.

## 1) Telegram bot
1. @BotFather → `/newbot` → **BOT_TOKEN** copy koro.
2. Ekta private channel (ba group) banao, bot ke **admin** banao (file store korar jonno). Eta **TG_STORAGE_CHAT_ID** (`-100...`).
3. Nijer personal chat id = bot ke private e `/id` pathao → **ADMIN_CHAT_ID**. Bot ke file pathale `file_id` diye dibe, admin panel e paste korle hobe.

## 2) Database (must, Render free te disk thake na)
MongoDB Atlas free cluster → connection string = **MONGODB_URI**.

## 3) Deploy (Render)
Environment variables: `ADMIN_PASSWORD`, `BOT_TOKEN`, `TG_STORAGE_CHAT_ID`, `ADMIN_CHAT_ID`, `MONGODB_URI`.
Deploy hole `https://your-app.onrender.com/admin` e login koro. Webhook automatic set hoy.

## 4) Sleep problem
UptimeRobot diye `/healthz` 5 min por por ping koro.

## Logo
`public/logo.jpg` repo te upload koro (CODEXAYAT pic). Na dile default SVG logo dekhabe; admin panel theke o logo change kora jay.
