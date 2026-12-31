import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionToolContext,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { t } from "../../../shared/i18n";
import type { Task } from "../../taskServices/agents/registry";
import { agentTaskParameters } from "./parameters";

/** Orchestration stays in the caller's Runtime; each task is owned by the task service. */
export function registerWorkflow(
  pi: ExtensionAPI,
  execute: (
    input: Task,
    ctx: ExtensionToolContext,
    signal?: AbortSignal,
  ) => Promise<AgentToolResult<unknown>>,
) {
  pi.registerTool({
    name: "SubagentWorkflow",
    label: t("native.workflows"),
    description:
      "Run up to four independent tasks in parallel. Results are returned in input order.",
    parameters: Type.Object({
      tasks: Type.Array(agentTaskParameters, { minItems: 1, maxItems: 4 }),
    }),
    async execute(_id, { tasks }, signal, _update, ctx) {
      const results = await Promise.allSettled(
        tasks.map(async (item) => execute({ ...item, run_in_background: false }, ctx, signal)),
      );
      return {
        content: results.flatMap((result, index) =>
          result.status === "fulfilled"
            ? result.value.content
            : [
                {
                  type: "text" as const,
                  text: `${tasks[index].description}\n${String(result.reason)}`,
                },
              ],
        ),
        details: {
          count: results.length,
          results: results.map((result, index) =>
            result.status === "fulfilled"
              ? result.value.details
              : {
                  description: tasks[index].description,
                  status: "error",
                  error: String(result.reason),
                },
          ),
        },
        isError: results.some(
          (result) => result.status === "rejected" || result.value.isError === true,
        ),
      };
    },
  });
}
