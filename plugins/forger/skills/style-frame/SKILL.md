---
name: style-frame
description: Forger's own style-frame step for creative work and product screens. Draw one finished frame in the real palette, with real sprites or imagery and the frame around the screen, render it by command and get the owner's approval before screens are built on it. Ends in the wireframe contract.
metadata:
  internal: true
---

# Style frame

Runs in the `design` slot under the creative and product flavours, in the plan session. A grey wireframe argues about layout and hides the look, so the owner approves a layout and never a look. A style frame is one finished frame: what the owner will see, with colour.

## Steps

1. Read the brief, verbatim, and the chosen prototype in `docs/progress/` when there is one. The look comes from the brief, not from a neutral default.
2. Pick the palette as named tokens (background, surface, accent, text, feedback colours) in one token file the frame and the product both read. Do not pick a palette that is greys plus one accent unless the brief asks for it.
3. Copy `docs/design/style-frame/` (creative pack), or else `docs/design/example/` (ui pack), to `docs/design/<ticket>/`. Replace it, and its grey styles, with one screen at the moment that sells the brief, in the real palette, with real sprites or imagery (drawn inline as SVG or CSS, no network) and the frame around the screen: the border, the device, the title treatment.
4. Show characters, items or states in their variety: more than one kind of each thing the screen holds.
5. Render it with `screenshot --wireframe <ticket>` and open the image yourself. The command also runs the `check a11y` audit on the frame and exits 1 on a blocking finding, such as low contrast. Fix what it reports, and what is broken, before showing it. If it says the frame was not audited, tell the owner that.
6. Show the owner the image and the page. Record the approval, in their words, in the ticket's Design review section. The build ticket stays `needs-human` until then.
7. Name the page in the `reuse` of every visual ticket. Screens are built to match the frame.

## A task screen

A task screen is a screen where a person does a job, such as a form, a list or a settings page. Its frame is the working screen, so it needs no sprites, device or title treatment. The other steps apply, and so do these:

- Use real content: real names and values, with the longest believable ones. Write no placeholder text.
- Give the screen one main action, and make it the most visible control.
- Draw the empty state. It says what belongs there and how to add the first one.
- Draw the failed state. It says what happened and what to do next.
- Show both states on the same page as the full screen, so the owner approves all of them.

## Red flags

- Greys with one accent colour, where the brief calls for a world.
- Placeholder boxes or "image here" labels in place of imagery.
- A frame of the empty state only.
- A task screen with two main actions, or with no failed state.
- A palette written into several files as literals instead of tokens.
- Anything copied from an existing work: take its mood, not its assets.

## Exit criteria

- One HTML page and its rendered PNG exist under `docs/design/<ticket>/`.
- The palette is a token file the product will read.
- The owner approved the look, and the approval is recorded.

## Contract

Leave the `wireframe` contract: `{html, png}`, the page and its render. Check it with `contract --slot design --file <path>`.
