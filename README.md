# EdgeSync India

Offline-first hospital records with local operation and cloud synchronization.

Course project for **UCS531 – Cloud Computing**.

> Academic prototype using fictional patient data. Not clinically certified or intended for real patient use.

## The problem

A cloud-only patient-record application may become unavailable when a hospital loses internet access. Giving every computer its own offline copy creates another problem: the receptionist and doctor may not see each other’s latest updates.

EdgeSync India keeps **one shared hospital database on the local network** and uses the **cloud for remote synchronized storage**.

## How it works

- **Staff devices** connect to the hospital host over the local network.
- **The hospital host** runs Express, SQLite and the synchronization worker.
- **The Render cloud API** receives supported changes over HTTPS and stores them in Neon PostgreSQL.

For supported patient and visit changes:

1. The host saves the record and its outgoing queue entry together in a SQLite transaction.
2. A background worker checks eligible operations every eight seconds.
3. Failed delivery attempts are retried with exponential backoff: approximately 10, 20, 40, 80 and 160 seconds. Actual timing also depends on worker scheduling and network latency.
4. The cloud checks the operation ID, applies an accepted change and records that operation in a PostgreSQL transaction.
5. The host marks the operation `synced` only when the cloud reports it as applied or previously processed.

Operation IDs support deduplication when delivery is retried. Patient version mismatches can be flagged as conflicts.

**Internet outages do not stop local work, provided the hospital host and local network remain available.**

## Tech stack

| Layer | Technology |
| --- | --- |
| User interface | React 19, TypeScript, Tailwind CSS 4 |
| Frontend build | Vite |
| Hospital API | Node.js, Express |
| Local storage | SQLite through `node:sqlite`, with WAL and synchronous FULL |
| Desktop application | Electron |
| Windows installer | electron-builder, NSIS |
| Cloud API | Express hosted on Render |
| Cloud database | Neon PostgreSQL |

## Features

- Patient registration and demographic information
- OPD appointments, doctor assignment, check-in and tokens
- Consultations with vitals, prescriptions and follow-up information
- Draft and finalized consultations with amendments
- Doctor, Receptionist and Administrator roles, with API permission checks
- Login on a new app launch and automatic locking after 15 minutes of inactivity
- Sync Centre displaying `pending`, `failed`, `synced` and `conflict` operations
- Host mode for the main hospital computer
- Staff mode for connecting to an existing hospital host

## Install the Windows app

Download the Windows `.exe` installer from the [Releases page](https://github.com/ditto-1/EdgeSync/releases).

Node.js and development tools are not required to run the installed application.

### Main hospital computer — Host mode

1. Install and open EdgeSync India.
2. Choose **Host**.
3. During first-time setup, select the private configuration file provided by the project or hospital administrator.
4. Sign in through the application.

The host starts the local server and database automatically. Keep it running while staff devices need access.

The cloud backend is hosted separately on Render and Neon. The desktop app connects to it; it does not launch a cloud server on the laptop.

### Other computers — Staff access

Use either option:

- Install the Windows application, choose **Staff**, and enter the hospital host address.
- Open `http://<host-ip>:3000` in a browser on the same local network.

Browser access also supports devices such as a Mac. The Windows `.exe` does not run on macOS.

The host must allow incoming connections on port `3000`, and the network must permit communication between devices.

### Updates

Download and run a newer installer to update the application. Updates are manual; publishing a GitHub release does not automatically update installed copies.

The application stores hospital data outside its installation directory, and the installer is configured to retain application data. Back up the database before upgrading.

### Unsigned installer

The current installer is unsigned, so Windows may display a security warning. Verify that the file came from this project's official release before proceeding.

## Run from source

These instructions are for developers and graders.

### Prerequisites

- A compatible Node.js version; development was tested with **v22.17.1**
- npm
- Neon PostgreSQL credentials for running your own cloud service
- A Render account if deploying your own cloud service

An existing deployed cloud service can be used without creating a new Render or Neon project, provided you have its authorized host configuration.

Install dependencies:

```bash
npm ci
```

### 1. Deploy the cloud service

Create a Render **Web Service** connected to this repository.

| Setting | Value |
| --- | --- |
| Build command | `npm ci --include=dev` |
| Start command | `npm run dev:cloud` |
| Health check path | `/health` |

The start command runs the cloud entry point through `tsx`.

Configure these environment variables privately on Render:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Neon PostgreSQL connection string |
| `CLOUD_SYNC_SECRET` | Shared authentication secret matching the hospital host |

Leave `CLOUD_PORT` unset on Render so the service uses Render's assigned `PORT`.

The `/health` endpoint checks database connectivity. The deployed service provides the cloud API, rather than the complete hospital interface.

### 2. Configure the hospital host

Create a `.env` file using `.env.example` as a reference:

```dotenv
PORT=3000
CLOUD_SYNC_URL=https://<your-service>.onrender.com
CLOUD_SYNC_SECRET=<same-secret-as-the-cloud-service>
EDGESYNC_SESSION_SECRET=<long-random-secret>
```

`CLOUD_SYNC_URL` must be the cloud service's base URL, without `/health` or `/api/cloud/sync`.

Keep `.env`, database credentials and shared secrets out of GitHub. Normal deployed operation does not require Neon credentials on staff devices or the hospital host.

### 3. Start the application

Choose **one** command.

Run the hospital server and open its interface in a browser:

```bash
npm run dev
```

Then visit `http://localhost:3000`.

Or build and launch the Electron application:

```bash
npm run desktop
```

Do not run both against port `3000` at the same time.

Other devices connect to `http://<host-ip>:3000`, or use the Windows application in Staff mode.

### 4. Check and build

Run the TypeScript check:

```bash
npm run lint
```

Build the frontend:

```bash
npm run build
```

Build the Windows installer on Windows:

```bash
npm run dist:win
```

Installer output is written to `release/`. Packaging may need internet access to download Electron and installer tools.

## Data storage

- Development database: `.data/local-hospital.db`
- Installed Windows host database: `%APPDATA%\EdgeSync India\hospital\local-hospital.db`
- Remote synchronized records: Neon PostgreSQL

Closing the current Host application also stops its local backend. Staff devices cannot access the hospital database until the host is running again.

## Suggested verification scenario

Use fictional patient data.

1. Start the host and confirm that a second device can access it over the LAN.
2. Register a uniquely named patient and record its ID.
3. Confirm successful synchronization and the corresponding record in Neon.
4. Make the cloud unreachable while preserving the hospital LAN.
5. Register another patient and confirm it is saved locally with a pending operation.
6. Restart the host while cloud access remains unavailable; verify that the record and queue entry persist.
7. Restore cloud access and verify that the operation synchronizes.
8. Confirm that the expected patient record appears once in Neon.

The observed record count is a functional check; it does not establish correctness under every concurrent retry scenario.

Testing shared staff access during an internet outage requires keeping the local network connected. Turning off the host's Wi-Fi may also disconnect its staff clients.

## Validation

Development validation included successful frontend builds, TypeScript checking and manual checks of local persistence, cloud synchronization, desktop installation and role-specific screens.

There is no automated test suite. Load capacity, concurrent replay behavior, complete API authorization coverage and backup restoration have not been established.

## Known limitations

- Durable queued synchronization covers **patients and visits**. Appointment changes are saved locally but do not yet have equivalent durable cloud retry protection.
- Patient changes have explicit version-conflict checks; visit changes do not have equivalent protection.
- There is no general cloud-to-hospital incremental pull synchronization or deletion propagation.
- The hospital host is a single point of local availability and must remain running.
- Hospital LAN connections normally use HTTP.
- Demo/reset routes, rate limiting, credential provisioning and local secret protection need further hardening.
- Cloud storage is not a complete backup-and-restore solution for all hospital data.
- Windows installers are unsigned, and application updates are manual.
- A native macOS installer is not included; Mac access uses a browser.

## Repository layout

```text
server.ts                      Hospital API, permissions and sync worker
cloudServer.ts                 Cloud API
server/localSqliteStore.ts     SQLite schema and transactional persistence
server/cloudPostgresStore.ts   PostgreSQL schema, deduplication and conflict checks
electron/                      Desktop startup, Host/Staff modes and migration
src/                           React frontend
public/                        Static assets
```

## Team
- Deeksha Tanwar [@ditto-1](https://github.com/ditto-1)
- Shubh Mittal [@shubhmittal-627](https://github.com/shubhmittal-627)
- Rishi Vikram Singh
