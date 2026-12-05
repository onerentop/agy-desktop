import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import {
  buildPromptContentBlocks,
  formatPresentationToMarkdown,
  formatSpreadsheetToMarkdown,
  formatWordToMarkdown,
  parseDelimitedText,
  parseDocxBuffer,
  parsePptxBuffer,
  parseXlsxBuffer,
} from "@agy-desktop/antigravity-acp";
import { afterEach, describe, expect, it } from "vitest";
import {
  renderPresentationPreviewHtml,
  renderSpreadsheetPreviewHtml,
  renderWordPreviewHtml,
} from "../../server/src/officePreviewHtml.ts";
import { PreviewArtifactRegistry } from "../electron/main/previewArtifactProtocol.ts";
import {
  classifyFileAttachment,
  isPreviewableDocumentPath,
  resolveMarkdownDocumentLink,
} from "../../web/src/features/chat/FileAttachmentCard.tsx";

/**
 * Minimal standard ZIP builder (DEFLATE method 8) used strictly in tests to synthesize
 * authentic `.xlsx`, `.docx`, and `.pptx` OOXML archives without external dependencies.
 */
function buildTestZip(entries: Record<string, string | Buffer>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, raw] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, "utf8");
    const dataBuf = typeof raw === "string" ? Buffer.from(raw, "utf8") : raw;
    const compressed = zlib.deflateRawSync(dataBuf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(0, 14);
    lh.writeUInt32LE(compressed.length, 18);
    lh.writeUInt32LE(dataBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, compressed);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(0, 16);
    ch.writeUInt32LE(compressed.length, 20);
    ch.writeUInt32LE(dataBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(Object.keys(entries).length, 8);
  eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-office-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Office document parsing, dual-track attachments & built-in preview", () => {
  it("parses .xlsx workbooks with shared strings, sparse columns, and formulas", () => {
    const xlsxBuf = buildTestZip({
      "xl/workbook.xml": `<?xml version="1.0"?><workbook><sheets><sheet name="Q4 Sales" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/sharedStrings.xml": `<?xml version="1.0"?><sst><si><t>Region</t></si><si><t>Revenue</t></si><si><t>APAC &amp; EU</t></si></sst>`,
      "xl/worksheets/sheet1.xml": `<?xml version="1.0"?><worksheet><sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>Note</t></is></c></row>
        <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>12800</v></c><c r="D2"><f>B2*1.1</f></c></row>
      </sheetData></worksheet>`,
    });

    const parsed = parseXlsxBuffer(xlsxBuf);
    expect(parsed.sheets).toHaveLength(1);
    expect(parsed.sheets[0]?.name).toBe("Q4 Sales");
    expect(parsed.sheets[0]?.rows).toEqual([
      ["Region", "Revenue", "", "Note"],
      ["APAC & EU", "12800", "", "=B2*1.1"],
    ]);

    const md = formatSpreadsheetToMarkdown(parsed, "sales.xlsx");
    expect(md).toContain("## Sheet: Q4 Sales");
    expect(md).toContain("| APAC & EU | 12800 |  | =B2*1.1 |");

    const html = renderSpreadsheetPreviewHtml(
      parsed,
      "<script>alert(1)</script>.xlsx",
      "sales.xlsx",
      true,
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;.xlsx");
    expect(html).toContain("Q4 Sales");
  });

  it("parses .docx headings, paragraphs, list items, and tables in reading order", () => {
    const docxBuf = buildTestZip({
      "word/document.xml": `<?xml version="1.0"?><w:document><w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Project Spec</w:t></w:r></w:p>
        <w:p><w:r><w:t>Overview paragraph.</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>First item</w:t></w:r></w:p>
        <w:tbl>
          <w:tr><w:tc><w:p><w:r><w:t>Owner</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Status</w:t></w:r></w:p></w:tc></w:tr>
          <w:tr><w:tc><w:p><w:r><w:t>Alice</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Done</w:t></w:r></w:p></w:tc></w:tr>
        </w:tbl>
      </w:body></w:document>`,
    });

    const parsed = parseDocxBuffer(docxBuf);
    expect(parsed.blocks).toEqual([
      { kind: "heading", level: 1, text: "Project Spec" },
      { kind: "paragraph", text: "Overview paragraph." },
      { kind: "paragraph", text: "First item", listItem: true },
      {
        kind: "table",
        rows: [
          ["Owner", "Status"],
          ["Alice", "Done"],
        ],
      },
    ]);

    const md = formatWordToMarkdown(parsed, "spec.docx");
    expect(md).toContain("# Project Spec");
    expect(md).toContain("- First item");
    expect(md).toContain("| Alice | Done |");

    const html = renderWordPreviewHtml(parsed, "spec.docx", "spec.docx", false);
    expect(html).toContain('<h1 id="sec-1">Project Spec</h1>');
    expect(html).toContain("<td>Alice</td>");
  });

  it("parses .pptx slides in numeric order and renders deck HTML", () => {
    const pptxBuf = buildTestZip({
      "ppt/slides/slide2.xml": `<p:sld><a:p><a:t>Roadmap</a:t></a:p><a:p><a:t>Q2 Launch</a:t></a:p></p:sld>`,
      "ppt/slides/slide1.xml": `<p:sld><a:p><a:t>Welcome Deck</a:t></a:p></p:sld>`,
    });

    const parsed = parsePptxBuffer(pptxBuf);
    expect(parsed.slides).toHaveLength(2);
    expect(parsed.slides[0]?.paragraphs).toEqual(["Welcome Deck"]);
    expect(parsed.slides[1]?.paragraphs).toEqual(["Roadmap", "Q2 Launch"]);

    const md = formatPresentationToMarkdown(parsed, "deck.pptx");
    expect(md).toContain("## Slide 1");
    expect(md).toContain("- Q2 Launch");

    const html = renderPresentationPreviewHtml(parsed, "deck.pptx", "deck.pptx", true);
    expect(html).toContain("Slide 2");
    expect(html).toContain("Welcome Deck");
  });

  it("parses RFC 4180 CSV with BOM, quotes, embedded commas, and newlines", () => {
    const csv = '\uFEFFName,Notes,Count\r\n"ACME, Inc.","Line 1\nLine ""2""",42\r\n';
    const parsed = parseDelimitedText(csv, ",");
    expect(parsed.sheets[0]?.rows).toEqual([
      ["Name", "Notes", "Count"],
      ["ACME, Inc.", 'Line 1\nLine "2"', "42"],
    ]);
  });

  it("never drops small <1MB .xlsx or binary attachments in buildPromptContentBlocks", () => {
    const dir = makeTempDir();
    const xlsxPath = path.join(dir, "budget.xlsx");
    const binPath = path.join(dir, "legacy.xls");

    const xlsxBuf = buildTestZip({
      "xl/workbook.xml": `<workbook><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Item</t></is></c><c r="B1"><v>500</v></c></row></sheetData></worksheet>`,
    });
    fs.writeFileSync(xlsxPath, xlsxBuf);
    // Simulate a legacy binary file misclassified as text/plain containing NUL bytes
    fs.writeFileSync(binPath, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0x00, 0x41]));

    const blocks = buildPromptContentBlocks("Analyze these", [
      { name: "budget.xlsx", path: xlsxPath, mimeType: "text/plain", type: "file" },
      { name: "legacy.xls", path: binPath, mimeType: "text/plain", type: "file" },
    ]);

    // 1 user text + (1 resource_link + 1 extracted markdown resource for xlsx) + 1 resource_link for legacy.xls
    expect(blocks.some((b) => b.type === "resource_link" && b.name === "budget.xlsx")).toBe(true);
    expect(
      blocks.some(
        (b) =>
          b.type === "resource" &&
          "text" in b.resource &&
          b.resource.text.includes("Budget") &&
          b.resource.text.includes("500"),
      ),
    ).toBe(true);
    expect(blocks.some((b) => b.type === "resource_link" && b.name === "legacy.xls")).toBe(true);
  });

  it("registers allowlisted local PDFs via PreviewArtifactRegistry and blocks traversal", () => {
    const allowedDir = makeTempDir();
    const outsideDir = makeTempDir();
    const pdfPath = path.join(allowedDir, "report.pdf");
    const outsidePdf = path.join(outsideDir, "secret.pdf");
    fs.writeFileSync(pdfPath, "%PDF-1.4\n%%EOF");
    fs.writeFileSync(outsidePdf, "%PDF-1.4\n%%EOF");

    const registry = new PreviewArtifactRegistry(path.join(allowedDir, "artifacts"), () => [
      allowedDir,
    ]);
    const entry = registry.registerLocalPdf(pdfPath);
    expect(entry.url).toMatch(/^agy-preview:\/\/artifact\/[a-f0-9]+\/document\.pdf$/);

    const resolved = registry.resolveRequest(entry.url);
    expect(resolved?.contentType).toBe("application/pdf");
    expect(resolved?.filePath).toBe(fs.realpathSync(pdfPath));

    // Sibling path traversal on a PDF artifact must be blocked
    const siblingUrl = entry.url.replace("/document.pdf", "/../secret.pdf");
    expect(registry.resolveRequest(siblingUrl)).toBeNull();
    expect(() => registry.registerLocalPdf(outsidePdf)).toThrow(/Access denied/i);
  });

  it("classifies Office, PDF, and code attachments accurately for UI cards", () => {
    expect(classifyFileAttachment({ name: "Q1.xlsx" })).toMatchObject({
      kind: "excel",
      badge: "XLSX",
      canPreview: true,
      canOpenSystem: true,
    });
    expect(classifyFileAttachment({ name: "Contract.docx" })).toMatchObject({
      kind: "word",
      badge: "DOCX",
      canPreview: true,
    });
    expect(classifyFileAttachment({ name: "Spec.pdf" })).toMatchObject({
      kind: "pdf",
      badge: "PDF",
      canPreview: true,
    });
    expect(classifyFileAttachment({ name: "Deck.pptx" })).toMatchObject({
      kind: "ppt",
      badge: "PPTX",
      canPreview: true,
    });
    expect(
      classifyFileAttachment({ name: "2026 销售分析报表", path: "D:/work/sales-2026.xlsx" }),
    ).toMatchObject({
      kind: "excel",
      badge: "XLSX",
      canPreview: true,
    });
    expect(isPreviewableDocumentPath("D:/work/report.xlsx")).toBe(true);
    expect(isPreviewableDocumentPath("D:/work/app.exe")).toBe(false);
  });

  it("resolves local and workspace Office/PDF Markdown links for auto-cardification", () => {
    expect(resolveMarkdownDocumentLink("file:///D:/work/reports/Q4%20Sales.xlsx", null)).toEqual({
      filePath: "file:///D:/work/reports/Q4%20Sales.xlsx",
      fileName: "Q4 Sales.xlsx",
    });
    expect(resolveMarkdownDocumentLink("./output/summary.docx", "D:\\workspace\\demo")).toEqual({
      filePath: "D:\\workspace\\demo\\output\\summary.docx",
      fileName: "summary.docx",
    });
    expect(resolveMarkdownDocumentLink("D:/docs/spec.pdf#page=2", null)).toEqual({
      filePath: "D:/docs/spec.pdf",
      fileName: "spec.pdf",
    });
    // Must reject remote URLs, path traversal, and non-Office source code links
    expect(resolveMarkdownDocumentLink("https://example.com/report.pdf", null)).toBeNull();
    expect(resolveMarkdownDocumentLink("../secret.xlsx", "D:\\workspace\\demo")).toBeNull();
    expect(resolveMarkdownDocumentLink("file:///D:/work/index.ts", null)).toBeNull();
  });
});
