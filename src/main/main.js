const { app, BrowserWindow, ipcMain, shell, dialog, utilityProcess } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const net = require('net');
const dgram = require('dgram');
const os = require('os');
const { spawn } = require('child_process');

let backendProcess = null;
let inProcessShutdownFn = null;
let clientAgentHttpServer = null;
let clientAgentUdpSocket = null;

function parseLanClientLaunchOptions() {
  const argv = process.argv || [];
  const clientFlag = argv.includes('--client') || process.env.OMNIFLY_ROLE === 'client';
  const serverArg = argv.find((a) => String(a).startsWith('--server='));
  const devArg = argv.find((a) => String(a).startsWith('--device-id='));
  const cliServer = serverArg ? String(serverArg).slice('--server='.length).trim().replace(/\/+$/, '') : '';
  const cliDeviceId = devArg ? String(devArg).slice('--device-id='.length).trim().toUpperCase() : '';

  let fileCfg = null;
  try {
    const cfgPath = path.join(app.getPath('userData'), 'lan-client-config.json');
    if (fs.existsSync(cfgPath)) {
      fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    }
  } catch {}

  const isClient = Boolean(clientFlag || (fileCfg && fileCfg.mode === 'client' && fileCfg.serverUrl));
  const serverUrl = (cliServer || (fileCfg && fileCfg.serverUrl) || process.env.OMNIFLY_MAIN_SERVER_URL || '').replace(/\/+$/, '');
  const deviceId = cliDeviceId || (fileCfg && fileCfg.deviceId) || '';
  return { isClient, serverUrl, deviceId, fileCfg };
}

app.on('before-quit', () => {
  try {
    const { session } = require('electron');
    if (session && session.defaultSession) {
      session.defaultSession.clearStorageData({
        storages: ['cookies', 'serviceworkers', 'cachestorage']
      }).catch(() => {});
    }
  } catch (e) {}

  if (typeof inProcessShutdownFn === 'function') {
    try { inProcessShutdownFn(); } catch (e) {}
  }

  stopLanClientAgent();

  if (backendProcess) {
    try {
      if (typeof backendProcess.kill === 'function') {
        backendProcess.kill();
      }
    } catch (e) {}
  }
});

// 1. تأمين وحماية التطبيق من الانهيار الصامت (Global Exception Handlers)
process.on('uncaughtException', (err) => {
  try {
    console.error('Uncaught Exception:', err);
    dialog.showErrorBox('OmniFly Pro - Uncaught Exception', err.stack || err.message || String(err));
  } catch (e) {
    console.error('Failed to show error dialog:', e);
  }
  app.quit();
});

process.on('unhandledRejection', (reason) => {
  try {
    console.error('Unhandled Rejection:', reason);
    const msg = reason instanceof Error ? reason.stack || reason.message : String(reason);
    dialog.showErrorBox('OmniFly Pro - Unhandled Rejection', msg);
  } catch (e) {
    console.error('Failed to show rejection dialog:', e);
  }
  app.quit();
});

let mainWindow = null;
let mainPort = 3000;

// 2. منع تشغيل أكثر من نسخة في نفس الوقت لحماية قاعدة البيانات من القفل (Single Instance Lock)
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (event, commandLine, workingDirectory) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  runApp();
}

function setupDatabase() {
  try {
    const userDataPath = app.getPath('userData');
    const dbDir = path.join(userDataPath, 'data');
    const dbPath = path.join(dbDir, 'pos.db');
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    if (!fs.existsSync(dbPath) || (fs.existsSync(dbPath) && fs.statSync(dbPath).size === 0)) {
      const appRoot = typeof app.getAppPath === 'function' ? app.getAppPath() : __dirname;
      const unpackedAppRoot = appRoot.includes('.asar') ? appRoot.replace(/\.asar([\\/]?)/, '.asar.unpacked$1') : appRoot;
      const resPath = process.resourcesPath || '';
      const execDir = path.dirname(process.execPath || '');

      const seedCandidates = [
        path.join(unpackedAppRoot, 'artifacts', 'api-server', 'data', 'pos.db'),
        path.join(appRoot, 'artifacts', 'api-server', 'data', 'pos.db'),
        path.join(unpackedAppRoot, 'data', 'pos.db'),
        path.join(appRoot, 'data', 'pos.db'),
        path.join(resPath, 'app.asar.unpacked', 'artifacts', 'api-server', 'data', 'pos.db'),
        path.join(resPath, 'app', 'artifacts', 'api-server', 'data', 'pos.db'),
        path.join(resPath, 'artifacts', 'api-server', 'data', 'pos.db'),
        path.join(execDir, 'resources', 'app.asar.unpacked', 'artifacts', 'api-server', 'data', 'pos.db'),
        path.join(execDir, 'resources', 'app', 'artifacts', 'api-server', 'data', 'pos.db'),
        path.join(__dirname, 'artifacts', 'api-server', 'data', 'pos.db'),
        path.join(__dirname, 'data', 'pos.db'),
        path.join(process.cwd(), 'artifacts', 'api-server', 'data', 'pos.db'),
        path.join(process.cwd(), 'data', 'pos.db')
      ];

      const seedDbPath = seedCandidates.find(p => {
        try {
          return fs.existsSync(p) && fs.statSync(p).size > 0;
        } catch (e) {
          return false;
        }
      });

      if (seedDbPath) {
        fs.copyFileSync(seedDbPath, dbPath);
        console.log('Database successfully seeded from:', seedDbPath);
      } else {
        console.warn('Seed database pos.db not found in candidate paths. Creating fresh database.');
      }
    }
    process.env.DB_PATH = dbPath;
    process.env.OMNISYSTEM_DB_PATH = dbPath;
    process.env.OMNIFLY_DB_PATH = dbPath;
    process.env.DATABASE_PATH = dbPath;
    process.env.OMNIFLY_MODE = process.env.OMNIFLY_MODE || 'local';
    if (process.env.OMNIFLY_MODE === 'local') {
      process.env.OMNIFLY_DISABLE_PG = '1';
    }

    const uploadsDir = path.join(userDataPath, 'uploads');
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }
    process.env.OMNIFLY_UPLOADS_DIR = process.env.OMNIFLY_UPLOADS_DIR || uploadsDir;
  } catch (err) {
    console.error('Error setting up database path:', err);
  }
}

function findFreePort(startPort) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(startPort, '127.0.0.1', () => {
      srv.close(() => {
        resolve(startPort);
      });
    });
    srv.on('error', () => {
      resolve(findFreePort(startPort + 1));
    });
  });
}

function startBackend(callback) {
  setupDatabase();
  const appRoot = typeof app.getAppPath === 'function' ? app.getAppPath() : __dirname;
  const unpackedAppRoot = appRoot.includes('.asar') ? appRoot.replace(/\.asar([\\/]?)/, '.asar.unpacked$1') : appRoot;
  const resPath = process.resourcesPath || '';
  const execDir = path.dirname(process.execPath || '');

  const serverCandidates = [
    path.join(unpackedAppRoot, 'dist', 'server.cjs'),
    path.join(appRoot, 'dist', 'server.cjs'),
    path.join(__dirname, 'dist', 'server.cjs'),
    path.join(unpackedAppRoot, 'server.cjs'),
    path.join(appRoot, 'server.cjs'),
    path.join(__dirname, 'server.cjs'),
    path.join(resPath, 'app.asar.unpacked', 'dist', 'server.cjs'),
    path.join(resPath, 'app', 'dist', 'server.cjs'),
    path.join(resPath, 'dist', 'server.cjs'),
    path.join(execDir, 'resources', 'app.asar.unpacked', 'dist', 'server.cjs'),
    path.join(execDir, 'resources', 'app', 'dist', 'server.cjs'),
    path.join(execDir, 'dist', 'server.cjs'),
    path.join(process.cwd(), 'dist', 'server.cjs'),
    path.join(process.cwd(), 'server.cjs')
  ];

  const serverScript = serverCandidates.find(p => {
    try {
      return fs.existsSync(p);
    } catch (e) {
      return false;
    }
  });

  if (!serverScript) {
    console.error('server.cjs not found in any candidate path:', serverCandidates);
    dialog.showErrorBox(
      'OmniFly Pro - Critical Error',
      `Could not find the server.cjs backend file in the application package.\n\nChecked Paths:\n${serverCandidates.slice(0, 6).join('\n')}`
    );
    app.quit();
    return;
  }

  console.log('Starting backend server from:', serverScript);

  findFreePort(3000).then((freePort) => {
    process.env.NODE_ENV = 'production';
    process.env.APP_ROOT = unpackedAppRoot && fs.existsSync(unpackedAppRoot) ? unpackedAppRoot : appRoot;
    try {
      if (process.env.APP_ROOT && fs.existsSync(process.env.APP_ROOT)) {
        process.chdir(process.env.APP_ROOT);
      }
    } catch {}
    process.env.HOST = process.env.OMNIFLY_BIND_HOST || '0.0.0.0';
    process.env.ELECTRON_WORKER_PORT = String(freePort);
    process.env.PORT = String(freePort);
    process.env.OMNIFLY_MODE = process.env.OMNIFLY_MODE || 'local';
    if (process.env.OMNIFLY_MODE === 'local') {
      process.env.OMNIFLY_DISABLE_PG = '1';
    }

    mainPort = freePort;

    // Dual-Engine Launcher:
    // Engine 1 (In-Process): Run directly in-process for speed, memory sharing, and standalone operation
    appendBackendLog(`Dual-Engine Launcher: Attempting Engine 1 (In-Process) on port ${freePort}...`);
    try {
      process.env.OMNIFLY_IN_PROCESS_SERVER = '1';
      const serverModule = require(serverScript);
      if (serverModule && typeof serverModule.startServer === 'function') {
        if (typeof serverModule.shutdownServerSafely === 'function') {
          inProcessShutdownFn = serverModule.shutdownServerSafely;
        }
        serverModule.startServer(freePort)
          .then(({ port: boundPort }) => {
            console.log('[Dual-Engine] Local backend started directly in-process on port:', boundPort);
            appendBackendLog(`[Dual-Engine] In-process server listening on port ${boundPort}`);
            mainPort = boundPort;
            callback(boundPort);
          })
          .catch((err) => {
            appendBackendLog(`[Dual-Engine] In-process startServer error: ${err.message}. Switching to Engine 2 (Child Process Fallback)...`);
            console.warn('[Dual-Engine] In-process startServer error, falling back to child process:', err.message);
            delete process.env.OMNIFLY_IN_PROCESS_SERVER;
            spawnBackendProcess(serverScript, freePort, callback);
          });
        return;
      }
    } catch (loadErr) {
      appendBackendLog(`[Dual-Engine] Direct require failed: ${loadErr.message}. Switching to Engine 2 (Child Process Fallback)...`);
      console.warn('[Dual-Engine] Direct require failed, switching to Child Process:', loadErr.message);
      delete process.env.OMNIFLY_IN_PROCESS_SERVER;
    }

    // Engine 2 (Child Process Fallback): Run as independent background worker
    spawnBackendProcess(serverScript, freePort, callback);
  }).catch((err) => {
    console.error('Failed to find a free port:', err);
    dialog.showErrorBox('OmniFly Pro - Critical Error', `فشل العثور على منفذ شبكة متاح:\n${err.message}`);
    app.quit();
  });
}

let serverReady = false;
const backendLogs = [];

function appendBackendLog(line) {
  const text = String(line || '').trim();
  if (!text) return;
  backendLogs.push(text);
  if (backendLogs.length > 40) {
    backendLogs.shift();
  }
  try {
    const logDir = path.join(app.getPath('userData'), 'logs');
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'backend.log'), `[${new Date().toISOString()}] ${text}\n`, 'utf8');
  } catch {}
}

function spawnExecPathBackend(serverScript, port, callback, triggerCallback) {
  const appCwd = process.env.APP_ROOT && fs.existsSync(process.env.APP_ROOT)
    ? process.env.APP_ROOT
    : path.dirname(path.dirname(serverScript));

  const baseEnv = {
    ...process.env,
    NODE_ENV: 'production',
    HOST: process.env.OMNIFLY_BIND_HOST || '0.0.0.0',
    ELECTRON_WORKER_PORT: String(port),
    PORT: String(port),
    OMNIFLY_MODE: process.env.OMNIFLY_MODE || 'local',
    OMNIFLY_DISABLE_PG: (process.env.OMNIFLY_MODE || 'local') === 'local' ? '1' : (process.env.OMNIFLY_DISABLE_PG || '0'),
  };
  delete baseEnv.OMNIFLY_IN_PROCESS_SERVER;
  delete baseEnv.ELECTRON_RUN_AS_NODE;

  let nodeFallbackTriggered = false;

  const trySpawn = (binaryName, extraEnv = {}) => {
    try {
      console.log(`Starting backend via child_process.spawn (${binaryName})...`);
      appendBackendLog(`Starting backend via child_process.spawn (${binaryName})...`);
      const childEnv = { ...baseEnv, ...extraEnv };
      if (binaryName === 'node') {
        delete childEnv.ELECTRON_RUN_AS_NODE;
      }
      const proc = spawn(binaryName, [serverScript], {
        env: childEnv,
        cwd: appCwd,
        stdio: 'pipe',
        windowsHide: true
      });

      if (proc.stdout) {
        proc.stdout.on('data', (d) => {
          const msg = String(d);
          console.log(`[Backend Server]: ${msg}`);
          appendBackendLog(msg);
        });
      }
      if (proc.stderr) {
        proc.stderr.on('data', (d) => {
          const msg = String(d);
          console.error(`[Backend Server Error]: ${msg}`);
          appendBackendLog(`ERR: ${msg}`);
        });
      }
      proc.on('error', (err) => {
        appendBackendLog(`spawn error (${binaryName}): ${err.message}`);
        console.error(`Failed to spawn backend process (${binaryName}):`, err);
        if (binaryName === process.execPath && !serverReady && !nodeFallbackTriggered) {
          nodeFallbackTriggered = true;
          trySpawn('node', {});
        }
      });
      proc.on('exit', (code) => {
        appendBackendLog(`backend process (${binaryName}) exited with code: ${code}`);
        console.warn(`backend process (${binaryName}) exited with code:`, code);
        if (binaryName === process.execPath && !serverReady && !nodeFallbackTriggered) {
          nodeFallbackTriggered = true;
          trySpawn('node', {});
        }
      });

      backendProcess = proc;
      mainPort = port;
      if (triggerCallback) callback(port);
      return true;
    } catch (err) {
      appendBackendLog(`trySpawn (${binaryName}) exception: ${err.message}`);
      if (binaryName === process.execPath && !nodeFallbackTriggered) {
        nodeFallbackTriggered = true;
        return trySpawn('node', {});
      }
      return false;
    }
  };

  return trySpawn(process.execPath, { ELECTRON_RUN_AS_NODE: '1' });
}

function spawnBackendProcess(serverScript, port, callback) {
  const utilityEnv = {
    ...process.env,
    NODE_ENV: 'production',
    HOST: process.env.OMNIFLY_BIND_HOST || '0.0.0.0',
    ELECTRON_WORKER_PORT: String(port),
    PORT: String(port),
    OMNIFLY_MODE: process.env.OMNIFLY_MODE || 'local',
    OMNIFLY_DISABLE_PG: (process.env.OMNIFLY_MODE || 'local') === 'local' ? '1' : (process.env.OMNIFLY_DISABLE_PG || '0'),
  };
  delete utilityEnv.OMNIFLY_IN_PROCESS_SERVER;
  // CRITICAL: Never pass ELECTRON_RUN_AS_NODE=1 to utilityProcess.fork — Chromium passes --type=utility flags that Node rejects
  delete utilityEnv.ELECTRON_RUN_AS_NODE;

  const appCwd = process.env.APP_ROOT && fs.existsSync(process.env.APP_ROOT) ? process.env.APP_ROOT : path.dirname(path.dirname(serverScript));

  // 1. Try modern Electron utilityProcess (available in Electron 22+)
  if (utilityProcess && typeof utilityProcess.fork === 'function') {
    try {
      console.log('Starting backend via Electron utilityProcess...');
      let fallbackTriggered = false;
      backendProcess = utilityProcess.fork(serverScript, [], { env: utilityEnv, cwd: appCwd, stdio: 'pipe' });

      if (backendProcess.stdout) {
        backendProcess.stdout.on('data', (d) => {
          const msg = String(d);
          console.log(`[Backend Server]: ${msg}`);
          appendBackendLog(msg);
        });
      }
      if (backendProcess.stderr) {
        backendProcess.stderr.on('data', (d) => {
          const msg = String(d);
          console.error(`[Backend Server Error]: ${msg}`);
          appendBackendLog(`ERR: ${msg}`);
        });
      }
      backendProcess.on('error', (err) => {
        appendBackendLog(`utilityProcess error: ${err?.message || err}`);
        console.error('utilityProcess error:', err);
      });
      backendProcess.on('exit', (code) => {
        appendBackendLog(`utilityProcess exited with code: ${code}`);
        console.warn('utilityProcess exited with code:', code);
        if (!serverReady && !fallbackTriggered) {
          fallbackTriggered = true;
          backendProcess = null;
          spawnExecPathBackend(serverScript, port, callback, false);
        }
      });

      mainPort = port;
      callback(port);
      return true;
    } catch (uErr) {
      appendBackendLog(`utilityProcess.fork failed: ${uErr.message}`);
      console.warn('utilityProcess.fork failed, trying standalone process.execPath:', uErr.message);
    }
  }

  return spawnExecPathBackend(serverScript, port, callback, true);
}

function checkServerReady(url, callback, attempts = 0) {
  if (attempts > 300) { // 60 seconds tolerance for large local DB recovery/migrations
    const tail = backendLogs.slice(-10).join('\n');
    const detail = tail ? `\n\nآخر تفاصيل السجل:\n${tail}` : '';
    dialog.showErrorBox('OmniFly Pro - Critical Error', `The application local backend server took too long to start (timeout after 60 seconds).${detail}`);
    app.quit();
    return;
  }
  const req = http.get(url, (res) => {
    res.resume();
    if (res.statusCode >= 200 && res.statusCode < 500) {
      serverReady = true;
      callback();
    } else {
      setTimeout(() => checkServerReady(url, callback, attempts + 1), 200);
    }
  });
  req.setTimeout(2000, () => {
    req.destroy();
  });
  req.on('error', () => {
    setTimeout(() => checkServerReady(url, callback, attempts + 1), 200);
  });
}

function createWindow() {
  const appRoot = typeof app.getAppPath === 'function' ? app.getAppPath() : __dirname;
  const preloadCandidates = [
    path.join(__dirname, 'preload.cjs'),
    path.join(appRoot, 'preload.cjs'),
    path.join(process.resourcesPath || '', 'app', 'preload.cjs'),
    path.join(process.resourcesPath || '', 'preload.cjs'),
    path.join(process.cwd(), 'preload.cjs')
  ];
  const preloadPath = preloadCandidates.find(p => fs.existsSync(p)) || path.join(__dirname, 'preload.cjs');

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'OmniFly Pro',
    webPreferences: {
      preload: preloadPath,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false
    },
    show: false,
    autoHideMenuBar: true
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize();
    mainWindow.show();
    
    // افتح أدوات المطورين تلقائياً في بيئة التطوير لتسهيل استكشاف الأخطاء
    if (!app.isPackaged) {
      mainWindow.webContents.openDevTools();
    }
  });

  // إضافة اختصار F12 و Ctrl+Shift+I لفتح أدوات المطورين، و F5 / Ctrl+R للتحديث
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    } else if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) {
      mainWindow.webContents.reload();
      event.preventDefault();
    }
  });

  // التقاط وطباعة أخطاء تحميل الصفحة داخل التطبيق
  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
    console.error(`Page load failed: ${validatedURL} with error ${errorCode} (${errorDescription})`);
    if (errorCode === -102 || errorCode === -105 || errorCode === -106) {
      setTimeout(() => {
        if (mainWindow) {
          mainWindow.loadURL(validatedURL);
        }
      }, 1000);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('close', () => {
    try {
      mainWindow.webContents.executeJavaScript(`
        try {
          sessionStorage.clear();
          localStorage.removeItem("pos_token");
          localStorage.removeItem("token");
        } catch(e) {}
      `).catch(() => {});
    } catch (e) {}
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// IPC HANDLERS: PDF FILE SAVING & SYSTEM INTEGRATION
// ─────────────────────────────────────────────────────────────────────────────
ipcMain.handle('save-pdf', async (event, { html, title, defaultFileName, pageSize = 'A4', landscape = false }) => {
  try {
    const parentWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const cleanDefaultName = (defaultFileName || title || 'OmniFly_Document')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, '_') + '.pdf';

    const defaultDir = app.getPath('documents') || app.getPath('downloads');
    const { canceled, filePath } = await dialog.showSaveDialog(parentWin, {
      title: 'حفظ مستند PDF - تحديد مسار واسم الملف',
      defaultPath: path.join(defaultDir, cleanDefaultName),
      filters: [
        { name: 'ملفات PDF (*.pdf)', extensions: ['pdf'] },
        { name: 'جميع الملفات (*.*)', extensions: ['*'] }
      ],
      properties: ['showOverwriteConfirmation', 'createDirectory']
    });

    if (canceled || !filePath) {
      return { canceled: true };
    }

    // Ensure .pdf extension
    const targetFilePath = filePath.toLowerCase().endsWith('.pdf') ? filePath : `${filePath}.pdf`;

    // Create a hidden offscreen window to render the HTML into clean, high-resolution PDF
    const printWin = new BrowserWindow({
      show: false,
      width: 1200,
      height: 900,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true
      }
    });

    try {
      const fullHtml = html.includes('<!DOCTYPE html>') ? html : `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>${title || 'مستند PDF'}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap');
    @page {
      size: ${pageSize} ${landscape ? 'landscape' : 'portrait'};
      margin: 10mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: 'Tajawal', 'Cairo', 'Segoe UI', Tahoma, sans-serif;
      color: #0f172a;
      background: #ffffff !important;
      margin: 0;
      padding: 10px;
      font-size: 10pt;
      line-height: 1.4;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .no-print { display: none !important; }
    table { width: 100%; border-collapse: collapse; margin: 8px 0; }
    th, td { border: 1px solid #94a3b8 !important; padding: 6px 8px !important; text-align: right !important; }
    th { background-color: #f1f5f9 !important; font-weight: bold !important; color: #0f172a !important; }
  </style>
</head>
<body>
  ${html}
</body>
</html>`;

      await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(fullHtml)}`);
      // Allow brief time for fonts and layouts to settle
      await new Promise(r => setTimeout(r, 450));

      const pdfData = await printWin.webContents.printToPDF({
        pageSize: pageSize,
        landscape: landscape,
        printBackground: true,
        margins: {
          top: 0.4,
          bottom: 0.4,
          left: 0.4,
          right: 0.4
        }
      });

      fs.writeFileSync(targetFilePath, pdfData);
    } finally {
      try {
        if (!printWin.isDestroyed()) {
          printWin.close();
        }
      } catch {}
    }

    return {
      success: true,
      filePath: targetFilePath,
      fileName: path.basename(targetFilePath)
    };
  } catch (err) {
    console.error('save-pdf error in main process:', err);
    return {
      success: false,
      error: err.message || 'فشل حفظ ملف الـ PDF'
    };
  }
});

ipcMain.handle('open-path', async (event, targetPath) => {
  if (!targetPath) return { success: false, error: 'المسار غير محدد' };
  try {
    const res = await shell.openPath(targetPath);
    return { success: !res, error: res };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('show-item-in-folder', async (event, targetPath) => {
  if (!targetPath) return { success: false };
  try {
    shell.showItemInFolder(targetPath);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('select-backup-folder', async (event, defaultPath) => {
  try {
    const parentWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const options = {
      title: 'اختيار مجلد حفظ النسخ الاحتياطية على جهاز الكمبيوتر',
      buttonLabel: 'اختيار هذا المجلد',
      properties: ['openDirectory', 'createDirectory']
    };
    if (defaultPath && typeof defaultPath === 'string' && fs.existsSync(defaultPath)) {
      options.defaultPath = defaultPath;
    }
    const result = await dialog.showOpenDialog(parentWin, options);
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { canceled: true };
    }
    return { canceled: false, folderPath: result.filePaths[0] };
  } catch (e) {
    return { canceled: false, error: e.message || 'تعذر فتح نافذة اختيار المجلد' };
  }
});

ipcMain.handle('open-external', async (event, url) => {
  if (!url) return { success: false };
  try {
    await shell.openExternal(url);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle('print-silent', async (event, printerName) => {
  const webContents = event.sender;
  return new Promise((resolve) => {
    webContents.print(
      {
        silent: true,
        printBackground: true,
        deviceName: printerName ? printerName.trim() : '',
      },
      (success, failureReason) => {
        resolve({ success, failureReason });
      }
    );
  });
});

ipcMain.handle('get-device-identity', async () => {
  const os = require('os');
  const crypto = require('crypto');
  try {
    const dbDir = path.join(app.getPath('userData'), 'data');
    if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });
    const installFile = path.join(dbDir, '.omni-install.json');
    let meta = {};
    if (fs.existsSync(installFile)) {
      try { meta = JSON.parse(fs.readFileSync(installFile, 'utf8')); } catch {}
    }
    if (!meta.installationId) {
      meta.installationId = `INST-${crypto.randomUUID().toUpperCase()}`;
      meta.createdAt = new Date().toISOString();
      fs.writeFileSync(installFile, JSON.stringify(meta, null, 2), 'utf8');
    }
    return {
      installationId: meta.installationId,
      cloudUrl: meta.cloudUrl || process.env.OMNIFLY_CLOUD_URL || '',
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      mode: process.env.OMNIFLY_MODE || 'local'
    };
  } catch (e) {
    return {
      installationId: '',
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      mode: 'local'
    };
  }
});

ipcMain.handle('check-online', async (event, cloudUrl) => {
  try {
    if (!cloudUrl) return { online: false };
    const cleanUrl = String(cloudUrl).trim().replace(/\/+$/, '');
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 4000);
    try {
      const res = await fetch(`${cleanUrl}/api/health`, { signal: ctrl.signal });
      return { online: res.ok };
    } finally {
      clearTimeout(tid);
    }
  } catch {
    return { online: false };
  }
});

ipcMain.handle('get-lan-client-config', async () => {
  try {
    const cfgPath = path.join(app.getPath('userData'), 'lan-client-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    }
  } catch {}
  return null;
});

ipcMain.handle('save-lan-client-config', async (event, cfg) => {
  try {
    const cfgPath = path.join(app.getPath('userData'), 'lan-client-config.json');
    if (!cfg) {
      if (fs.existsSync(cfgPath)) fs.unlinkSync(cfgPath);
      return { ok: true };
    }
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('discover-lan-servers', async () => {
  return new Promise((resolve) => {
    const discovered = [];
    const sock = dgram.createSocket('udp4');
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      try { sock.close(); } catch {}
      resolve(discovered);
    };
    sock.on('error', () => finish());
    sock.on('message', (msg, rinfo) => {
      try {
        const data = JSON.parse(msg.toString('utf8'));
        if (data && data.type === 'OMNIFLY_SERVER_OFFER') {
          discovered.push({ ...data, remoteAddress: rinfo.address });
        }
      } catch {}
    });
    sock.bind(() => {
      try {
        sock.setBroadcast(true);
        const probe = Buffer.from(JSON.stringify({ type: 'OMNIFLY_DISCOVER_SERVER' }), 'utf8');
        sock.send(probe, 0, probe.length, 41234, '255.255.255.255');
      } catch {}
      setTimeout(finish, 1800);
    });
  });
});

function getOsUsernameSafe() {
  try {
    return os.userInfo().username || process.env.USERNAME || process.env.USER || '';
  } catch {
    return process.env.USERNAME || process.env.USER || '';
  }
}

function startLanClientAgent(launchOpts) {
  const clientIdentity = {
    app: 'OmniFlyProClient',
    hostname: os.hostname(),
    osPlatform: `${os.platform()} ${os.arch()}`,
    osUser: getOsUsernameSafe(),
    clientVersion: '2.0.0-LAN',
    deviceId: (launchOpts && launchOpts.deviceId) || '',
  };

  if (!clientAgentHttpServer) {
    try {
      const srv = http.createServer((req, res) => {
        if (req.url === '/omnifly-client/identity' || req.url === '/health') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(clientIdentity));
          return;
        }
        res.writeHead(404);
        res.end('Not found');
      });
      srv.on('error', (err) => {
        console.warn('[LAN Client Agent] HTTP :34567 notice:', err && err.message);
      });
      srv.listen(34567, '0.0.0.0', () => {
        console.log('[LAN Client Agent] Identity server listening on :34567');
      });
      clientAgentHttpServer = srv;
    } catch {}
  }

  if (!clientAgentUdpSocket) {
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', () => {
        try { sock.close(); } catch {}
        clientAgentUdpSocket = null;
      });
      sock.on('message', (msg, rinfo) => {
        try {
          const parsed = JSON.parse(msg.toString('utf8').trim());
          if (parsed && parsed.type === 'OMNIFLY_SERVER_PROBE') {
            const reply = Buffer.from(
              JSON.stringify({
                type: 'OMNIFLY_CLIENT_ANNOUNCE',
                hostname: clientIdentity.hostname,
                osPlatform: clientIdentity.osPlatform,
                osUser: clientIdentity.osUser,
                clientVersion: clientIdentity.clientVersion,
                clientPort: 34567,
              }),
              'utf8'
            );
            sock.send(reply, 0, reply.length, rinfo.port || 41234, rinfo.address, () => {});
          }
        } catch {}
      });
      sock.bind(41234, () => {
        try { sock.setBroadcast(true); } catch {}
      });
      clientAgentUdpSocket = sock;
    } catch {}
  }
}

function stopLanClientAgent() {
  if (clientAgentHttpServer) {
    try { clientAgentHttpServer.close(); } catch {}
    clientAgentHttpServer = null;
  }
  if (clientAgentUdpSocket) {
    try { clientAgentUdpSocket.close(); } catch {}
    clientAgentUdpSocket = null;
  }
}

function buildOfflineClientHtml(targetUrl) {
  const checkedTime = new Date().toLocaleTimeString('ar-SA');
  return `<!DOCTYPE html><html dir="rtl" lang="ar"><head><meta charset="UTF-8"><title>OmniFly Pro Client</title><style>body{font-family:Segoe UI,Tahoma,sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px}.card{background:#1e293b;border:2px solid #f59e0b;border-radius:20px;max-width:480px;width:100%;padding:28px;text-align:center}h1{margin:0 0 12px;font-size:20px;color:#fbbf24}p{font-size:13px;line-height:1.7;color:#cbd5e1}.meta{font-size:11px;color:#94a3b8;margin-top:8px}button{margin-top:16px;background:#f59e0b;color:#0f172a;border:none;border-radius:10px;padding:10px 22px;font-weight:900;cursor:pointer}</style></head><body><div class="card"><h1>تعذر الاتصال بخادم OmniFly Pro</h1><p>يرجى التأكد من تشغيل الجهاز الرئيسي ومن اتصالك بنفس الشبكة المحلية (${targetUrl || 'Main Server'})، ثم حاول مرة أخرى.</p><div class="meta">آخر فحص للاتصال: ${checkedTime}</div><button onclick="location.reload()">إعادة المحاولة</button></div></body></html>`;
}

function loadClientPortalWithFallback(serverUrl, deviceId) {
  const clientUrl = `${serverUrl}/client${deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : ''}`;
  const req = http.get(`${serverUrl}/api/lan/server-info`, (res) => {
    res.resume();
    if (mainWindow) mainWindow.loadURL(clientUrl);
  });
  req.setTimeout(3500, () => req.destroy());
  req.on('error', () => {
    if (mainWindow) {
      mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildOfflineClientHtml(serverUrl))}`);
    }
  });
}

function runApp() {
  app.whenReady().then(async () => {
    try {
      const { session } = require('electron');
      if (session && session.defaultSession) {
        await session.defaultSession.clearStorageData({
          storages: ['cookies', 'serviceworkers', 'cachestorage']
        });
      }
    } catch (e) {}

    const launchOpts = parseLanClientLaunchOptions();
    if (launchOpts.isClient && launchOpts.serverUrl) {
      // CLIENT MODE: Zero local SQLite DB & Zero local backend server — connects directly to Main Server
      startLanClientAgent(launchOpts);
      createWindow();
      loadClientPortalWithFallback(launchOpts.serverUrl, launchOpts.deviceId);
      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createWindow();
          loadClientPortalWithFallback(launchOpts.serverUrl, launchOpts.deviceId);
        }
      });
      return;
    }

    // MAIN SERVER MODE: Start centralized SQLite + Express API + Frontend & listen on LAN (0.0.0.0)
    startBackend((port) => {
      checkServerReady(`http://127.0.0.1:${port}/api/health`, () => {
        createWindow();
        if (mainWindow) {
          mainWindow.loadURL(`http://127.0.0.1:${port}/login`);
        }
      });
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
        if (mainWindow) {
          mainWindow.loadURL(`http://127.0.0.1:${mainPort}/login`);
        }
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
