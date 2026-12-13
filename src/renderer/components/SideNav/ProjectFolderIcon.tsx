import {
  BookOpen,
  Briefcase,
  Code,
  Flask,
  Folder,
  Globe,
  Heart,
  Lightning,
  Palette,
  Rocket,
  Stack,
  Star,
} from "@phosphor-icons/react";
import type {
  ProjectFolderIcon as FolderIcon,
  ProjectFolderColor,
} from "../../../shared/projectFolders";

export const PROJECT_FOLDER_COLOR_VALUES: Record<ProjectFolderColor, string> = {
  default: "var(--color-text-muted)",
  blue: "var(--graph-lane-0)",
  green: "var(--graph-lane-1)",
  amber: "var(--graph-lane-2)",
  purple: "var(--graph-lane-3)",
  cyan: "var(--graph-lane-4)",
  rose: "var(--graph-lane-5)",
};

const ICONS = {
  folder: Folder,
  briefcase: Briefcase,
  code: Code,
  star: Star,
  heart: Heart,
  book: BookOpen,
  rocket: Rocket,
  flask: Flask,
  palette: Palette,
  globe: Globe,
  lightning: Lightning,
  stack: Stack,
} satisfies Record<FolderIcon, typeof Folder>;

interface ProjectFolderIconProps {
  icon: FolderIcon;
  color: ProjectFolderColor;
  size?: 16 | 20 | 24;
}

/** Shared sidebar and editor icon; its parent supplies the accessible name. */
export function ProjectFolderIcon({ icon, color, size = 20 }: ProjectFolderIconProps) {
  const Icon = ICONS[icon];
  return (
    <span
      aria-hidden="true"
      style={{ color: PROJECT_FOLDER_COLOR_VALUES[color], display: "inline-flex", flexShrink: 0 }}
    >
      <Icon size={size} weight="regular" />
    </span>
  );
}
