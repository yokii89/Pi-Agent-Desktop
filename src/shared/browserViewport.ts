/** 竖屏逻辑像素，不是设备面板的物理分辨率。菜单、设置和主进程共用同一份尺寸表。 */
export const PHONE_VIEWPORTS = [
  { model: "iPhone 5s", width: 320, height: 568 },
  { model: "Galaxy S5", width: 360, height: 640 },
  { model: "Galaxy S8+", width: 360, height: 740 },
  { model: "Android", width: 360, height: 800 },
  { model: "iPhone SE", width: 375, height: 667 },
  { model: "iPhone X", width: 375, height: 812 },
  { model: "iPhone 14", width: 390, height: 844 },
  { model: "iPhone 15 Pro", width: 393, height: 852 },
  { model: "Pixel 7", width: 412, height: 915 },
  { model: "iPhone XR", width: 414, height: 896 },
  { model: "iPhone 13 Pro Max", width: 428, height: 926 },
  { model: "iPhone 15 Pro Max", width: 430, height: 932 },
  { model: "iPhone 16 Pro Max", width: 440, height: 956 },
] as const;

export type BrowserViewport =
  | { width: number | null; height: null }
  | { width: number; height: number };

/** 同一宽度可能有多种屏幕比例，只有宽高都相同才能命中手机预设。 */
export function findPhoneViewport(width: number | null, height: unknown) {
  return PHONE_VIEWPORTS.find((item) => item.width === width && item.height === height);
}

/** 旧设置和宽度快捷键只限制宽度，即使宽度恰好与某部手机相同也不启用模拟。 */
export function normalizeBrowserViewport(width: unknown, height?: unknown): BrowserViewport {
  if (typeof width !== "number" || !Number.isSafeInteger(width) || width < 200) {
    return { width: null, height: null };
  }
  return { width, height: findPhoneViewport(width, height)?.height ?? null };
}

/** 原生页面和冻结帧按同一比例适配宿主，页面内部的 CSS 视口大小不随面板变化。 */
export function fitPhoneViewport(
  host: { width: number; height: number },
  phone: { width: number; height: number },
) {
  const scale = Math.min(1, host.width / phone.width, host.height / phone.height);
  return { width: phone.width * scale, height: phone.height * scale };
}

/** 将手机冻结截图装进逻辑视口，并严格保留实际截图宽高比。 */
export function fitCapturedPhoneViewport(
  host: { width: number; height: number },
  phone: { width: number; height: number },
  image: { width: number; height: number },
) {
  const fit = fitPhoneViewport(host, phone);
  if (image.width <= 0 || image.height <= 0) return fit;

  const imageAspect = image.width / image.height;
  if (imageAspect > fit.width / fit.height) {
    return { width: fit.width, height: fit.width / imageAspect };
  }
  return { width: fit.height * imageAspect, height: fit.height };
}
