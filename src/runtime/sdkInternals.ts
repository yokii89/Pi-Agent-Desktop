/**
 * 1.10.0 未从包根导出独立 HTML 渲染器和 MCP 连接器。只在此处适配这两个随包模块；
 * src/runtime 与 dist/runtime 到安装目录的层级一致，保留原生 ESM 与上游类型检查。
 * 不能从用户项目解析、执行 CLI 入口或在失败时退回外部命令。升级必须复跑两种 Electron 验证。
 */
export function loadHtmlExporter() {
  return import(
    "../../node_modules/@earendil-works/pi-coding-agent/dist/core/export-html/index.js"
  );
}

/** 探测只需配置解析与连接，不加载会话扩展或 CLI 参数解析器。 */
export function loadMcpModules() {
  return Promise.all([
    import("../../node_modules/@earendil-works/pi-coding-agent/dist/extensions/mcp/config.js"),
    import("../../node_modules/@earendil-works/pi-coding-agent/dist/extensions/mcp/runtime.js"),
  ]);
}
