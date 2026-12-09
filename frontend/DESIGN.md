# CobroDetector Design System

## Visual Direction

CobroDetector uses an **editorial ledger** aesthetic: warm paper, deep ink, high-contrast serif headlines, and mono numerics. The UI should feel trustworthy, precise, and calm - like a financial case file, not a generic SaaS dashboard.

## Brand Principles

- **Clarity over decoration**: every visual element supports comprehension of money, risk, or action.
- **Trust through craft**: precise spacing, legible contrast, restrained color, consistent data formatting.
- **Editorial confidence**: Instrument Serif for display moments; Archivo for UI/body; JetBrains Mono for amounts, IDs, dates, and evidence.
- **Actionable urgency**: warnings and recoverable amounts are visible, but never alarmist.

## Typography

| Role | Font | Usage |
|------|------|-------|
| Display / Editorial | `Instrument Serif` (`--font-instrument`) | Hero headlines, section titles, report titles |
| Body / UI | `Archivo` (`--font-archivo`) | Body copy, labels, buttons, navigation, forms |
| Data / Mono | `JetBrains Mono` (`--font-jetbrains`) | Currency, percentages, transaction IDs, dates, evidence |

Rules:
- Use `font-display` sparingly for high-signal headings.
- Use `font-mono tabular-nums` for all monetary values and table numerics.
- Avoid default system-looking stacks outside fallbacks.
- Minimum readable metadata size: `text-2xs` (11px) only for non-critical metadata; prefer 12px+.

## Color Tokens

Use semantic CSS variables/tokens. Do **not** use raw gray text utilities like `text-gray-400` for content.

| Token | Purpose |
|------|---------|
| `--background` / `background` | Warm paper page background |
| `--foreground` / `foreground` | Primary ink text |
| `--card` / `card` | Surface cards/panels |
| `--muted` / `muted` | Subtle surfaces |
| `--muted-foreground` | Secondary text, metadata |
| `--border` / `input` | Borders and separators |
| `--primary` | Primary action / brand accent |
| `--destructive` | Destructive/error actions |
| `success-*` | Confirmed, recovered, positive states |
| `warning-*` | Needs attention, pending review |
| `danger-*` | Anomalies, losses, critical issues |
| `brand-*` | Brand scale for highlights and accents |
| `gold-*` | Premium/Platino accents |

Accessibility:
- Target WCAG 2.2 AA contrast.
- Text on surfaces must use semantic foreground tokens.
- Interactive controls need visible focus rings (`ring` token).

## Layout & Spacing

- Content width: use existing container/max-width patterns; keep reports readable.
- Spacing scale: Tailwind default scale; prefer 4/6/8/12/16/24 rhythm.
- Cards: subtle border, warm surface, low shadow (`shadow-card`), lift on meaningful hover (`shadow-lift`).
- Radius: use tokenized radii (`rounded-lg/md/sm/xl/2xl` mapped to `--radius`).
- Prefer CSS Grid/Flexbox; avoid absolute positioning except decorative overlays.

## Components

- **Buttons**: clear primary/secondary/ghost/destructive variants; never rely on color alone.
- **Badges**: semantic status mapping (success/warning/danger/info).
- **Tables**: mono for numbers, sticky/clear headers when useful, row hover subtle.
- **Charts**: use Recharts; label axes, provide legends/text alternatives, avoid color-only meaning.
- **Dialogs/Sheets**: Radix primitives with focus trap, keyboard dismissal, accessible labels.
- **Command palette**: `cmdk` for navigation/actions (`⌘K`).
- **Toasts**: `sonner` for transient feedback; do not use for critical errors only.

## Motion

- Use Motion (`motion` package) for subtle, purposeful transitions.
- Default: 150-250ms ease-out for UI feedback; 300-450ms for page/section reveals.
- Respect `prefers-reduced-motion`: disable non-essential animation.
- Avoid decorative motion on financial data updates.

## Iconography

- Use `lucide-react` icons, 16/20/24px depending on context.
- Icons support text; they do not replace labels for critical actions.

## Content & Tone

- Spanish-first, Chilean financial context where relevant.
- Be direct and evidence-based: "Se detectaron 4 hallazgos por $113.500".
- Avoid dark patterns, fake urgency, or vague claims.

## Implementation Notes

- Tailwind CSS is the styling system; use semantic theme tokens from `globals.css`.
- Existing libraries: Radix UI, cmdk, Recharts, sonner, next-themes, lucide-react, motion.
- shadcn/ui is configured (`components.json`) for adding owned components when needed.
- Magic UI registry is configured for animated component patterns.
- For new UI work, load `frontend-design`, `impeccable`, and `ui-ux-pro-max` skills as appropriate.
