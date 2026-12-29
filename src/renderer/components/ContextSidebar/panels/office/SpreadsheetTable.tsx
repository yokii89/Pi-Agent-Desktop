import {
  type CSSProperties,
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { OFFICE_TABLE_BLOCK_ROWS } from "../../../../../shared/officePreview";
import { useOfficeScroll } from "../../../../hooks/useOfficeScroll";
import { useOfficeSearchHighlight } from "../../../../hooks/useOfficeSearchHighlight";
import { useT } from "../../../../hooks/useT";
import type { OfficeSearchTarget } from "../../../../office/officeSearchTypes";
import type { SheetPreview } from "../../../../office/spreadsheetData";
import { layoutOfficeBlocks } from "../../../../utils/officeLayout";
import tableStyles from "../DelimitedPreview.module.css";
import styles from "./OfficePreview.module.css";

/** 一张原生表共享横纵滚动和选区；仅替换离开阅读窗口的行块，列宽不随行内容变化。 */
export function SpreadsheetTable({
  sheet,
  name,
  target,
}: {
  sheet: SheetPreview;
  name: string;
  target: OfficeSearchTarget | null;
}) {
  const t = useT();
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const header = useRef<HTMLTableSectionElement>(null);
  const [heights, setHeights] = useState<number[]>([]);
  const count = Math.ceil(sheet.rows.length / OFFICE_TABLE_BLOCK_ROWS);
  const measure = useCallback((index: number, height: number) => {
    if (!height) return;
    setHeights((old) => {
      if (old[index] === height) return old;
      const next = old.slice();
      next[index] = height;
      return next;
    });
  }, []);
  const layout = useMemo(() => {
    if (!heights[0]) return null;
    const average = heights[0] / Math.min(sheet.rows.length, OFFICE_TABLE_BLOCK_ROWS);
    return layoutOfficeBlocks(
      Array.from({ length: count }, (_, index) => {
        const remaining = sheet.rows.length - index * OFFICE_TABLE_BLOCK_ROWS;
        return heights[index] ?? average * Math.min(remaining, OFFICE_TABLE_BLOCK_ROWS);
      }),
    );
  }, [count, heights, sheet.rows.length]);
  const { range, goToBlock } = useOfficeScroll(scroller, layout, header);
  const first = layout?.blocks[range.first];
  const last = layout?.blocks[range.last];
  const before = first?.top ?? 0;
  const after = layout && last ? layout.height - last.top - last.height : 0;

  const location = target?.hit.location;
  const address = location?.kind === "cell" ? location.address : "";
  const block =
    location?.kind === "cell"
      ? Math.floor((location.row + 1 - sheet.rows[0].number) / OFFICE_TABLE_BLOCK_ROWS)
      : -1;
  const highlightCell = useCallback(
    () => scroller?.querySelector<HTMLElement>(`[data-office-cell="${address}"]`) ?? null,
    [scroller, address],
  );
  const ready = !!layout;
  useLayoutEffect(() => {
    // 跳到未挂载行时先定位行块，再由高亮按真实单元格位置做双轴微调。
    if (ready && target && !highlightCell()) goToBlock(block);
  }, [ready, target, highlightCell, goToBlock, block]);
  useOfficeSearchHighlight(
    ready && block >= range.first && block <= range.last ? highlightCell : null,
    target?.query ?? "",
    0,
    target?.tick,
  );

  return (
    <section
      ref={setScroller}
      className={`${tableStyles.scroll} ${styles.sheetScroll}`}
      data-selectable-text=""
      aria-label={name}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: The grid must accept keyboard scrolling on both axes.
      tabIndex={0}
    >
      <table
        data-office-sheet={name}
        className={`${tableStyles.table} ${styles.sheetTable}`}
        style={{ "--office-table-columns": sheet.columns.length + 1 } as CSSProperties}
      >
        <thead ref={header}>
          <tr>
            <th scope="col" aria-label={t("panels.files.office.row")} />
            {sheet.columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        {before > 0 && (
          <tbody aria-hidden="true">
            <tr style={{ height: before }} />
          </tbody>
        )}
        {Array.from({ length: range.last - range.first + 1 }, (_, offset) => {
          const index = range.first + offset;
          return <SheetRows key={index} index={index} sheet={sheet} onMeasure={measure} />;
        })}
        {after > 0 && (
          <tbody aria-hidden="true">
            <tr style={{ height: after }} />
          </tbody>
        )}
      </table>
    </section>
  );
}

const SheetRows = memo(function SheetRows({
  index,
  sheet,
  onMeasure,
}: {
  index: number;
  sheet: SheetPreview;
  onMeasure: (index: number, height: number) => void;
}) {
  const body = useRef<HTMLTableSectionElement>(null);
  const start = index * OFFICE_TABLE_BLOCK_ROWS;
  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const measure = () => onMeasure(index, element.getBoundingClientRect().height);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [index, onMeasure]);
  return (
    <tbody ref={body}>
      {sheet.rows.slice(start, start + OFFICE_TABLE_BLOCK_ROWS).map((row) => (
        <tr key={row.number}>
          <th scope="row" className={styles.rowNumber}>
            {row.number}
          </th>
          {row.cells.map((cell, column) => (
            <td
              key={sheet.columns[column]}
              data-office-cell={`${sheet.columns[column]}${row.number}`}
              data-office-column={sheet.columns[column]}
              data-office-row={row.number}
            >
              {cell.length > 1000 ? <div className={styles.longCell}>{cell}</div> : cell}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
});
