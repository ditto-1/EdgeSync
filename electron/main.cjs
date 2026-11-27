const {
  app,
  BrowserWindow,
  dialog,
  utilityProcess,
  nativeImage,
} = require('electron');

const path = require('node:path');
const net = require('node:net');
const fs = require('node:fs');
const crypto = require('node:crypto');
const dotenv = require('dotenv');

app.setPath(
  'userData',
  path.join(app.getPath('appData'), 'EdgeSync India')
);

const projectDir = path.resolve(__dirname, '..');
const hostUrl = 'http://127.0.0.1:3000';

let backend;
let mainWindow;
let setupWindow;
let starting = true;
let quitting = false;
let backendExited = false;
let backendLogs = '';

if (!app.isPackaged) {
  dotenv.config({
    path: path.join(projectDir, '.env'),
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function normalizeServerAddress(value) {
  let address = String(value || '').trim();

  if (!address) {
    throw new Error('Enter the hospital server address.');
  }

  if (!/^https?:\/\//i.test(address)) {
    address = `http://${address}`;
  }

  const url = new URL(address);

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new Error(
      'Enter only the server address, for example http://192.168.1.5:3000'
    );
  }

  return url.origin;
}

function portIsAvailable() {
  return new Promise((resolve) => {
    const tester = net.createServer();

    tester.once('error', () => resolve(false));

    tester.listen(3000, '0.0.0.0', () => {
      tester.close(() => resolve(true));
    });
  });
}

function captureLog(chunk) {
  const text = chunk.toString();
  backendLogs = (backendLogs + text).slice(-6000);
  console.log(text);
}

async function waitForHost() {
  const deadline = Date.now() + 30000;

  while (Date.now() < deadline) {
    if (backendExited) {
      throw new Error(
        'The hospital server stopped during startup.\n\n' +
          backendLogs
      );
    }

    try {
      const response = await fetch(hostUrl, {
        redirect: 'error',
        signal: AbortSignal.timeout(1500),
      });

      if (response.ok) return;
    } catch {
      // Retry until the local server is ready.
    }

    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  throw new Error(
    'The hospital server did not start within 30 seconds.\n\n' +
      backendLogs
  );
}

async function getInstalledSettings(dataDir) {
  const configPath = path.join(dataDir, 'connection.json');

  if (fs.existsSync(configPath)) {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  }

  const selected = await dialog.showOpenDialog({
    title: 'Select the hospital server .env configuration',
    properties: ['openFile'],
  });

  if (selected.canceled || !selected.filePaths[0]) {
    return null;
  }

  const values = dotenv.parse(
    fs.readFileSync(selected.filePaths[0])
  );

  const cloudUrl = String(values.CLOUD_SYNC_URL || '')
    .trim()
    .replace(/\/+$/, '');

  const syncSecret = String(values.CLOUD_SYNC_SECRET || '').trim();

  let parsedUrl;

  try {
    parsedUrl = new URL(cloudUrl);
  } catch {
    throw new Error('Invalid CLOUD_SYNC_URL in the selected file.');
  }

  if (parsedUrl.protocol !== 'https:') {
    throw new Error('CLOUD_SYNC_URL must use your HTTPS Render URL.');
  }

  if (!syncSecret) {
    throw new Error('CLOUD_SYNC_SECRET is missing.');
  }

  const settings = {
    CLOUD_SYNC_URL: cloudUrl,
    CLOUD_SYNC_SECRET: syncSecret,
    EDGESYNC_SESSION_SECRET:
      values.EDGESYNC_SESSION_SECRET ||
      crypto.randomBytes(32).toString('hex'),
  };

  fs.writeFileSync(
    configPath,
    JSON.stringify(settings, null, 2),
    { mode: 0o600 }
  );

  return settings;
}

async function startHost() {
  if (!(await portIsAvailable())) {
    throw new Error(
      'Port 3000 is already in use. Close other EdgeSync servers ' +
        'or stop npm run dev, then reopen this app.'
    );
  }

  const dataDir = app.isPackaged
    ? path.join(app.getPath('userData'), 'hospital')
    : projectDir;

  fs.mkdirSync(dataDir, { recursive: true });

  const settings = app.isPackaged
    ? await getInstalledSettings(dataDir)
    : {
        CLOUD_SYNC_URL: process.env.CLOUD_SYNC_URL || '',
        CLOUD_SYNC_SECRET: process.env.CLOUD_SYNC_SECRET || '',
        EDGESYNC_SESSION_SECRET:
          process.env.EDGESYNC_SESSION_SECRET ||
          crypto.randomBytes(32).toString('hex'),
      };

  if (!settings) return null;

  const databasePath = app.isPackaged
    ? path.join(dataDir, 'local-hospital.db')
    : path.resolve(
        projectDir,
        process.env.LOCAL_SQLITE_PATH || '.data/local-hospital.db'
      );

  backend = utilityProcess.fork(
    path.join(projectDir, 'desktop-server', 'server.mjs'),
    [],
    {
      cwd: dataDir,
      stdio: 'pipe',
      serviceName: 'EdgeSync Hospital Server',
      env: {
        ...process.env,
        ...settings,
        DATABASE_URL: '',
        NODE_ENV: 'production',
        PORT: '3000',
        LOCAL_SQLITE_PATH: databasePath,
        EDGESYNC_DIST_PATH: path.join(projectDir, 'dist'),
      },
    }
  );

  backend.stdout?.on('data', captureLog);
  backend.stderr?.on('data', captureLog);

  backend.on('exit', (code) => {
    backendExited = true;

    if (!quitting && !starting) {
      dialog.showErrorBox(
        'Hospital server stopped',
        `The hospital server stopped with code ${code}. ` +
          'Close and reopen EdgeSync.'
      );

      app.quit();
    }
  });

  await waitForHost();
  return hostUrl;
}

function askStaffAddress() {
  const configPath = path.join(
    app.getPath('userData'),
    'staff-connection.json'
  );

  let previousAddress = '';

  try {
    previousAddress = JSON.parse(
      fs.readFileSync(configPath, 'utf8')
    ).serverUrl || '';
  } catch {
    // No saved staff address yet.
  }

  return new Promise((resolve, reject) => {
    setupWindow = new BrowserWindow({
      icon: path.join(__dirname, 'favicon.ico'),
      width: 540,
      height: 390,
      resizable: false,
      title: 'Connect to hospital',
      autoHideMenuBar: true,
      backgroundColor: '#f8fafc',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });

    let settled = false;

    setupWindow.webContents.setWindowOpenHandler(() => ({
      action: 'deny',
    }));

    setupWindow.webContents.on('will-navigate', (event, legacyUrl) => {
      event.preventDefault();

      const targetUrl = legacyUrl || event.url;

      try {
        const submitted = new URL(targetUrl);

        if (
          submitted.origin !== 'https://edgesync-setup.invalid' ||
          submitted.pathname !== '/connect'
        ) {
          return;
        }

        const serverUrl = normalizeServerAddress(
          submitted.searchParams.get('address')
        );

        fs.mkdirSync(app.getPath('userData'), { recursive: true });

        fs.writeFileSync(
          configPath,
          JSON.stringify({ serverUrl }, null, 2)
        );

        settled = true;
        resolve(serverUrl);
        setupWindow.close();
      } catch {
        dialog.showMessageBoxSync(setupWindow, {
          type: 'error',
          title: 'Invalid address',
          message: 'Enter a valid hospital server address.',
          detail: 'Example: http://192.168.1.5:3000',
        });
      }
    });

    setupWindow.on('closed', () => {
      setupWindow = null;
      if (!settled) resolve(null);
    });

    const html = `
      <!doctype html>
      <html>
      <head>
        <meta charset="UTF-8">
        <meta http-equiv="Content-Security-Policy"
          content="default-src 'none'; style-src 'unsafe-inline';
          form-action https://edgesync-setup.invalid">
        <title>Connect to hospital</title>
        <style>
          * { box-sizing: border-box; }
          body {
            margin: 0;
            padding: 32px;
            background: #f8fafc;
            color: #0f172a;
            font-family: system-ui, sans-serif;
          }
          h1 { margin: 0 0 12px; font-size: 24px; }
          p { color: #475569; font-size: 14px; line-height: 1.5; }
          label { display: block; margin: 20px 0 8px; font-size: 14px; }
          input {
            width: 100%;
            padding: 12px;
            border: 1px solid #cbd5e1;
            border-radius: 8px;
            font: inherit;
          }
          button {
            margin-top: 18px;
            width: 100%;
            padding: 12px;
            border: 0;
            border-radius: 8px;
            background: #0f766e;
            color: white;
            font: inherit;
            font-weight: 600;
            cursor: pointer;
          }
        </style>
      </head>
      <body>
        <h1>Connect to your hospital</h1>
        <p>
          Use the hospital computer's local network address.
          That computer must have EdgeSync running in Host mode.
        </p>
        <form action="https://edgesync-setup.invalid/connect" method="get">
          <label for="address">Hospital server address</label>
          <input
            id="address"
            name="address"
            required
            autofocus
            autocomplete="off"
            placeholder="http://192.168.1.5:3000"
            value="${escapeHtml(previousAddress)}"
          >
          <button type="submit">Connect</button>
        </form>
      </body>
      </html>
    `;

    setupWindow.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
    ).catch((error) => {
      if (!settled) {
        settled = true;
        reject(error);
        setupWindow?.close();
      }
    });
  });
}

async function checkStaffConnection(serverUrl) {
  try {
    const response = await fetch(serverUrl, {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });

    const contentType = response.headers.get('content-type') || '';

    if (!response.ok || !contentType.includes('text/html')) {
      throw new Error('Unexpected response');
    }
  } catch {
    throw new Error(
      `Cannot connect to ${serverUrl}.\n\n` +
        'Check that:\n' +
        '• The hospital computer is running EdgeSync in Host mode.\n' +
        '• Both devices are on the same hospital Wi-Fi/LAN.\n' +
        '• The address is correct and includes port 3000.\n' +
        '• The hospital computer firewall permits the connection.'
    );
  }
}

async function openApp(serverUrl, isHost) {
  const allowedOrigin = new URL(serverUrl).origin;
  const iconPath = path.join(__dirname, 'favicon.ico');
  const appIcon = nativeImage.createFromPath(iconPath);

  console.log('ICON CHECK:', {
    path: iconPath,
    exists: fs.existsSync(iconPath),
    empty: appIcon.isEmpty(),
    size: appIcon.getSize(),
  });

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    icon: appIcon,
    title: isHost
      ? 'EdgeSync India — Hospital Host'
      : 'EdgeSync India — Staff',
    backgroundColor: '#f8fafc',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({
    action: 'deny',
  }));

  function restrictNavigation(event, legacyUrl) {
    try {
      const targetUrl = legacyUrl || event.url;

      if (new URL(targetUrl).origin !== allowedOrigin) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  }

  mainWindow.webContents.on('will-navigate', restrictNavigation);
  mainWindow.webContents.on('will-redirect', restrictNavigation);

  await mainWindow.loadURL(serverUrl);

  if (isHost && backendExited) {
    throw new Error('The hospital server stopped during startup.');
  }
}

async function startDesktop() {
  const choice = await dialog.showMessageBox({
    type: 'question',
    title: 'EdgeSync India',
    message: 'How will this computer use EdgeSync?',
    detail:
      'Host: the main hospital computer storing records and syncing ' +
      'with the cloud.\n\n' +
      'Staff: connect to an existing hospital computer.',
    buttons: [
      'Host hospital server',
      'Connect as staff',
      'Cancel',
    ],
    defaultId: 1,
    cancelId: 2,
    noLink: true,
  });

  if (choice.response === 2) {
    app.quit();
    return;
  }

  const isHost = choice.response === 0;
  let serverUrl;

  if (isHost) {
    serverUrl = await startHost();
  } else {
    serverUrl = await askStaffAddress();

    if (serverUrl) {
      await checkStaffConnection(serverUrl);
    }
  }

  if (!serverUrl) {
    app.quit();
    return;
  }

  await openApp(serverUrl, isHost);
  starting = false;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const window = mainWindow || setupWindow;

    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  app.whenReady().then(startDesktop).catch((error) => {
    dialog.showErrorBox(
      'EdgeSync could not start',
      error.message
    );

    app.quit();
  });

  app.on('window-all-closed', () => {
    if (!starting) app.quit();
  });

  app.on('before-quit', () => {
    quitting = true;
    backend?.kill();
  });
}