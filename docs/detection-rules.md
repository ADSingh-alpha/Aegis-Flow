# Aegis Flow Detection Engine (`v1.0.0`)

## Purpose & Advisory Framing

Aegis Flow uses deterministic, versioned, explainable rules to compute an **advisory risk score (`0–100`)** whenever a new transaction is persisted (`Receive -> Validate -> Deduplicate -> Persist -> Analyse -> Score -> Alert -> Review`).

* Scores are **advisory triage signals for human analysts**, never autonomous proof of fraud or money-mule activity.
* Aegis Flow **never** autonomously freezes, blocks, or restricts real bank accounts or moves funds.
* **No accuracy, precision, or recall claims are made** for `v1.0.0`: weights and thresholds are heuristic starter parameters and have not been evaluated against labeled real-world financial crime datasets.

---

## Rule Set `v1.0.0` (`RULE_VERSION_V1`)

Both `sender` and `receiver` accounts involved in a newly persisted transaction are evaluated against a snapshot anchored at `triggerTransaction.occurredAt`. Repeated retries of an identical `source_ref` are deduplicated before detection runs, preventing duplicate assessments or alerts.

### A. Velocity Signals (max 35 points)

| Rule Code | Max Pts | Condition Summary |
|---|---|---|
| `velocity_burst` | 10 | `>= 4` txs in trailing 1h AND (`baselineHourlyRate == 0` OR `txCount1h / baselineHourlyRate >= 4`). `10` pts if `txCount1h >= 8`, else `6` pts. |
| `short_holding_time` | 13 | Minimum positive gap (`outflow.occurredAt - inflow.occurredAt`) in 24h `<= 3600s`. `13` pts (`<= 120s`), `9` pts (`<= 900s`), `5` pts (`<= 3600s`). |
| `high_pass_through_ratio` | 12 | `inflow24h >= 500`, `outflow24h > 0`, and `outflow24h / inflow24h` in `[0.75, 1.25]`. `12` pts (`[0.85, 1.10]`), `8` pts otherwise. |

### B. Flow / Graph Signals (max 35 points)

| Rule Code | Max Pts | Condition Summary |
|---|---|---|
| `fan_in_concentration` | 12 | Distinct incoming senders in 24h `>= 3` (`7` pts) or `>= 5` (`12` pts). |
| `fan_out_distribution` | 12 | Distinct outgoing receivers in 24h `>= 3` (`7` pts) or `>= 5` (`12` pts). |
| `cluster_relay_centrality` | 11 | Over a bounded 7d neighborhood: relay bridge (`uniqueSenders7d >= 2 && uniqueReceivers7d >= 2`) with `>= 6` 2-hop counterparties (`11` pts) or `>= 4` (`7` pts); or `>= 8` 2-hop counterparties (`5` pts). |

### C. Behavioural Signals (max 30 points)

| Rule Code | Max Pts | Condition Summary |
|---|---|---|
| `unusual_amount` | 10 | Requires `>= 3` prior 30d transactions (`hasAmountBaseline = true`). Triggers when `amount >= 500` and `amount / priorMedian30d >= 3` (`6` pts) or `>= 5` with `amount >= 1000` (`10` pts). |
| `repeated_amounts` | 8 | Transactions in 24h within `±2%` of another transaction in the same window: `>= 3` (`8` pts) or `2` (`4` pts). |
| `dormant_to_active` | 7 | `>= 14` days since prior activity before the current 24h window, combined with `>= 2` txs in 24h or `amount >= 1000`. |
| `time_of_day_deviation` | 5 | Requires `>= 5` prior 30d transactions; triggers if transaction occurs during `00:00–04:59 UTC` when prior 30d history had zero activity in that window. |

---

## Risk Levels & Alert Generation

* `0–39`: `low`
* `40–64`: `medium`
* `65–84`: `high`
* `85–100`: `critical`
* **Alert threshold**: `score >= 45` (`shouldAlert = true`).
* **Alert deduplication**: If an account already has an open alert (`needs_review` or `investigating`), new qualifying transactions link to that open alert via `alert_transactions` and update its `assessment_id`, `severity` (monotonic non-decreasing), and `associated_amount` (`GREATEST`) instead of flooding the queue.
* **Persisted explainability**: Every assessment saves `rule_version`, raw `signals` JSONB, human-readable `reasons` JSONB array, `evidence` JSONB (`triggerTransactionId`, `window24hTransactionIds`, `metrics`), and `assessed_at`.

---

## Known Limitations

1. **No empirical calibration**: Rule weights and thresholds are uncalibrated heuristics. Before production use, evaluate false-positive and false-negative rates on labeled historical investigations.
2. **Single-currency window sums**: `inflow24h` and `outflow24h` sum `amount` directly without FX conversion; mixed-currency accounts can skew `passThroughRatio`.
3. **UTC hour assumption**: `time_of_day_deviation` checks `00:00–04:59 UTC` rather than account-country local timezones.
4. **Cold-start baseline**: Accounts with fewer than 3–5 historical transactions skip baseline-dependent signals (`unusual_amount`, `time_of_day_deviation`), reducing sensitivity on brand-new accounts.
5. **Graph visibility boundary**: 2-hop cluster metrics only see accounts and transactions ingested into Aegis Flow; off-platform hops are unobserved.
