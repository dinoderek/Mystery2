# UI

## Menus

Numbered buttons open menus, cases and sessions. `[ BACK ]` works wherever `b`
does. Taps and keys share controls.

Cards show titles, then narration at the profile's age.

## Shape

- SPA (`ssr = false`). Server code lives in `src/routes/api/`.
- Stores call the engine through `callApi` (`src/lib/api/client.ts`). Schemas
  validate answers without retry.
- Logic goes in plain `.ts` in `src/lib/domain/`.

## The profile gate

`src/routes/+layout.svelte` sends every route except `PUBLIC_PATHS` (`/login`,
`/settings`) to `/login` until a profile is chosen. Public routes call profile endpoints after sign-in.

`/login` lists profiles; a new one picks a name and age.
`AgePicker.svelte` asks the age on settings and on `READING_AGE_REQUIRED`.

## The session screen

Case cards and opening pages preview the first scene. Scene art follows the
viewed page; conversations prefer portraits. Scenes respect reduced motion
and fall back to illustrations on failure.

Enter, the action key and `[ SEND ]` submit the form; dictation fills it.
The 16 px input avoids iOS zoom. On touch, focus follows a tap or sent line.
The spinner replaces input and its buttons during a turn. Begin and end prompts
take any key (after a win, only `Esc`). Key hints need `pointer: fine`.

## Layout

From 360 px wide, either way up, nothing scrolls sideways; every
control is at least 44 px on its shorter side. Full-height
screens use `dvh`, never `h-screen` or `vh`. Below `lg:` art stacks above text.
Side by side, text and art start at equal widths. Drag the divider to save its
position. In Settings → Reading display, profiles can preview and save
transcript size, font, style, colour and text width.
The session follows the visual viewport (`domain/viewport.ts`). Art shrinks
then vanishes under 96 px, the title below 480 px. On touch, compact buttons
share the status row above input. Tap status for details.

Fragile:

- While the notebook is open, `NotebookPanel` owns every key through one window
  handler and `InputBox` blurs itself; the page skips keys already
  `preventDefault`ed. Moving either makes keys depend on listener order.
- `HelpModal` and `NotebookPanel` share `z-50`; `openNotebook()` closing help
  keeps the notebook on top. Over help, the page takes only Escape.

`[ ACT ]` offers Talk, Search, Go and Accuse. Arrows switch tabs, Tab moves focus
and Escape closes. `[ END TALK ]` sends `bye` and `[ BACK ]` sends `back` during
an accusation, with the usual [accusation rules](game.md#the-accusation).

CLUES shows `[ NEW ]` leads first. Clues show Found or Said and their status.
Filter by All, New, Taken back or Doesn't fit. Tap a link to jump to its clue.
Completing a link shows “This connects to something in your notebook”.

## Styling

- Tailwind utilities; a scoped `<style>` only where they fall short.
- Colours only through tokens (`text-t-primary`, `bg-t-bg`), never palette
  colours; borders, hovers and tints are opacity modifiers
  (`border-t-muted/30`). Tokens live in `src/routes/layout.css`.
- No shared form-control: copy text inputs from `ProfilePicker.svelte`, the
  selected state (`aria-pressed`) from `AgePicker.svelte`. Buttons read `[ START ]`.
