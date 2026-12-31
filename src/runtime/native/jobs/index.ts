import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { BashTaskService } from "../../taskServices/bash";
import { formatJobList } from "./core/format.js";
import { BashDesktopPanel } from "./desktop/panel.js";
import { createBashJobsTool } from "./tools/bashTool.js";
import { createInspectTool } from "./tools/inspectTool.js";
import { createStopTool } from "./tools/stopTool.js";

/** Session-facing tools and View bindings borrow the independent task service. */
export function register(
  pi: ExtensionAPI,
  shellPath: string | undefined,
  service: BashTaskService,
): void {
  const { registry, config, stopNotified } = service;
  const desktopPanel = new BashDesktopPanel(registry);
  let detach: (() => void) | undefined;
  pi.on("turn_end", (event) => service.boundary(event, "turn"));
  pi.on("agent_before_settle", (event) => service.boundary(event, "settle"));
  pi.on("agent_settled", () => service.resume());
  pi.on("session_start", (_event, ctx) => {
    detach = service.attach(pi, ctx);
    desktopPanel.start(ctx);
  });
  pi.on("session_shutdown", () => {
    desktopPanel.stop();
    detach?.();
  });
  if (config.replaceBuiltinBash) {
    pi.registerTool(createBashJobsTool({ config, registry, shellPath, tee: () => service.tee }));
  }
  pi.registerTool(createInspectTool({ registry, config }));
  pi.registerTool(
    createStopTool({
      registry,
      onModelStopped: (jobId) => stopNotified.add(jobId),
    }),
  );

  pi.registerCommand("bash-jobs", {
    description: "List bash jobs in this session (running / exited / orphaned)",
    handler: async (_args, ctx) => {
      const jobs = registry.list().map((job) => job.snapshot());
      ctx.ui.notify(formatJobList(jobs, Date.now()), "info");
    },
  });
}
