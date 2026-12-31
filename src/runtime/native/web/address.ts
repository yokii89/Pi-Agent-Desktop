import { lookup } from "node:dns";
import type { LookupFunction } from "node:net";
import { BlockList, isIP } from "node:net";
import { t } from "../../../shared/i18n";

/** 仅显式构造的错误可跨工具边界显示；系统异常可能含地址、请求头或响应正文。 */
export class WebError extends Error {}

const reserved = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  reserved.addSubnet(network, prefix);
reserved.addAddress("168.63.129.16"); // Azure 主机虚拟地址
// IPv6 只允许全球单播，再排除特殊用途、文档和隧道段；不放行映射 IPv4 或 NAT64。
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
reserved.addSubnet("2001::", 23, "ipv6");
reserved.addSubnet("2001:db8::", 32, "ipv6");
reserved.addSubnet("2002::", 16, "ipv6");
reserved.addSubnet("3fff::", 20, "ipv6");

/** DNS 的所有候选与 URL 中直写的 IP 共用同一策略。 */
export function isPublicAddress(ip: string): boolean {
  if (isIP(ip) === 4) return !reserved.check(ip);
  return (
    isIP(ip) === 6 && !ip.includes("%") && globalV6.check(ip, "ipv6") && !reserved.check(ip, "ipv6")
  );
}

function invalidUrl() {
  return new WebError(t("nativeWeb.invalidUrl"));
}

/** URL 解析会先规范化非标准 IPv4 数字写法；直写 IP 不会经过 Node 的 lookup。 */
export function publicUrl(input: string, base?: URL): URL {
  if (input.length > 8192 || !URL.canParse(input, base?.href)) throw invalidUrl();
  const url = new URL(input, base);
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password ||
    (!host.includes(".") && !isIP(host)) ||
    /\.(?:localhost|local|internal|home\.arpa)$/.test(host) ||
    (isIP(host) && !isPublicAddress(host))
  )
    throw invalidUrl();
  return url;
}

/** 直接在 socket 的 lookup 内审核地址并交还同一批结果，不做“预解析后按域名再连接”。 */
export const publicLookup: LookupFunction = (hostname, options, done) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error || !addresses.length || !addresses.every(({ address }) => isPublicAddress(address))) {
      done(error ?? invalidUrl(), "");
      return;
    }
    if (options.all) done(null, addresses);
    else done(null, addresses[0].address, addresses[0].family);
  });
};
