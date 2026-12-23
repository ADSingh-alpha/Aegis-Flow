import { ValidationError } from "../errors/app-error.js";

function splitCsvLines(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const text = input.replace(/^\uFEFF/, "");

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field.trim());
      field = "";
    } else if (char === "\r" && next === "\n") {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = "";
      i += 1;
    } else if (char === "\n" || char === "\r") {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (inQuotes) {
    throw new ValidationError("Malformed CSV: unterminated quoted field");
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

const HEADER_ALIASES: Record<string, string> = {
  sourceref: "sourceRef",
  source_ref: "sourceRef",
  senderid: "senderId",
  sender_id: "senderId",
  senderref: "senderRef",
  sender_ref: "senderRef",
  receiverid: "receiverId",
  receiver_id: "receiverId",
  receiverref: "receiverRef",
  receiver_ref: "receiverRef",
  amount: "amount",
  currency: "currency",
  channel: "channel",
  occurredat: "occurredAt",
  occurred_at: "occurredAt",
};

export function parseTransactionsCsv(csvText: string): Record<string, unknown>[] {
  const rows = splitCsvLines(csvText);
  if (rows.length < 2) {
    throw new ValidationError("CSV must contain a header row and at least one transaction row");
  }

  const rawHeaders = rows[0];
  const mappedHeaders = rawHeaders.map((h) => HEADER_ALIASES[h.trim().toLowerCase()] ?? h.trim());

  const records: Record<string, unknown>[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const cells = rows[i];
    const obj: Record<string, unknown> = {};
    for (let col = 0; col < mappedHeaders.length; col += 1) {
      const key = mappedHeaders[col];
      const value = cells[col] ?? "";
      if (value.length > 0) {
        obj[key] = value;
      }
    }
    records.push(obj);
  }

  return records;
}
