import { describe, expect, it } from "vitest";
import { parseTransactionsCsv } from "../../src/services/csv-parser.js";

describe("parseTransactionsCsv", () => {
  it("parses snake_case and quoted CSV rows into normalized objects", () => {
    const csv = [
      'source_ref,sender_ref,receiver_ref,amount,currency,occurred_at,channel',
      'CSV-1,"AC-10482","AC-29017",1500.50,USD,2026-12-17T11:00:00Z,csv_bulk',
      'CSV-2,AC-29017,AC-55129,"1450.00",usd,2026-12-17T11:01:00Z,',
    ].join("\n");

    const rows = parseTransactionsCsv(csv);
    expect(rows).toEqual([
      {
        sourceRef: "CSV-1",
        senderRef: "AC-10482",
        receiverRef: "AC-29017",
        amount: "1500.50",
        currency: "USD",
        occurredAt: "2026-12-17T11:00:00Z",
        channel: "csv_bulk",
      },
      {
        sourceRef: "CSV-2",
        senderRef: "AC-29017",
        receiverRef: "AC-55129",
        amount: "1450.00",
        currency: "usd",
        occurredAt: "2026-12-17T11:01:00Z",
      },
    ]);
  });

  it("rejects empty CSV or unterminated quotes", () => {
    expect(() => parseTransactionsCsv("source_ref,amount\n")).toThrow(/at least one transaction row/i);
    expect(() => parseTransactionsCsv('source_ref,amount\n"unclosed,100')).toThrow(/unterminated/i);
  });
});
