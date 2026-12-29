import { t } from "../../shared/i18n";

export type OfficeQuoteLocation =
  | { kind: "docx"; page: number; endPage?: number; headingPath: string[] }
  | { kind: "pptx"; page: number; endPage?: number }
  | { kind: "spreadsheet"; sheet: string; range: string };

/** Keep the selected original text intact and distinguish reading pages from printed pagination. */
export function formatOfficeQuote(location: OfficeQuoteLocation, text: string): string {
  const lines: string[] = [];
  if (location.kind === "spreadsheet")
    lines.push(
      t("panels.files.office.quoteCells", { sheet: location.sheet, range: location.range }),
    );
  else {
    const page =
      location.endPage && location.endPage > location.page
        ? `${location.page}–${location.endPage}`
        : location.page;
    if (location.kind === "docx" && location.headingPath.length)
      lines.push(
        t("panels.files.office.quoteHeading", { heading: location.headingPath.join(" › ") }),
      );
    lines.push(
      t(
        location.kind === "pptx"
          ? "panels.files.office.slideNumber"
          : "panels.files.office.quoteReadingPage",
        { page },
      ),
    );
  }
  return `${lines.join("\n")}\n${t("panels.files.office.quoteOriginal")}\n${text}`;
}
