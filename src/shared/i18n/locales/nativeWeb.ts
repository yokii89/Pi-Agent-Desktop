import { defineMessages } from "../types";

export const nativeWebMessages = defineMessages({
  "nativeWeb.search": { "zh-CN": "联网搜索", "en-US": "Web search" },
  "nativeWeb.fetch": { "zh-CN": "读取网页", "en-US": "Fetch web page" },
  "nativeWeb.searchDescription": {
    "zh-CN": "搜索网页，返回标题、链接和摘要。默认返回 5 条，最多 10 条。provider 只覆盖本次搜索。",
    "en-US":
      "Search the web for titles, links and snippets. Returns 5 results by default, up to 10. A provider override applies only to this search.",
  },
  "nativeWeb.fetchDescription": {
    "zh-CN": "读取公网 HTTP(S) 网页并提取正文。设 raw 为 true 可返回原始文本，不执行脚本。",
    "en-US":
      "Read a public HTTP(S) page and extract its text. Set raw to true for the original text. Scripts are not executed.",
  },
  "nativeWeb.command": {
    "zh-CN": "查看当前搜索服务和网页读取状态",
    "en-US": "Show the active search provider and page fetching status",
  },
  "nativeWeb.status": {
    "zh-CN":
      "搜索：{provider}（已配置，未测试连接）。可直接读取公网网页。请在 PiDesk 设置中更改搜索服务。",
    "en-US":
      "Search: {provider} (configured, connection not tested). Public pages can be fetched directly. Change the provider in PiDesk settings.",
  },
  "nativeWeb.noProvider": {
    "zh-CN":
      "未配置搜索服务。请设置服务的 API 密钥或自托管地址环境变量并重启 PiDesk。仍可直接读取公网网页。",
    "en-US":
      "No search provider configured. Set a provider API key or self-hosted URL in the environment and restart PiDesk. Public pages can still be fetched directly.",
  },
  "nativeWeb.missing": {
    "zh-CN": "请设置环境变量 {name} 并重启 PiDesk。仍可直接读取公网网页。",
    "en-US":
      "Set {name} in the environment and restart PiDesk. Public pages can still be fetched directly.",
  },
  "nativeWeb.invalidProvider": {
    "zh-CN": "搜索服务或其地址无效。请检查 PiDesk 设置和环境变量。",
    "en-US":
      "Invalid search provider or endpoint. Check PiDesk settings and environment variables.",
  },
  "nativeWeb.invalidQuery": {
    "zh-CN": "搜索词不能为空，且不能超过 2048 个字符。",
    "en-US": "Enter a search query of 1 to 2,048 characters.",
  },
  "nativeWeb.noResults": { "zh-CN": "没有找到相关结果。", "en-US": "No results found." },
  "nativeWeb.invalidUrl": {
    "zh-CN": "只能读取不含登录凭据的公网 HTTP(S) 地址。",
    "en-US": "Only public HTTP(S) URLs without embedded credentials are allowed.",
  },
  "nativeWeb.redirects": { "zh-CN": "网页重定向次数过多。", "en-US": "Too many redirects." },
  "nativeWeb.httpError": {
    "zh-CN": "请求失败（HTTP {status}）。",
    "en-US": "Request failed (HTTP {status}).",
  },
  "nativeWeb.failed": {
    "zh-CN": "网络请求失败或服务返回了无效数据。",
    "en-US": "The network request failed or the service returned invalid data.",
  },
  "nativeWeb.aborted": { "zh-CN": "网络请求已取消。", "en-US": "Network request cancelled." },
  "nativeWeb.timeout": { "zh-CN": "网络请求超时。", "en-US": "Network request timed out." },
  "nativeWeb.tooLarge": {
    "zh-CN": "响应超过 2 MiB，已停止读取。",
    "en-US": "Stopped reading: the response exceeds 2 MiB.",
  },
  "nativeWeb.notText": {
    "zh-CN": "只能读取未压缩的文本响应。",
    "en-US": "Only uncompressed text responses are supported.",
  },
  "nativeWeb.truncated": { "zh-CN": "[正文已截断]", "en-US": "[Content truncated]" },
});
