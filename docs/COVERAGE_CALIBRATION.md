# Coverage Threshold Calibration Report

Read-only snapshot from the live database (`97` seed roles where `created_by IS NULL`, `20` roles from `db/010_add_roles_and_skills.sql` where `created_by IS NOT NULL`).

---

## 1. Seed Roles (n = 97): Relevant vs. Available MCQ Totals by Flow

### 1A. Relevant MCQ Total Histogram

`RELEVANT` = LIVE, active MCQs reachable via the role's LIVE skills (`job_title_skills` $\cup$ LIVE library `jd_skills`) or direct `question_job_titles` links.

| Flow | n | 0 | 1–4 | 5–9 | 10–19 | 20–29 | 30–49 | 50+ |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `BASIC_MCQ` | 17 | 0 | 0 | 8 | 9 | 0 | 0 | 0 |
| `BASIC_SKILLS_MCQ` | 62 | 0 | 0 | 17 | 38 | 7 | 0 | 0 |
| `CODING` | 18 | 0 | 0 | 2 | 8 | 4 | 3 | 1 |
| **Total** | **97** | **0** | **0** | **27** | **55** | **11** | **3** | **1** |

### 1B. Available MCQ Total Histogram

`AVAILABLE` = `RELEVANT + AREA_FALLBACK_ONLY` (includes eligible MCQs reachable via `question_areas` for the role's area).

| Flow | n | 0 | 1–4 | 5–9 | 10–19 | 20–29 | 30–49 | 50+ |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `BASIC_MCQ` | 17 | 0 | 0 | 0 | 12 | 4 | 1 | 0 |
| `BASIC_SKILLS_MCQ` | 62 | 0 | 0 | 3 | 30 | 19 | 7 | 3 |
| `CODING` | 18 | 0 | 0 | 0 | 2 | 8 | 1 | 7 |
| **Total** | **97** | **0** | **0** | **3** | **44** | **31** | **9** | **10** |

---

## 2. Seed Roles (n = 97): Relevant MCQ Counts by Difficulty

| Difficulty | 0 | 1–2 | 3–4 | 5–9 | 10+ |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `EASY` | 24 | 44 | 18 | 8 | 3 |
| `MEDIUM` | 0 | 1 | 0 | 42 | 54 |
| `HARD` | 29 | 44 | 13 | 10 | 1 |

---

## 3. Readiness State Counts Under Candidate Threshold Sets

Threshold tuple: `(minPerDifficulty, minTotalMcq, minMedium)` (with `minCoding = 3` for `CODING` roles; when `minPerDifficulty = 0`, `READY` requires `total >= minTotalMcq` and `medium >= minMedium`).

| Threshold Set | Seed (n = 97): READY | Seed: USABLE | Seed: NOT_READY | New 010 (n = 20): READY | New 010: USABLE | New 010: NOT_READY |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `(10, 30, 10)` *(current)* | 8 | 0 | 89 | 4 | 0 | 16 |
| `(5, 25, 8)` | 10 | 1 | 86 | 6 | 0 | 14 |
| `(3, 20, 6)` | 16 | 1 | 80 | 9 | 0 | 11 |
| `(0, 20, 8)` | 15 | 0 | 82 | 6 | 0 | 14 |

---

## 4. Currently Ready Roles & Recent AI Share

### 4A. Currently Ready Roles (8 Seed + 4 New from 010)

All 12 currently `READY` roles have `assessment_flow = CODING` and qualify via `relevantCodingCount >= 3`.

| Group | Role | Flow | Relevant MCQ (E / M / H) | Relevant Coding | Top 5 Coding-Supplying Skills | Top 5 MCQ-Supplying Skills |
| :--- | :--- | :--- | :--- | ---: | :--- | :--- |
| Seed | Backend Developer | `CODING` | 9 / 23 / 8 | 25 | Python (25), Authentication & Authorization (0), Database Design (0), Docker (0), Go (0) | Python (9), REST APIs (5), Docker (4), Kubernetes (4), Node.js (4) |
| Seed | Data Engineer | `CODING` | 5 / 10 / 6 | 25 | Python (25), Apache Airflow (0), Apache Spark (0), Data Warehousing (0), dbt (0) | SQL (10), Python (9), ETL (2), Apache Airflow (0), Apache Spark (0) |
| Seed | Data Scientist | `CODING` | 5 / 14 / 5 | 25 | Python (25), A/B Testing (0), Data Visualization (0), Machine Learning (0), Model Evaluation (0) | Python (9), Machine Learning (5), Statistics (4), Model Evaluation (3), Data Visualization (2) |
| Seed | Frontend Developer | `CODING` | 10 / 19 / 8 | 26 | JavaScript (26), Angular (0), CSS3 (0), HTML5 (0), Next.js (0) | JavaScript (10), React (7), CSS3 (4), Next.js (4), TypeScript (4) |
| Seed | Full Stack Developer | `CODING` | 11 / 20 / 9 | 26 | JavaScript (26), Docker (0), Express.js (0), MongoDB (0), Node.js (0) | JavaScript (10), React (7), REST APIs (5), Docker (4), Node.js (4) |
| Seed | Machine Learning Engineer | `CODING` | 4 / 11 / 4 | 25 | Python (25), Feature Engineering (0), Machine Learning (0), MLOps (0), Model Evaluation (0) | Python (9), Machine Learning (5), Model Evaluation (3), Feature Engineering (1), MLOps (1) |
| Seed | NLP Engineer | `CODING` | 3 / 9 / 3 | 25 | Python (25), Deep Learning (0), Natural Language Processing (0), Prompt Engineering (0), PyTorch (0) | Python (9), Deep Learning (2), Natural Language Processing (2), Prompt Engineering (2), PyTorch (0) |
| Seed | Software Engineer | `CODING` | 13 / 23 / 14 | 49 | Algorithms (30), Python (25), Data Structures (21), AWS (0), Code Review (0) | SQL (10), Python (9), Algorithms (6), Data Structures (6), REST APIs (5) |
| 010 | AI/ML Research Engineer | `CODING` | 3 / 7 / 3 | 25 | Python (25), Computer Vision (0), Deep Learning (0), Natural Language Processing (0) | Python (9), Deep Learning (2), Natural Language Processing (2), Computer Vision (0) |
| 010 | JavaScript Developer | `CODING` | 4 / 6 / 4 | 26 | JavaScript (26), TypeScript (0) | JavaScript (10), TypeScript (4) |
| 010 | Python Developer | `CODING` | 5 / 8 / 6 | 25 | Python (25), Django (0), FastAPI (0), NumPy (0), Pandas (0) | SQL (10), Python (9), Django (0), FastAPI (0), NumPy (0) |
| 010 | React Developer | `CODING` | 8 / 13 / 7 | 26 | JavaScript (26), CSS3 (0), HTML5 (0), React (0), TypeScript (0) | JavaScript (10), React (7), CSS3 (4), TypeScript (4), HTML5 (3) |

### 4B. Top 15 Seed Roles by AI-Generated Question Share (Last 30 Days)

All 5 seed roles with recent assessments in the last 30 days (`Backend Developer`, `Content Writer`, `Project Manager`, `Software Engineer`, `UI Designer`) are **hidden for privacy** because each has fewer than 5 assessments or fewer than 5 distinct users.

---

## 5. Recommendation

**Recommended defaults:** `COVERAGE_MIN_PER_DIFFICULTY = 5`, `COVERAGE_MIN_TOTAL_MCQ = 15`, `COVERAGE_MIN_MEDIUM = 8` (keeping `COVERAGE_MIN_CODING = 3` and `COVERAGE_TARGET_PER_DIFFICULTY = 25`).

Under `(5, 15, 8)`:
- **Seed (n = 97):** `READY: 10`, `USABLE: 17`, `NOT_READY: 70`
- **New 010 (n = 20):** `READY: 6`, `USABLE: 1`, `NOT_READY: 13`

**Why this fits:**
1. **Ready = mostly library questions at every difficulty:** Under the current `(10, 30, 10)` defaults, `0` non-coding seed roles are `READY` or `USABLE` because no non-coding seed role reaches 30 relevant MCQs and 94/97 have fewer than 10 `EASY` and 96/97 have fewer than 10 `HARD` MCQs. Requiring `5` relevant MCQs per difficulty ensures that a standard assessment gets at least half of its questions from relevant library skills at every difficulty without being unreachable.
2. **Usable = fine for Medium and most requests:** Requiring `total >= 15` and `medium >= 8` captures the 17 seed roles (plus 1 new role) that have a solid Medium bank (`8–10+` Medium MCQs) and `15+` total relevant MCQs, rather than the `0` roles under `(10, 30, 10)` or `1` role under `(5, 25, 8)`.
3. **Not ready = an actionable work list:** The remaining `70` seed roles and `13` new roles have `< 15` relevant MCQs (or `< 8` Medium), giving admins a real, prioritized content backlog instead of marking almost every role in the catalog as `NOT_READY`.

---

## 6. Post-Calibration Snapshot Under New Rules (Real DB)

Rules applied: MCQ `(minPerDifficulty = 5, minTotalMcq = 15, minMedium = 8)` and Coding `(minCodingPerDifficulty = 3, minCoding = 3, language in {'javascript', 'python'})`; overall state for `CODING` roles = lower of MCQ mode and Coding mode.

### 6A. Seed vs. 010 Role States (Overall + CODING Modes)

| Group | Scope | n | READY | USABLE | NOT_READY |
| :--- | :--- | ---: | ---: | ---: | ---: |
| Seed | Overall (all roles) | 97 | 5 | 22 | 70 |
| Seed | `CODING` roles — MCQ mode | 18 | 6 | 6 | 6 |
| Seed | `CODING` roles — Coding mode | 18 | 3 | 5 | 10 |
| New `010` | Overall (all roles) | 20 | 3 | 2 | 15 |
| New `010` | `CODING` roles — MCQ mode | 5 | 2 | 0 | 3 |
| New `010` | `CODING` roles — Coding mode | 5 | 2 | 2 | 1 |

### 6B. Eligible Coding Pools by Language & Difficulty

| Language | Easy | Medium | Hard | Total |
| :--- | ---: | ---: | ---: | ---: |
| `javascript` | 10 | 13 | 3 | 26 |
| `python` | 9 | 14 | 2 | 25 |

### 6C. Top 10 Skills Used by the Most Roles (Best Places to Add MCQs)

| Skill | Status | Roles Using Skill | Easy | Medium | Hard | Total LIVE MCQs |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| Excel | `LIVE` | 14 | 1 | 2 | 0 | 3 |
| SQL | `LIVE` | 12 | 2 | 4 | 4 | 10 |
| Data Visualization | `LIVE` | 10 | 0 | 2 | 0 | 2 |
| Python | `LIVE` | 10 | 3 | 4 | 2 | 9 |
| Stakeholder Management | `LIVE` | 10 | 0 | 1 | 0 | 1 |
| KPI Reporting | `LIVE` | 9 | 0 | 1 | 0 | 1 |
| REST APIs | `LIVE` | 9 | 2 | 2 | 1 | 5 |
| Docker | `LIVE` | 8 | 1 | 2 | 1 | 4 |
| Customer Support | `LIVE` | 7 | 0 | 2 | 0 | 2 |
| A/B Testing | `LIVE` | 6 | 0 | 1 | 0 | 1 |

### 6D. Assessment Check for Specific Roles (Last 30 Days & All-Time)

- **Social Media Manager:** `0` assessments in `assessments` (all-time).
- **Data Analyst:** `0` assessments in `assessments` (all-time).
- **Cloud Engineer:** `1` assessment in the last 30 days (`created_at = 2026-11-30T05:23:02.653Z`), status `CONFIGURING`, with `0` rows in `assessment_questions`.
- **Why they don't appear in AI dependency:** `computeAiDependency` joins `assessments` with `assessment_questions` to count `source = 'AI'` vs `'LIBRARY'`. Ungenerated `CONFIGURING` assessments have `0` `assessment_questions` rows and are therefore excluded (and any role with `< 5` assessments or `< 5` distinct users would also be hidden for privacy).
