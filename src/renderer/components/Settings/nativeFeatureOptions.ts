import {
  ArrowsClockwise,
  Blueprint,
  Books,
  ChatsCircle,
  Cpu,
  Desktop,
  FlowArrow,
  type Icon,
  PaperPlaneTilt,
  Robot,
  TerminalWindow,
} from "@phosphor-icons/react";
import { nativeMessages } from "../../../shared/i18n/locales/native";
import {
  NATIVE_CAPABILITIES,
  NATIVE_CAPABILITY_TIERS,
  type NativeCapability,
} from "../../../shared/nativeFeatures";

const options = {
  computer: {
    icon: Desktop,
    commands:
      "computer_observe · computer_locate · computer_act · computer_finish · computer_demo_step",
  },
  telegram: { icon: PaperPlaneTilt, commands: "/telegram-setup · /telegram-connect" },
  skills: { icon: Books, commands: "/skills · /skills doctor" },
  newapi: { icon: Cpu, commands: "/newapi · /login newapi" },
  jobs: { icon: TerminalWindow, commands: "/bash-jobs · bash_job_stop" },
  agents: { icon: Robot, commands: "/agents · @Explore · @Plan" },
  retry: { icon: ArrowsClockwise, commands: "/busy-retry" },
  questions: { icon: ChatsCircle, commands: "ask_user_question" },
  plan: { icon: Blueprint, commands: "/plan · /plan model" },
  workflows: { icon: FlowArrow, commands: "SubagentWorkflow" },
} satisfies Record<
  Exclude<NativeCapability, "planFiles" | "voice" | "tools">,
  { icon: Icon; commands: string }
>;

const items = (Object.keys(options) as (keyof typeof options)[]).map((key) => ({
  key,
  ...NATIVE_CAPABILITIES[key],
  ...options[key],
}));
export const nativeFeatureGroups = NATIVE_CAPABILITY_TIERS.map((group) => ({
  group,
  items: items.filter((item) => item.tier === group),
}));

export const nativeFeatureKeywords = [
  ...Object.values(nativeMessages["native.title"]),
  "Qoder",
  ...items.flatMap(({ key, commands }) => [
    ...Object.values(nativeMessages[`native.${key}`]),
    commands,
  ]),
];
