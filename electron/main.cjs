const { app, BrowserWindow, Tray, Menu, nativeImage, dialog, shell } = require("electron");
const http = require("http");
const path = require("path");

let mainWindow = null;
let tray = null;
let runningGateway = null;

// Prevent duplicate Electron instances (e.g. when previous window hid to tray on close)
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function probeExistingModelGate(host, port) {
  return new Promise((resolve) => {
    const req = http.get(
      {
        host: host === "0.0.0.0" ? "127.0.0.1" : host,
        port,
        path: "/admin/health",
        timeout: 600
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          try {
            const data = JSON.parse(raw);
            if (
              res.statusCode === 200 &&
              data &&
              data.status === "ok" &&
              typeof data.signature_cache_size === "number"
            ) {
              resolve(data);
              return;
            }
          } catch (_) {}
          resolve(null);
        });
      }
    );
    req.on("error", () => resolve(null));
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
  });
}

async function bootOrAttachGateway() {
  const envHost = process.env.MODELGATE_HOST || "127.0.0.1";
  const envPort = process.env.MODELGATE_PORT ? Number(process.env.MODELGATE_PORT) : undefined;
  const probePort = envPort || 8787;

  // 1. If a headless `npm start` ModelGate gateway is already running on this port, attach directly!
  const existing = await probeExistingModelGate(envHost, probePort);
  if (existing) {
    console.log(
      `[ModelGate Desktop] Attached to already-running ModelGate gateway at 127.0.0.1:${
        existing.listen_port || probePort
      }`
    );
    return {
      port: existing.listen_port || probePort,
      external: true
    };
  }

  // 2. Otherwise start embedded gateway; if another app (e.g. Wrangler) holds 8787, auto-fallback to 8788+
  const { startGatewayServer } = require(path.join(
    __dirname,
    "..",
    "dist-server",
    "index.js"
  ));
  runningGateway = await startGatewayServer({
    host: envHost,
    port: envPort,
    autoFallbackPort: true,
    staticDir: path.join(__dirname, "..", "dist-web")
  });
  return {
    port: runningGateway.port,
    external: false
  };
}

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: `ModelGate Desktop (127.0.0.1:${port})`,
    backgroundColor: "#171717",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // Always open external OAuth login URLs (Google / OpenAI) in the user's real system browser
  // (Safari / Chrome / Arc) instead of an isolated Electron child webview!
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.loadURL(`http://127.0.0.1:${port}`);

  mainWindow.on("close", (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function createTray(port) {
  try {
    const icon = nativeImage.createEmpty();
    tray = new Tray(icon);
    tray.setToolTip(`ModelGate Gateway (127.0.0.1:${port})`);
    const menu = Menu.buildFromTemplate([
      {
        label: `打开 ModelGate 控制台 (127.0.0.1:${port})`,
        click: () => {
          if (mainWindow) {
            mainWindow.show();
            mainWindow.focus();
          }
        }
      },
      {
        label: "立即还原被接管的 Codex / Claude 配置",
        click: () => {
          try {
            const { restoreAllClientTakeovers } = require(path.join(
              __dirname,
              "..",
              "dist-server",
              "clientTakeover.js"
            ));
            restoreAllClientTakeovers();
          } catch (err) {
            console.error("[ModelGate] Tray restore failed:", err);
          }
        }
      },
      { type: "separator" },
      {
        label: "退出 ModelGate (自动还原客户端配置)",
        click: () => {
          app.isQuitting = true;
          app.quit();
        }
      }
    ]);
    tray.setContextMenu(menu);
    tray.on("double-click", () => {
      if (mainWindow) mainWindow.show();
    });
  } catch (err) {
    console.warn("[ModelGate] Tray init skipped:", err);
  }
}

if (gotSingleInstanceLock) {
  app.whenReady().then(async () => {
    try {
      const gw = await bootOrAttachGateway();
      createWindow(gw.port);
      createTray(gw.port);
    } catch (err) {
      dialog.showErrorBox(
        "ModelGate 启动失败",
        `无法启动本地网关服务：${err && err.message ? err.message : String(err)}`
      );
      app.isQuitting = true;
      app.quit();
    }
  });

  app.on("activate", () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.on("before-quit", async () => {
    app.isQuitting = true;
    if (runningGateway) {
      try {
        await runningGateway.close();
      } catch (_) {}
      runningGateway = null;
    }
  });
}
