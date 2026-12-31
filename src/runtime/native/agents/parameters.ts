import { Type } from "typebox";
import { MAX_TURNS } from "../../taskServices/agents/registry";

const text = Type.String({ minLength: 1 });
export const agentTaskParameters = Type.Object({
  prompt: text,
  description: Type.String({ minLength: 1, maxLength: 256 }),
  subagent_type: Type.Optional(
    Type.Union([Type.Literal("Explore"), Type.Literal("Plan"), Type.Literal("general-purpose")]),
  ),
  name: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
  run_in_background: Type.Optional(Type.Boolean()),
  max_turns: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_TURNS })),
});
