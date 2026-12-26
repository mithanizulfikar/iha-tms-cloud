# Putting IHA TMS on the internet and building the Android app

Phones can use the system from any Wi-Fi or mobile data only if the server is on the internet. This is the standard way to do it.

## Part 1: The server (once)

You need: a small Linux cloud server (Ubuntu 22.04 or newer, 2 GB RAM is enough, from any provider), and a domain or sub-domain name such as `tms.yourcompany.com`.

1. In your domain settings, add an **A record**: `tms` pointing to the server's IP address. Wait a few minutes.
2. Log in to the server and install Docker: `curl -fsSL https://get.docker.com | sh`
3. Copy the whole `iha-tms` folder to the server (for example with WinSCP, or `scp -r iha-tms user@SERVER_IP:~`).
4. On the server:
   ```
   cd iha-tms/deploy
   cp .env.example .env
   nano .env            # set DOMAIN, DB_PASSWORD and JWT_SECRET
   docker compose up -d --build
   docker compose exec app node scripts/init.js     # creates your company and admin login
   ```
5. Open `https://tms.yourcompany.com` in a browser. The padlock (HTTPS) appears by itself.

Backups: `deploy/backup.sh` saves a compressed copy of the database into `deploy/backups`. Run it daily with cron (`crontab -e`, line `0 2 * * * /home/USER/iha-tms/deploy/backup.sh`) and copy the files somewhere else too.
Updates: copy the new folder over the old one and run `docker compose up -d --build` again. Data is kept.

## Part 2: The Android app (once, on a Windows/Mac computer)

You need: Node.js and **Android Studio** (free, developer.android.com/studio).

1. `cd iha-tms/mobile`
2. `npm install`
3. `npm run set-server -- https://tms.yourcompany.com`   (your real address)
4. `npm run sync`
5. `npm run open` opens the project in Android Studio. Wait for it to finish "Gradle sync" (first time takes a while).
6. Make the APK: menu **Build, Build Bundle(s) / APK(s), Build APK(s)**. A link "locate" appears when done. That `app-debug.apk` can be sent to phones (WhatsApp, cable or download link). On the phone, allow "install from unknown sources" once and open it.

For the Play Store you need a signed release build (Build, Generate Signed App Bundle) and a Google Play developer account.

## What the Android app shows

Only: Dashboard, Bookings, Trips and Dispatch, Customers, Invoices, Receipts and Reports. Vehicles, drivers, transporters, routes, rates, detention rules, vehicle types, settings and users open on the computer only. The app also hides the Delete buttons.
This limits what the app shows. What each person can really do is decided by their role (Admin, Manager, Dispatcher, Accounts, Viewer) on the server, so give phone users the right role.
The app always loads the latest version from your server, so web updates reach phones without a new APK.

## Not tested here

The Docker setup and the Android build could not be run in the environment where this was written (no Docker or Android tools there). The files follow the standard setup for each tool. If something fails, send the error message.
