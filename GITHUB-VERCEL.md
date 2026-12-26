# Put IHA TMS on GitHub + Vercel (web only)

Vercel hosts the **website (frontend)**. The **API** needs a normal server (Render) and the **database** is PostgreSQL (Neon).

    Phone/Computer  ->  Vercel (frontend)  ->  Render (API)  ->  Neon (PostgreSQL)

## 1. GitHub
Create an empty **Private** repo on github.com (no README), then in this folder:

    git remote add origin https://github.com/YOUR-NAME/iha-tms.git
    git branch -M main
    git push -u origin main

`.env`, `node_modules` and `mobile/` are not uploaded.

## 2. Database (Neon)
neon.tech -> New project -> copy the connection string (`postgres://...?sslmode=require`).

## 3. API (Render)
render.com -> New -> Blueprint -> pick the repo (it reads `render.yaml`). Fill in:
- `DATABASE_URL` = the Neon string
- `CORS_ORIGIN` = your Vercel address (you get it in step 4; edit it after)

Tables are created automatically on every start. Note the API address, e.g. `https://iha-tms-api.onrender.com`.
Check `https://.../api/health` shows `{"ok":true}`.

## 4. Website (Vercel)
vercel.com -> Add New Project -> pick the repo ->
- Root Directory: `frontend`
- Environment variable: `VITE_API_URL` = the Render address (no trailing slash)
Deploy. Then put the Vercel address in Render's `CORS_ORIGIN` and redeploy Render.

## 5. First company and admin (once)
On your computer, with the Neon string:

    cd backend && npm install
    DATABASE_URL="<neon string>" node scripts/init.js

(Windows PowerShell: `$env:DATABASE_URL="<neon string>"; node scripts/init.js`)

## Notes
- Render's free plan sleeps when idle; the first request after a pause takes ~30-60 s. Use a paid plan for daily work.
- Keep the repo private; never commit `.env`.
- Not tested here: the live Render/Vercel/Neon deployments (only the split frontend/backend setup was tested locally).
