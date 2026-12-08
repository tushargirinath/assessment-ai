# Assessment AI - project rules (always follow)
Stack: Next.js App Router + TypeScript + Tailwind + shadcn/ui; Prisma on Supabase Postgres; Supabase Auth; FastAPI AI service; OpenAI.
Specs are in /docs, seed schema in /db. Read them before any task. The spec wins over assumptions.

1. Exactly four flows: GENERAL, BASIC_MCQ, BASIC_SKILLS_MCQ, CODING. "Create Your Own Assessment" is the BASIC_SKILLS_MCQ configuration, never a fifth flow.
2. Categories, areas, job titles and each job title's flow come from the DB. Never hardcode names or flow decisions in the frontend.
3. Next.js API routes own auth, DB access, selection, lifecycle and scoring. FastAPI only does AI generation, JD generation, skill extraction and code execution.
4. Never send is_correct, explanations, hidden tests or solutions to the browser before submission. Use explicit DTOs; never return raw Prisma rows for questions.
5. Correctness and scores are computed server-side only.
6. Skills are canonical rows in `skills`. Users can only pick existing skills. AI-extracted skills map to existing skill IDs. Never create skills from free text.
7. Every question in an assessment has a skill_id. Validate all LLM output (Zod / Pydantic), retry on failure, never silently return fewer questions than requested; return an error instead.
8. 30-day rule: a library question the user answered correctly in the last 30 days is excluded. Priority: never attempted, then answered incorrectly, then AI. Server-side only.
9. Assessments are snapshots. Never rebuild a generated assessment from the live library. Enforce valid status transitions.
10. Secrets only in env files. Service-role key and OpenAI key never reach client code.
11. UI is white and blue only, per docs/DESIGN.md.
12. After each task run typecheck, lint and tests. Do not touch unrelated files.

## Admin rules
- Every `/admin` page and every `/api/admin/*` route calls a server-side `requireAdmin()` (added in the next prompt); never trust client checks or middleware alone.
- Roles: `ADMIN_ADD_ONLY` can create, import and AI-generate drafts and edit only their own drafts; `ADMIN_FULL` can also edit anything, go live, revert to draft and archive.
- Candidate queries must only return rows with `publish_status = 'LIVE'` and `active = true` (and a Live parent chain).
- Never hard-delete library rows that candidates, history or assessments may reference: archive them instead.
- Every admin mutation writes an `admin_audit_log` row in the same transaction.
- Admin DTOs live in `lib/admin/dto` and are never imported by candidate code; candidate DTOs never expose answers (unchanged).
- Imports are validated and previewed before saving; imported and AI-generated content is always created as `DRAFT`.
- Private candidate JDs (`created_by_user_id` not null) are out of scope for admin.
- Every function in `lib/admin/services/*` takes an `admin` object (the result of `getAdmin()`) as its first argument and checks `can(...)` itself before performing any query or mutation.
- Admin-created content stores the admin's `userId` in `created_by` and NEVER writes `created_by_user_id` (that column marks private candidate JDs); admin-created JDs use `source = 'LIBRARY'`.
