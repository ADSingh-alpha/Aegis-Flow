import type { QueryResultRow } from "pg";

export interface QueryResultLike<T extends QueryResultRow = QueryResultRow> {
  rows: T[];
  rowCount: number | null;
}

export interface QueryExecutor {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResultLike<T>>;
}

export interface PoolClientLike extends QueryExecutor {
  release(err?: Error | boolean): void;
}

export interface PoolLike extends QueryExecutor {
  connect(): Promise<PoolClientLike>;
  end(): Promise<void>;
}
