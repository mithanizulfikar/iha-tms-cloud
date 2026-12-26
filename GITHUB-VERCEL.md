# IHA TMS on GitHub + Supabase + Render + Vercel (web only)

    Phone / Computer -> Vercel (website) -> Render (API) -> Supabase (PostgreSQL)

Vercel cannot run the API (it needs an always-on server), so the API runs free on Render.
Do the steps in this order. Keep a notepad open: you will copy 4 values (DB string, JWT secret, Render address, Vercel address).

## Step 1 - GitHub (upload the code)
1. Install Git: https://git-scm.com/downloads (Windows: keep all defaults).
2. Make an account at github.com. Click **New repository** -> name `iha-tms-cloud` -> **Private** -> do NOT tick README -> Create.
3. Unzip `IHA-TMS-Cloud.zip` into a new folder (not your working D:\TMS\iha-tms folder).
4. Open a terminal in that folder and run (replace YOUR-NAME):

       git remote add origin https://github.com/YOUR-NAME/iha-tms-cloud.git
       git branch -M main
       git push -u origin main

   (If Git asks who you are: `git config --global user.name "Your Name"` and `git config --global user.email "you@mail.com"`; GitHub will ask you to sign in in a browser.)

## Step 2 - Supabase (database)
1. supabase.com -> Start your project -> sign in with GitHub.
2. **New project**: name `iha-tms`, set a **Database password** (use letters and numbers only, no symbols; write it down), region nearest to you, create. Wait 1-2 minutes.
3. Click **Connect** (top bar) -> choose **Session pooler** -> copy the connection string. It looks like:
   `postgresql://postgres.abcdxyz:[YOUR-PASSWORD]@aws-0-xx-xxxx-1.pooler.supabase.com:5432/postgres`
4. Replace `[YOUR-PASSWORD]` with your password. This is your **DATABASE_URL**. Do not use the "Direct connection" or the 6543 "Transaction pooler" string.

## Step 3 - Render (API)
1. render.com -> sign in with GitHub -> **New** -> **Blueprint** -> pick `iha-tms-cloud` -> Apply.
2. It asks for two values:
   - `DATABASE_URL` = the Supabase string from Step 2
   - `CORS_ORIGIN` = type `https://temp.example.com` for now (fixed in Step 5)
3. Wait for the deploy to finish ("Live"). Copy the address at the top, e.g. `https://iha-tms-api.onrender.com`.
4. Open `https://iha-tms-api.onrender.com/api/health` - it must show `{"ok":true}`. The tables are created automatically on start.

## Step 4 - Vercel (website)
1. vercel.com -> sign up with GitHub -> **Add New** -> **Project** -> Import `iha-tms-cloud`.
2. **Root Directory**: click Edit and choose `frontend`.
3. **Environment Variables**: name `VITE_API_URL`, value = the Render address (no `/` at the end).
4. Deploy. Copy the address, e.g. `https://iha-tms-cloud.vercel.app`.

## Step 5 - Connect them
Render -> your service -> **Environment** -> set `CORS_ORIGIN` = the Vercel address (no `/` at the end) -> Save (it redeploys).

## Step 6 - Create your company and admin (once, on your computer)
You need Node.js installed. In the unzipped folder:

    cd backend
    npm install

Windows PowerShell:

    $env:DATABASE_URL="PASTE-SUPABASE-STRING"
    node scripts/init.js

Mac/Linux:

    DATABASE_URL="PASTE-SUPABASE-STRING" node scripts/init.js

Answer the questions (company name, admin username and password). Then open the Vercel address and sign in.

## Updating later
Change code -> `git add -A` -> `git commit -m "change"` -> `git push`. Vercel and Render redeploy by themselves.

## Notes
- Render free plan sleeps when idle: the first request after a pause takes 30-60 seconds. Use a paid plan for daily work.
- Supabase free projects pause after about a week with no activity (you can resume them from the dashboard).
- Never upload a `.env` file to GitHub. Keep the repository Private.
- Not tested here: real Render / Vercel / Supabase accounts. Only the split website/API setup and the code were tested locally.
