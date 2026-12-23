import type { QueryExecutor } from "../db/types.js";
import type { GraphEdge, GraphNode, GraphResponse, RiskCategory } from "../types.js";

interface GraphEdgeRow {
  source_id: string;
  source_ref: string;
  target_id: string;
  target_ref: string;
  transaction_count: string | number;
  volume: string | number;
  currency: string;
  last_transaction_at: Date | string;
}

interface GraphNodeRow {
  id: string;
  external_ref: string;
  display_name: string;
  country_code: string | null;
  risk_score: number | null;
  risk_category: RiskCategory | null;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

export class GraphRepository {
  constructor(private readonly db: QueryExecutor) {}

  async getAccountGraph(options: {
    limitNodes: number;
    limitEdges: number;
    offset: number;
    sinceHours?: number;
  }): Promise<GraphResponse> {
    const limitNodes = Math.min(Math.max(options.limitNodes, 1), 200);
    const limitEdges = Math.min(Math.max(options.limitEdges, 1), 500);
    const offset = Math.max(options.offset, 0);

    const edgeValues: unknown[] = [];
    let timeFilter = "";
    if (options.sinceHours !== undefined) {
      const sinceIso = new Date(Date.now() - options.sinceHours * 3600 * 1000).toISOString();
      edgeValues.push(sinceIso);
      timeFilter = `WHERE t.occurred_at >= $${edgeValues.length}`;
    }

    edgeValues.push(limitEdges);
    const limitParam = `$${edgeValues.length}`;
    edgeValues.push(offset);
    const offsetParam = `$${edgeValues.length}`;

    const edgeResult = await this.db.query<GraphEdgeRow>(
      `SELECT
         t.source_account_id AS source_id,
         src.external_ref AS source_ref,
         t.destination_account_id AS target_id,
         dst.external_ref AS target_ref,
         COUNT(*)::int AS transaction_count,
         SUM(t.amount)::numeric(20, 2) AS volume,
         t.currency,
         MAX(t.occurred_at) AS last_transaction_at
       FROM transactions t
       INNER JOIN accounts src ON src.id = t.source_account_id
       INNER JOIN accounts dst ON dst.id = t.destination_account_id
       ${timeFilter}
       GROUP BY t.source_account_id, src.external_ref, t.destination_account_id, dst.external_ref, t.currency
       ORDER BY MAX(t.occurred_at) DESC
       LIMIT ${limitParam} OFFSET ${offsetParam}`,
      edgeValues,
    );

    const edges: GraphEdge[] = edgeResult.rows.map((row) => ({
      source: row.source_id,
      sourceRef: row.source_ref,
      target: row.target_id,
      targetRef: row.target_ref,
      transactionCount: Number(row.transaction_count),
      volume: Number(row.volume),
      currency: row.currency,
      lastTransactionAt: toIso(row.last_transaction_at),
    }));

    const nodeResult = await this.db.query<GraphNodeRow>(
      `SELECT
         ac.id,
         ac.external_ref,
         ac.display_name,
         ac.country_code,
         COALESCE(ra.risk_score, al.risk_score) AS risk_score,
         COALESCE(ra.risk_category, al.risk_category) AS risk_category
       FROM accounts ac
       LEFT JOIN LATERAL (
         SELECT risk_score, risk_category
         FROM risk_assessments
         WHERE account_id = ac.id
         ORDER BY assessed_at DESC
         LIMIT 1
       ) ra ON true
       LEFT JOIN LATERAL (
         SELECT risk_score, risk_category
         FROM alerts
         WHERE account_id = ac.id
         ORDER BY detected_at DESC
         LIMIT 1
       ) al ON true
       ORDER BY COALESCE(ra.risk_score, al.risk_score, 0) DESC, ac.created_at ASC
       LIMIT $1 OFFSET $2`,
      [limitNodes, offset],
    );

    const nodes: GraphNode[] = nodeResult.rows.map((row) => ({
      id: row.id,
      accountRef: row.external_ref,
      displayName: row.display_name,
      countryCode: row.country_code,
      riskScore: row.risk_score !== null ? Number(row.risk_score) : null,
      riskCategory: row.risk_category,
      advisoryOnly: true,
    }));

    return {
      nodes,
      edges,
      pagination: {
        limitNodes,
        limitEdges,
        offset,
      },
    };
  }
}
