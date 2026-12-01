# Free-Tier AI Architecture & Quota Management

This document details the configuration, quota budget, safety guardrails, and reliability enhancements for operating Assessment AI completely on free-tier models (such as OpenRouter `:free` endpoints).

---

## 1. Request Budget & Rate Limiting

OpenRouter free models operate under tight community constraints (~20 requests per minute and ~50 requests per day across free accounts, with failed requests counting against the limit). Assessment AI implements a robust multi-layered quota budget:

### Environment Configuration
- `AI_FREE_TIER_MODE=1`: Activates free-tier budget safeguards.
- `AI_BATCH_SIZE=10`: Groups question generation into batches of 10 to minimize request volume.
- `AI_MAX_PARALLEL=1`: Executes batches sequentially to avoid concurrent rate-limit collisions.
- `AI_REQUESTS_PER_MINUTE=15`: Sliding window rate limiter (default: 15 req/min).
- `AI_REQUESTS_PER_DAY=40`: Daily request ceiling (default: 40 req/day).

### Persistent Daily Budget
- **Persistence Store**: Backed by an atomic SQLite table (`ai_daily_usage(date_utc, count, updated_at)`) in `ai-service/data/quota.db`.
- **Process Resilient**: Restarts, worker reboots, and redeploys never reset the request count.
- **Midnight UTC Rollover**: Automatically resets daily counts at 00:00 UTC (5:30 AM IST).
- **Fail-Fast Defense**: When the daily budget (40) is reached, requests immediately abort with:
  > *"The daily free AI quota is used up. It resets at 5:30 AM IST. Library-only assessments still work."*
  No endless retry loops or provider spamming are allowed.

---

## 2. Quota-Aware Generation & Library-First Strategy

To conserve free AI credits for necessary custom roles, Assessment AI always prioritizes the curated question library:

1. **Zero AI Calls When Library is Sufficient**:
   - If the pre-seeded library has &ge; requested questions for the selected area and difficulty, zero AI calls are dispatched.
2. **Real-Time Availability Probing**:
   - `/api/assessments/availability` checks question counts before assessment generation.
   - Setup screen highlights: `"AI questions needed: X (Y available from library)"`.
3. **One-Click Library Assessment**:
   - If shortfall exists, candidates or admins can click `"Use only library questions (N available)"` to run an immediate, zero-cost assessment.

---

## 3. Supported Free Models & Fallback Chain

All models are driven strictly by environment variables without hardcoded paid defaults:

- `LLM_BASE_URL`: `https://openrouter.ai/api/v1`
- `LLM_MODEL`: `deepseek/deepseek-chat:free` (Primary free model)
- `LLM_FALLBACK_MODELS`:
  1. `meta-llama/llama-3.3-70b-instruct:free`
  2. `qwen/qwen-2.5-coder-32b-instruct:free`

### Fallback Lifecycle
1. Primary model is attempted with low temperature (`0.1`) and JSON schema enforcement.
2. If OpenRouter returns a `429 RateLimitError` or service error, the engine immediately transitions to the next fallback model in the chain.
3. If JSON validation fails, the engine performs a targeted schema-correction prompt before failing over to the secondary model.

---

## 4. Robustness Pipeline for Free Models

Free community models frequently wrap JSON in conversational commentary, markdown code fences, or leave trailing commas. Assessment AI runs a dedicated JSON repair pipeline:

```
Raw Output
   ↓
[Fenced Markdown Stripper] → (Strips ```json ... ``` and surrounding conversational prose)
   ↓
[Outer Balanced Bracket Extractor] → (Extracts outermost balanced `{ ... }` or `[ ... ]`)
   ↓
[Trailing Comma Normalizer] → (Removes invalid commas before closing brackets: `,\s*}` / `,\s*]`)
   ↓
[Pydantic Schema Validation] → (Validates typing, options length, correct answer flags)
```

---

## 5. Safe Error Handling & Telemetry

- **Zero Information Leakage**: Error handlers map `402`, `429`, `502`, `503`, and `504` errors to plain-language, user-safe messages. API keys, organization IDs, model slugs, and OpenRouter HTTP headers are never exposed to the client.
- **Live Quota Telemetry**:
  - `GET /health/ai`: Safe health check exposing active quota usage, daily limit, reset schedule, and model status.
  - Generation Screen Status Line: `"AI quota today: X of 40 used"`.
