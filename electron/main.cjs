const {
  app,
  BrowserWindow,
  dialog,
  utilityProcess,
} = require('electron');

const path = require('node:path');
const net = require('node:net');
const dotenv = require('dotenv');

const projectDir = path.resolve(__dirname, '..');
const appUrl = 'http://127.0.0.1:3000';

let backend;
let mainWindow;
let quitting = false;
let backendExited = false;
let backendLogs = '';

dotenv.config({
  path: path.join(projectDir, '.env'),
});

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

async function waitForServer() {
  const deadline = Date.now() + 30000;

  while (Date.now() < deadline) {
    if (backendExited) {
      throw new Error(
        'The hospital server stopped during startup.\n\n' + backendLogs
      );
    }

    try {
      const response = await fetch(appUrl, {
        signal: AbortSignal.timeout(1500),
      });

      if (response.ok) return;
    } catch {
      // Wait briefly and try again.
    }

    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  throw new Error(
    'The hospital server did not start within 30 seconds.\n\n' +
      backendLogs
  );
}

async function startDesktop() {
  if (!(await portIsAvailable())) {
    throw new Error(
      'Port 3000 is already in use. Stop npm run dev ' +
        'and any other EdgeSync server, then try again.'
    );
  }

  const databasePath = path.resolve(
    projectDir,
    process.env.LOCAL_SQLITE_PATH || '.data/local-hospital.db'
  );

  const serverFile = path.join(
    projectDir,
    'desktop-server',
    'server.mjs'
  );

  backend = utilityProcess.fork(serverFile, [], {
    cwd: projectDir,
    stdio: 'pipe',
    serviceName: 'EdgeSync Hospital Server',
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: '3000',
      LOCAL_SQLITE_PATH: databasePath,
    },
  });

  backend.stdout?.on('data', captureLog);
  backend.stderr?.on('data', captureLog);

  backend.on('exit', (code) => {
    backendExited = true;

    if (!quitting && mainWindow) {
      dialog.showErrorBox(
        'Hospital server stopped',
        `The local server stopped with code ${code}. ` +
          'Close and reopen EdgeSync.'
      );

      app.quit();
    }
  });

  await waitForServer();

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    title: 'EdgeSync India',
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

  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      if (new URL(url).origin !== appUrl) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });

  await mainWindow.loadURL(appUrl);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(startDesktop).catch((error) => {
    dialog.showErrorBox('EdgeSync could not start', error.message);
    app.quit();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    quitting = true;
    backend?.kill();
  });
}