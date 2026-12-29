# Nifty terminal: standing UI rules from Martin

Rules Martin has asked to be followed on every change, not only the one where he said them.

- **A button with one line of text is a pill** (`rounded-full`). Never square or
  slightly rounded corners on it (`rounded-md`, `rounded-lg`, `rounded-2xl` are not
  pills at button heights). Martin, 12 Dec 2026: "Always remember to make the
  buttons pill shaped when there is a single line text inside it." Something
  holding more than one line (a card, a row with a title and a sub-line) is a
  rounded rectangle instead.
- **Inner shapes follow the outer shape.** Something inside a rounded box keeps an
  even gap to its edge and its corners run parallel to the box's: a pill inside a
  pill field (the same inset all round), and inside a card with radius R at gap g
  the inner corner is R - g. Martin, 12 Dec 2026: "Always remember to match shapes
  with the outer card. The choose file edges must be rounded to match its outer
  card edges."
- **Cards are folder cards** (`FolderCard`, or `Card` with a `CardHeader`): the
  title on the tab, a chip on the right, the body in front. Card titles are at
  most three words.
- **No sideways-scrolling options inside a card.** Martin, 15 Dec 2026, with
  the Screener's preset pills running off the card's edge: "Add these options
  as a dropdown list instead of horizontally scrollable items. Remember this in
  future. Neumorphism design does not have horizontally scrollable options
  within a card." A set of choices too long for one row is a dropdown (or wraps
  when short), never an `overflow-x` row.
- **One tab per card, never a card inside a card.** Martin, 15 Dec 2026, with
  an "Activity" folder card nested in "Latest channel messages": "Every card
  should have only one tab at the top. Pls remember this". A section inside a
  card is a sub-heading or a raised tile, not another `FolderCard`.
- **Keep padding inside cards**: nothing touches a card's edge; screens have 16px
  side padding on the phone (`p-4`).
- **A gap between everything stacked.** Martin, 16 Dec 2026, twice in one
  afternoon on the Fundamentals stock card: "Keep some gap above and below the
  watchlist names", then, of the name and Watch button resting on the exchange
  line: "Again there's no gap maintained here. Pls remember these rules when
  designing the UI." A row of controls, a heading row, a sub-line, a block of
  text: each stands at least 12px clear of the one above and below it, and a
  row of buttons or fields about 14px. Only a label and its own value (Price
  over ₹13.8) sit close as one item. When adding or moving anything, measure
  the gaps to its neighbours in a WebKit run (getBoundingClientRect), in every
  state it has (open and closed, one item and several), not only by eye.
- **A little gap between buttons, side by side too.** Martin, 16 Dec 2026, with
  red lines drawn between the Today's bias card's level boxes and factor chips:
  "keep some gap between the buttons shapes", then "Always remember to maintain
  little gaps between buttons. I already told you to remember this." Raised
  shapes (buttons, chips, tiles, pills) never touch or nearly touch, sideways
  or stacked: at least 10px apart side by side and 12px between rows, so each
  shape's shadow stands clear of the next. Grids and wraps of them use `gap-3`
  (or `gap-x-2.5 gap-y-3`), never `gap-1`/`gap-1.5`. Measure both directions.
- **20px between boxes inside a card.** Martin, 17 Dec 2026, with red lines
  between the Today's bias card's morning note, level tiles and key zone rows:
  "Always maintain a gap between cards at the top, bottom and sides". At 12px
  the raised boxes' shadows nearly met. Boxes in a card (tiles, notes, rows of
  a list drawn as boxes) stand 20px apart, above, below and beside
  (`space-y-5`, `gap-5`), and the body's first box 20px under the line above
  it. Where 20px leaves a tile too narrow for its value, use fewer columns, not
  a smaller gap.
- **Small fonts** over big ones.
- **Notifications appear at the top** of the screen and push the content down.
- **Loading placeholders match the cards** they stand for, in size and position
  (`components/ui/loading-bars.tsx`).
- **A reference screenshot is matched 100%, every shadow and shape.** Martin, 14
  Dec 2026, after a first try at his Design & Theme picture that only looked
  close: "Pls change it to exactly the way it is in my uploaded images. Every
  shadow and shape must match 100%. Remember this in future." So do not judge by
  eye. Measure the picture: scale it to the phone's points (an iPhone Pro Max
  shot is 430pt wide), work out font sizes from the width of its text, take every
  box, gap and radius in points, zoom each control 5-6x beside ours to read its
  shadow (raised or sunken, where the light falls, any rim inside the edge, any
  tint), then lay a WebKit screenshot of ours beside it at the same scale and
  repeat until the edges line up. Where his picture and ours differ only in live
  data (prices, which presets he has saved), match the design and say so.
  Check it in the BUILT app too (`npm run build`, then `node dist/server.cjs`
  on another port): in v645 the production CSS minifier dropped a
  `translate ... !important` the dev server served, and the knobs hung below
  their bars on his phone while every dev-server check passed.
- **Every square button is a squircle.** Martin, 14 Dec 2026, with a picture of
  one: "Use this squircle design for all square buttons in the app. Remember
  this in future." Not a rounded rectangle: a superellipse, |x|^3.1 + |y|^3.1 = 1
  (fitted to his picture's outline), which `border-radius` cannot draw. It is
  given by `data-squircle` with the button's size in `--sq` (see SQUIRCLES in
  `src/index.css`): a flat face in the card's colour cut to that shape by a
  mask, a grey shade down and to the right that follows the cut (a
  drop-shadow), and a white glow up and to the left (the same shape, blurred),
  each spreading about a fifth of the button's width. A colour swatch keeps its
  colour (`data-squircle="swatch"` and `--sq-face`); a button square only on
  the desktop's tool bar is `data-squircle="md"`. So a NEW square button gets
  `data-squircle` and `--sq` when it is made. A bare icon with no box is not a
  square button and stays as it is.

## Saved designs

Martin can ask to go back to a saved design by its name ("revert to Folder
Cards"). Each one is a branch on GitHub, pinned at the commit he signed off on (tags are
refused by this environment's git proxy, so they are branches). Never commit to one.

| Name | Branch | Version | Saved |
|---|---|---|---|
| **Folder Cards** | `design/folder-cards` (7eef265) | 582 | 12 Dec 2026, Martin: "Right now everything looks perfect" |

Folder Cards: every card a folder card (tab on the left, glowing accent chip,
34px corners on tab and body alike), the curved bottom bar with the accent line,
the option chain as the NIFTY 50 card's body, the More sheet as a folder card,
Today's bias closed by default, every page opening at its top.

**How to revert to one.** The branch holds the whole app, features included, so do not
check the whole tree out: restore the LOOK and keep any work done since. Run
`git fetch origin design/folder-cards && git diff FETCH_HEAD -- src/index.css src/components src/pages src/App.tsx`.
Put back the styling and layout changes (CSS, class names, markup, card shapes),
and keep any new features and data logic since then. Bump VERSION, verify with
screenshots against that commit's look, and deploy as usual.

Martin's own picks (accent colour, theme, the temporary dark colour pickers) live
in his browser's settings, not in the code. A revert neither saves nor resets them.

## Releasing

- **Deploy without asking.** Martin, 12 Dec 2026: "Don't ask me to deploy in
  future. Just deploy once your work is done." Once a change is verified (typecheck
  shows only the known errors, the build passes, the change is checked by running
  it) and committed with the version bump, push it to `main` (Railway deploys
  `main`) and confirm the deployment succeeded. Do not end with "Do you want me to
  deploy?".
- **The app is behind a passcode** (v771, `server/app_lock.ts`). Every `/api` route answers 401
  without it except the few in `isOpenRoute`. Before a deploy read `GET /api/flat`
  (`{known, flat}`): `/api/positions-live` no longer answers from outside. A call the
  server makes to its own routes must send `internalHeaders()`, or it is refused.
