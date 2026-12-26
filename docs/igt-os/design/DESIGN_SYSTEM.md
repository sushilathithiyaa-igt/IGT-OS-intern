# Design system: Concept C, Adaptive Glass

Approved 2026-12-25. Reference: `m2-concepts/`. It replaces the Royal White / Royal Dark and lime / graphite palettes.

## Rules
- **Glass is for things that float**: sidebar, top bar, phone tab bar. Cards, tables, dialogs and the task panel are opaque. Overlays use `.scrim`, which darkens and never blurs.
- **Tokens only** (`app/globals.css`). Light: canvas `#EFF3F1`, white cards, emerald `#006B50`. Dark: `#0C1213`, `#172022`, `#45CB9B`.
- **Colour means something.** Red: late or blocked. Amber: needs care. Blue: in review. Emerald: primary action and work in progress. Always with words. A zero is never red. Platforms and departments use `--c-viz-*` / `--c-dept-*`.
- **Fonts** (2026-12-25): the pair of the company website. Syne for `h1` and `h2`, Space Grotesk for everything else, figures included.
- **Logo**: `components/ui/BrandMark.tsx` with the company's own files in `src/assets/brand`. Never redraw or recolour it.
- **Text**: Sentence case; nothing smaller than 12px; figures use `.tabular`.
- Cards are separated by surface, not outline. Touch targets are 44px below 1024px.
- Missing data says so ("could not be loaded", "Not connected"). Never a stand-in number.

## Parts (one of each)
| Need | Use |
|---|---|
| Page title | `PageHeader`, or `.page-title` |
| Section card | `Panel`, `.card`; metric tile `KpiCard` |
| Switch or tabs | `.seg` (`aria-pressed`), `Tabs` |
| Status | `StatusChip` with `taskStatusTone` |
| Source of a figure | `ProvenanceBadge` |
| Person | `Avatar` |
| Buttons | `.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.btn-danger`, `.btn-sm`, `.icon-btn` |
| Dialog / side panel | `Dialog`; `.drawer` + `.scrim`; `useDialogFocus` + `useEscapeKey` |
| Dates and money | `lib/format.ts` (`deadlineText`, `dueText`, `inr`) |
| Menu and page names | `lib/navigation.ts` |

`/dashboard`, `/dashboard/ops` and `/dashboard/coo` are one `CommandCentre`, adapted by role. `/my-workspace` is one My Day for every employee. Do not add role-specific copies.

Check every change at 320 to 1440 pixels, light and dark.
