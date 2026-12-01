# UI Polish Pass & Design System Standards

This document outlines the visual design system, typography scale, container alignment, label system, and page layouts implemented in the UI Polish Pass.

---

## 1. Unified 1280px Container System

Every view in the application adheres strictly to a single centered layout container:
```html
<div className="mx-auto max-w-[1280px] w-full px-4 sm:px-6 lg:px-8">
```
- **Zero Width Drift**: Removed all legacy per-page overrides (`max-w-4xl`, `max-w-5xl`, `max-w-[1440px]`).
- **Unified Left Edge**: TopBar navigation logo, page titles, breadcrumbs, filter tabs, form cards, and action buttons share the exact same left-hand alignment across mobile, tablet, desktop, and ultra-wide displays.
- **Sticky Header Clearance**: All sticky elements (summary cards, action footers) use `top-24` or `bottom-0` with backdrop blur (`backdrop-blur-sm bg-white/95`) to prevent overlapping the sticky 64px header.

---

## 2. Plain-Language Label System (`lib/labels.ts`)

No raw enum strings (e.g. `BASIC_SKILLS_MCQ`, `CONFIGURING`, `AI_GENERATED`) are rendered to the user. `lib/labels.ts` serves as the centralized mapping:

| Enum Category | Raw Value | Plain-Language Label |
| :--- | :--- | :--- |
| **Flow** | `GENERAL` | General aptitude |
| | `BASIC_MCQ` | Role-based MCQ |
| | `BASIC_SKILLS_MCQ` | Skills-focused MCQ |
| | `CODING` | Coding |
| **Status** | `CONFIGURING` | Draft |
| | `PREVIEW` | Ready to review |
| | `GENERATED` | Ready to start |
| | `IN_PROGRESS` | In progress |
| | `COMPLETED` | Completed |
| | `ABANDONED` | Abandoned |
| **Difficulty** | `EASY` / `MEDIUM` / `HARD` | Easy / Medium / Hard |
| **Experience**| `JUNIOR` / `MID` / `SENIOR` | Junior / Mid-level / Senior |
| **JD Source** | `LIBRARY` / `AI_GENERATED` / `CUSTOM` | Library / AI-generated / Pasted by you |
| **Mode** | `MCQ` / `CODING` | Multiple choice / Coding |

> The abbreviation **"JD"** has been replaced with **"Job description"** across all user-facing copy.

---

## 3. Typography & Clean Surfaces

- **Font Family**: Inter font exclusively across headings, labels, code descriptions, and body copy.
- **Sentence Case**: Sentence case everywhere. All-caps badges, buttons, and headings have been eliminated.
- **Surface Geometry**:
  - Consistent cards: white surface, 1px `slate-200` border, 12px radius (`rounded-xl`), subtle hover shadow (`hover:shadow-sm`).
  - Standard button height: 40px for secondary actions (`h-10 px-4`), 44px for primary actions (`h-11 px-6`), consistent 8px radius (`rounded-lg`).
- **Color Discipline**:
  - Primary color: Blue (`#2563EB` / `#1D4ED8` / `#EFF6FF`).
  - Neutral surfaces: Slate (`#0F172A` text, `#64748B` muted, `#E2E8F0` border).
  - **Color Exclusivity Rule**: Green (`emerald-600`) and yellow (`amber-500`) are strictly prohibited across all catalog, list, and setup surfaces, and are reserved exclusively for the Candidate Question Navigator and Review screen.

---

## 4. Standard 6-Step Setup Stepper

The assessment setup flow follows a standardized 6-step progress indicator:
1. **Area**: Catalog domain selection (General aptitude card positioned first with clean badge).
2. **Role**: Specific job title selection within the chosen area.
3. **Setup**: 3-column parameters (Difficulty, Experience level, Question count), segmented time limit, toggle switch for question review, and live updating sticky summary.
4. **Job description**: Three distinct tabs ("From library", "Generate with AI", "Paste your own") with 400px scrollable Inter preview.
5. **Skills**: 2-column layout with suggested/extracted skills on the left, selected skills and count badge on the right, and custom skill addition.
6. **Generate**: Sequential question assembly with real-time AI quota telemetry.

*(Note: General Aptitude flow bypasses Role, JD, and Skills, running directly from Area & Setup to Generate).*

---

## 5. Visual Regression & Multi-Viewport Verification

Automated Playwright captures verify responsiveness at:
- **Desktop (1280px)**: `docs/ui-screenshots/*-desktop-1280.png`
- **Ultra-Wide (1920px)**: `docs/ui-screenshots/*-wide-1920.png`
- **Mobile (375px)**: `docs/ui-screenshots/*-mobile-375.png`
