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
