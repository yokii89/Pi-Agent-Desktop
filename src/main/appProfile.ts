import fs from "node:fs";
import { app } from "electron";

// 单实例锁以 userData 为边界；开发态必须在其他应用模块加载前与安装版隔离。
// 显式指定的目录用于并行调试，通知协议重启时也会走相同的默认目录。
if (!app.isPackaged && !app.commandLine.hasSwitch("user-data-dir")) {
  const userData = `${app.getPath("userData")}-development`;
  fs.mkdirSync(userData, { recursive: true });
  app.setPath("userData", userData);
}
