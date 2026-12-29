import { Globe } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import type { BrowserRecentUrl } from "../../../../../shared/ipc";
import { useBrowserMenuOverlay } from "../../../../hooks/useBrowserMenuOverlay";
import { useFavicon } from "../../../../hooks/useFavicon";
import { useT } from "../../../../hooks/useT";
import { settingsService } from "../../../../services/settingsService";
import { useBrowserStore } from "../../../../stores/browserStore";
import { GlideChevron } from "../../../ui/GlideChevron";
import { OptionList, type OptionListHandle } from "../../../ui/OptionList";
import { Popover } from "../../../ui/Popover";
import styles from "./BrowserRecentsMenu.module.css";

/** 地址栏历史按打开时的快照展示，后台页导航也能入列，点选时不会突然换行。 */
export function BrowserRecentsMenu() {
  const t = useT();
  const overlay = useBrowserMenuOverlay("browserRecents");
  const [recents, setRecents] = useState<BrowserRecentUrl[]>([]);
  const label = t("browser.recents");

  return (
    <Popover
      align="right"
      direction="bottom"
      rootClassName={styles.root}
      panelClassName={styles.panel}
      beforeOpen={async () => {
        const [settings] = await Promise.all([settingsService.get(), overlay.beforeOpen()]);
        if (settings) setRecents(settings.browserRecentUrls);
      }}
      onOpenChange={overlay.onOpenChange}
      trigger={({ open, onClick }) => (
        <button
          type="button"
          className={styles.trigger}
          title={label}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={onClick}
        >
          <GlideChevron />
        </button>
      )}
    >
      {(close) => (
        <>
          <p className={styles.note}>{label}</p>
          {recents.length === 0 ? (
            <p className={styles.note}>{t("browser.recents.empty")}</p>
          ) : (
            <RecentList recents={recents} close={close} />
          )}
        </>
      )}
    </Popover>
  );
}

// 仅限制单次渲染量，向下滚动即可继续访问更早的地址。
const BATCH_SIZE = 50;

/** 与正文链接共用主进程抓取和站点缓存，菜单不直接加载外站图片。 */
function RecentUrlIcon({ url }: { url: string }) {
  const favicon = useFavicon(url);
  const [failed, setFailed] = useState(false);
  if (!favicon || failed) return <Globe size={16} weight="regular" />;
  return (
    <img
      src={favicon}
      alt=""
      className={styles.favicon}
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

function RecentList({ recents, close }: { recents: BrowserRecentUrl[]; close: () => void }) {
  const t = useT();
  const { navigate } = useBrowserStore();
  const list = useRef<OptionListHandle>(null);
  const [count, setCount] = useState(BATCH_SIZE);
  return (
    <div
      className={styles.scroll}
      onScroll={({ currentTarget }) => {
        const { scrollHeight, scrollTop, clientHeight } = currentTarget;
        if (count < recents.length && scrollHeight - scrollTop <= clientHeight * 2) {
          setCount((value) => value + BATCH_SIZE);
        }
      }}
    >
      <OptionList
        ref={list}
        ariaLabel={t("browser.recents")}
        focusOnMount={0}
        rows={recents.slice(0, count).map(({ url }) => ({
          key: url,
          title: url,
          node: (
            <>
              <RecentUrlIcon url={url} />
              <span className={styles.url}>{url}</span>
            </>
          ),
        }))}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          list.current?.moveCursor(event.key === "ArrowDown" ? 1 : -1);
        }}
        onSelect={(index) => {
          close();
          void navigate(recents[index].url);
        }}
      />
    </div>
  );
}
