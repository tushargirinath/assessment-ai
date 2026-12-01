# Design - white and blue only
Look: clean SaaS, lots of white space, rounded cards, soft borders, one blue accent. Match docs/ui-reference/ for feel (sidebar-free for the user app). The screenshots are look-and-feel reference only, not product scope.

## Tokens
--bg: #FFFFFF            page background
--surface: #F8FAFF       subtle panels, input hover
--blue-50: #EFF6FF       selected rows, chips, step highlights
--blue-100: #DBEAFE      borders on selected items
--blue-300: #93C5FD      disabled primary
--blue-600: #2563EB      primary buttons, links, active step
--blue-700: #1D4ED8      hover/pressed
--text: #0F172A          headings and body
--muted: #64748B         helper text
--border: #E2E8F0        card and input borders

## Rules
- Only white, blue shades and slate neutrals throughout all UI views, cards, forms, and results.
- Color Exception (Question Navigator ONLY):
  * Green and yellow are strictly permitted in the Question Navigator and Review screen to distinguish question statuses:
    - Answered: Green (`bg-emerald-100 text-emerald-800 border-emerald-300`, icon/dot)
    - Marked for review: Yellow (`bg-amber-100 text-amber-800 border-amber-300`, icon/flag; if also answered, yellow background with a green dot)
    - Visited but not answered: White with slate border (`bg-white text-slate-700 border-slate-300`)
    - Not visited: Slate-50 (`bg-slate-100 text-slate-500 border-slate-200`)
    - Current question: Blue ring (`ring-2 ring-blue-600 ring-offset-1`)
  * Never rely on color alone: small accessible icons or indicator letters (e.g., `✓`, `★`, `•`) must always accompany each state.
- Result Page: Performance bands (Excellent, Proficient, Developing, Needs improvement) use blue and slate styling only (no green chips).
- Correct/incorrect and errors: blue/white with clear text labels and icons. A muted red (#DC2626) is allowed ONLY for form-validation errors and destructive actions (e.g. Delete Assessment confirmation).
- Fonts: Inter exclusively for all UI elements, headings, card titles, and body text. Decorative serif display fonts (Playfair Display), italics for emphasis, fancy quotes, and text gradients are strictly excluded.
- Cards: white, 1px --border, radius 16px, very light shadow. Inputs: radius 12px, 48px tall.
- Primary button: --blue-600 fill, white text, radius 12px. Secondary: white fill, --border, blue text.
- Stepper for multi-step flows: numbered pills, active = blue fill, done = blue-50 with check.
- Standardized status pills across all views:
  * Configuring: Slate (`bg-slate-100 text-slate-700 border border-slate-200`)
  * Preview / Generated: Light blue (`bg-blue-50 text-blue-700 border border-blue-200`)
  * In progress: Blue (`bg-blue-100 text-blue-800 border border-blue-200`)
  * Completed: Solid blue (`bg-blue-600 text-white font-medium`)
  * Abandoned: Muted slate (`bg-slate-100 text-slate-500 border border-slate-200`)
- Every screen needs loading skeleton, empty state and error state.
- Responsive: works at 375px wide. Accessible focus rings in blue-600.
