const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("modelgateDesktop", {
  isDesktop: true,
  platform: process.platform
});
