# The design system "Fiche"

The source for how the site looks and behaves. The code reads its values from `src/styles/tokens.css`, and this document names the same things. `tests/scripts/design-system.test.ts` compares the two.

## How to use it

- Build each page from the tokens and the components below. Only `tokens.css` has raw colours, font sizes, radii and shadows. Widths of columns, widths of lines and the widths in media queries can be raw.
- If a page needs a token, a component or a state that is not here, add it here and in the code, in the same commit. A new token is not a new hue, and it has the contrast that "Contrast" asks for.
- A token whose value changes with the width of the window changes in `tokens.css` only.

| File | What it has |
| --- | --- |
| `src/styles/tokens.css` | The tokens |
| `src/styles/fonts.css`, `src/fonts/` | The fonts and their licences |
| `src/styles/global.css` | The page, and the components that a public page uses. On each page |
| `src/styles/owner.css` | The components that only the owner sees. Only on private pages |
| `src/styles/icon-button.css` | The component "Icon button" alone. `owner.css` and `add-to-list.css` import it |
| `src/styles/mark.css` | The component "Mark" alone. `owner.css` imports it |
| `src/styles/navigation.css` | The navigation. Only `PageTop.astro` reads it, and writes it inline for the owner |
| `src/styles/add-to-list.css` | "Add to list" on a recipe. Only the page of a recipe reads it, and writes it inline for the owner |
| `src/styles/liste.css` | The shopping list. Only on `/liste` |
| `src/styles/editeur.css` | The recipe editor. Only on `/editeur` |
| `src/styles/recette.css` | ×2, an ingredient, a step and the read mode. Public |
| `src/lib/icons.ts`, `src/components/Icon.astro`, `src/islands/Icon.tsx` | The icons |

## Direction

A family recipe card on a red checked tablecloth. The title is handwritten in blue ink, over one red line. All that you must read quickly is in a clear font. Each page is one card. The decoration stops there: no photo, no gradient wash, no moving decoration, no emoji. There is no dark mode.

## Colours

| Token | Use |
| --- | --- |
| `--color-card` | Cards, bars, navigation, and the background of a control |
| `--color-ink` | Text. The background of ×2 when it is on |
| `--color-muted` | Secondary text, borders of fields and secondary buttons |
| `--color-pen` | Titles, links, primary buttons, step numbers, focus ring |
| `--color-on-pen` | Text on the pen colour and on the danger colour |
| `--color-line` | The lines of the card, between rows. Decoration only. Also the border of a disabled control |
| `--color-rule` | The line under a title, and over the bar of the editor. Decoration only |
| `--color-danger` | Deletions and errors only |
| `--color-field` | Inside of a field |
| `--color-cloth` | Tablecloth, light square |
| `--color-check` | Tablecloth, stripes |
| `--color-card-back` | The second card of a stack |
| `--color-hover` | Behind a control or a row under the mouse |
| `--color-pressed` | Behind a control or a row that is pressed |
| `--color-pen-strong` | A primary button under the mouse or pressed |
| `--color-danger-strong` | A filled danger button under the mouse or pressed |

Blue is for actions. Red is for deletions and errors. The two decorative reds, `--color-rule` and `--color-check`, never carry a meaning.

### Contrast

- Text has 4.5:1 at least. The border of a control has 3:1 at least. The test calculates the pairs.
- On the card: ink 15.0, pen 8.9, danger 7.7, muted 6.2. White on the pen colour: 9.0. On `--color-pressed`, the darkest background of a state, the muted colour has 5.0.
- `--color-line` and `--color-rule` have less than 3:1, so they are never the only border of a control that works.
- Colour alone never says something: a state also has a shape, a text or an attribute.

### The tablecloth

Two CSS gradients with squares of `--cloth-square`, on `:root::before`, which fills the window behind the page. It stays in place while the page scrolls. It is not a `background-attachment: fixed`, which is slow on the iPad. It does not print.

**No text and no icon directly on the tablecloth.** On its darkest square, the muted colour has only 2.7 and the pen colour 3.9. Text is always on a card or a bar. A control outside a card has the card colour as its background.

## Type

| Token | Font | Use |
| --- | --- | --- |
| `--font-hand` | Kalam 700 and 400 | Page titles, section titles, step numbers (700). The recipe names in the list (400) |
| `--font-text` | Atkinson Hyperlegible 400 and 700 | All the rest, quantities included |

Never use the handwriting for quantities, ingredients, steps, articles, buttons, fields or messages: "1 l" and "1 ½" are hard to read in it.

| Token | Below 700 px | From 700 px | Use |
| --- | --- | --- | --- |
| `--size-title` | 2.25rem | 2.875rem | Page title |
| `--size-section` | 1.7rem | 1.7rem | Section title |
| `--size-recipe-name` | 1.4rem | 1.6rem | A recipe in the list |
| `--size-text` | 1.0625rem | 1.0625rem | Text |
| `--size-recipe` | 1.125rem | 1.25rem | Ingredients and steps |
| `--size-read` | 1.25rem | 1.625rem | The steps in the read mode |
| `--size-small` | 0.875rem | 0.875rem | Small text. Nothing is smaller |
| `--size-number` | 1.75rem | 1.75rem | The number of a step |
| `--size-number-read` | 2rem | 2rem | The number of a step in the read mode |

Sizes are in `rem`, so the zoom of the browser works. The font files are the `latin` files only: the system font shows ⅓, ⅔ and ⅛. `Base.astro` preloads Kalam 700 and Atkinson Hyperlegible 400.

## Spaces and places

| Token | Value | Use |
| --- | --- | --- |
| `--space-1` | 4 px | Between things that are one thing |
| `--space-2` | 8 px | Between an icon and its text, a label and its field |
| `--space-3` | 12 px | Between the parts of a row |
| `--space-4` | 16 px | Between paragraphs, and around the page |
| `--space-5` | 24 px | Between groups |
| `--space-6` | 32 px | Between sections |
| `--space-7` | 48 px | Between columns |
| `--card-side` | 16 px, and 32 px from 700 px | From the edge of a card to its content |
| `--target` | 44 px | The smallest side of what a finger touches |
| `--cloth-square` | 24 px | A square of the tablecloth |

The spaces are in `rem`.

| Token | Use |
| --- | --- |
| `--edge-top`, `--edge-bottom` | The height of what sticks to the top and to the bottom of the window. 0 without a bar. What puts a bar there sets them. What sticks to an edge of the window uses them, and `html` keeps a field or a link with the focus out of them |
| `--safe-top`, `--safe-right`, `--safe-bottom`, `--safe-left` | The safe areas of the device. Never write `env()` in another file |

The page goes under the safe areas, so its content must stay out of them at all four sides. Playwright has no safe areas: to look at them, set the four names on `<html>` by hand, for example to 44px.

## Shapes and motion

| Token | Use |
| --- | --- |
| `--radius-card` | A card |
| `--radius-control` | Buttons and fields |
| `--radius-round` | ×2, chips, marks and check circles |
| `--shadow-card` | A card, or a control on the tablecloth |
| `--shadow-drag` | A row that you drag |
| `--duration` | Each transition, 150 ms. Only as an answer to a tap or the mouse |

With `prefers-reduced-motion: reduce`, `--duration` is 0 and `global.css` stops each transition and animation.

## States

| State | Look |
| --- | --- |
| Hover | `--color-hover` as the background. A filled button gets its strong colour. Only in `@media (hover: hover)`, or the look stays after a tap on the iPad |
| Pressed | `--color-pressed` as the background. A filled button gets its strong colour. Nothing moves |
| Focus | An outline of 3 px in the pen colour, from `:focus-visible` |
| Disabled | Card background, muted text, `--color-line` as the border, also for a filled button. No hover and no pressed look |
| On (×2) | Ink background, card colour as the text |
| Selected (a search result in the editor) | Pen background, `--color-on-pen` as the text |
| Error of a field | A full border in the danger colour, from `aria-invalid="true"`, and the message next to it |

`global.css` gives hover, pressed, focus and disabled to each link and button. A class with a background of its own gives its own states.

## Components

### Public components (`global.css`)

**Card**, `.card`. The base of each page. Its first child is the title, `<h1>`, over the red line, which goes from edge to edge. In the editor, a `<header>` with the title and the mark takes that place.

**Stack of cards**, `.card.stack`. A second card shows behind the first. Only on `/` and `/connexion`, where the small stack is in the middle of the window. No parent of the card can have a background, or it hides the second card.

**Row**, `.row`. Text on a line of the card, 44 px high at least. The parts are next to each other, with `--space-3` between them. A row that opens a page has a link that fills the row up to its mark: the ink colour, and no underline. In the list of recipes, the link is in `--font-hand` 400, `--size-recipe-name`, and the list has two columns from 700 px.

**Link**, `<a>`. Pen colour and underlined. A link that is a target of its own is 44 px high at least.

**Secondary button**, `<button>` with no class, or `.button` on a link. Card background and muted border. A button with an icon and a text also gets `.button`, which puts them on one line.

**Primary button**, `.primary`. Pen background. One for each group of actions at most. On a link: `.button.primary`.

**Text field**, `<input>`, `<textarea>` and `<select>`. White, muted border, and a visible `<label>`. It fills its container. Exception: the fields in a row of the editor and the field of a variant have a hidden label, because the titles of the columns or the row say what they are. States: normal, focus, disabled, error.

**Message**, `.error`. A text in the danger colour, next to its cause. For a field, `aria-describedby` names it. A message that comes after an action has `role="alert"`.

**×2**, `.double` in `src/styles/recette.css`. A round button with `aria-pressed`. Filled when it is on. Disabled until its script runs. A recipe has one next to "Ingrédients" and one in the bar of the read mode: they are one state, and only one of them shows.

**Ingredient**, `.line` in `src/styles/recette.css`, in a `.row`. Two columns: the quantity in bold, and the name with its note, which is muted. The first column stays empty without a quantity, so the names are in one line. The "·" between the two is only for a screen reader. In two columns, the ingredients stay in view and scroll by themselves when they are higher than the window. On paper they do not scroll: all of them print.

**Step**, in an `<ol role="list">`. The number is in `--font-hand` 700, `--size-number` and the pen colour, on a line of the card.

### The read mode (`src/styles/recette.css`)

The page of a recipe with nothing but the recipe, for the kitchen iPad. It is a state of the same page, with the class `reading` on `<html>`, which `src/scripts/recipe-view.ts` sets. Each rule starts with `html.reading`, so that it wins over the rules on `:root`.

- **"Mode lecture"**, `.primary.open-reading`: a primary button with the icon `book`, at the right end of the page top. Disabled until its script runs. A recipe with no ingredients and no steps has none. On a phone that is too narrow, it goes under the way back.
- The card fills the window: no tablecloth, no shadow, no page top, and nothing of the normal title.
- **Bar**, `.reading-bar`: it sticks to the top, over the red line, and sets `--edge-top`. It has the name of the recipe in `--font-hand` and `--size-section`, on one line that ends with "…", then ×2, then "Quitter" (`.quit`): a button with the icon `cross`, muted, with no visible border.
- **Two columns** from 1000 px, when the recipe has ingredients and steps. The ingredients are 25rem wide and stay in view. The titles of the parts are only for a screen reader.
- **One column** below 1000 px, or with one part only. The titles show only when the recipe has both parts.
- A part is 60rem wide at most, so that a line is not too long to read.
- The steps have `--size-read`, and their numbers `--size-number-read`. The ingredients keep `--size-recipe`.

An ingredient and a step are buttons there (`role="button"`, `aria-pressed`), as wide and as high as their row, 44 px at least. They have the states hover, pressed and focus of a button. In the normal view they are only text, and show none of this:

| State | Look |
| --- | --- |
| A crossed-out ingredient | A line through it, muted, and the quantity is not bold |
| A highlighted step | It stays as it is, and the text of the other steps is muted |

In the read mode, the bar takes the safe area at the top. The bar and the two parts take the left and the right, each for its own content, and the end of the parts takes the bottom.

### Components of the owner (`owner.css`)

**Danger button**, `.danger`. Two variants:

- Filled, `.danger`: only for the answer to a question in the page, such as "Vider", or "Supprimer" after "Supprimer « … » ?".
- With a border, `.danger.outline`: each other button that deletes or starts a deletion.

"Supprimer ce produit" is not a button: it stays a link, in the danger colour.

**Quiet button**, `.quiet`. Text only, muted. For an action that is rare, such as "Se déconnecter".

**Icon button**, `.icon-button`, in `src/styles/icon-button.css`. 44 × 44 px, no visible border, also when it is disabled, and one icon. It always has an accessible name (`aria-label`).

**Search field**, `.search-field`. A container with the magnifying glass and an `<input type="search">`:

- Normal: the "×" is the one of the browser. It works without JavaScript.
- With our own "×", `.search-field.clearable`: an `.icon-button` in the container clears the field. The one of the browser does not show. There is never more than one "×". The icon button keeps the border of the field in view, and shows only when the field has a text.

After the field, "Rechercher" is a secondary button and "Créer « … »" is the primary one. When the list filters by itself, the script gives "Rechercher" the class `visually-hidden`, `tabindex="-1"` and `aria-hidden="true"`. It stays the first button of the form, so that Enter searches and never creates.

**Product**, a `.row` of the list on `/inventaire` (`src/pages/inventaire/index.astro`). One link for the full row, with the ink colour and no underline: the name, then its variants under it, small and muted.

**Variant**, a `<details>` in a list of the page of a product (`src/pages/inventaire/[id].astro`). It opens and closes without JavaScript.

- Closed: one row with the name, and the icon `chevron` in muted at the end. It has the states hover, pressed and focus of a button.
- Open: the chevron points up. Under the row, the field with "Renommer" (primary), then the arrows up and down, and "Supprimer" (a danger button with a border) at the right end. The message of an error is under what it is about.
- The first variant has no "Monter", and the last one has no "Descendre". The place of "Monter" stays free, so that a tap too many does not land on "Descendre".
- The server opens one variant at most: the one of the last action, when it has an error, when a recipe uses it, or when it just moved. The `id` for the fragment is on the `<li>`: a fragment that names something inside a closed `<details>` opens it.

**Field and button**, `.field-and-button` on the page of a product. A field with its button at the end of the same line. When the field has less than 12rem, the button goes under it.

**Check circle**, `.check-circle`. An empty circle, or a filled one with a check mark (`.checked`). It is a picture in the button of a row: `aria-hidden="true"`, and the button says the state.

**Article**, `.entry` in `src/styles/liste.css`, in a `.row` of the shopping list. One button for the full row, with no visible border: the check circle, then the name with its recipes under it, small and muted. A tap moves it to the cart or back. In the cart, it is muted and its name has a line through it, but the recipes do not. On the list, a drag handle follows it. The focus ring is inside the row, or the next row covers it.

**Search result**, `.product` in `src/styles/liste.css`, with its variants under it as chips. A bold name that fills the row, with no visible border. When a product or a variant is already on the list, its button is disabled, with the icon `check` for the eyes and "(sur la liste)" for a screen reader. After the results, "Ajouter « … »" is a secondary button with the icon `plus`.

**Chip**, `.button.chip`. A variant in the search results: a secondary button with round ends. On `/liste`, it is disabled when it is already on the list. In the editor, it can be selected.

**Menu**, `.menu`. A container with a `<select>` and the icon `chevron` in muted over its end: our own arrow in place of the one of the browser. A long choice ends with "…". The states are those of a field.

**Mark**, `.mark`. The state of a recipe next to its name: "Brouillon" or "Publiée". It is a text, not a control. Muted, with round ends. On a public page, `<Mark />` (`src/components/Mark.astro`) writes its CSS inline: render it one time, outside the list, and only when the page has a mark.

**Drag handle**, `.handle`. A button with the icon of a grip, 44 px wide, at the end or at the start of a row. A drag starts only there. It has an accessible name, and the keyboard moves the row. The row that you drag has `--shadow-drag`. The other rows make place in 150 ms, as `--duration`: dnd-kit writes that time inline, and `global.css` stops it with `prefers-reduced-motion: reduce`.

**Add to list**, `.action`, in `src/styles/add-to-list.css`. An icon button at the end of an ingredient. It has no text to the eye: its accessible name says the state and what a tap does. Four states:

| State | Icon | Colour | A tap |
| --- | --- | --- | --- |
| `absent` | `plus` | Pen | Adds the product |
| `listed` | `checkCircle` | Pen | Adds this recipe to the entry |
| `added` | `check` | Muted | No button: a check mark, with its text for a screen reader |
| `cart` | `basket` | Pen | Puts it back on the list |

The page has one `<symbol>` for each state, and each control points to it with `<use>`: a long recipe stays small. The page writes this file inline, only when it has controls. A message about a failure sticks to the bottom of the window, or in two columns to the top of the ingredients. The read mode shows none of this.

### The recipe editor (`src/styles/editeur.css`)

For a PC with a mouse and a keyboard, in a window from 1000 px. Below 50rem, the page scrolls sideways and the fields keep their width. One card, 68rem wide at most, and a bar at the bottom.

**Field of a row**, each field in a row of the ingredients and the steps. Its name is hidden: the titles of the columns or the number say what it is.

| State | Look |
| --- | --- |
| Normal | Only a line at the bottom, in the muted colour |
| Hover | `--color-hover` as the background |
| Focus | A full border in the pen colour, and the focus ring |
| Error | A full border in the danger colour, and the message under the row |
| Disabled | The line has `--color-line` |

The other borders are always there, but transparent: the row does not move when they show.

**Ingredient row**, `.ingredient`. The drag handle, the fields, and an icon button with `cross` that removes the row. Under the ingredient is a place for small things (`.below`). It is always there, so that no row moves:

- "Sans produit" (`.no-product`) and "Affiché : …" (`.shown`), small and muted. They always show.
- "Nouvelle variante…" and "Retirer le lien" (`.quiet.on-demand`): quiet buttons, small and underlined. With a mouse, they show only in the row that has the mouse or the focus. In the other rows they are transparent, and Tab still goes to them. On a device with no mouse they always show.
- The field of a new variant, with "Créer" and "Annuler". When it is open, it always shows, with its error.

These buttons are 32 px high, because the page is for a mouse.

**Step row**, `.step`. The drag handle, the number as in a recipe, the field, and the icon button that removes it. The column of the number has place for three digits. The field grows with its text.

**Results**, `.choices`. A list over the rows, below or above the field, never under a bar. A product is bold and fills a line. Its variants follow as chips. The selected one has the pen colour as its background.

"Ajouter un ingrédient" and "Ajouter une étape" are secondary buttons with the icon `plus`.

**Bar with the actions**, `.actions`. It is always at the bottom of the window, also when the recipe is short, and as wide as the window, with the red line at its top. Its content is in line with the content of the card. "Enregistrer" is the primary button. "Supprimer" is a danger button with a border, at the right end. The others are secondary buttons, and the state of the save follows them. A message or the question before a deletion is above the buttons: the bar then grows. It takes the safe area at the bottom.

### Page top (`src/components/PageTop.astro`)

The top of a page, before `<main>`. It takes the safe area at the top, and has no other height when it shows no control. Its props:

- `current` and `exact`: the place that the page belongs to, and if the page is the place itself.
- `signedIn`: only then it has the navigation. For the public, it writes no trace of it.
- `back`: the address and the text of a way back.
- `top`: the navigation is at the top at each width. For the editor, whose actions have the bottom of the window.
- The slot: the actions of the page, at the right end. They are buttons.

`/` for a visitor and `/connexion` have no page top: `main` then takes the safe area at the top.

**Way back**, `.back`, in `global.css`. A link with an icon and the name of the place, with the card colour and `--shadow-card`, because it is on the tablecloth. For the owner, the one of a page top does not show from 700 px: the navigation has the same link. A product has its way back in `<main>` at each width, because only this link keeps the search.

**Navigation**, `src/styles/navigation.css`. The three places "Recettes", "Liste" and "Inventaire", always in this order, in `<nav aria-label="Navigation">`.

- Below 700 px: a bar at the bottom of the window, with an icon and a text for each place. It sets `--edge-bottom`, and `main` has that much space more at its end.
- From 700 px, and at each width with `top`: the page top is a bar with the card colour that sticks to the top of the window. The navigation is at its left, and the actions of the page are at its right. It sets `--edge-top`.
- The current place is bold, in the pen colour, and has a line. It has `aria-current="page"` on the place itself, and `aria-current="true"` on a page that belongs to it. The other places are muted.
- The focus ring is inside the link, or the edge of the window cuts it.
- It does not show in the read mode. It does not print, and neither does the line of its bar.

Each side of the safe areas has one element that takes it:

| Side (the read mode has its own) | With a page top | Without it |
| --- | --- | --- |
| Top | `.page-top` | `main` |
| Left and right | `.page-top`, `main`, and `nav` when it is at the bottom, each for its own content | `main` |
| Bottom | `nav` when it is at the bottom, else `main`. In the editor, the bar with the actions | `main` |

### Icons

`<Icon shape={plus} />` with an export of `src/lib/icons.ts`. The two components write the same SVG element: a `viewBox` of 24, the colour of the text, one line weight, `aria-hidden="true"`. Import only the icons that the page uses. No icon font, no emoji, no package.

| Name | Meaning |
| --- | --- |
| `book`, `list`, `box` | Recettes and the read mode, Liste, Inventaire |
| `plus`, `check`, `cross`, `bin` | Add, done, close or clear or remove, delete |
| `checkCircle`, `basket` | On the list from elsewhere, in the cart |
| `search`, `grip` | Search, drag handle |
| `back`, `up`, `down`, `chevron` | Way back, move up, move down, open and close |

## The owner's CSS on public pages

`/` and `/recettes/<slug>` are public. Their HTML, style sheets and scripts have no trace of what only the owner sees: no class name, no comment, no address.

- `global.css` and `tokens.css` are on these pages, so they name nothing of the owner.
- Astro puts the CSS of an imported component or style sheet in the public page, also when the component is not rendered. So a public page never imports `owner.css`, `icon-button.css` or `mark.css` directly.
- What the owner sees there gets its CSS inline: `import css from "./x.css?inline"`, then `<style is:inline set:html={css}>`, rendered only when the reader is signed in.

## Traps

- The Content-Security-Policy refuses each `data:` address in CSS and in `<img>`. Use no image and no icon in CSS. Icons are SVG elements in the page. A font file is larger than 4 KB, so the build writes it as a file in `/_astro/`.
- The kitchen iPad has Safari 15. Do not use `:has()`, `dvh`, container queries, nesting, `color-mix()`, `size-adjust`, `@layer`, `inert`, `overflow: clip` or `accent-color`. No script finds them. `:where()`, `:is()`, `inset`, `gap` and `env()` are good.
- iPadOS before 15.4 does not know `:focus-visible`. Never write `outline: none`, or the ring of the browser goes away there.
- `:where()` has no weight: one class wins over the base of a link, a field or a button. A class that sets a background also takes the background of the states away, so it must set them again.
- A long card must not turn with `rotate()`: its end goes out of the window at the side.
