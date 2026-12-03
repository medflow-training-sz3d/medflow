# MEDFLOW

Internal Medicine ward management and I-PASS handover. Node.js server + SQLite database + browser app. No npm packages to install.

## Run
Needs Node 22.13 or newer.

    node server.js --demo        # synthetic demo data, all demo users have password Medflow!Demo1
    node server.js               # first start creates users with random passwords, written to data/INITIAL_CREDENTIALS.txt

Open http://127.0.0.1:3000. Demo users: admin, head, consultant, registrar, junior1, junior2.
To let other doctors connect, set HOST=0.0.0.0 and put it behind HTTPS (below).

## Settings (environment variables)
PORT, HOST, MEDFLOW_DATA (data folder), MEDFLOW_BEDS (bed count, default 24), MEDFLOW_TLS_CERT and MEDFLOW_TLS_KEY (serve HTTPS directly),
MEDFLOW_BACKUP_KEY (encrypts backups with AES-256-GCM), MEDFLOW_BACKUP_HOURS (default 6).

## Tests
    node test/api.test.js    # 64 server checks: auth, roles, validation, versioning, handover, audit, files, realtime
    node test/ui.test.js     # 28 browser checks (needs Google Chrome): forms, tabs, handover, reports, Arabic/RTL, mobile

## Before real hospital use (not done by this code)
- Use synthetic data only until your hospital's IT/security and clinical safety teams have reviewed it. It is not a certified medical device.
- Run behind HTTPS and on an encrypted disk. Data at rest in SQLite is not encrypted by the app itself; use full-disk encryption or move to SQLCipher/PostgreSQL with encryption.
- Backups are local files. Copy them off the machine. Restore with restore.js.
- PDF: reports open as print-ready pages. Use Print, then "Save as PDF". The app does not generate PDF files on the server.
- Notifications are in-app (bell and pop-ups while signed in). No SMS, email or push.
- Single server and a single SQLite file. Fine for one department, not for a multi-hospital deployment.
- No password reset by email, no two-factor sign-in, no integration with hospital systems (HIS/LIS/PACS).
- Arabic covers navigation, labels and main statuses. Some clinical enum values (route names, imaging types, lab categories) stay in English on purpose.

## Deploy on Railway free plan (training only)
See DEPLOY-RAILWAY-AR.md. Extra settings: MEDFLOW_SEED_PASSWORD (first-start password for the 6 seeded users, 10+ chars, letters and a digit), MEDFLOW_TRUST_PROXY=1 (use the real client IP behind a proxy), MEDFLOW_SECURE_COOKIE=1 (Secure cookies over HTTPS), MEDFLOW_DEMO=1 not needed. Start command is in railway.json.
