# Eval: knowledge.rewrite_query v2 (2026-10-26)

- Provider: gemini
- Cases: 12, passed 12 (100%)
- Thresholds: met
- Cost: $0.0042 · latency p50 1053.5 ms, p95 1395 ms
- Run: `dfa0de9a-42c8-4153-8374-0a8e944f2540` (eval_runs)

## Fields

| Field | Critical | Accuracy | Threshold | Result |
|---|---|---|---|---|
| mentionedCustomerId | yes | 100% | 98% | pass |
| searchQuery#facts | no | 100% | 95% | pass |

## Failed cases

None.
