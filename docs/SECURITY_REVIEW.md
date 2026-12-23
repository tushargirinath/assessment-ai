# Security Review & Hardening Report (Prompt 12A)

Read-only security audit of the Assessment AI codebase (`Next.js 15` app, `ai-service` FastAPI microservice, Prisma schema, SQL migrations, and git history).

---

## Executive Summary & Findings by Severity

| Severity | Count | Key Findings |
| :--- | ---: | :--- |
| **High** | 2 | 1. Production npm dependencies have 4 High advisories (`postcss` via `next`, `zod < 4.6.6`, `dompurify` via `monaco-editor`) and `ai-service` `starlette==0.50.0` has 5 CVEs (`PYSEC-2026-161/248/249/2280/2281`) + `python-dotenv==1.1.0` (`PYSEC-2026-2270`).<br>2. Candidates can select `CODING` mode for roles with 0 eligible coding questions, triggering AI/blank fallback or dead-end; and unlimited `CONFIGURING` drafts allow unbounded DB growth. |
| **Medium** | 5 | 1. `GET /api/ai/quota` has **no authentication** (`getCurrentUser()` missing), exposing global AI usage counts and allowing unauthenticated upstream calls.<br>2. Several candidate write/read routes lack Zod validation (notably `POST /api/assessments/availability` reading arbitrary `skillIds`/`requestedCount`) and candidate write routes (`POST /api/assessments`, `PATCH config`, `PUT answers`, `PUT code`, `POST start/submit/abandon`, `DELETE assessment`) lack rate limiting.<br>3. `POST /api/assessments/[id]/result` and a few candidate catch blocks return `err?.message` on `500` responses.<br>4. No `Permissions-Policy` header; no `Content-Security-Policy` directive beyond `frame-ancestors 'none'` (needs `Content-Security-Policy-Report-Only` rollout).<br>5. No scheduled cleanup cron for stale `CONFIGURING` assessments, expired `VALIDATED` import jobs, or old `user_rate_limits` rows; `.env.example` is missing 10 env vars used in code. |
| **Low** | 3 | 1. Dev dependencies (`vitest`, `tinypool`, `cross-spawn`, `deepmerge-ts`, `effect`, `minimatch`) and `pytest==9.0.2` have advisories (build/test time only).<br>2. `ai-service` `generate_structured` logs/accepts untrusted JD/focus text without explicit delimiter-hardening beyond system prompt instructions (though output is Zod/Pydantic-validated).<br>3. `scripts/verify-admin-management.ts` and `scripts/verify-admin-schema.ts` use `$queryRawUnsafe` for static table/EXPLAIN verification (safe in dev scripts, should be explicitly allowlisted or kept out of `app/` and `lib/`). |
| **Info** | 4 | 1. Zero secret patterns found across full `git log -p --all` and working tree; only `.env.example` and `ai-service/.env.example` committed.<br>2. Zero `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function`, or `"use server"` actions in `app/`, `lib/`, `components/`.<br>3. All 29 app/admin tables in `db/002..009` have RLS enabled with 0 public policies (`db/verify_rls.sql` written to verify all 30 schema tables including `"Assessment Data"`).<br>4. Zero-leak DTOs and `selectQuestions` exclude `is_correct`, `explanation`, `correct_option`, `reference_solution`, and hidden test expected outputs. |

---

## 1. Route Inventory & Authorization Enforcement

- **Public pages/routes:** `/`, `/login`, `/signup`, `POST /api/auth/signout` (actually `app/auth/signout/route.ts`).
- **Candidate pages (`app/assessments/**`):** All 8 pages (`page.tsx`, `new`, `[id]/jd`, `[id]/skills`, `[id]/generate`, `[id]/preview`, `[id]/take`, `[id]/result`) call `getCurrentUser()` on the server and redirect to `/login` if unauthenticated (defense-in-depth behind `middleware.ts`).
- **Candidate APIs (`app/api/catalog/**`, `app/api/skills/search`, `app/api/runner/health`, `app/api/assessments/**`, `app/api/ai/warmup`):** All call `getCurrentUser()` and return `401` if null.
  - **Finding (Medium):** `app/api/ai/quota/route.ts` (`GET`) has **no `getCurrentUser()` check** and calls `aiClient.getQuotaStatus()` unauthenticated.
- **Admin pages (`app/admin/**`):**
  - `app/admin/layout.tsx` calls `requireAdmin("/admin", { allowAal1: true })` (renders minimal shell at `aal1` with no data).
  - `app/admin/security/setup` and `app/admin/security/verify` call `requireAdmin(..., { allowAal1: true })`.
  - `app/admin/audit` and `app/admin/admins` call `requireFullAdmin(...)` (enforces `ADMIN_FULL` + `aal2` when `ADMIN_REQUIRE_MFA=1`).
  - All other 14 admin pages call `requireAdmin(...)` (enforces `aal2` when `ADMIN_REQUIRE_MFA=1`).
- **Admin APIs (`app/api/admin/**`):** Every route wraps handlers in `adminRoute(...)` (which calls `requireAdminApi(minRole, { allowAal1 })`, verifies `Origin`/`Referer` CSRF, checks `Content-Type`, and applies `checkAdminWriteRateLimit` on mutating methods). Security enroll/factors/verify routes are the only ones with `allowAal1: true`.
- **Server Actions:** None (`"use server"` count = 0).

---

## 2. Ownership & IDOR

- **Candidate assessments (`app/api/assessments/[id]/**`):** Every route queries `assessment` by `id` and checks `assessment.userId !== user.id`, returning `404` (never `403` to avoid ID enumeration).
- **Private candidate JDs (`job_descriptions.created_by_user_id`):**
  - Candidate queries use `candidateJdWhere(user.id)` (`(liveLibraryJd) OR (createdByUserId = user.id)`).
  - Admin JD services (`lib/admin/services/jobDescriptions.ts`) filter `createdByUserId: null` on all reads/updates/deletes and return `404` for private candidate JD IDs.
  - Admin audit log never resolves or displays private candidate JD text.

---

## 3. Input Validation

- **Admin APIs:** All mutating JSON routes pass a Zod `schema` to `adminRoute` (except `POST /api/admin/imports/validate` which enforces multipart size/type/ZIP-bomb/CSV limits via `lib/admin/imports/*` and `POST /api/admin/questions/[id]/verify` which takes no body).
- **Candidate APIs:**
  - Validated with Zod: `POST /api/assessments`, `PATCH /api/assessments/[id]/config`, `POST /api/assessments/[id]/jd`, `PUT /api/assessments/[id]/answers`, `PUT /api/assessments/[id]/code`, `PUT /api/assessments/[id]/questions/[qid]/review`, `POST /api/assessments/[id]/coding/[qid]/run`, `POST /api/assessments/[id]/coding/[qid]/submit`.
  - **Finding (Medium):** `POST /api/assessments/availability` parses `request.json()` without Zod (`skillIds`, `requestedCount`, `mode`, `difficulty` are unvalidated).
  - **Finding (Low):** `GET /api/skills/search` and `GET /api/catalog/*` rely on string params/Prisma parameterized queries without explicit Zod length caps.

---

## 4. Raw SQL

- All application code in `lib/` and `app/` uses Prisma ORM or parameterized tagged templates (`prisma.$queryRaw\`...\``, `prisma.$executeRaw\`...\``).
- Zero occurrences of `$queryRawUnsafe` or `$executeRawUnsafe` in `app/`, `lib/`, or `components/`.
- **Finding (Low):** `scripts/verify-admin-management.ts:141` (`EXPLAIN`) and `scripts/verify-admin-schema.ts:55` (static table count check) use `$queryRawUnsafe` in CLI verification scripts only.

---

## 5. Output Encoding, PDF & CSV

- **DOM / JS sinks:** Zero occurrences of `dangerouslySetInnerHTML`, `innerHTML`, `document.write`, `eval(`, or `new Function` across `app/`, `lib/`, and `components/`. React escapes all rendered text (verified by XSS tests in `tests/admin-questions.test.ts`).
- **CSV exports (`lib/admin/imports/csv.ts` `buildInjectionSafeCsv`):** Neutralizes formula injection (`=`, `+`, `-`, `@`, `\t`, `\r` prefixed with `'`) and quotes fields per RFC 4180.
- **PDF export (`app/api/assessments/[id]/report.pdf/route.ts`):** Uses `pdfkit` (`doc.text(...)`), which renders plain text glyphs without HTML/JS evaluation.

---

## 6. Outbound Requests & Keys

- `lib/ai-client.ts` calls **only** `process.env.AI_SERVICE_URL` (HTTPS required when `NODE_ENV === "production"`), authenticating with `X-AI-Secret: process.env.AI_SERVICE_SECRET`. No user-controlled URLs or hosts.
- `ai-service/llm.py` calls **only** `LLM_BASE_URL` (OpenRouter `https://openrouter.ai/api/v1`) with `LLM_API_KEY`.
- `ai-service/runner.py` calls **only** `JUDGE0_API_URL` (`https://judge0-ce.p.rapidapi.com`) with `JUDGE0_API_KEY` and `JUDGE0_API_HOST` when `CODE_RUNNER_MODE=judge0`.
- Neither `LLM_API_KEY` nor `JUDGE0_API_KEY` exists in Next.js or client bundles.

---

## 7. Secrets & Environment Inventory

- **Git history (`git log -p --all`) & working tree scan:** **0 secret findings** (JWTs, Postgres URIs with passwords, `sk-`, `xai-`, `SUPABASE_SERVICE_ROLE_KEY`, private keys). Only `.env.example` and `ai-service/.env.example` were ever committed.
- **`.gitignore`:** Ignores `.env`, `.env*.local`, `.env.local`, `.env.development.local`, `.env.test.local`, `.env.production.local`. Missing `.env.staging.local` (covered by `.env*.local`, will add explicitly for clarity).
- **`NEXT_PUBLIC_*` check:** Only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` exist; neither is a secret.
- **Finding (Medium) — Missing from `.env.example`:** 10 env vars read in TS/TSX are not documented in `.env.example`: `ADMIN_AI_REQUESTS_PER_DAY`, `ADMIN_CODE_RUNS_PER_DAY`, `ADMIN_IMPORT_ROWS_PER_DAY`, `ADMIN_REQUIRE_MFA`, `ADMIN_WRITE_RATE_LIMIT_PER_10_MIN`, `AI_MAX_PARALLEL`, `IMPORT_COMMIT_PER_HOUR`, `IMPORT_VALIDATE_PER_HOUR`, `PRISMA_LOG_QUERIES`, and `NODE_ENV` (runtime).

---

## 8. Headers & Cookies

- **Current headers (`next.config.ts`):** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `Referrer-Policy: strict-origin-when-cross-origin`.
- **Admin routes (`middleware.ts`):** `X-Robots-Tag: noindex, nofollow`, `Cache-Control: no-store`.
- **Cookies (`middleware.ts`, `lib/supabase/server.ts`):** Supabase SSR cookies set `sameSite: "lax"` and `secure: true` in production (`NODE_ENV === "production"`).
- **Finding (Medium) — Missing headers:** No `Permissions-Policy` header; no full `Content-Security-Policy`.
- **CSP feasibility:** Monaco Editor is bundled locally (`monaco-editor`), Tailwind/Next inject inline styles and Next hydration scripts. A strict `Content-Security-Policy-Report-Only` header (`default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://*.supabase.co wss://*.supabase.co; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; report-uri /api/csp-report`) is feasible to deploy in report-only mode first, monitor `/api/csp-report` for 7 days, and tighten/enforce once clean.

---

## 9. Rate Limits & Abuse

- **Protected today:**
  - Candidate AI (`generate`, `jd`, `replace`): `checkUserAiRateLimit` (30/hr per user) + global `ai_daily_quota` (40/day).
  - Candidate coding (`run`, `submit`): `checkUserCodingExecutionRateLimit` (30 / 10 min per user).
  - Candidate warmup: `checkUserWarmupRateLimit` (6 / 1 min per user).
  - Admin writes: `checkAdminWriteRateLimit` (120 / 10 min per admin).
  - Admin AI: `checkAdminAiRateLimit` (10 / 10 min) + `admin_ai_daily_usage` (30/day per admin).
  - Admin code runs: `checkAdminCodeRunRateLimits` (10 / 10 min, 20/day per admin) + `admin_code_daily_usage` (50/day global).
  - Admin imports / coverage export / MFA verify: 10/hr validate, 10/hr commit, 10/hr export, 10/10min MFA verify.
- **Finding (Medium) — Unprotected candidate write endpoints:** `POST /api/assessments` (assessment creation — unlimited `CONFIGURING` drafts), `PATCH /api/assessments/[id]/config`, `PUT /api/assessments/[id]/answers`, `PUT /api/assessments/[id]/code`, `POST /api/assessments/[id]/start`, `POST /api/assessments/[id]/submit`, `POST /api/assessments/[id]/abandon`, `DELETE /api/assessments/[id]` have no rate limits (mitigated for answers/code by ownership + `IN_PROGRESS` check, but `POST /api/assessments` needs a 20-draft cap + rate limit).

---

## 10. Dependencies (`pnpm audit` & `pip-audit`)

- **`pnpm audit --prod` (4 High, 3 Moderate, 0 Critical):**
  - `postcss` (`<=8.5.22`, via `next`) — `GHSA-qx2v-qp2m-jg93`, `GHSA-6g55-p6wh-862q`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-r28c-9q8g-f849` (High/Moderate).
  - `zod` (`<4.6.6`, pinned `^3.24.1` for `@hookform/resolvers@3.10.0`) — `GHSA-mrhx-c7xc-m3w5` (High: memory exhaustion on oversized constrained collections).
  - `dompurify` (`<3.5.0`, via `monaco-editor@0.58.0`) — `GHSA-qm7q-q8h9-jg8q`, `GHSA-hrxw-jjj6-2g2j` (High/Moderate).
- **`pnpm audit` (dev + prod: 3 Critical, 8 High, 6 Moderate, 1 Low):** adds dev-only advisories in `tinypool`, `vitest`, `@vitest/mocker`, `cross-spawn`, `deepmerge-ts`, `effect`, `minimatch`.
- **`pip-audit -r ai-service/requirements.txt` (14 advisories across 3 packages):**
  - `starlette==0.50.0` (via `fastapi==0.122.0`) — `PYSEC-2026-161`, `PYSEC-2026-248`, `PYSEC-2026-249`, `PYSEC-2026-2280`, `PYSEC-2026-2281` (fix `>=1.3.1`).
  - `python-dotenv==1.1.0` — `PYSEC-2026-2270` (fix `>=1.2.2`).
  - `pytest==9.0.2` (test-only) — `PYSEC-2026-1845` (fix `>=9.0.3`).

---

## 11. AI & Runner Abuse & Worst-Case Daily Cost

- **Prompt injection:** Untrusted text (`jdText`, `focusNotes`, imported text) is passed to `ai-service` and validated strictly against Pydantic/Zod schemas (`ExtractedSkillIds`, `GeneratedQuestionSchema`, etc.) and stripped of HTML/markdown links on JD/admin import paths.
- **Worst-case daily cost (at default caps):**
  - **Candidate LLM:** Global cap `AI_REQUESTS_PER_DAY=40` requests/day (shared across all candidates; each `generate_structured` retry/fallback increments `llm_requests_made`).
  - **Admin LLM:** `ADMIN_AI_REQUESTS_PER_DAY=30` requests/day **per admin** (`N_admins * 30` max).
  - **Candidate Judge0 runs:** `CODING_RATE_LIMIT_PER_10_MIN=30` runs per 10 min per user (up to `4,320` runs/day per user if scripted continuously, plus `submit` calls).
  - **Admin Judge0 runs:** Global cap `ADMIN_CODE_RUNS_PER_DAY=50` runs/day across all admins.

---

## 12. Privacy & Retention

- **PII stored:** `profiles` (`email`, `name`), `admins` (`email`, `name`), `assessments` (linked to `user_id`, `jd_text`), `user_answers` (submitted code/answers), `admin_audit_log` (`admin_user_id`), `admin_import_jobs` (`admin_user_id`, `file_name`).
- **Logging audit:** Console logs in `lib/` and `app/api/` log error messages/warnings only — no emails, raw JD text, question text, or submitted code are logged.
- **Retention gap (Medium):** `user_rate_limits` only prunes >24h opportunistically on write; `admin_import_jobs` (`VALIDATED`) and abandoned `CONFIGURING` assessments with 0 questions accumulate indefinitely without a cleanup cron.

---

## 13. Zero-Leak Surface

- Candidate DTOs (`lib/dto/question.dto.ts`): `buildQuestionPreviewDTO`, `buildCodingQuestionTakeDTO` use explicit field allowlists — never return `is_correct`, `isCorrect`, `explanation`, `correct_option`, `reference_solution`, `reference_verified_*`, or hidden `CodingTestCase.expectedOutput`.
- `app/api/assessments/[id]/result/route.ts` returns only `score`, `total`, `percentage`, `completedAt`, `skillScores`.
- Currently verified by `tests/candidate-visibility.test.ts`, `tests/admin-questions.test.ts`, and `e2e/verification.spec.ts`; **gap:** no single generic recursive key-scan test across all candidate GET/POST route handlers yet (will add in STEP B).

---

## 14. RLS Verification (`db/verify_rls.sql`)

- By inspection of `db/002_app_tables.sql` through `db/009_admin_imports.sql`, all 29 application and admin tables have `ENABLE ROW LEVEL SECURITY` with **0 public policies** (blocking direct Supabase anon/REST access).
- The 30th model in `prisma/schema.prisma`, `AssessmentData` (`@@map("Assessment Data")`), is a Supabase starter table not created by our migrations.
- **Action for you:** Run [db/verify_rls.sql](file:///c:/Users/Tushar%20D%20C/Desktop/Projects/assessment-ai/db/verify_rls.sql) (read-only `SELECT`) in the Supabase SQL Editor to verify live RLS status across all 30 tables.

---

## STEP B Implementation Plan (Awaiting Approval)

1. **Fixes & Hardening:**
   - Require `getCurrentUser()` on `GET /api/ai/quota` and add Zod validation to `POST /api/assessments/availability`.
   - Remove raw `err?.message` from 500 responses in candidate routes (`result/route.ts`, etc.).
   - Document all missing env vars in `.env.example` with `[SECRET]` or `[PUBLIC]` tags; add `CRON_SECRET` (`[SECRET]`) and `CANDIDATE_CODING_REQUIRES_LIBRARY` (`[PUBLIC]`).
   - Add `Permissions-Policy` and `Content-Security-Policy-Report-Only` headers in `next.config.ts` + rate-limited `/api/csp-report` logging only `blocked-uri` and `violated-directive`.
   - Upgrade `ai-service/requirements.txt` (`fastapi`, `starlette`, `python-dotenv`, `pytest`) and address `pnpm audit --prod` advisories (via safe overrides/upgrades where compatible with Next 15 / React 19 / Zod 3).
2. **Candidate-Side Hardening (only candidate changes in this prompt):**
   - `codingAvailable` boolean on `GET /api/catalog/job-titles/[slug]` (computed using `lib/admin/coverage` rules, cached with catalog tags), gated by `CANDIDATE_CODING_REQUIRES_LIBRARY` (default `"1"`), hiding Coding mode on `/assessments/new` and rejecting `mode: "CODING"` on `POST /api/assessments` and `PATCH /api/assessments/[id]/config` when false.
   - 20-draft cap (`CONFIGURING` status) in `POST /api/assessments` with a friendly message.
   - `GET /api/cron/cleanup` (constant-time `Bearer <CRON_SECRET>`, daily in `vercel.json`) deleting up to 1,000 rows/table/run of >30d empty `CONFIGURING` assessments, >7d `VALIDATED` import jobs, and >48h `user_rate_limits`.
3. **Regression Security Tests (Vitest) & CI:**
   - `docs/route-matrix.json` + route-matrix test; forbidden-patterns test (`$queryRawUnsafe`, `$executeRawUnsafe`, `dangerouslySetInnerHTML`, `eval`, `new Function`); env-tag test; `scripts/scan-secrets.ts` + unit test; admin `writeAudit` static coverage test; generic recursive zero-leak test over candidate API handlers.
   - `.github/workflows/ci.yml` (no secrets, no DB, no `verify-*.ts`, no `e2e:staging`) + `.github/dependabot.yml`.
4. **Staging-Safe Authenticated E2E Suite:**
   - `docs/STAGING_SETUP.md`, `.gitignore` updates, `pnpm dev:staging` / `pnpm e2e:staging` / `pnpm e2e:staging:cleanup`, `E2E_STAGING_PROJECT_REF` vs `PRODUCTION_SUPABASE_REF` hard guard + unit test, `scripts/staging-create-users.ts`, and the 6 authenticated Playwright specs (candidate library-only, candidate role+stubbed AI+timer, admin full lifecycle+import+audit+admins, add-only 403/not-found, MFA TOTP with pinned `otpauth`, and `@axe-core/playwright` accessibility scans).
5. **Verification:** Run `typecheck`, `lint`, `vitest`, `pytest`, `build`, `scan-secrets`, `pnpm audit`, `pip-audit`, all `verify-*.ts` scripts (confirming local `.env` project ref first), and non-authenticated Playwright tests.

---

## STEP B1 Implementation & Remediation Record

### 15. Dependency Advisory Analysis & Decisions

| Package | Advisory | Affected / Installed | Exploitability in This App | Resolution / Decision |
| :--- | :--- | :--- | :--- | :--- |
| `dompurify` (via `monaco-editor@0.58.0`) | `GHSA-qm7q-q8h9-jg8q`, `GHSA-hrxw-jjj6-2g2j` | `<3.5.0` (`3.4.17`) | Low (only used internally by Monaco rich hover/markdown) | **Fixed:** `pnpm-workspace.yaml` override `dompurify >= 3.5.0` (`3.5.0` published `2026-11-22`). |
| `postcss` (via `next@15.5.29`) | `GHSA-qx2v-qp2m-jg93`, `GHSA-6g55-p6wh-862q`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-r28c-9q8g-f849` | `<=8.5.22` (`8.4.31`) | Not exploitable at runtime (build-time CSS compilation only) | **Fixed:** `pnpm-workspace.yaml` override `postcss >= 8.5.23` (`8.5.35` published `2026-12-11`). |
| `zod` (`3.25.76`, published `2026-12-12`) | `GHSA-mrhx-c7xc-m3w5` (High: memory exhaustion on oversized constrained collections) | `<4.6.6` (no patched 3.x exists; `@hookform/resolvers@3.10.0` requires `zod ^3`) | Mitigated: all Zod array/string schemas use explicit `.max(...)` bounds and 2 MB upload caps | **Accepted Risk** in `pnpm-workspace.yaml` (`auditConfig.ignoreGhsas`), **Expiry: `2027-03-31`** (migrate to Zod 4 + `@hookform/resolvers` 4+). |
| `starlette` (via `fastapi==0.122.0`) | `PYSEC-2026-161/248/249/2280/2281` | `0.50.0` | Potential DoS/multipart parsing issues in Starlette | **Fixed:** Upgraded `fastapi==0.168.0` in `ai-service/requirements.txt` (`pip-audit`: 0 vulnerabilities). |
| `python-dotenv` | `PYSEC-2026-2270` | `1.1.0` | Local `.env` loading | **Fixed:** Upgraded `python-dotenv==1.2.4` in `ai-service/requirements.txt`. |
| `pytest` (test-only) | `PYSEC-2026-1845` | `9.0.2` | Test runner only | **Fixed:** Upgraded `pytest==9.2.0` in `ai-service/requirements.txt`. |

### 16. Final Rate-Limit Table

| Endpoint Class | Limiter / Mechanism | Limit | Exceed Response |
| :--- | :--- | :--- | :--- |
| Candidate AI (`generate`, `jd`, `replace`) | DB (`user_rate_limits`) + `ai_daily_quota` | `30 / hour` per user (`40 / day` global) | `429` + `Retry-After` / `402` |
| Candidate coding (`run`, `submit`) | DB (`user_rate_limits`) | `30 / 10 min` per user | `429` + `Retry-After` |
| Candidate warmup (`/api/ai/warmup`) | DB (`user_rate_limits`) | `6 / min` per user | `429` + `Retry-After` |
| Candidate create assessment | DB (`user_rate_limits`) + 20-draft cap | `30 / hour` per user, max `20` `CONFIGURING` | `429` + `Retry-After` / `400` |
| Candidate submit | DB (`user_rate_limits`) | `30 / hour` per user | `429` + `Retry-After` |
| Candidate start, replace, abandon, delete | DB (`user_rate_limits`) | `60 / hour` per user | `429` + `Retry-After` |
| Candidate availability, quota read, runner health | DB (`user_rate_limits`) | `120 / hour` per user | `429` + `Retry-After` |
| Candidate autosaves (`answers`, `code`) | In-memory per-instance ceiling (no DB writes) | `600 / 10 min` per user | `429` + `Retry-After` |
| CSP reports (`/api/csp-report`) | In-memory per hashed IP (no DB writes) | `60 / 10 min` per IP hash | `204` (silent drop) |
| Admin writes (`adminRoute`) | DB (`user_rate_limits`) | `120 / 10 min` per admin | `429` |
| Admin AI / Code runs / Imports / Exports / MFA | DB (`user_rate_limits` + daily tables) | 10/10m AI (30/d), 20/10m code (50/d global), 120/hr val, 60/hr commit, 5–10/hr export, 10/10m MFA | `429` |

### 17. CSP Rollout Plan

1. `next.config.ts` now emits `Content-Security-Policy-Report-Only` alongside `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()` and `Content-Security-Policy: frame-ancestors 'none'`.
2. Violations post to `POST /api/csp-report` (`application/csp-report` or `application/reports+json`, max 4 KB, rate-limited by hashed IP, logging only `directive` and `blockedUri` without query/fragment, returning `204`).
3. After **7 days** of clean reports in production (no legitimate Monaco/Supabase/Next.js blocks), promote `Content-Security-Policy-Report-Only` to `Content-Security-Policy` (or tighten `script-src` with nonces).

### 18. Findings Fixed vs. Accepted

- **Fixed in STEP B1:** `GET /api/ai/quota` auth + DB-only + rate limit; `POST /api/assessments/availability` Zod + rate limit; shared `candidateServerError` helper removing all raw `err.message`/`stack` leaks; `codingAvailable` gate + 20-draft cap; `GET /api/cron/cleanup` + `vercel.json`; `Permissions-Policy` + `Content-Security-Policy-Report-Only` + `/api/csp-report`; `.env.example` complete `[SECRET]`/`[PUBLIC]` docs; `dompurify`, `postcss`, `fastapi`/`starlette`, `python-dotenv`, `pytest` upgrades; Vitest security guards, `scripts/scan-secrets.ts`, generic zero-leak test, CI + Dependabot.
- **Fixed in STEP B1b:** Per-user daily AI cap (`CANDIDATE_AI_REQUESTS_PER_USER_PER_DAY=8`), per-user daily code-run cap (`CANDIDATE_CODE_RUNS_PER_USER_PER_DAY=150`), and global daily code-run cap (`CANDIDATE_CODE_RUNS_PER_DAY=400`) using rolling 24h counts in `user_rate_limits` (48h retention; count-then-insert may overshoot by a few requests under simultaneous burst concurrency); `ai-service/requirements.txt` split from `requirements-dev.txt`; `docs/DEPLOY.md` cron docs.
- **Accepted / Deferred:** `zod` `GHSA-mrhx-c7xc-m3w5` (accepted with input `.max()` mitigations, expiry `2027-03-31`); dev-only `vitest`/`tinypool`/`cross-spawn` advisories (expiry `2027-03-31`, test/build time only); `scripts/verify-*.ts` static `$queryRawUnsafe` allowlisted (no user input); STEP B2b authenticated Playwright suite deferred until staging DB is created.

### 19. Sign-Up Protection & Production Supabase Auth Settings

- **Today (`app/signup/page.tsx`):** Calls `supabase.auth.signUp({ email, password })` directly from the browser using the Supabase anon key (`password.length >= 6`). Mass sign-up is currently constrained only by Supabase Auth's default IP/email rate limits and `ai_daily_quota` / `CANDIDATE_AI_REQUESTS_PER_USER_PER_DAY` on the app side.
- **Recommended Production Supabase Dashboard Settings:**
  1. **CAPTCHA (Cloudflare Turnstile or hCaptcha):** **Authentication → Bot and Abuse Protection** (or **Project Settings → Authentication → Security and Protection**) → Enable **Captcha protection**, select Turnstile/hCaptcha, paste your secret key.
  2. **Confirm Email:** **Authentication → Providers → Email** → Turn ON **Confirm email**.
  3. **Minimum Password Length & Complexity:** **Authentication → Providers → Email** (or **Password Settings**) → Set minimum length to **8+** (recommended 10) and enable **Prevent use of leaked passwords** (HaveIBeenPwned check, available on Pro+ plans).
  4. **Rate Limits:** **Authentication → Rate Limits** → Tighten **Sign-ups / Sign-ins per IP** and **Email sends per hour**.
- **Code change needed for CAPTCHA:** In `app/signup/page.tsx` and `app/login/page.tsx`, behind `NEXT_PUBLIC_ENABLE_CAPTCHA="1"`, render a Turnstile/hCaptcha widget to obtain `captchaToken` and pass `options: { captchaToken }` to `supabase.auth.signUp` and `supabase.auth.signInWithPassword`.

### 20. Candidate GET Rate-Limit DB Load Review

- `GET /api/ai/quota`, `GET /api/runner/health`, and `POST /api/assessments/availability` record 1 row in `user_rate_limits` per call (120/hr limit).
- A normal candidate test flow triggers ~1–2 calls to each (`~3–6` rows total per assessment, vs 50+ autosaves which use in-memory limits with **0** DB writes).
- `user_rate_limits` prunes >48h rows opportunistically on write and via `GET /api/cron/cleanup` daily (`<= 1,000` rows/run), keeping table size minimal.
