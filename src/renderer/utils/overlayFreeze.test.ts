import { describe, expect, it, vi } from "vitest";
import { browserService } from "../services/browserService";
import { prepareOverlayFreeze, releaseOverlayFreeze } from "./overlayFreeze";

vi.mock("../services/browserService", () => ({
  browserService: {
    captureOverlayFreeze: vi.fn(async () => null),
    setOverlaySuppressed: vi.fn(async () => {}),
  },
}));

describe("browser menu overlays", () => {
  it("keeps the shared frame until the second menu finishes closing", async () => {
    const apply = vi.fn();
    await prepareOverlayFreeze("recents", apply);
    await prepareOverlayFreeze("more", apply);
    await releaseOverlayFreeze("recents", apply);
    expect(apply).not.toHaveBeenCalledWith(null);
    await releaseOverlayFreeze("more", apply);
    expect(apply).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("does not hide the page again when capture finishes after unmount", async () => {
    const apply = vi.fn();
    const opening = prepareOverlayFreeze("unmounted", apply);
    await releaseOverlayFreeze("unmounted", apply);
    await opening;
    expect(browserService.setOverlaySuppressed).not.toHaveBeenCalledWith(true, "unmounted");
  });
});
