// Proceso principal de Electron: arranca el proxy, persiste la configuración y habla con la UI.
const {
  app, BrowserWindow, ipcMain, dialog, Menu, clipboard, shell, nativeImage,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { CertificateAuthority } = require('./ca');
const { ProxyServer } = require('./proxy');
const system = require('./system');
const android = require('./android');
const scenarios = require('./scenarios');

// Dispositivos Android a los que les pusimos el proxy: se lo sacamos al salir para no dejarlos sin internet
const androidOwned = new Set();
// Dispositivos con la app Proxyboy VPN activa: la apagamos al salir
const androidVpnOwned = new Set();

let win;
const ICON = path.join(__dirname, 'assets', 'icon.png');
app.setName('Proxyboy');

// Una sola instancia: si se abre de nuevo (ej. desde el ícono), se muestra la ventana existente
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}
let proxy;
let ca;
let systemProxyOwned = false; // solo lo desactivamos al salir si lo activamos nosotros
const pending = { added: [], updated: new Map() };

const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
const defaults = {
  port: 9090,
  sslProxyingEnabled: true,
  sslProxyAll: false,
  sslHosts: [],
  sslApps: [],
  verifyUpstreamTLS: true,
  http2: true,
  mapLocalRules: [],
  mapRemoteRules: [],
  blockRules: [],
  breakpointRules: [],
  scriptRules: [],
  autoSystemProxy: true, // al abrir Proxyboy se activa el proxy del sistema (como Proxyman)
  activeScenario: null, // "casuística/escenario" de la carpeta de escenarios
};
let settings = { ...defaults };

function loadSettings() {
  try { settings = { ...defaults, ...JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) }; } catch { /* primera vez */ }
  // Migración única: antes venía apagado por defecto; lo encendemos una vez y después se respeta lo que elija el usuario
  const migrations = settings.migrations || {};
  if (!migrations.autoSystemProxyOn) {
    settings.autoSystemProxy = true;
    settings.migrations = { ...migrations, autoSystemProxyOn: true };
    try { saveSettings(); } catch { /* se guarda en el próximo cambio */ }
  }
}
function saveSettings() {
  fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2));
}

function applySettingsToProxy() {
  proxy.updateSettings({
    sslProxyingEnabled: settings.sslProxyingEnabled,
    sslProxyAll: settings.sslProxyAll,
    sslHosts: settings.sslHosts,
    sslApps: settings.sslApps,
    verifyUpstreamTLS: settings.verifyUpstreamTLS,
    http2: settings.http2,
  });
  proxy.setRules({
    // Las reglas del escenario activo van primero: tienen prioridad sobre las Map Local propias
    mapLocal: [...activeScenarioRules(), ...settings.mapLocalRules],
    mapRemote: settings.mapRemoteRules,
    block: settings.blockRules,
    breakpoints: settings.breakpointRules,
    scripts: settings.scriptRules,
  });
}

// ---------------- Escenarios ----------------
// Archivos JSON: cada uno es una casuística con varios escenarios (ver scenarios.js).
// Corriendo desde el repo se usa su carpeta `scenarios/`: solo los `ejemplo-*.json` se versionan y el resto
// queda en el .gitignore, así los escenarios propios no terminan en un commit. Empaquetada, <userData>/scenarios.
// No alcanza con `app.isPackaged`: la app de Aplicaciones que instala `npm run install-app` es un bundle de Electron
// (isPackaged = true) que carga el código del repo, así que se mira si el código está dentro de un checkout de git.
const REPO_DIR = path.join(__dirname, '..', '..');
const runningFromRepo = fs.existsSync(path.join(REPO_DIR, '.git'));
const scenariosDir = () => (runningFromRepo
  ? path.join(REPO_DIR, 'scenarios')
  : path.join(app.getPath('userData'), 'scenarios'));
let scenarioGroups = [];
let scenarioErrors = [];
let scenarioWatcher = null;
let scenarioReloadTimer = null;

function reloadScenarios() {
  ({ groups: scenarioGroups, errors: scenarioErrors } = scenarios.loadScenarioDir(scenariosDir()));
  // Si el escenario activo ya no existe (se borró o renombró el archivo), queda sin escenario
  if (settings.activeScenario && !scenarios.findScenario(scenarioGroups, settings.activeScenario)) {
    settings.activeScenario = null;
    saveSettings();
  }
}

function activeScenarioRules() {
  const found = scenarios.findScenario(scenarioGroups, settings.activeScenario);
  return found ? scenarios.toMapLocalRules(found.group, found.scenario) : [];
}

function activeScenarioLabel() {
  const found = scenarios.findScenario(scenarioGroups, settings.activeScenario);
  return found ? `${found.group.name} › ${found.scenario.name}` : null;
}

function setActiveScenario(key) {
  settings.activeScenario = key;
  saveSettings();
  applySettingsToProxy();
  buildMenu();
  broadcastState();
}

// Recarga sola cuando se agregan o editan archivos en la carpeta
function watchScenarios() {
  fs.mkdirSync(scenariosDir(), { recursive: true });
  if (scenarioWatcher) return;
  try {
    scenarioWatcher = fs.watch(scenariosDir(), () => {
      clearTimeout(scenarioReloadTimer);
      scenarioReloadTimer = setTimeout(() => { reloadScenarios(); applySettingsToProxy(); buildMenu(); broadcastState(); }, 300);
    });
  } catch { /* sin watch: queda "Recargar" en el menú */ }
}

async function importScenarios() {
  const res = await dialog.showOpenDialog(win, {
    title: 'Importar escenarios',
    filters: [{ name: 'Escenarios', extensions: ['json'] }],
    properties: ['openFile', 'multiSelections'],
  });
  if (res.canceled) return;
  const failed = [];
  for (const file of res.filePaths) {
    try {
      scenarios.validateGroup(JSON.parse(fs.readFileSync(file, 'utf8')), file);
      fs.copyFileSync(file, path.join(scenariosDir(), path.basename(file)));
    } catch (e) {
      failed.push(`${path.basename(file)}: ${e.message}`);
    }
  }
  reloadScenarios();
  applySettingsToProxy();
  buildMenu();
  if (failed.length) dialog.showErrorBox('No se pudieron importar algunos escenarios', failed.join('\n'));
}

function scenariosMenu() {
  const active = settings.activeScenario;
  const items = [
    { label: 'Sin escenario', type: 'radio', checked: !active, click: () => setActiveScenario(null) },
  ];
  for (const g of scenarioGroups) {
    items.push({ type: 'separator' }, { label: g.name, enabled: false });
    for (const s of g.scenarios) {
      const key = `${g.id}/${s.id}`;
      items.push({
        label: s.name, sublabel: s.description || undefined, type: 'radio', checked: active === key, click: () => setActiveScenario(key),
      });
    }
  }
  if (scenarioErrors.length) {
    items.push({ type: 'separator' }, {
      label: `⚠︎ ${scenarioErrors.length} archivo(s) con errores…`,
      click: () => dialog.showErrorBox('Escenarios con errores', scenarioErrors.map((e) => `${path.basename(e.file)}: ${e.message}`).join('\n')),
    });
  }
  items.push(
    { type: 'separator' },
    { label: 'Importar escenarios…', click: () => importScenarios() },
    { label: 'Abrir carpeta de escenarios', click: () => shell.openPath(scenariosDir()) },
    { label: 'Recargar', accelerator: 'CmdOrCtrl+Alt+E', click: () => { reloadScenarios(); applySettingsToProxy(); buildMenu(); } },
  );
  const label = activeScenarioLabel();
  return { label: label ? `Escenario: ${label}` : 'Escenarios', submenu: items };
}

// ---------------- Íconos .icns (macOS) ----------------
// nativeImage no lee .icns: lo convertimos una vez a PNG con `sips` (incluido en macOS) y lo cacheamos
function icnsToDataURL(icns) {
  const dir = path.join(app.getPath('userData'), 'icon-cache');
  const out = path.join(dir, `${require('crypto').createHash('sha1').update(icns).digest('hex')}.png`);
  const load = () => {
    const img = nativeImage.createFromPath(out);
    return img.isEmpty() ? null : img.toDataURL();
  };
  if (fs.existsSync(out)) return Promise.resolve(load());
  fs.mkdirSync(dir, { recursive: true });
  return new Promise((resolve) => {
    require('child_process').execFile('sips', ['-s', 'format', 'png', '--resampleHeightWidthMax', '64', icns, '--out', out],
      { timeout: 5000 }, (err) => resolve(err ? null : load()));
  });
}

// ---------------- Breakpoints ----------------
// El proxy espera la decisión del usuario; la UI muestra un editor y responde por IPC.
const pendingBreakpoints = new Map();
let nextBreakpointId = 1;
function handleBreakpoint(bp) {
  if (!win || win.isDestroyed()) return Promise.resolve({ action: 'execute' });
  return new Promise((resolve) => {
    const bpId = nextBreakpointId++;
    pendingBreakpoints.set(bpId, resolve);
    win.webContents.send('breakpoint', { ...bp, bpId });
    if (win.isMinimized()) win.restore();
    win.show();
    if (process.platform === 'darwin' && app.dock) app.dock.bounce('informational');
  });
}
function releaseAllBreakpoints() {
  for (const resolve of pendingBreakpoints.values()) resolve({ action: 'execute' });
  pendingBreakpoints.clear();
}

async function startProxy(preferredPort) {
  // Si el puerto está ocupado probamos los siguientes
  for (let p = preferredPort; p < preferredPort + 20; p++) {
    proxy.port = p;
    try {
      return await proxy.start();
    } catch (e) {
      if (e.code !== 'EADDRINUSE') throw e;
    }
  }
  throw new Error(`No hay puertos libres desde ${preferredPort}`);
}

// Enviamos los flows a la UI en lotes para no saturar el IPC
setInterval(() => {
  if (!win || win.isDestroyed()) return;
  if (!pending.added.length && !pending.updated.size) return;
  win.webContents.send('flows', { added: pending.added, updated: [...pending.updated.values()] });
  pending.added = [];
  pending.updated.clear();
}, 100);

async function state() {
  return {
    port: proxy.port,
    running: !!proxy.running,
    recording: proxy.settings.recording,
    settings,
    platform: process.platform,
    caPath: ca.caCertPath,
    caFingerprint: ca.caFingerprint,
    caCommonName: ca.caCert.subject.getField('CN').value,
    caTrusted: await system.isCertificateTrusted(ca.caCertPath, ca.caCert.subject.getField('CN').value),
    simulators: await system.bootedSimulators(),
    simulatorsWithCert: settings.simulatorsWithCert || [],
    androidDevices: await android.listDevices(proxy.port), // null si no hay SDK de Android
    androidWithCert: settings.androidWithCert || [],
    systemProxy: await system.isSystemProxyEnabled(proxy.port),
    activeScenario: activeScenarioLabel(),
    ips: system.localIPs(),
  };
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 900,
    minHeight: 500,
    title: 'Proxyboy',
    icon: ICON,
    backgroundColor: '#1e1e1e',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  // Modo de verificación (desarrollo): PROXYBOY_STEPS='[{"js":"...","shot":"/ruta.png"}]'
  // ejecuta cada paso en la UI, guarda capturas y cierra la app.
  if (process.env.PROXYBOY_STEPS) {
    win.webContents.on('console-message', (_e, level, msg) => console.log('[renderer]', msg));
    setTimeout(async () => {
      for (const step of JSON.parse(process.env.PROXYBOY_STEPS)) {
        const target = step.win ? auxWindows.get(step.win) : win;
        if (step.js && target) await target.webContents.executeJavaScript(step.js).catch((e) => console.log('step error', e));
        // Teclas reales: [{"keyCode":"A","modifiers":["meta"]}, {"keyCode":"Backspace"}]
        for (const k of step.keys || []) {
          for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: k.keyCode, modifiers: k.modifiers || [] });
          await new Promise((r) => setTimeout(r, 150));
        }
        await new Promise((r) => setTimeout(r, step.wait || 700));
        if (step.shot) {
          fs.writeFileSync(step.shot, (await (target || win).webContents.capturePage()).toPNG());
          console.log('screenshot saved', step.shot);
        }
      }
      app.exit(0);
    }, Number(process.env.PROXYBOY_DELAY || 6000));
  }
  win.on('closed', () => {
    releaseAllBreakpoints(); win = null;
    for (const w of auxWindows.values()) if (!w.isDestroyed()) w.close();
  });
  win.webContents.on('did-start-navigation', releaseAllBreakpoints);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

// ---------- Ventanas secundarias (Reglas, Certificado, SSL, Request, Comparar) ----------
// Son ventanas del sistema: se pueden mover por toda la pantalla, incluso a otro monitor.
// Cargan la misma UI en modo "aux" y abren directamente el editor pedido.
const auxWindows = new Map(); // kind -> BrowserWindow
const AUX_SIZE = {
  rules: [1040, 820, 'Reglas'], cert: [820, 860, 'Certificado'], ssl: [660, 640, 'SSL Proxying'],
  compose: [860, 720, 'Request'], diff: [1100, 820, 'Comparar'],
};
function openAuxWindow(kind, args = []) {
  if (!AUX_SIZE[kind]) return;
  const existing = auxWindows.get(kind);
  if (existing && !existing.isDestroyed()) {
    // Ya está abierta: le pasamos los nuevos datos (ej. una regla nueva desde el menú contextual)
    existing.webContents.send('aux-open', args);
    if (existing.isMinimized()) existing.restore();
    existing.show(); existing.focus();
    return;
  }
  const [width, height, title] = AUX_SIZE[kind];
  const w = new BrowserWindow({
    width, height, minWidth: 480, minHeight: 360, title, icon: ICON, backgroundColor: '#1e1e1e', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  auxWindows.set(kind, w);
  w.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), { query: { aux: kind, args: JSON.stringify(args) } });
  w.once('ready-to-show', () => w.show());
  w.on('page-title-updated', (e) => e.preventDefault());
  w.on('closed', () => { if (auxWindows.get(kind) === w) auxWindows.delete(kind); });
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  if (process.env.PROXYBOY_STEPS) w.webContents.on('console-message', (_e, level, msg) => console.log(`[${kind}]`, msg));
}

// Avisa a todas las ventanas que cambió la configuración (menos a la que hizo el cambio)
function broadcastState(sender) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed() && w.webContents !== sender) w.webContents.send('state-changed');
  }
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const send = (cmd) => () => win && win.webContents.send('command', cmd);
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'Archivo',
      submenu: [
        { label: 'Nuevo request…', accelerator: 'CmdOrCtrl+N', click: send('compose') },
        { label: 'Exportar HAR…', accelerator: 'CmdOrCtrl+S', click: send('export-har') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Proxy',
      submenu: [
        { label: 'Grabar / Pausar', accelerator: 'CmdOrCtrl+R', click: send('toggle-recording') },
        { label: 'Limpiar sesión', accelerator: 'CmdOrCtrl+K', click: send('clear') },
        { type: 'separator' },
        { label: 'Proxy del sistema', accelerator: 'CmdOrCtrl+Shift+P', click: send('toggle-system-proxy') },
        { label: 'SSL Proxying…', click: send('settings') },
        { label: 'Reglas…', accelerator: 'CmdOrCtrl+Alt+L', click: send('rules') },
        { label: 'Breakpoints…', accelerator: 'CmdOrCtrl+Alt+B', click: send('rules:breakpointRules') },
        { label: 'Scripts…', accelerator: 'CmdOrCtrl+Alt+I', click: send('rules:scriptRules') },
        { label: 'Map Remote…', accelerator: 'CmdOrCtrl+Alt+R', click: send('rules:mapRemoteRules') },
        { label: 'Certificado…', click: send('certificate') },
      ],
    },
    scenariosMenu(),
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------- IPC ----------------
function registerIPC() {
  ipcMain.handle('state', () => state());
  ipcMain.handle('flows:all', () => [...proxy.flows.values()].map((f) => proxy.summary(f)));
  ipcMain.handle('flows:detail', (_e, id) => proxy.detail(id));
  ipcMain.handle('flows:clear', () => { proxy.clear(); pending.added = []; pending.updated.clear(); });
  ipcMain.handle('flows:delete', (_e, ids) => { for (const id of ids) proxy.flows.delete(id); });
  ipcMain.handle('recording:set', (_e, on) => { proxy.updateSettings({ recording: !!on }); return on; });

  ipcMain.handle('window:open', (_e, kind, args) => openAuxWindow(kind, args));
  ipcMain.handle('settings:update', async (e, patch) => {
    const portChanged = patch.port && Number(patch.port) !== proxy.port;
    settings = { ...settings, ...patch };
    saveSettings();
    applySettingsToProxy();
    if (portChanged) {
      const wasSystem = await system.isSystemProxyEnabled(proxy.port);
      await proxy.stop();
      await startProxy(Number(settings.port));
      if (wasSystem) await system.enableSystemProxy(proxy.port);
    }
    broadcastState(e.sender);
    return state();
  });

  ipcMain.handle('system-proxy:set', async (e, on) => {
    if (on) { await system.enableSystemProxy(proxy.port); systemProxyOwned = true; } else { await system.disableSystemProxy(); systemProxyOwned = false; }
    broadcastState(e.sender);
    return state();
  });

  ipcMain.handle('cert:install', async (e) => {
    await system.installCertificate(ca.caCertPath);
    broadcastState(e.sender);
    return state();
  });
  ipcMain.handle('cert:export', async () => {
    const { filePath, canceled } = await dialog.showSaveDialog(win, { defaultPath: 'proxyboy-ca.pem' });
    if (canceled || !filePath) return false;
    fs.writeFileSync(filePath, ca.caCertPem);
    return true;
  });
  ipcMain.handle('cert:reveal', () => shell.showItemInFolder(ca.caCertPath));
  ipcMain.handle('sim:install-cert', async (_e, udids) => {
    const done = [];
    const failed = [];
    for (const udid of udids) {
      try { await system.installCertInSimulator(udid, ca.caCertPath); done.push(udid); } catch (e) { failed.push({ udid, error: e.message }); }
    }
    settings.simulatorsWithCert = [...new Set([...(settings.simulatorsWithCert || []), ...done])];
    saveSettings();
    return { done, failed };
  });
  ipcMain.handle('sim:restart-app', (_e, udid, bundleId) => system.restartSimulatorApp(udid, bundleId));
  ipcMain.handle('app:direct', async (_e, appId) => {
    const info = proxy.apps.get(appId);
    if (!info || info.source !== 'process' || info.android) return null;
    const r = await require('./procinfo').directConnections(info, proxy.port);
    return { count: r.remotes.length, remotes: [...new Set(r.remotes)].slice(0, 6), running: r.pids.length > 0 };
  });
  ipcMain.handle('android:setup', async (_e, serial) => {
    const r = await android.setup(serial, proxy.port, ca.caCertPath);
    androidOwned.add(serial);
    settings.androidWithCert = [...new Set([...(settings.androidWithCert || []), serial])];
    saveSettings();
    return r;
  });
  ipcMain.handle('android:clear', async (_e, serial) => {
    await android.clearProxy(serial, proxy.port);
    androidOwned.delete(serial);
  });
  ipcMain.handle('android:vpn-start', async (_e, serial, deviceName) => {
    const r = await android.startVpn(serial, proxy.port, ca.caCertPath, deviceName);
    androidVpnOwned.add(serial);
    settings.androidWithCert = [...new Set([...(settings.androidWithCert || []), serial])];
    saveSettings();
    return r;
  });
  ipcMain.handle('android:vpn-stop', async (_e, serial) => {
    await android.stopVpn(serial, proxy.port);
    androidVpnOwned.delete(serial);
  });

  // Íconos de apps: PNG del bundle (apps del simulador iOS) o ícono del sistema (apps de macOS / .exe de Windows)
  const iconCache = new Map();
  ipcMain.handle('app:icon', async (_e, id) => {
    if (iconCache.has(id)) return iconCache.get(id);
    const info = proxy.apps.get(id);
    let url = null;
    try {
      if (info && info.iconFile) {
        const img = nativeImage.createFromPath(info.iconFile);
        if (!img.isEmpty()) url = img.resize({ width: 32, height: 32, quality: 'best' }).toDataURL();
      }
      if (!url && info && info.icnsFile) url = await icnsToDataURL(info.icnsFile);
      // En Windows/Linux el sistema devuelve el ícono real del .exe; en macOS devuelve uno genérico
      if (!url && info && info.exe && process.platform !== 'darwin') url = (await app.getFileIcon(info.exe, { size: 'normal' })).toDataURL();
    } catch { /* sin ícono */ }
    if (info) iconCache.set(id, url);
    return url;
  });

  ipcMain.handle('breakpoint:resolve', (_e, bpId, decision) => {
    const resolve = pendingBreakpoints.get(bpId);
    if (resolve) { pendingBreakpoints.delete(bpId); resolve(decision); }
  });
  ipcMain.handle('breakpoint:pending', () => pendingBreakpoints.size);

  ipcMain.handle('request:send', (_e, req) => proxy.sendRequest(req));

  ipcMain.handle('har:export', async (_e, ids) => {
    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      defaultPath: `proxyboy-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.har`,
      filters: [{ name: 'HAR', extensions: ['har'] }],
    });
    if (canceled || !filePath) return false;
    fs.writeFileSync(filePath, JSON.stringify(proxy.toHAR(ids), null, 2));
    return true;
  });

  ipcMain.handle('body:save', async (_e, { base64, name }) => {
    const { filePath, canceled } = await dialog.showSaveDialog(win, { defaultPath: name || 'body.bin' });
    if (canceled || !filePath) return false;
    fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));
    return true;
  });

  ipcMain.handle('clipboard:write', (_e, text) => clipboard.writeText(text));
}

app.whenReady().then(async () => {
  if (!app.hasSingleInstanceLock()) return;
  if (process.platform === 'darwin' && app.dock) app.dock.setIcon(ICON);
  loadSettings();
  watchScenarios();
  reloadScenarios();
  ca = new CertificateAuthority(app.getPath('userData'));
  proxy = new ProxyServer({ ca, port: settings.port });
  applySettingsToProxy();
  proxy.on('flow', (f) => pending.added.push(f));
  proxy.on('flow-update', (f) => pending.updated.set(f.id, f));
  proxy.onBreakpoint = handleBreakpoint;
  await startProxy(settings.port);
  if (settings.autoSystemProxy) {
    try { await system.enableSystemProxy(proxy.port); systemProxyOwned = true; } catch { /* el usuario puede cancelar */ }
  } else if (await system.isSystemProxyEnabled(proxy.port)) {
    // Quedó activo de una sesión anterior que se cerró mal: lo tomamos como nuestro para restaurarlo al salir
    systemProxyOwned = true;
  }
  // Emuladores que quedaron apuntando a Proxyboy de una sesión anterior: los restauramos al salir
  try {
    for (const d of (await android.listDevices(proxy.port)) || []) {
      if (d.usingProxyboy) androidOwned.add(d.serial);
      if (d.vpnActive) androidVpnOwned.add(d.serial);
    }
  } catch { /* sin adb */ }
  registerIPC();
  buildMenu();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

let quitting = false;
app.on('before-quit', async (e) => {
  if (quitting || (!systemProxyOwned && !androidOwned.size && !androidVpnOwned.size)) return;
  // Restauramos el proxy del sistema y el de los dispositivos Android para no dejarlos sin internet
  e.preventDefault();
  quitting = true;
  if (systemProxyOwned) { try { await system.disableSystemProxy(); } catch { /* ignorar */ } }
  await Promise.all([
    ...[...androidOwned].map((serial) => android.clearProxy(serial, proxy.port).catch(() => {})),
    ...[...androidVpnOwned].map((serial) => android.stopVpn(serial, proxy.port).catch(() => {})),
  ]);
  app.quit();
});

// Ctrl+C en la terminal, cerrar la terminal o `kill`: salimos ordenadamente para que before-quit
// restaure el proxy del sistema (si no, el usuario queda sin internet apuntando a un proxy muerto)
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    if (quitting) return;
    app.quit();
    // Si algo traba el cierre, forzamos la salida después de restaurar (o intentar restaurar)
    setTimeout(() => app.exit(0), 8000).unref();
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
