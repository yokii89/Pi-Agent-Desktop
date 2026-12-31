import {
  ArrowsClockwise,
  Blueprint,
  Books,
  ChatsCircle,
  Cpu,
  Files,
  FlowArrow,
  type Icon,
  ImageSquare,
  PaperPlaneTilt,
  Robot,
  TerminalWindow,
  Wrench,
} from "@phosphor-icons/react";
import { nativeMessages } from "../../../shared/i18n/locales/native";
import {
  NATIVE_CAPABILITIES,
  NATIVE_CAPABILITY_TIERS,
  type NativeCapability,
} from "../../../shared/nativeFeatures";

const options = {
  telegram: { icon: PaperPlaneTilt, commands: "/telegram-setup · /telegram-connect" },
  skills: { icon: Books, commands: "/skills · /skills doctor" },
  newapi: { icon: Cpu, commands: "/newapi · /login newapi" },
  jobs: { icon: TerminalWindow, commands: "/bash-jobs · bash_job_stop" },
  images: { icon: ImageSquare, commands: "/image-gen · generate_image" },
  agents: { icon: Robot, commands: "/agents · @Explore · @Plan" },
  planFiles: { icon: Files, commands: "/plan save" },
  tools: { icon: Wrench, commands: "" },
  retry: { icon: ArrowsClockwise, commands: "/busy-retry" },
  questions: { icon: ChatsCircle, commands: "ask_user_question" },
  plan: { icon: Blueprint, commands: "/plan · /plan model" },
  workflows: { icon: FlowArrow, commands: "SubagentWorkflow" },
} satisfies Record<NativeCapability, { icon: Icon; commands: string }>;

const items = (Object.keys(NATIVE_CAPABILITIES) as NativeCapability[]).map((key) => ({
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
