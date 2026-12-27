# IHA TMS on GitHub + Supabase + Vercel (no card needed)

    Phone / Computer -> Vercel project 1 (website) -> Vercel project 2 (API) -> Supabase (PostgreSQL)

You make TWO projects on Vercel from the same GitHub repo: one for `frontend`, one for `backend`.
Keep a notepad open for: DB string, JWT secret, API address, website address.

## Step 1 - GitHub
1. Install Git (git-scm.com). Make a **Private** empty repo `iha-tms-cloud` on github.com (no README).
2. Unzip `IHA-TMS-Cloud.zip` into a NEW folder, open a terminal there and run (change YOUR-NAME):

       git remote add origin https://github.com/YOUR-NAME/iha-tms-cloud.git
       git branch -M main
       git push -u origin main

## Step 2 - Supabase (database)
1. supabase.com -> New project `iha-tms`. Database password: letters and numbers only. Write it down.
2. **Connect** -> **Direct connection string** tab -> Method **Session pooler** -> Type URI.
3. Your string (put your password in):

       postgresql://postgres.PROJECTREF:PASSWORD@aws-1-REGION.pooler.supabase.com:5432/postgres

   Port 5432, host `...pooler.supabase.com`, user `postgres.PROJECTREF`. This is your **DATABASE_URL**.

## Step 3 - Create the tables and your admin (once, on your computer)
You need Node.js. In the unzipped folder:

    cd backend
    npm install

PowerShell (Windows):

    $env:DATABASE_URL="PASTE-STRING"
    node scripts/migrate.js
    node scripts/init.js

Mac/Linux: `DATABASE_URL="PASTE-STRING" node scripts/migrate.js` then the same with `init.js`.
`migrate.js` should print "applied 001_init.sql" and "applied 002_vehicle_types.sql". `init.js` asks for company name, admin username and password.

## Step 4 - Vercel project 1: the API
1. vercel.com -> sign in with GitHub -> **Add New -> Project** -> import `iha-tms-cloud`.
2. **Project Name**: `iha-tms-api` (any name; the address will be `https://iha-tms-api.vercel.app`).
3. **Root Directory**: Edit -> `backend`.
4. **Framework Preset**: **Other**. Leave Build/Output/Install commands empty.
5. **Environment Variables** (add all four):
   - `DATABASE_URL` = the Supabase string
   - `JWT_SECRET` = any 40+ random letters/numbers
   - `CORS_ORIGIN` = `https://temp.example.com` (changed in Step 6)
   - `TRUST_PROXY` = `1`
6. Deploy. Then open `https://YOUR-API.vercel.app/api/health` - it must show `{"ok":true}`.

## Step 5 - Vercel project 2: the website
1. **Add New -> Project** -> import the SAME repo again. Name it `iha-tms`.
2. **Root Directory**: `frontend`. Framework: Vite (auto).
3. **Environment Variable**: `VITE_API_URL` = the API address from Step 4 (no `/` at the end).
4. Deploy. Copy the website address, e.g. `https://iha-tms.vercel.app`.

## Step 6 - Connect them
API project -> Settings -> Environment Variables -> set `CORS_ORIGIN` = the website address (no `/` at the end) -> then Deployments -> the latest -> menu -> **Redeploy**.
Open the website address and sign in with the admin you made in Step 3.

## Updating later
`git add -A`, `git commit -m "change"`, `git push` - both projects redeploy by themselves.
If the database structure changes in a new version, run `node scripts/migrate.js` again (Step 3).

## Limits to know
- Vercel Hobby (free) is for personal, non-commercial use. A business running daily on it should use the Pro plan.
- After a pause the first request is a bit slower (cold start). Each request must finish within 30 seconds.
- Supabase free projects pause after about a week of no use (resume from the dashboard).
- Keep the repo Private, never upload a `.env`, and change the database password if you ever shared it.
- Not tested here: real Vercel/Supabase accounts. The API handler was run locally the way Vercel runs it (login, lists, PDF, Excel all worked).
