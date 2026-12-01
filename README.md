# Assessment AI

Intelligent technical skills evaluation and role-based assessment platform. Create general reasoning or role-specific assessments (Multiple Choice and Coding), draw from a pre-seeded question library first, fill gaps with free-tier LLMs, run candidate code in an isolated sandbox, and export structured evaluation reports as PDFs.

---

## Features

- **General & Role-Based Assessments**:
  - **General Reasoning & Aptitude**: Aptitude, Logical Reasoning, Quantitative Ability, Verbal Ability, and Pattern Recognition.
  - **Role-Based Tracks**: 27+ tracks across Technology, Commerce, Healthcare, Design, Media & Communication, Business & Management, and Education.
- **Multiple Choice (MCQ) & Coding Modes**:
  - **MCQ**: Timed assessments with question navigation, mark-for-review, and deterministic grading.
  - **Coding**: Embedded Monaco Editor supporting Python and JavaScript with public/hidden test execution.
- **Library-First Question Selection**:
  - Checks the PostgreSQL question bank first, avoids repeating previously seen questions per user, and supports one-click **library-only** assessments (zero AI calls) when enough questions are available.
- **Free-Tier Resilient AI Layer**:
  - Configurable OpenRouter-compatible model + fallback chain (`LLM_MODEL`, `LLM_FALLBACK_MODELS`).
  - Persistent daily quota & per-minute rate limiter (`AI_FREE_TIER_MODE`, `AI_REQUESTS_PER_MINUTE`, `AI_REQUESTS_PER_DAY`).
  - JSON repair pipeline, Pydantic schema validation, and deterministic fallback for evaluation reports.
- **Job Description & Skill Extraction**:
  - Paste a JD or generate one with AI, then extract canonical skills with prompt-injection delimiters and a strict server-side skill whitelist.
- **Reports & PDF Export**:
  - Skill-level breakdown, AI-generated strengths/improvements/next steps, and downloadable PDF reports via `pdfkit`.

---

## Architecture

```mermaid
flowchart LR
    User([Browser]) <--> NextJS[Next.js 15 App<br/>localhost:3000]
    NextJS <--> SupabaseAuth[Supabase Auth<br/>SSR + Cookies]
    NextJS <--> Postgres[(PostgreSQL / Supabase<br/>Prisma ORM)]
    NextJS <-->|X-AI-Secret| FastAPI[FastAPI AI Service<br/>127.0.0.1:8000]
    FastAPI <--> OpenRouter[OpenRouter API<br/>LLM + Fallbacks]
    FastAPI <--> Sandbox[Code Runner<br/>Docker / Local Dev]
```

- **Web Application** (`app/`, `components/`, `lib/`): Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Monaco Editor, Zod, and PDFKit.
- **Database & Auth**: PostgreSQL (Supabase) via Prisma ORM 6, with Supabase SSR authentication.
- **AI & Execution Microservice** (`ai-service/`): FastAPI, Pydantic v2, OpenAI SDK (pointed at OpenRouter), SQLite-backed daily quota tracking, and a Python/Node sandboxed code runner.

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

# Install Python dependencies for the AI microservice
cd ai-service
pip install -r requirements.txt
cd ..
```

### 2. Configure Environment Files

Copy the example environment files and fill in your credentials:

- **Root** (`.env` / `.env.local` — see `.env.example`):
  - `DATABASE_URL` & `DIRECT_URL` (PostgreSQL / Supabase connection strings)
  - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
  - `AI_SERVICE_URL` (default `http://localhost:8000`)
  - `AI_SERVICE_SECRET` (shared secret matching `ai-service/.env`)

- **AI Service** (`ai-service/.env` — see `ai-service/.env.example`):
  - `LLM_API_KEY` & `LLM_BASE_URL` (e.g. `https://openrouter.ai/api/v1`)
  - `LLM_MODEL` & `LLM_FALLBACK_MODELS` (comma-separated fallback model IDs)
  - `AI_SERVICE_SECRET` (must match the Next.js app)
  - `AI_FREE_TIER_MODE`, `AI_REQUESTS_PER_MINUTE`, `AI_REQUESTS_PER_DAY`, `AI_BATCH_SIZE`, `AI_MAX_PARALLEL`
  - `PORT` (default `8000`)

### 3. Database Setup

Generate the Prisma client and apply schema/seed data as needed:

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

# Production build
pnpm build

# End-to-end tests (Playwright)
pnpm exec playwright test

# AI service tests (Pytest)
cd ai-service
pytest
```

---

## Project Structure

```text
├── app/                    # Next.js App Router pages & API routes
│   ├── api/                # REST endpoints (assessments, catalog, runner, skills, AI quota)
│   └── assessments/        # Wizard, JD, skills, generation, preview, take, and result views
├── components/             # Shared UI components
├── lib/                    # Selection engine, AI client, auth, DTOs, scoring, PDF report service
├── prisma/                 # Prisma schema (schema.prisma)
├── db/                     # SQL schema, indexes, and seed scripts
├── ai-service/             # FastAPI microservice (main.py, llm.py, quota.py, runner.py, tests/)
├── tests/                  # Vitest test suite
├── e2e/                    # Playwright E2E tests
├── scripts/                # Dev launcher (dev-all.js) & utility scripts
└── docs/                   # Architecture, design, and AI cost documentation
```

---

## Code Execution & Docker Hosting Requirements (Deployment Note)

> [!IMPORTANT]
> **Host Requirements for Code Execution Sandbox**:
> The coding assessment runner executes arbitrary candidate code in disposable, hardened throwaway Docker containers (`python:3.12-slim` and `node:22-slim`) with isolated namespaces, `--network none`, `--read-only`, and resource limits (`--memory 128m`, `--cpus 0.5`, `--pids-limit 64`).
>
> Because running Docker containers requires access to the Docker daemon (`/var/run/docker.sock`), the AI execution microservice **cannot run on serverless platforms** (e.g., standard Vercel, Netlify, or standard AWS Lambda).
>
> For production deployment, the AI microservice must be deployed on a virtual machine (e.g., AWS EC2, GCP Compute Engine, DigitalOcean Droplet) or a container orchestration service with container privileges (e.g., AWS ECS on EC2 or a dedicated execution cluster).
