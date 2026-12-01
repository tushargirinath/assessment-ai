# Changes Pass 2: Feature, Layout, and Reliability Pass

## 1. Root Cause Analyses & Fixes

### A. Submission Transaction Error ("Transaction not found" in `userQuestionHistory.upsert`)
- **Root Cause**: During assessment finalization, 20 `userAnswer` updates and up to 20 `userQuestionHistory.upsert` queries were executed simultaneously using `Promise.all` inside an interactive Prisma transaction (`prisma.$transaction(async (tx) => { ... })`). Under Supabase's transaction pooler / PgBouncer, executing dozens of concurrent statements on a single connection caused connection drops or timeouts. When any query aborted, Prisma discarded the transaction ID, causing all subsequent queries to fail with: `Transaction API error: Transaction not found. Transaction ID is invalid, refers to an old closed transaction`.
- **Fix**:
  1. Refactored `lib/assessment-finalizer.ts` to execute the status transition using a single atomic `UPDATE` statement in PostgreSQL (`prisma.assessment.updateMany({ where: { id, userId, status: "IN_PROGRESS" }, data: { status: "COMPLETED" } })`).
  2. Removed the fragile interactive transaction wrapper.
  3. Chunked subsequent database updates into small batches of 5 with graceful error catching on history upserts, ensuring that history logging never aborts candidate submissions.

### B. Coding Editor Blank / Loading Issue
- **Root Cause**: The Monaco editor integration was attempting to load its AMD bundle via `/monaco/vs/loader.js` from the public directory. Without configuring direct npm package bundling, browser script loading or path mismatches could delay or hang editor mounting. Additionally, challenge snapshots generated without explicit starter code did not fall back to `snap.starter_code` or synthesized stubs.
- **Fix**:
  1. Directly configured `@monaco-editor/react` to use the locally bundled `monaco-editor` npm package (`import * as monaco from "monaco-editor"; loader.config({ monaco });`).
  2. Implemented `resolveInitialCode` to restore saved draft code, challenge starter code, or auto-generate language-correct stubs (`def function_name(a, b): pass`).
  3. Maintained 5-second automatic fallback to an accessible monospace `<textarea>` with Tab key indentation.
  4. Removed duplicate language and mode badges in the coding interface.

### C. Code Runner 503 ("code runner unavailable") & Windows Path Space Issues
- **Root Cause**: Windows paths containing spaces (`"C:\Users\Tushar D C\..."`) failed when bind-mounting host directories into Docker containers. Startup-only reachability checks also cached failures indefinitely.
- **Fix**:
  1. Rewrote `ai-service/runner.py` to eliminate host bind mounts entirely. The user's code and test harness are now piped directly via `stdin` (`docker run -i ... python -` / `node -`).
  2. Added container security flags: `--network none`, `--read-only`, `--tmpfs /tmp:rw,noexec,nosuid,size=16m`, `--memory 128m`, `--cpus 0.5`, `--pids-limit 64`, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--user 1000:1000`.
  3. Re-probe Docker reachability on execution requests with a 10-second success cache (failures are never cached).
  4. Added `GET /health/runner` in `ai-service/main.py` and proxy route `GET /api/runner/health` in Next.js.
  5. Added status warning line with a "Retry Runner" button in the coding test view.

---

## 2. Key Features Implemented

### 1. Assessment Timer & Server-Enforced Expiry
- Added `timeLimitSeconds` support in database schema, validation schemas, and assessment configuration.
- Client computes clock offset: `serverClockOffset = initialServerMs - clientNowMs` to prevent local device clock tampering from altering test duration.
- Sticky timer displays `mm:ss` (or `h:mm:ss`), turns amber with "Time running low" alert under 5 minutes, and triggers auto-submit upon expiration.
- Lazy finalization rejects code executions and submissions submitted after the deadline plus a 10-second grace period.

### 2. Question Navigator & Question Review State
- Added `marked_for_review` boolean column to `assessment_questions` with `PUT /api/assessments/[id]/questions/[qid]/review`.
- Built sticky 280px Question Navigator panel with accessible visual indicators:
  - Answered: Green
  - Marked for Review: Yellow / Amber
  - Marked & Answered: Yellow with green status dot
  - Visited: Slate border
  - Unvisited: Slate text
  - Active: Ring-2 Blue
- Note: Green and yellow are strictly prohibited on all other UI screens, reserved exclusively for the Question Navigator and Review screen as per design guidelines.

### 3. Executive AI Evaluation Report & PDF Download
- Added `POST /v1/report/generate` in `ai-service/main.py`:
  - Enforces zero-leak policy: passes strictly aggregates (score, total, percentage, difficulty, time taken, per-skill breakdown). Zero question text, options, answers, candidate emails or names.
  - Verifies that all skills referenced in strengths/improvements exist in the input payload.
- Added `lib/report-service.ts` with in-memory single-flight locking to prevent duplicate concurrent AI calls, and database caching in `assessments.report` and `assessments.report_generated_at`.
- Added deterministic fallback report builder for offline or degraded AI service operations.
- Added `GET /api/assessments/[id]/report.pdf` using PDFKit with clean SaaS styling (blue and white palette) containing candidate score, performance band, duration, skill breakdown table, strengths, improvements, and next steps.
- Updated `/assessments/[id]/result` to display performance bands in blue/slate, deterministic highlights, and a PDF download button.

### 4. Responsive Layout Enhancements (`max-w-[1440px]`)
- Upgraded containers across `/assessments`, `/assessments/new`, `/assessments/[id]/take`, and `/assessments/[id]/result` to `max-w-[1440px]` with `px-4 sm:px-6 lg:px-10`.
- Converted `/assessments/new` Step 3 and `/assessments/[id]/result` into responsive 2-column desktop layouts.
- Added assessment summary sidebar on `/assessments/new`.
