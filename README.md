# Assessment AI

Intelligent technical skills evaluation and role-based assessment platform. Create general reasoning or role-specific assessments (Multiple Choice and Coding), draw from a curated PostgreSQL question library first, fill gaps with free-tier LLMs, execute candidate code in an isolated sandbox, export structured PDF reports, and manage the entire content catalog from a role-gated Admin Console.

---

## Features

### Candidate Platform
- **General & Role-Based Assessments**:
  - **General Tracks (TOPIC_TRACK)**: Aptitude, Logical Reasoning, Quantitative Ability, Verbal Ability, and Pattern Recognition.
  - **Role-Based Tracks (JOB_TRACK)**: 97+ seeded job titles across Technology, Commerce, Healthcare, Design, Media & Communication, Business & Management, and Education, with 362+ canonical skills and 67+ library job descriptions.
- **Multiple Choice (MCQ) & Coding Modes**:
  - **MCQ**: Timed assessments with question navigation, mark-for-review, deterministic server-side grading, and 30-day per-user repetition guards.
  - **Coding**: Embedded Monaco Editor supporting Python and JavaScript with public/hidden test execution.
- **Library-First Question Selection**:
  - Checks the PostgreSQL question bank first (`DRAFT` / archived items are never visible to candidates), and supports one-click **library-only** assessments (zero AI calls) when enough questions are available.
- **Job Description & Skill Extraction**:
  - Pick a library JD, paste a custom JD (kept private to the owner), or generate one with AI, then extract canonical skills with prompt-injection delimiters and a strict server-side skill whitelist.
- **Free-Tier Resilient AI Layer**:
  - Configurable OpenRouter-compatible model + fallback chain (`LLM_MODEL`, `LLM_FALLBACK_MODELS`).
  - Global + per-user rolling 24-hour AI and code-run quotas (`AI_REQUESTS_PER_DAY`, `CANDIDATE_AI_REQUESTS_PER_USER_PER_DAY`, `CANDIDATE_CODE_RUNS_PER_USER_PER_DAY`, `CANDIDATE_CODE_RUNS_PER_DAY`).
  - JSON repair pipeline, Pydantic schema validation, and deterministic fallback for evaluation reports.
- **Reports & PDF Export**:
  - Skill-level breakdown, AI-generated strengths/improvements/next steps, and downloadable PDF reports via `pdfkit`.

### Admin Console (`/admin`)
- **Two-tier RBAC & Optional MFA**:
  - `ADMIN_FULL` (full catalog, publishing, audit log, admin management) and `ADMIN_ADD_ONLY` (create drafts only).
  - Opt-in TOTP two-step verification enforced server-side when `ADMIN_REQUIRE_MFA=1`.
- **Dashboard & Coverage (`/admin`, `/admin/coverage`)**:
  - Separate **Relevant** vs. **Area fallback only** question counts per difficulty, dual MCQ/Coding readiness states (`Ready`, `Usable`, `Not ready`), library-share estimates, gap CSV export, and privacy-gated AI-dependency aggregates.
- **Catalog & Content Management**:
  - Categories & Areas (`/admin/categories`), Job Titles (`/admin/job-titles`), Skills (`/admin/skills`), Job Descriptions (`/admin/job-titles/[id]`), and Question Library with MCQ & Coding editors (`/admin/questions`).
  - Atomic `publishRolePackage`, optimistic locking (`expectedUpdatedAt`), server-side `confirmName` checks, and automatic `revalidateCatalog()` invalidation.
- **One-Click Bulk Import (`/admin/imports`)**:
  - Single-card drag-and-drop uploader for `.xlsx` and `.csv` (supports both the team sheet format and underscore templates, auto-detects MCQ/coding/JD headers).
  - Resolves existing skills/areas/job titles, creates missing items, enforces a quality gate (auto-forces `DRAFT` when problem rate or answer skew is too high), generates neutralized skipped-rows `.xlsx` downloads, offers a 5-question random spot-check drawer, and supports one-time undo (takes `LIVE` items offline first).
- **Governance (`/admin/audit`, `/admin/admins`, `/admin/security`)**:
  - Append-only audit log (`admin_audit_log`) with keyset pagination, name resolution, secret redaction, and formula-safe CSV export.
  - Admin roster management (add/promote/disable with self-demote and last-full-admin guards).

### Security & Operations
- Explicit route-level auth matrix ([`docs/route-matrix.json`](docs/route-matrix.json)) and static security guard tests (no raw SQL interpolation, no `dangerouslySetInnerHTML`/`eval`, explicit `select` on `coding_questions` in candidate code, `reference_solution` zero-leak tests).
- CSP reporting endpoint (`/api/csp-report`) and scheduled cleanup cron (`/api/cron/cleanup`, authenticated via `CRON_SECRET`).
- GitHub Actions CI workflow (`.github/workflows/ci.yml`) and Dependabot config (`.github/dependabot.yml`).

---

## Architecture

```mermaid
flowchart LR
    User([Browser]) <--> NextJS[Next.js 15 App<br/>localhost:3000]
    NextJS <--> SupabaseAuth[Supabase Auth<br/>SSR + Cookies + TOTP MFA]
    NextJS <--> Postgres[(PostgreSQL / Supabase<br/>Prisma ORM)]
    NextJS <-->|X-AI-Secret| FastAPI[FastAPI AI Service<br/>127.0.0.1:8000]
    FastAPI <--> OpenRouter[OpenRouter API<br/>LLM + Fallbacks]
    FastAPI <--> Sandbox[Code Runner<br/>Docker / Judge0 / Local Dev]
```

- **Web Application** (`app/`, `components/`, `lib/`): Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Monaco Editor, Zod 3, React Hook Form, PapaParse, JSZip, `fast-xml-parser`, and PDFKit.
- **Database & Auth**: PostgreSQL (Supabase) via Prisma ORM 6, with Supabase SSR authentication and RLS enabled on internal admin/audit tables.
- **AI & Execution Microservice** (`ai-service/`): FastAPI, Pydantic v2, OpenAI SDK (pointed at OpenRouter), SQLite-backed daily quota tracking, and a Python/JavaScript code runner.

---

## Prerequisites

- **Node.js** `20+` and **pnpm**
- **Python** `3.11+`
- **PostgreSQL** database (e.g. Supabase)
- **OpenRouter API key** (or compatible OpenAI-format endpoint)
- **Docker** *(recommended for isolated coding sandbox execution; `CODE_RUNNER_MODE=local-dev` can be used in local development)*

---

## Setup & Environment Variables

### 1. Install Dependencies

```bash
# Install Node.js dependencies
pnpm install

# Install Python runtime dependencies for the AI microservice
cd ai-service
pip install -r requirements.txt
# Optional: install test dependencies
pip install -r requirements-dev.txt
cd ..
```

### 2. Configure Environment Files

Copy the example environment files and fill in your credentials (never commit real `.env` files):

- **Root** (`.env` / `.env.local` — see [`.env.example`](.env.example)):
  - **Core & Auth**: `DATABASE_URL`, `DIRECT_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`
  - **AI Service**: `AI_SERVICE_URL` (default `http://localhost:8000`), `AI_SERVICE_SECRET`
  - **Quotas & Fairness**: `CANDIDATE_AI_REQUESTS_PER_USER_PER_DAY`, `CANDIDATE_CODE_RUNS_PER_USER_PER_DAY`, `CANDIDATE_CODE_RUNS_PER_DAY`, `ADMIN_CODE_RUNS_PER_DAY`
  - **Admin & MFA**: `ADMIN_REQUIRE_MFA` (`"0"` by default; set `"1"` only after enrolling TOTP on two devices)
  - **One-Click Import Limits**: `IMPORT_MAX_NEW_SKILLS` (default `30`), `IMPORT_MAX_NEW_JOB_TITLES`, `IMPORT_MAX_NEW_AREAS`, `IMPORT_MAX_NEW_CATEGORIES`, `IMPORT_LIVE_MAX_PROBLEM_RATE` (default `0.2`)
  - **Coverage Thresholds**: `COVERAGE_MIN_PER_DIFFICULTY` (`5`), `COVERAGE_MIN_TOTAL_MCQ` (`15`), `COVERAGE_MIN_MEDIUM` (`8`), `COVERAGE_TARGET_PER_DIFFICULTY` (`25`), `COVERAGE_MIN_CODING` (`3`), `COVERAGE_MIN_CODING_PER_DIFFICULTY` (`3`)

- **AI Service** (`ai-service/.env` — see [`ai-service/.env.example`](ai-service/.env.example)):
  - `LLM_API_KEY`, `LLM_BASE_URL` (e.g. `https://openrouter.ai/api/v1`)
  - `LLM_MODEL`, `LLM_FALLBACK_MODELS`
  - `AI_SERVICE_SECRET` (must match the Next.js app)
  - `AI_FREE_TIER_MODE`, `AI_REQUESTS_PER_MINUTE`, `AI_REQUESTS_PER_DAY`, `AI_BATCH_SIZE`, `AI_MAX_PARALLEL`
  - `PORT` (default `8000`)

### 3. Database Setup

Generate the Prisma client:

```bash
pnpm prisma generate
```

---

## Running Locally

Start both the Next.js web app and the FastAPI AI service together:

```bash
pnpm dev:all
```

Or run them in separate terminals:

```bash
# Terminal 1: Next.js app (http://localhost:3000)
pnpm dev

# Terminal 2: FastAPI AI service (http://127.0.0.1:8000)
cd ai-service
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

Health endpoints:
- AI service health: `GET http://127.0.0.1:8000/health`
- AI quota & active model telemetry: `GET http://127.0.0.1:8000/health/ai`
- Code runner health: `GET http://127.0.0.1:8000/health/runner`

---

## Scripts & Testing

```bash
# TypeScript type checking
pnpm typecheck

# ESLint
pnpm lint

# Vitest unit & integration tests
pnpm test

# Production build (stop any running `next dev` first)
pnpm build

# Public Playwright E2E tests
pnpm exec playwright test

# Staging-safe authenticated Playwright suites (requires staging setup — see docs/STAGING_SETUP.md)
pnpm dev:staging
pnpm e2e:staging
pnpm e2e:staging:candidate
pnpm e2e:staging:admin
pnpm e2e:staging:mfa
pnpm e2e:staging:a11y
pnpm e2e:staging:cleanup

# Database verification scripts (rolled-back fixture transactions; read-only on seed rows)
pnpm exec tsx scripts/verify-admin-schema.ts
pnpm exec tsx scripts/verify-admin-catalog.ts
pnpm exec tsx scripts/verify-admin-job-titles.ts
pnpm exec tsx scripts/verify-admin-skills.ts
pnpm exec tsx scripts/verify-admin-job-descriptions.ts
pnpm exec tsx scripts/verify-admin-questions.ts
pnpm exec tsx scripts/verify-admin-imports.ts
pnpm exec tsx scripts/verify-admin-management.ts
pnpm exec tsx scripts/verify-admin-coverage.ts
pnpm exec tsx scripts/verify-candidate-visibility.ts
pnpm exec tsx scripts/verify-seed.ts

# AI service tests (Pytest)
cd ai-service
pytest
```

---

## Project Structure

```text
├── app/
│   ├── admin/              # Admin Console (dashboard, coverage, catalog, questions, imports, audit, admins, security)
│   ├── api/                # REST endpoints (assessments, catalog, skills, runner, AI quota, admin, cron, CSP report)
│   └── assessments/        # Candidate wizard, JD, skills, generation, preview, take, and result views
├── components/
│   ├── admin/              # Shared Admin Console UI components (AdminShell, AdminSidebar, editors, DataTable, etc.)
│   └── ui/                 # Base UI primitives
├── lib/
│   ├── admin/              # Auth, RBAC, audit, coverage, imports (quick/resolve/columns), services, validations, DTOs
│   ├── catalog/            # Visibility helpers, caching, queries, coding availability
│   ├── selection/          # Library-first question selection engine
│   ├── skills/             # Normalization & alias map
│   └── staging/            # Staging safety guards
├── prisma/                 # Prisma schema (schema.prisma)
├── db/                     # SQL migrations, rollbacks, RLS checks, and staging SQL
├── ai-service/             # FastAPI microservice (main.py, llm.py, quota.py, runner.py, tests/)
├── tests/                  # Vitest unit, security-guard, UX-guard, and integration tests
├── e2e/                    # Playwright public & staging-authenticated E2E tests
├── scripts/                # Dev launcher, secret scanner, staging scripts, and verify-*.ts checks
└── docs/                   # Design, setup, deployment, security review, staging, and calibration docs
```

---

## Documentation

- [`docs/ADMIN_SETUP.md`](docs/ADMIN_SETUP.md) — Admin roles, MFA rollout order, bulk SQL rules, and import configuration
- [`docs/ADMIN_UX_AUDIT.md`](docs/ADMIN_UX_AUDIT.md) — Admin Console UX overhaul audit and component inventory
- [`docs/COVERAGE_CALIBRATION.md`](docs/COVERAGE_CALIBRATION.md) — Coverage thresholds and readiness calibration data
- [`docs/DEPLOY.md`](docs/DEPLOY.md) — Production deployment checklist and Vercel cron configuration
- [`docs/SECURITY_REVIEW.md`](docs/SECURITY_REVIEW.md) — Route inventory, security findings, and hardening status
- [`docs/STAGING_SETUP.md`](docs/STAGING_SETUP.md) — Setting up the isolated staging database and running `e2e:staging`
- [`docs/route-matrix.json`](docs/route-matrix.json) — Auth and rate-limit matrix verified by tests

---

## Code Execution & Docker Hosting Requirements (Deployment Note)

> [!IMPORTANT]
> **Host Requirements for Code Execution Sandbox**:
> When running in Docker sandbox mode, the coding assessment runner executes arbitrary candidate code in disposable, hardened throwaway containers (`python:3.12-slim` and `node:22-slim`) with isolated namespaces, `--network none`, `--read-only`, and resource limits (`--memory 128m`, `--cpus 0.5`, `--pids-limit 64`).
>
> Because running Docker containers requires access to the Docker daemon (`/var/run/docker.sock`), a Docker-based AI execution microservice **cannot run on serverless platforms** (e.g., standard Vercel, Netlify, or standard AWS Lambda). For production deployment, host it on a VM or container service with Docker privileges, or configure a remote sandbox runner.
