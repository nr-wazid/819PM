import { type ObjectStorage, sha256HexBytes } from "@sbp/core";
import type {
  PortalLinkRecord,
  QuotePdfRecord,
  QuoteRecord,
  QuoteRevisionRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import {
  QuoteError,
  quoteApprovalRequirementLabel,
  quoteRevisionDigest,
  requireQuotesAbility,
} from "./common";

function formatMoney(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const absolute = Math.abs(minor);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, "0")}`;
}

function pdfAscii(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[^\x20-\x7E\n]/g, "?");
}

function wrapPdfLine(text: string, width: number): string[] {
  const normalized = pdfAscii(text);
  const result: string[] = [];
  for (const paragraph of normalized.split("\n")) {
    if (paragraph.length <= width) {
      result.push(paragraph);
      continue;
    }
    const words = paragraph.split(/\s+/);
    let current = "";
    for (const word of words) {
      if (word.length > width) {
        if (current.length > 0) {
          result.push(current);
          current = "";
        }
        for (let index = 0; index < word.length; index += width) {
          result.push(word.slice(index, index + width));
        }
        continue;
      }
      const candidate = current.length === 0 ? word : `${current} ${word}`;
      if (candidate.length <= width) {
        current = candidate;
      } else {
        result.push(current);
        current = word;
      }
    }
    if (current.length > 0 || words.length === 0) result.push(current);
  }
  return result;
}

function escapePdfText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function buildQuotePdf(input: {
  readonly quote: QuoteRecord;
  readonly revision: QuoteRevisionRecord;
  readonly contactDisplay: string | null;
}): Uint8Array {
  const { quote, revision, contactDisplay } = input;
  const snapshot = revision.templateSnapshot;
  const lines: string[] = [];
  lines.push(snapshot?.title ?? "Fee proposal");
  lines.push(`Quote ${quote.id} | Revision ${revision.number}`);
  if (contactDisplay) lines.push(`Prepared for ${contactDisplay}`);
  lines.push(
    `Currency ${revision.currency} | Valid until ${new Date(revision.validUntil).toISOString()}`,
  );
  lines.push(`Approval requirement: ${revision.approvalRequirement}`);
  if (snapshot) lines.push(`Proposal template: ${snapshot.name} (version ${snapshot.version})`);
  if (snapshot?.intro) {
    lines.push("");
    lines.push(...snapshot.intro.split(/\n/));
  }
  lines.push("", "Scope");
  for (const line of revision.lines) {
    const description = String(line.description ?? "");
    const quantity = Number(line.quantity ?? 0);
    const unitPriceMinor = Number(line.unitPriceMinor ?? 0);
    const adjustmentMinor = Number(line.adjustmentMinor ?? 0);
    const amountMinor = Number(line.amountMinor ?? 0);
    lines.push(
      `- ${description} x${quantity} @ ${formatMoney(unitPriceMinor)} ${revision.currency} adjustment ${formatMoney(adjustmentMinor)} = ${formatMoney(amountMinor)} ${revision.currency}`,
    );
  }
  lines.push(`Total: ${formatMoney(revision.totalMinor)} ${revision.currency}`);
  lines.push("", "Terms");
  lines.push(...revision.terms.split(/\n/));
  if (snapshot?.footer) {
    lines.push("");
    lines.push(...snapshot.footer.split(/\n/));
  }
  lines.push("", `Revision content digest: ${revision.contentDigest}`);
  lines.push("Approval requirement details:");
  lines.push(quoteApprovalRequirementLabel(revision.approvalRequirement));
  const wrapped = lines.flatMap((line) => wrapPdfLine(line, 92));
  const perPage = 48;
  const pages: string[][] = [];
  for (let index = 0; index < wrapped.length; index += perPage) {
    pages.push(wrapped.slice(index, index + perPage));
  }
  if (pages.length === 0) pages.push([""]);
  const objectBodies: string[] = [];
  const pageObjectNumbers = pages.map((_, index) => 4 + index * 2);
  objectBodies.push("<< /Type /Catalog /Pages 2 0 R >>");
  objectBodies.push(
    `<< /Type /Pages /Kids [${pageObjectNumbers.map((number) => `${number} 0 R`).join(" ")}] /Count ${pages.length} >>`,
  );
  objectBodies.push(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  );
  for (const [index, pageLines] of pages.entries()) {
    const contentObjectNumber = 5 + index * 2;
    objectBodies.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjectNumber} 0 R >>`,
    );
    const stream = [
      "BT",
      "/F1 12 Tf",
      "50 760 Td",
      "14 TL",
      ...pageLines.map((line) => `(${escapePdfText(line)}) Tj T*`),
      "ET",
    ].join("\n");
    objectBodies.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let pdf = "%PDF-1.4\n%SBP\n";
  const offsets = [0];
  for (const [index, body] of objectBodies.entries()) {
    offsets[index + 1] = pdf.length;
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objectBodies.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objectBodies.length; index += 1) {
    pdf += `${String(offsets[index] ?? 0).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objectBodies.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

export function quoteRevisionIntegrityDigest(revision: QuoteRevisionRecord): string {
  return quoteRevisionDigest({
    lines: revision.lines,
    currency: revision.currency,
    totalMinor: revision.totalMinor,
    validUntil: revision.validUntil,
    terms: revision.terms,
    templateSnapshot: revision.templateSnapshot,
    approvalRequirement: revision.approvalRequirement,
  });
}

function pdfMetadataChange(input: {
  readonly pdf: QuotePdfRecord;
  readonly quote: QuoteRecord;
  readonly revision: QuoteRevisionRecord;
  readonly channel: "staff" | "portal";
}) {
  return {
    pdfId: input.pdf.id,
    quoteId: input.quote.id,
    revisionId: input.revision.id,
    revisionNumber: input.revision.number,
    revisionDigest: input.pdf.revisionDigest,
    pdfDigest: input.pdf.digest,
    size: input.pdf.size,
    templateVersion: input.pdf.templateVersion,
    approvalRequirement: input.pdf.approvalRequirement,
    channel: input.channel,
  };
}

export async function readQuoteRevisionPdf(
  tx: UnitOfWorkContext,
  input: {
    readonly quote: QuoteRecord;
    readonly revision: QuoteRevisionRecord;
    readonly actorKey: string;
    readonly channel: "staff" | "portal";
    readonly storage: ObjectStorage;
    readonly at: number;
    readonly traceId: string;
  },
) {
  const integrityDigest = quoteRevisionIntegrityDigest(input.revision);
  if (integrityDigest !== input.revision.contentDigest) {
    throw new QuoteError(
      "QUOTE_PDF_INTEGRITY_FAILED",
      "The stored revision content no longer matches its reviewed digest.",
      409,
    );
  }
  const templateVersion = input.revision.templateSnapshot?.version ?? null;
  const existing = await tx.quotes.getQuotePdf(input.revision.id);
  let pdf: QuotePdfRecord;
  let bytes: Uint8Array;
  if (existing) {
    if (
      existing.revisionDigest !== input.revision.contentDigest ||
      existing.templateVersion !== templateVersion ||
      existing.approvalRequirement !== input.revision.approvalRequirement
    ) {
      throw new QuoteError(
        "QUOTE_PDF_INTEGRITY_FAILED",
        "The PDF no longer matches this reviewed quote revision.",
        409,
      );
    }
    try {
      bytes = await input.storage.getObject(existing.blobKey);
    } catch {
      throw new QuoteError("QUOTE_PDF_INTEGRITY_FAILED", "The stored PDF is unavailable.", 409);
    }
    if (bytes.byteLength !== existing.size || sha256HexBytes(bytes) !== existing.digest) {
      throw new QuoteError(
        "QUOTE_PDF_INTEGRITY_FAILED",
        "The stored PDF failed integrity verification.",
        409,
      );
    }
    pdf = existing;
  } else {
    const contact = await tx.crm.getContact(input.quote.contactId);
    const generated = buildQuotePdf({
      quote: input.quote,
      revision: input.revision,
      contactDisplay: contact?.display ?? null,
    });
    const digest = sha256HexBytes(generated);
    const blobKey = `quotes/${input.revision.id}/${digest}.pdf`;
    try {
      await input.storage.putObject({
        key: blobKey,
        bytes: generated,
        contentType: "application/pdf",
      });
      const roundTrip = await input.storage.getObject(blobKey);
      if (sha256HexBytes(roundTrip) !== digest) {
        throw new Error("Quote PDF storage digest mismatch");
      }
    } catch {
      throw new QuoteError("QUOTE_PDF_STORAGE_FAILED", "The PDF could not be stored safely.", 409);
    }
    pdf = await tx.quotes.createQuotePdf({
      revisionId: input.revision.id,
      revisionDigest: input.revision.contentDigest,
      templateVersion,
      approvalRequirement: input.revision.approvalRequirement,
      blobKey,
      digest,
      size: generated.byteLength,
      generatedByKey: input.actorKey,
      generatedAt: input.at,
      at: input.at,
    });
    bytes = generated;
    await tx.audit.append({
      actorKey: input.actorKey,
      action: "quote.pdf_exported",
      targetKey: `quote_pdf:${pdf.id}`,
      outcome: "success",
      change: pdfMetadataChange({
        pdf,
        quote: input.quote,
        revision: input.revision,
        channel: input.channel,
      }),
      trace: input.traceId,
      at: input.at,
    });
  }
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "quote.pdf_downloaded",
    targetKey: `quote_pdf:${pdf.id}`,
    outcome: "success",
    change: pdfMetadataChange({
      pdf,
      quote: input.quote,
      revision: input.revision,
      channel: input.channel,
    }),
    trace: input.traceId,
    at: input.at,
  });
  return {
    bytes,
    pdf,
    revision: input.revision,
    disposition: `attachment; filename="quote-${input.revision.id.slice(0, 8)}-r${input.revision.number}.pdf"`,
  };
}

export async function exportQuoteRevisionPdf(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  userId: string,
  quoteId: string,
  revisionId: string,
  storage: ObjectStorage,
  at: number,
  traceId: string,
) {
  requireQuotesAbility(snapshot, userId);
  const quote = await tx.quotes.getQuote(quoteId);
  if (!quote) throw new QuoteError("QUOTE_NOT_FOUND", "That quote does not exist.", 404);
  const revision = await tx.quotes.getRevision(revisionId);
  if (!revision || revision.quoteId !== quote.id) {
    throw new QuoteError("QUOTE_REVISION_NOT_FOUND", "That quote revision does not exist.", 404);
  }
  return readQuoteRevisionPdf(tx, {
    quote,
    revision,
    actorKey: `user:${userId}`,
    channel: "staff",
    storage,
    at,
    traceId,
  });
}

export async function readPortalQuoteRevisionPdf(
  tx: UnitOfWorkContext,
  input: {
    readonly links: readonly PortalLinkRecord[];
    readonly userId: string;
    readonly revisionId: string;
    readonly storage: ObjectStorage;
    readonly at: number;
    readonly traceId: string;
  },
) {
  const revision = await tx.quotes.getRevision(input.revisionId);
  if (!revision) {
    throw new QuoteError("QUOTE_REVISION_NOT_FOUND", "That quote revision does not exist.", 404);
  }
  const quote = await tx.quotes.getQuote(revision.quoteId);
  if (!quote) throw new QuoteError("QUOTE_NOT_FOUND", "That quote does not exist.", 404);
  if (!input.links.some((link) => link.contactId === quote.contactId)) {
    throw new QuoteError("QUOTE_FORBIDDEN", "You cannot download this quote.", 403);
  }
  const contact = await tx.crm.getContact(quote.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new QuoteError("QUOTE_FORBIDDEN", "You cannot download this quote.", 403);
  }
  if (revision.state === "draft") {
    throw new QuoteError("QUOTE_NOT_SENT", "This quote revision has not been sent.", 409);
  }
  return readQuoteRevisionPdf(tx, {
    quote,
    revision,
    actorKey: `user:${input.userId}`,
    channel: "portal",
    storage: input.storage,
    at: input.at,
    traceId: input.traceId,
  });
}
