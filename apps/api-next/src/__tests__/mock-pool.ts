import type { QueryResultRow } from "pg";
import type { PoolClientLike, PoolLike, QueryResultLike } from "../db/types.js";

export interface RecordedQuery {
  text: string;
  values: readonly unknown[] | undefined;
}

export type QueryResponder = (
  text: string,
  values?: readonly unknown[],
) => Promise<QueryResultLike> | QueryResultLike;

export class MockPool implements PoolLike {
  public readonly queries: RecordedQuery[] = [];
  public readonly transactionLog: string[] = [];
  public releasedCount = 0;
  public ended = false;

  constructor(private readonly responder: QueryResponder) {}

  async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResultLike<T>> {
    this.queries.push({ text, values });
    const result = await this.responder(text, values);
    return result as QueryResultLike<T>;
  }

  async connect(): Promise<PoolClientLike> {
    const self = this;
    return {
      async query<T extends QueryResultRow = QueryResultRow>(
        text: string,
        values?: readonly unknown[],
      ): Promise<QueryResultLike<T>> {
        if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK") {
          self.transactionLog.push(text);
          return { rows: [], rowCount: 0 };
        }
        return self.query<T>(text, values);
      },
      release() {
        self.releasedCount += 1;
      },
    };
  }

  async end(): Promise<void> {
    this.ended = true;
  }
}
