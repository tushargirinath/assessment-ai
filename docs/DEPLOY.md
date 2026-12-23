# Production Deployment Guide

This guide walks through deploying **Assessment AI** in the exact required order:
1. **Supabase** (Database migration `db/005_rate_limits.sql`)
2. **Render** (`ai-service` FastAPI microservice)
3. **Vercel** (Next.js 15 web app, `sin1` Singapore region)
4. **Supabase Auth** (Site URL & Redirect URLs)

> [!IMPORTANT]
> **Centralized `maxDuration` Configuration**: All serverless function timeouts (`maxDuration`) are configured in `vercel.json` only (not inside individual route files).

---

## Step 1: GitHub Repository

Ensure your latest code is pushed to `https://github.com/tushargirinath/assessment-ai` on branch `main`.
Verify `.env`, `.env.local`, `ai-service/.env`, and `.next` are **not** tracked in Git.

---

## Step 2: Run Database Migration in Supabase

Before deploying the apps, run the rate-limit and daily AI quota migration in Supabase:

1. Open your **Supabase Dashboard** → **SQL Editor**.
2. Paste and run the contents of `db/005_rate_limits.sql`:
   - Creates `user_rate_limits` (with index `idx_user_rate_limits_lookup` on `(user_id, kind, created_at)`) and `ai_daily_quota`.
   - Enables Row Level Security (**RLS**) with **no public policies** so anon-key REST requests return 0 rows.
3. Confirm both tables appear under **Table Editor** with **RLS Enabled**.

---

## Step 3: Deploy `ai-service` on Render

The FastAPI AI service is **stateless** (no `DATABASE_URL` or local database) and uses `render.yaml` at the repository root.

1. Go to **Render Dashboard** → **New +** → **Blueprint** (or **Web Service**).
2. Connect `tushargirinath/assessment-ai`.
   - If using **Blueprint**, Render reads `render.yaml` automatically (`rootDir: ai-service`, `region: singapore`, `plan: free`, `healthCheckPath: /health`).
   - If creating manually:
     - **Runtime**: Python 3
     - **Root Directory**: `ai-service`
     - **Build Command**: `pip install -r requirements.txt`
     - **Start Command**: `uvicorn main:app --host 0.0.0.0 --port $PORT`
     - **Health Check Path**: `/health`
3. Set the required **Environment Variables** in Render:
   - `ENVIRONMENT` = `production`
   - `CODE_RUNNER_MODE` = `disabled` *(Docker is unavailable on Render; coding mode will safely disable in the UI while MCQ flows work normally)*
   - `LLM_BASE_URL` = `https://openrouter.ai/api/v1`
   - `LLM_API_KEY` = *(your OpenRouter API key)*
   - `LLM_MODEL` = *(primary `:free` model ID)*
   - `LLM_FALLBACK_MODELS` = *(comma-separated fallback `:free` model IDs)*
   - `AI_SERVICE_SECRET` = *(a strong random 32+ char secret — must match Vercel)*
4. Deploy and verify `https://<your-render-service>.onrender.com/health` returns `{"status":"ok","service":"assessment-ai-service",...}`.

> [!NOTE]
> Free Render instances sleep after 15 minutes of inactivity. The Next.js setup screen automatically sends a background warm-up ping (`/api/ai/warmup`) when a signed-in user opens it, and the AI client uses a 90s timeout.

---

## Step 4: Deploy Next.js App on Vercel

1. Go to **Vercel Dashboard** → **Add New Project** → import `tushargirinath/assessment-ai`.
2. Keep **Framework Preset**: `Next.js` and **Root Directory**: `./`.
3. Add all **Environment Variables** from the table below.
4. Deploy. Vercel will run `pnpm install` (which triggers `postinstall: prisma generate`) and `pnpm build`, deploying functions to `sin1` (Singapore).

### Environment Variables Table (Vercel)

| Variable | Visibility | Example / Notes |
| :--- | :--- | :--- |
| `DATABASE_URL` | **Secret** | Supabase **Transaction pooler** (`port 6543` with `?pgbouncer=true`) |
| `DIRECT_URL` | **Secret** | Supabase **Session pooler** (`port 5432`) |
| `NEXT_PUBLIC_SUPABASE_URL` | **Public** | `https://<project-ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **Public** | Supabase project anon/public key |
| `SUPABASE_SERVICE_ROLE_KEY` | **Secret** | Supabase service role key *(never prefix with `NEXT_PUBLIC_`)* |
| `AI_SERVICE_URL` | **Secret** | `https://<your-render-service>.onrender.com` *(must be `https://` in production)* |
| `AI_SERVICE_SECRET` | **Secret** | Same shared secret configured on Render |
| `AI_REQUESTS_PER_DAY` | Config | `40` *(global daily free-tier AI request cap, resets 00:00 UTC)* |
| `AI_RATE_LIMIT_PER_HOUR` | Config | `30` *(per-user AI calls per hour)* |
| `CODING_RATE_LIMIT_PER_10_MIN` | Config | `30` *(per-user coding runs per 10 minutes)* |
| `CRON_SECRET` | **Secret** | Strong random secret; Vercel sends `Authorization: Bearer <CRON_SECRET>` to `/api/cron/cleanup` |

---

## Step 5: Configure Supabase Auth URLs

Once Vercel gives you your production URL (e.g. `https://assessment-ai.vercel.app`):

1. Open **Supabase Dashboard** → **Authentication** → **URL Configuration**.
2. Set **Site URL** to:
   ```text
   https://<your-vercel-domain>
   ```
3. Add **Redirect URLs**:
   ```text
   https://<your-vercel-domain>/**
   http://localhost:3000/**
   ```
4. Save changes.

---

## Step 6: Daily Cleanup Cron (`vercel.json`)

`vercel.json` schedules `GET /api/cron/cleanup` daily at `0 3 * * *` (03:00 UTC, Hobby plan limit):
- Set `CRON_SECRET` in **Vercel Dashboard → Settings → Environment Variables** (Vercel automatically sends `Authorization: Bearer <CRON_SECRET>` on cron invocations).
- It deletes at most `1,000` rows per table per run: empty `CONFIGURING` assessments `> 30` days old, `VALIDATED` import jobs `> 7` days old, and `user_rate_limits` events `> 48` hours old.
- **How to confirm it ran:** Open **Vercel Dashboard → Project → Settings → Cron Jobs** (or **Logs** and filter `/api/cron/cleanup`) and verify a `200` response logging `[cron/cleanup]` counts.

---

## Post-Deploy Verification Checklist

1. **Auth Flow**: Sign up / sign in on `https://<your-vercel-domain>/login` and verify redirect to `/assessments`.
2. **Runner Health**: Open `/assessments/new` → confirm `"Coding assessments are not available right now"` appears cleanly for coding-capable roles and MCQ flows remain enabled.
3. **Library-Only Assessment**: Create a 10-question Medium assessment in a well-stocked area (e.g. Marketing or Software Development MCQ) and verify it generates immediately with 0 AI calls.
4. **AI Generation**: Create an assessment needing AI questions and verify generation completes (first call after Render sleep may take ~30–60s).
5. **Take & Submit**: Complete an assessment, submit, verify score, AI report, and **Download PDF** (`/api/assessments/[id]/report.pdf`).
6. **Security Check**:
   - Confirm `GET https://<project>.supabase.co/rest/v1/assessments?select=*` with only the `apikey: <ANON_KEY>` header returns `[]` (0 rows).
   - Confirm browser network responses on `/take` and `/preview` never contain `is_correct`, `explanation`, `hidden`, or `referenceSolution`.

---

## Rotate Secrets

If any secret is exposed or needs periodic rotation:

1. **Supabase Database Password**:
   - **Supabase Dashboard** → **Project Settings** → **Database** → **Reset database password**.
   - Update `DATABASE_URL` and `DIRECT_URL` in **Vercel** → redeploy.
2. **Supabase Service Role Key**:
   - **Supabase Dashboard** → **Project Settings** → **API** → regenerate `service_role` secret.
   - Update `SUPABASE_SERVICE_ROLE_KEY` in **Vercel** → redeploy.
3. **LLM API Key (OpenRouter)**:
   - Generate a new key in **OpenRouter** → revoke the old key.
   - Update `LLM_API_KEY` in **Render** (`ai-service`) → Render restarts automatically.
4. **AI Service Shared Secret (`AI_SERVICE_SECRET`)**:
   - Generate a new random secret (e.g. `openssl rand -hex 32`).
   - Update `AI_SERVICE_SECRET` in **Render** AND in **Vercel**, then redeploy both.

---

## Rollback Procedure

- **Vercel (Next.js)**: Go to **Vercel Dashboard** → **Deployments** → select the previous healthy deployment → click **Promote to Production** (instant rollback).
- **Render (`ai-service`)**: Go to **Render Dashboard** → **Events / Deploys** → select the previous working deploy → click **Rollback to this deploy**.
- **Database**: `db/005_rate_limits.sql` is additive and idempotent (`user_rate_limits`, `ai_daily_quota`), so rolling back application code does not require dropping tables.
