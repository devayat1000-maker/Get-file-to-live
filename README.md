# CODEX AYAT File Site

Black + yellow file-sharing website, admin panel (`/admin`), Telegram bot diye file delivery.

## Render e shudhu ekta env var
`ADMIN_PASSWORD` (admin panel er password). Ar kichu lagbe na.

## Setup (admin panel theke)
1. `https://your-app.onrender.com/admin` e login koro.
2. **Bot** tab e @BotFather er Bot Token paste kore Connect koro.
3. Ekta private channel banao, bot ke **Admin** banao (sob permission on).
4. Channel e file upload/forward koro: file automatic website e chole ashbe. Admin panel theke title/password/order change kora jay.

## Data kothay thake
Data local file e thake, ar storage channel e pinned `codex-backup.json` message e auto backup hoy (token chara). Render free te restart/redeploy hole local data muse jay; tokhon Bot tab e token abar dao ar channel e ekta post koro, backup theke restore hoye jabe.

## Logo
`public/logo.jpg` repo te upload koro. Na dile default SVG logo dekhabe; admin panel theke o logo change kora jay.
