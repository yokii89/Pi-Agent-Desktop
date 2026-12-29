import {
  GitCommit as CommitIcon,
  CopySimple,
  GitBranch,
  GitFork,
  GitMerge,
  UserCircle,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import type { GitCommit } from "../../../../shared/ipc";
import { useT } from "../../../hooks/useT";
import { gitService } from "../../../services/gitService";
import styles from "./GitCommitDetails.module.css";

interface Props {
  repoRoot: string;
  commit: GitCommit;
  authoredAt: string;
  currentBranch: string | null;
  onCopy: (value: string) => void;
}

/** 标题由展开后的原行完整展示；正文与复制按钮独立于折叠按钮，允许选取而不触发收起。 */
export function GitCommitDetails({ repoRoot, commit, currentBranch, authoredAt, onCopy }: Props) {
  const t = useT();
  const [body, setBody] = useState<string | null>("");
  const count = commit.parentOids.length;
  const ParentIcon = count > 1 ? GitMerge : GitFork;
  const copyTitle = (oid: string) => `${t("context.graph.copyHash")}\n${oid}`;

  useEffect(() => {
    let cancelled = false;
    void gitService.commitBody(repoRoot, commit).then(
      (text) => {
        if (!cancelled) setBody(text);
      },
      () => {
        if (!cancelled) setBody(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [repoRoot, commit]);

  return (
    <div className={styles.card} data-selectable-text>
      <div className={styles.header}>
        <div className={styles.identity}>
          <span className={styles.author} title={commit.authorEmail}>
            <UserCircle size={16} weight="regular" aria-hidden="true" />
            {commit.authorName || commit.authorEmail}
          </span>
          <span className={styles.time}>{authoredAt}</span>
        </div>
        <button
          type="button"
          className={styles.hash}
          onClick={() => onCopy(commit.oid)}
          title={copyTitle(commit.oid)}
          aria-label={`${t("context.graph.copyHash")} ${commit.shortOid}`}
        >
          <CommitIcon size={16} weight="regular" aria-hidden="true" />
          {commit.shortOid}
          <CopySimple size={16} weight="regular" aria-hidden="true" />
        </button>
      </div>
      {body && <div className={styles.message}>{body}</div>}
      {body === null && <span role="status">{t("context.graph.bodyFailed")}</span>}
      <div className={styles.relations}>
        <span className={styles.label}>
          <ParentIcon size={16} weight="regular" aria-hidden="true" />
          {count === 0
            ? t("context.graph.rootCommit")
            : count === 1
              ? t("context.graph.parentCommit")
              : t("context.graph.parentCommits", { count })}
        </span>
        {commit.parentOids.map((oid) => (
          <button
            key={oid}
            type="button"
            className={styles.hash}
            onClick={() => onCopy(oid)}
            title={copyTitle(oid)}
            aria-label={`${t("context.graph.copyHash")} ${oid.slice(0, 7)}`}
          >
            {oid.slice(0, 7)}
          </button>
        ))}
      </div>
      {commit.refs.length > 0 && (
        <div className={styles.relations}>
          {commit.refs.map((ref) => (
            <span
              key={ref}
              className={styles.branch}
              data-current={ref === currentBranch || undefined}
            >
              <GitBranch size={16} weight="regular" aria-hidden="true" />
              {ref === currentBranch ? `HEAD → ${ref}` : ref}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
