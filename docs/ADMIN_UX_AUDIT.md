# Admin UX Overhaul — Step A Audit

**Date:** 2026-12-18  
**Scope:** Presentation, navigation, and wording across `/admin/**`, `components/admin/*`, `components/ui/*`, and `lib/labels.ts`. Zero changes to business rules, permissions, APIs (except the new read-only admin global search endpoint), database, or candidate pages.

---

## 1. Screenshot Capture Status (`docs/ui-screenshots/admin-before/`)

- Authenticated before-screenshots at `1440px` and `1024px` for Full admin and Add-only admin could **not** be captured yet in this workspace because neither `.env.staging.local` nor `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` is configured locally (and production credentials / direct SQL must never be used).
- As part of the implementation plan, we will add a dedicated Playwright visual capture script (`e2e/staging/capture-admin-screenshots.spec.ts` + `pnpm e2e:staging:screenshots`) that captures all admin routes at `1440×900` and `1024×768` against `pnpm start` into `docs/ui-screenshots/admin-before/` and `docs/ui-screenshots/admin-after/`, plus an `@axe-core/playwright` check failing on serious/critical violations.

---

## 2. Baseline Page Bundle Sizes (`next build` before overhaul)

| Route | Route Size | First Load JS |
| --- | --- | --- |
| `/admin/imports` | 49.6 kB | 172 kB |
| `/admin/job-titles/[id]` | 11.7 kB | 150 kB |
| `/admin/job-titles/[id]/job-descriptions/new` | 139 B | 149 kB |
| `/admin/job-titles/[id]/job-descriptions/[jdId]` | 139 B | 149 kB |
| `/admin/categories` | 4.87 kB | 148 kB |
| `/admin/job-titles` | 9.15 kB | 148 kB |
| `/admin/skills` | 4.15 kB | 147 kB |
| `/admin/areas/[id]` | 3.12 kB | 146 kB |
| `/admin/categories/[id]` | 3.06 kB | 146 kB |
| `/admin/skills/[id]` | 2.87 kB | 146 kB |
| `/admin/questions/new` & `[id]` | 136 B | 142 kB |
| `/admin/coverage` | 9.64 kB | 125 kB |
| `/admin/questions` | 7.6 kB | 123 kB |
| `/admin/questions/generate` | 5.11 kB | 120 kB |
| `/admin/admins` | 4.84 kB | 120 kB |
| `/admin/audit` | 4.89 kB | 120 kB |
| `/admin/security/setup` | 4.08 kB | 119 kB |
| `/admin/security/verify` | 3.04 kB | 118 kB |
| `/admin` | 173 B | 108 kB |

---

## 3. Concrete Problems Found per Screen & Component

### Navigation & Shell (`AdminShell.tsx`, `AdminSidebar.tsx`, `PageHeader.tsx`)
- **Flat sidebar without grouping:** 9 items rendered in one flat list; missing group headings (`Overview`, `Catalog`, `Content`, `Governance`), missing `Job descriptions` and `Security` links.
- **Top bar lacks breadcrumbs and global search:** Breadcrumbs are only rendered inside `PageHeader` (and omitted on several screens); there is no `Ctrl+K` global search over job titles, skills, and questions.
- **Tablet (`1024px`) layout:** Sidebar collapses only below `lg` (`1024px`), leaving `1024px` cramped with a persistent `w-64` sidebar alongside wide tables.

### Dashboard (`app/admin/page.tsx`)
- **Terminology drift:** Uses `"Live roles"`, `"Draft roles waiting"`, `"Coding roles"`, `"draftsWaitingForReview"`, and `"0R / 0U / 0NR"` abbreviations instead of `"Job titles"`, `"Draft"`, `"Ready"`, `"Usable"`, `"Not ready"`.
- **Not task-oriented:** Missing a unified **"Needs your attention"** action list (drafts awaiting review, imports with problems, not-ready job titles with high AI share, skills with zero questions) and quick-action bar (`Import questions`, `Add question`, `Add job title`, `Open coverage`).
- **Out-of-palette accents:** Uses ad-hoc non-brand colors and mixed card styles (`14` palette/uppercase hits across `page.tsx`).

### Coverage (`app/admin/coverage/coverage-client.tsx`)
- **Out-of-palette colors & uppercase:** `22` hits including `bg-emerald-600` progress bars (green must stay exclusive to the candidate question navigator) and `LIVE` uppercase labels.
- **Terminology:** Tab and headings say `"Roles"` / `"Live roles"` instead of `"Job titles"`.
- **Long tables & missing collapsible help:** Lacks a plain-language `"How this works"` collapsible explaining readiness thresholds and 30-day exclusion.

### Categories & Areas (`app/admin/categories/*`, `[id]`, `app/admin/areas/[id]`)
- **Ad-hoc tables and modals:** Inline `<table>` markup without shared sticky header, tabular numbers, or consistent action menus; `4` uppercase/palette hits in `categories-client.tsx`.
- **Inconsistent empty/loading states:** Custom inline loading text instead of layout-matched skeletons.

### Job Titles & Detail (`app/admin/job-titles/*`, `JobTitleSkillsTab.tsx`, `JobTitleJdsTab.tsx`, `JobTitleQuestionsTab.tsx`, `JobTitleFormModal.tsx`)
- **Mixed terminology & palette:** Uses `amber-`/`emerald-` badges in tabs and modals (`6` hits across tabs + `2` in `job-titles-client.tsx`).
- **No sticky save bar / unsaved-changes guard:** Long detail edits require scrolling back to save.

### Skills & Detail (`app/admin/skills/*`, `SkillFormModal.tsx`)
- **Palette & uppercase:** `2` hits in `skills-client.tsx`, `3` in `SkillFormModal.tsx` (amber warnings, uppercase pills).
- **Ad-hoc table & filter bar:** Duplicates search/filter markup instead of shared `FilterBar` + `DataTable`.

### Job Descriptions Editor (`components/admin/JobDescriptionEditor.tsx`)
- **Palette & sectioning:** `7` out-of-palette/uppercase hits; long form lacks `SectionCard` grouping and a sticky save bar with unsaved-changes protection.

### Question Library, Editors & AI Generate (`app/admin/questions/*`, `McqQuestionEditor.tsx`, `CodingQuestionEditor.tsx`, `generate-client.tsx`)
- **Palette & uppercase:** `2` hits in `questions-client.tsx`, `4` in `McqQuestionEditor.tsx`, `5` in `CodingQuestionEditor.tsx` (amber/emerald badges).
- **Long editor forms:** No section navigator or sticky save bar; error summaries are not consistently placed at the top alongside inline field errors.
- **No shared DataTable / SideDrawer:** Quick preview and bulk actions use custom markup.

### Imports (`app/admin/imports/imports-client.tsx`)
- **Minor palette hits (`3`):** Uses `amber-600`/`red-700` icon/text accents; needs a `"How this works"` collapsible and shared `PageShell` / `Stepper` / `InlineAlert` alignment.

### Governance: Audit Log, Admins, Security (`app/admin/audit/*`, `app/admin/admins/*`, `app/admin/security/*`)
- **Palette & uppercase:** `7` hits in `admins-client.tsx`, `4` in `audit-client.tsx` (uppercase role/action pills, non-palette badges).
- **Ad-hoc tables & dialogs:** Audit log and Admins use custom tables/modals instead of shared `DataTable` and `ConfirmDialog`.

---

## 4. Proposed Information Architecture & Component Inventory

### Navigation Architecture
1. **Overview:** `Dashboard` (`/admin`), `Coverage` (`/admin/coverage`)
2. **Catalog:** `Categories and areas` (`/admin/categories`), `Job titles` (`/admin/job-titles`), `Skills` (`/admin/skills`)
3. **Content:** `Question library` (`/admin/questions`), `Job descriptions` (`/admin/job-titles` JD filter or dedicated `/admin/job-descriptions` hub), `Import` (`/admin/imports`)
4. **Governance (`ADMIN_FULL` only):** `Audit log` (`/admin/audit`), `Admins` (`/admin/admins`), `Security` (`/admin/security/setup`)
5. **Top Bar:** Breadcrumbs, admin name & role badge, `Ctrl+K` Global Search modal (backed by constant-query `GET /api/admin/search?q=...` over job titles, skills, and questions; admin-only, escaped output, shows type + status).

### Shared Glossary (`lib/labels.ts`)
Canonical admin terms: `"Job title"` (never `"Role"` in admin UI), `"Skill"`, `"Area"`, `"Category"`, `"Question"`, `"Draft"`, `"Live"`, `"Archived"`, `"Ready"`, `"Usable"`, `"Not ready"`, `"Imported"`, `"AI-assisted"`.

### Shared Component Inventory (`components/admin/`)
- `PageShell` & `PageHeader` (title, one-line description, primary action, secondary actions)
- `FilterBar` (search, filter selects, active filter chips, Clear)
- `DataTable` (sticky header, comfortable row height, `tabular-nums`, row hover, row action menu, server-side pagination bar capped at 50 rows, empty state with next step, layout-matched skeleton, error state with retry)
- `SideDrawer` (quick view / inline edit)
- `StatCard`
- `InlineAlert` (`info`, `warning`, `error` — white/blue/slate + muted red for errors only, icon + text)
- `SectionCard` (grouped form sections + sticky save bar with unsaved-changes guard)
- `Stepper`
- `StatusBadge` & `ReadinessBadge` (icon + text, white/blue/slate only)
- `ConfirmDialog` (single consistent style, typed-confirmation variant, states what changes, what does not, and how to undo)
- `Toast`
- `HowThisWorks` (collapsible plain-English help block)
