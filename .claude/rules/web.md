---
paths:
  - "src/app/**/*.tsx"
  - "src/components/**"
  - "src/app/globals.css"
---

# Web pages

- Pages are client components and load data with SWR and `src/lib/fetcher.ts`.
- The root layout already gives every page its padding (`p-6`) and height (`h-[100dvh]`). A page adds no outer
  padding or margin of its own.
- A page with full height uses `flex flex-col h-[100dvh]`. In the group's tabs the layout leaves room for the bar.
- Every page title is `<Header title>`; with `href` it gets the way back, and `title={null}` shows a skeleton.
- Every "Are you sure?" is `<ResponsiveConfirm>`: a drawer on phones, a dialog on bigger screens.
- `src/components/ui/` comes from shadcn/ui, except `custom/`. Add parts with its CLI.

## Moving between pages

React's `<ViewTransition>`: `page` in the root layout, `tab-content` in the group's tabs. The animations
are in `globals.css`. Link with `<Link transitionTypes={[…]}>` instead of `router.push()`:

- `drill-forward` into something, `drill-back` out of it (`BackLink` does that itself)
- `slide-forward` and `slide-back` between tabs

## Analytics

- Events go through `src/lib/analytics/events.ts`, which adds where the person came from. Nothing else calls
  `posthog.capture`.
- `/r/<code>` is a public redirect for QR codes. It puts the code into the `hosej_src` cookie; the codes aren't
  stored anywhere.
