# UI

## Menus

Landing rows, case cards and session rows are numbered buttons. `[ BACK ]` is
tappable wherever `b` goes back. Taps call the same actions as keys.

Cards show titles at once, then lines narrated at the profile's age each visit.

## Shape

- A SPA (`ssr = false`); `web/`'s only server code is `src/routes/api/`
  (`docs/architecture.md`).
- Stores call the engine through `callApi` (`src/lib/api/client.ts`). Shared
  schemas validate answers and mismatches surface without retry.
- Logic goes in plain `.ts` in `src/lib/domain/`.

## The profile gate

`src/routes/+layout.svelte` sends every route except `PUBLIC_PATHS` (`/login`,
`/settings`) to `/login` until a profile is chosen. A `PUBLIC_PATHS` route calls
a profile endpoint only once one is chosen.

`/login` lists profiles; a new one picks a name and age.
`AgePicker.svelte` asks the age on settings and on `READING_AGE_REQUIRED`.

## The session screen

Case selection and opening pages preview the first scene; cards are
stills. In play, scenes follow the viewed location, history included; talking
prefers portraits. Scenes respect reduced motion (WebGL ones stay still) and
fall back to illustrations on failure.

Enter, the action key and `[ SEND ]` submit the form, never
`keydown`; dictation arrives as plain input. The input is 16 px (iOS zooms
below). On a coarse pointer it takes focus only after a tap or sent line. Begin
and end prompts are buttons taking any key, once (after a win, only
`Esc`). Key hints need `pointer: fine`.

## Layout

From 360 px wide, either way up, nothing scrolls sideways; every
control is at least 44 px on its shorter side. Full-height
screens use `dvh`, never `h-screen` or `vh`. Below `lg:` art stacks above text.
Side by side, text and art start at equal widths. Drag the divider to save its
position. In Settings → Reading display, profiles can preview and save
transcript size, font, style, colour and text width.
The session screen follows the visual viewport (`domain/viewport.ts`), keeping
input and narration visible under the keyboard: art shrinks then vanishes
under 96 px; below 480 px the title goes. Status (`ACTIONS`) is one line; tap wraps
it.

Fragile:

- While the notebook is open, `NotebookPanel` owns every key through one window
  handler and `InputBox` blurs itself; the page skips keys already
  `preventDefault`ed. Moving either makes keys depend on listener order.
- `HelpModal` and `NotebookPanel` share `z-50`; `openNotebook()` closing help
  keeps the notebook on top. Over help, the page takes only Escape.

`game-turn` receives typed lines or action-menu choices (`CommandChoices`, `[ ACT ]`).
Its tabs: arrows switch, Tab moves focus, Escape closes.

CLUES lists leads first, each `[ NEW ]` on its turn, then clues; a retracted
statement is struck through, a noticed tell labelled.

## Styling

- Tailwind utilities; a scoped `<style>` only where they fall short.
- Colours only through tokens (`text-t-primary`, `bg-t-bg`), never palette
  colours; borders, hovers and tints are opacity modifiers
  (`border-t-muted/30`). Tokens live in `src/routes/layout.css`.
- No shared form-control: copy text inputs from `ProfilePicker.svelte`, the
  selected state (`aria-pressed`) from `AgePicker.svelte`. Buttons read `[ START ]`.
