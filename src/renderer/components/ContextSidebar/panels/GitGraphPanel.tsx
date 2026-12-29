import { GitBranch } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import type { GitCommit, GitLogResult } from "../../../../shared/ipc";
import { useT } from "../../../hooks/useT";
import { gitService } from "../../../services/gitService";
import { useUiStore } from "../../../stores/uiStore";
import { copyTextToClipboard } from "../../../utils/clipboard";
import { ContextMenu } from "../../ui/ContextMenu";
import type { MenuItem } from "../../ui/Menu";
import { GitCommitDetails } from "./GitCommitDetails";
import styles from "./GitGraphPanel.module.css";
import { type GraphRow, layoutGitGraph, maxLaneCount } from "./gitGraphLayout";

const ROW_H = 26;
const LANE_W = 14;
const DOT_R = 4;
const PAD_Y = ROW_H / 2;
const LANE_COLORS = 6;
const laneCenter = (col: number) => col * LANE_W + LANE_W / 2;

function laneVar(lane: number): string {
  return `var(--graph-lane-${((lane % LANE_COLORS) + LANE_COLORS) % LANE_COLORS})`;
}

/** 作者名 → 0..LANE_COLORS-1，用于头像底色（与泳道同色板，不写死色值）。 */
function avatarLane(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % LANE_COLORS;
}

function formatTime(unix: number): string {
  if (!unix) return "";
  const d = new Date(unix * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 单行图谱格：竖线贯穿 + 跨泳道贝塞尔 + 实心点 / merge 空心点。
 * 连线画到行底，由下一行同泳道竖线接续（对齐 VS Code git graph 观感）。
 */
function GraphCell({ row, laneCount }: { row: GraphRow; laneCount: number }) {
  const { lane, parentLinks, incomingLanes, activeLanes } = row;
  const width = laneCount * LANE_W;
  const startsHere = !incomingLanes.includes(lane);
  const endsHere = !activeLanes.includes(lane);
  const verticals = startsHere && !endsHere ? [...incomingLanes, lane] : incomingLanes;

  return (
    <svg
      className={styles.graphCell}
      width={width}
      height={ROW_H}
      viewBox={`0 0 ${width} ${ROW_H}`}
      aria-hidden="true"
    >
      {verticals.map((col) => (
        <line
          key={`v-${col}`}
          x1={laneCenter(col)}
          y1={col === lane && startsHere ? PAD_Y : 0}
          x2={laneCenter(col)}
          y2={col === lane && endsHere ? PAD_Y : ROW_H}
          stroke={laneVar(col)}
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      ))}
      {parentLinks
        .filter((link) => link.fromLane !== link.lane)
        .map((link) => {
          const x1 = laneCenter(link.fromLane);
          const x2 = laneCenter(link.lane);
          // 从提交点中心平滑落到目标泳道行底，下一行竖线衔接
          const d = `M ${x1} ${PAD_Y} C ${x1} ${PAD_Y + 8}, ${x2} ${PAD_Y - 8}, ${x2} ${ROW_H}`;
          return (
            <path
              key={`p-${link.fromLane}-${link.lane}`}
              d={d}
              fill="none"
              stroke={laneVar(link.lane)}
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          );
        })}
      {row.commit.parentOids.length >= 2 ? (
        <circle
          className={styles.dotMerge}
          cx={laneCenter(lane)}
          cy={PAD_Y}
          r={DOT_R + 0.5}
          stroke={laneVar(lane)}
        />
      ) : (
        <circle
          className={styles.dot}
          cx={laneCenter(lane)}
          cy={PAD_Y}
          r={DOT_R}
          fill={laneVar(lane)}
        />
      )}
    </svg>
  );
}

/** 行内分支徽标；当前分支 tip 用 ↑ 前缀（对齐参考图 ↑main）。 */
function RefChips({ commit, currentBranch }: { commit: GitCommit; currentBranch: string | null }) {
  if (commit.refs.length === 0) return null;
  const headRef = commit.isHead ? (currentBranch ?? commit.refs[0]) : undefined;
  const others = commit.refs.filter((ref) => ref !== headRef);
  return (
    <>
      {headRef !== undefined && (
        <span
          className={[styles.refChip, commit.isCurrentBranchTip ? styles.refChipHead : ""].join(
            " ",
          )}
          title={headRef}
        >
          {commit.isCurrentBranchTip && (
            <span aria-hidden="true" className={styles.refChipArrow}>
              ↑
            </span>
          )}
          {headRef}
        </span>
      )}
      {others.map((ref) => (
        <span key={ref} className={styles.refChip} title={ref}>
          <GitBranch size={10} weight="regular" className={styles.refChipIcon} />
          {ref}
        </span>
      ))}
    </>
  );
}

/** 头像：登录 + GitHub remote 时主进程已给 data URL；否则用户名首字母色块。 */
function Avatar({ name, avatarDataUrl }: { name: string; avatarDataUrl: string | null }) {
  const trimmed = name.trim();
  const initial = trimmed ? [...trimmed][0].toUpperCase() : "?";
  const lane = avatarLane(trimmed || "?");

  if (avatarDataUrl) {
    return (
      <span className={styles.avatar} title={trimmed} aria-hidden="true">
        <img src={avatarDataUrl} alt="" width={18} height={18} draggable={false} />
      </span>
    );
  }

  return (
    <span
      className={styles.avatar}
      style={{ background: laneVar(lane) }}
      aria-hidden="true"
      title={trimmed}
    >
      {initial}
    </span>
  );
}

interface Props {
  cwd: string | null;
  /** 外部「刷新」递增时核对图谱。 */
  refreshSeq?: number;
}

/** 只读 Git 图谱；点开一行后显示完整标题、提交说明和关联提交。 */
export function GitGraphPanel({ cwd, refreshSeq = 0 }: Props) {
  const t = useT();
  if (!cwd) return <p className={styles.truncNote}>{t("context.graph.noProject")}</p>;
  // 项目切换时同时清除展开行和右键菜单，不能短暂显示上一仓库的内容。
  return <GitGraph key={cwd} cwd={cwd} refreshSeq={refreshSeq} />;
}

function GitGraph({ cwd, refreshSeq }: { cwd: string; refreshSeq: number }) {
  const t = useT();
  const [data, setData] = useState<GitLogResult | null>(() => gitService.cachedLog({ cwd }));
  const [error, setError] = useState<string | null>(null);
  const [expandedOid, setExpandedOid] = useState<string | null>(null);
  /** 右键菜单落点与被点的提交（行本身是「展开」按钮，复制不给整行加选区）。 */
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; commit: GitCommit } | null>(null);
  const { showToast } = useUiStore();

  const copy = (text: string): void => {
    void copyTextToClipboard(text).then((ok) =>
      showToast(ok ? t("toast.copied") : t("toast.copyFailed")),
    );
  };

  const menuItems: MenuItem[] = menuAt
    ? [
        {
          key: "subject",
          label: t("context.graph.copySubject"),
          disabled: menuAt.commit.subject.length === 0,
          onSelect: () => copy(menuAt.commit.subject),
        },
        {
          key: "hash",
          label: t("context.graph.copyHash"),
          onSelect: () => copy(menuAt.commit.oid),
        },
        {
          key: "refs",
          label: t("context.graph.copyRefs"),
          disabled: menuAt.commit.refs.length === 0,
          onSelect: () => copy(menuAt.commit.refs.join(", ")),
        },
      ]
    : [];

  useEffect(() => {
    let cancelled = false;
    setError(null);
    void gitService.log({ cwd }, refreshSeq).then(
      (result) => {
        if (!cancelled) setData(result);
      },
      (err: unknown) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : t("context.graph.readFailed"));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [cwd, refreshSeq, t]);

  const rows = useMemo(() => (data?.commits ? layoutGitGraph(data.commits) : []), [data]);
  const laneCount = useMemo(() => maxLaneCount(rows), [rows]);

  if (!error && !data) {
    return <p className={styles.truncNote}>{t("context.graph.loading")}</p>;
  }
  if (error && !data?.commits.length) {
    return <p className={styles.truncNote}>{error}</p>;
  }
  const repoRoot = data?.repoRoot;
  if (!repoRoot) {
    return <p className={styles.truncNote}>{t("context.graph.notRepo")}</p>;
  }
  if (rows.length === 0) {
    return <p className={styles.truncNote}>{t("context.graph.empty")}</p>;
  }

  return (
    <div className={styles.scroll}>
      {error && <p className={styles.truncNote}>{error}</p>}
      <ul className={styles.list}>
        {rows.map((row) => {
          const expanded = expandedOid === row.commit.oid;
          const authoredAt = formatTime(row.commit.authorTime);
          return (
            <li key={row.commit.oid} className={styles.entry}>
              <button
                type="button"
                className={[styles.row, expanded ? styles.rowExpanded : ""].join(" ")}
                onClick={() => setExpandedOid(expanded ? null : row.commit.oid)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setMenuAt({ x: event.clientX, y: event.clientY, commit: row.commit });
                }}
                aria-expanded={expanded}
                title={`${row.commit.subject}\n${row.commit.authorName} · ${authoredAt}\n${row.commit.oid}`}
              >
                <GraphCell row={row} laneCount={laneCount} />
                <span className={styles.summary}>
                  <span className={styles.subject}>
                    {row.commit.subject || t("context.graph.untitled")}
                  </span>
                  {!expanded && row.commit.refs.length > 0 && (
                    <span className={styles.chips}>
                      <RefChips commit={row.commit} currentBranch={data.currentBranch} />
                    </span>
                  )}
                  <Avatar name={row.commit.authorName} avatarDataUrl={row.commit.avatarDataUrl} />
                </span>
              </button>
              {expanded && (
                <>
                  {/* 展开变高时，只延长确实通往下一行的泳道，根提交和已汇入别列的线在节点处结束。 */}
                  {row.activeLanes.map((col) => (
                    <span
                      key={col}
                      className={styles.stem}
                      aria-hidden="true"
                      style={{ left: laneCenter(col), top: ROW_H, background: laneVar(col) }}
                    />
                  ))}
                  <div className={styles.detail}>
                    <GitCommitDetails
                      repoRoot={repoRoot}
                      commit={row.commit}
                      currentBranch={data.currentBranch}
                      authoredAt={authoredAt}
                      onCopy={copy}
                    />
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {data.truncated && (
        <p className={styles.truncNote}>
          {t("context.graph.truncated", { count: data.commits.length })}
        </p>
      )}
      {menuAt && (
        <ContextMenu
          position={{ x: menuAt.x, y: menuAt.y }}
          items={menuItems}
          onClose={() => setMenuAt(null)}
        />
      )}
    </div>
  );
}
