# Assessment AI - Seed Dataset

Medium-scale, production-ready demo dataset for the four-flow Assessment AI app.

## What's inside

| File | Purpose |
| --- | --- |
| `Assessment_AI_Seed_Data.xlsx` | All tables as sheets, plus README, enums and a human review sheet |
| `csv/*.csv` | One UTF-8 CSV per table, ready for bulk import |
| `supabase_seed.sql` | Optional: full DDL + inserts for the Supabase SQL Editor |

## Row counts

| Table | Rows |
| --- | --- |
| `categories` | 8 |
| `areas_of_interest` | 32 |
| `job_titles` | 97 |
| `skills` | 362 |
| `job_title_skills` | 624 |
| `job_descriptions` | 67 |
| `jd_skills` | 372 |
| `questions` | 556 |
| `question_options` | 2224 |
| `question_skills` | 556 |
| `coding_questions` | 51 |
| `coding_question_skills` | 113 |
| `coding_test_cases` | 255 |

## Load order

1. `categories`
2. `areas_of_interest`
3. `job_titles`
4. `skills`
5. `job_title_skills`
6. `job_descriptions`
7. `jd_skills`
8. `questions`
9. `question_options`
10. `question_skills`
11. `coding_questions`
12. `coding_question_skills`
13. `coding_test_cases`

## Supabase import

**Fastest:** open the SQL Editor and run `supabase_seed.sql`. It creates tables, indexes and data.

**CSV route:** create the tables first (DDL is at the top of `supabase_seed.sql`), then use
Table Editor -> Import data for each CSV in the order above.

**Prisma route:** map your models to these column names and seed from the CSVs.

## Conventions

- **IDs are text slugs** (`cat-commerce`, `area-marketing`, `job-seo-specialist`, `skill-react`, `q-0001`).
  The spec asks for stable IDs/slugs; if your Prisma schema uses `uuid`, keep these as a `code` column
  and add a uuid primary key, or switch the id column to `String`.
- **Correctness lives only in `question_options.is_correct`.** Never ship it to the assessment UI.
- **`questions_review`** is an Excel-only helper sheet. Do not import it.
- **Coding tests:** `input` is a JSON array of function arguments; `expected_output` is JSON.
  Call `function_name(...args)` and deep-compare. `PUBLIC` tests power Run Code; `HIDDEN` tests are submit-only.
- **No AI questions are seeded.** Per spec they belong to the assessment snapshot, not the library.

## Flow coverage

- **Flow 1 General:** 5 GENERAL areas with 60 questions, no job titles, no JD.
- **Flow 2 Basic MCQ:** job titles with `assessment_flow = BASIC_MCQ` + default JDs.
- **Flow 3 Basic + Skills MCQ:** job titles with `assessment_flow = BASIC_SKILLS_MCQ` + skills for Skills To Focus On.
- **Flow 4 Coding:** job titles with `assessment_flow = CODING` + 51 challenges (JS/Python) with public and hidden tests.

## Coverage notes

- 30 job titles have no default JD (valid edge case: user must choose, generate or paste one).
- 122 skills have no seeded questions yet (AI fallback will cover them).
