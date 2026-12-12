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
- **Keep padding inside cards**: nothing touches a card's edge; screens have 16px
  side padding on the phone (`p-4`).
- **Small fonts** over big ones.
- **Notifications appear at the top** of the screen and push the content down.
- **Loading placeholders match the cards** they stand for, in size and position
  (`components/ui/loading-bars.tsx`).

## Releasing

- **Deploy without asking.** Martin, 12 Dec 2026: "Don't ask me to deploy in
  future. Just deploy once your work is done." Once a change is verified (typecheck
  shows only the known errors, the build passes, the change is checked by running
  it) and committed with the version bump, push it to `main` (Railway deploys
  `main`) and confirm the deployment succeeded. Do not end with "Do you want me to
  deploy?".
