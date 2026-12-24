import { expect, test, type Locator, type Page } from "@playwright/test";
import { collectErrors } from "./errors";
import { signIn } from "./session";

// The read mode of a recipe (spec/SPEC-fiche-redesign.md, "Read mode"), on the
// kitchen iPad in landscape and on the phone: this file runs in both projects.
// The recipes come from tests/support/recipes.sql and prepare-db.mjs, and these
// tests only read them.

const MARMITE = "/recettes/marmite-fictive";
const NAME = "Marmite fictive du dimanche";
/** 30 ingredients and 20 steps: higher than each window. */
const LONG = "/recettes/recette-de-budget";
/** Two ingredients with no quantity, and no steps. */
const NO_QUANTITY = "/recettes/trempette-fictive";
const DRAFT = "/recettes/assiette-fictive";

const INK = "rgb(28, 37, 64)";
const MUTED = "rgb(87, 96, 122)";

let errors: string[] = [];

test.beforeEach(({ page }) => {
  errors = collectErrors(page);
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

function opener(page: Page) {
  return page.getByRole("button", { name: "Mode lecture" });
}

function quit(page: Page) {
  return page.getByRole("button", { name: "Quitter" });
}

/** The one that shows: the normal view and the bar each have one. */
function double(page: Page) {
  return page.getByRole("button", { name: "×2" });
}

function ingredients(page: Page) {
  return page.getByRole("region", { name: /^Ingrédients/ });
}

function steps(page: Page) {
  return page.getByRole("region", { name: "Préparation" });
}

/** An ingredient, which is a button only in the read mode. */
function ingredient(page: Page, name: string) {
  return ingredients(page).getByRole("button", { name });
}

/** A step, from 1. */
function step(page: Page, number: number) {
  return steps(page)
    .getByRole("listitem")
    .nth(number - 1)
    .getByRole("button");
}

async function open(page: Page, path: string) {
  // WebKit takes the address that it is on as a reload, which keeps the visit.
  if (page.url().endsWith(path)) await page.goto("about:blank");
  await page.goto(path);
  await opener(page).tap();
  await expectReading(page);
}

async function expectReading(page: Page) {
  await expect(quit(page)).toBeVisible();
  await expect(opener(page)).toBeHidden();
}

/** The normal view, with nothing crossed out and nothing highlighted. */
async function expectNormal(page: Page) {
  await expect(opener(page)).toBeVisible();
  await expect(opener(page)).toBeEnabled();
  await expect(quit(page)).toBeHidden();
  await expect(page.locator("main li [aria-pressed]")).toHaveCount(0);
  for (const text of await page.locator("main li .line, main li .step").all()) {
    await expect(text).toHaveCSS("text-decoration-line", "none");
    await expect(text).toHaveCSS("color", INK);
  }
}

async function expectUsed(line: Locator, used: boolean) {
  await expect(line).toHaveAttribute("aria-pressed", String(used));
  await expect(line).toHaveCSS(
    "text-decoration-line",
    used ? "line-through" : "none",
  );
  await expect(line).toHaveCSS("color", used ? MUTED : INK);
}

/** One step is highlighted, and the others are muted. Or none is. */
async function expectHighlighted(page: Page, number: number | null) {
  const all = await steps(page).getByRole("listitem").getByRole("button").all();
  expect(all.length).toBeGreaterThan(1);
  for (const [index, one] of all.entries()) {
    const on = index + 1 === number;
    await expect(one).toHaveAttribute("aria-pressed", String(on));
    await expect(one).toHaveCSS("color", number === null || on ? INK : MUTED);
  }
}

function place(page: Page) {
  return page.evaluate(() => scrollY);
}

/** Two frames: the scroll event came, and the page kept its place. */
async function scrollPage(page: Page, y: number) {
  await page.evaluate(
    (top) =>
      new Promise((resolve) => {
        scrollTo(0, top);
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
    y,
  );
  expect(await place(page)).toBe(y);
}

async function box(locator: Locator) {
  return (await locator.boundingBox())!;
}

/** The height that shows: a screen reader finds a title that has almost none. */
function shownHeight(element: Locator): Promise<number> {
  return element.evaluate((one) => {
    let height = one.getBoundingClientRect().height;
    for (let at: Element | null = one; at; at = at.parentElement) {
      if (getComputedStyle(at).clipPath !== "none") {
        height = Math.min(height, at.getBoundingClientRect().height);
      }
    }
    return height;
  });
}

/** Presses Tab until the control has the focus, as a person does. */
/** Whether the page shows the tablecloth. */
const hasCloth = (page: Page) =>
  page.evaluate(() => {
    const { display, backgroundImage } = getComputedStyle(
      document.documentElement,
      "::before",
    );
    return display !== "none" && backgroundImage !== "none";
  });

async function tabTo(page: Page, control: Locator) {
  for (let presses = 0; presses < 60; presses++) {
    if (await control.evaluate((one) => one === document.activeElement)) return;
    // Safari's Tab goes to the buttons too with Alt.
    await page.keyboard.press("Alt+Tab");
  }
  await expect(control).toBeFocused();
}

test.describe("ouvrir le mode lecture", () => {
  for (const signedIn of [false, true]) {
    test(`shows only the recipe, over the full window, signed ${signedIn ? "in" : "out"}`, async ({
      page,
      context,
      baseURL,
    }) => {
      if (signedIn) await signIn(context, baseURL!);
      // The owner has a draft: its mark goes away too.
      const path = signedIn ? DRAFT : MARMITE;
      const name = signedIn ? "Assiette fictive" : NAME;
      await page.goto(path);
      await expectNormal(page);
      expect(await hasCloth(page)).toBe(true);
      if (signedIn) {
        await expect(
          page.getByText("Brouillon", { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: /^(Ajouter|✓|Dans le)/ }),
        ).toHaveCount(1);
      }

      await opener(page).tap();

      await expectReading(page);
      await expect(page).toHaveURL(path);
      const title = page.getByRole("heading", { level: 1 });
      await expect(title).toHaveCount(1);
      await expect(title).toHaveText(name);
      await expect(double(page)).toHaveCount(1);
      // No tablecloth, and nothing of the page around the recipe.
      expect(await hasCloth(page)).toBe(false);
      await expect(page.getByRole("navigation")).toHaveCount(0);
      await expect(page.getByRole("link")).toHaveCount(0);
      await expect(page.getByText("Brouillon", { exact: true })).toBeHidden();
      await expect(
        page.getByRole("button", { name: /à la liste|Sur la liste|panier/ }),
      ).toHaveCount(0);
      const main = await box(page.getByRole("main"));
      expect(main.x).toBe(0);
      expect(main.width).toBe(page.viewportSize()!.width);
    });
  }

  test("starts at the top of the recipe, with the bar always in view", async ({
    page,
  }) => {
    await page.goto(LONG);
    await scrollPage(page, 200);
    // By script: Playwright scrolls to a button before it taps it.
    await opener(page).evaluate((button: HTMLElement) => button.click());

    await expectReading(page);
    expect(await place(page)).toBe(0);
    await expect(page.getByText("Ingrédient de budget 01")).toBeInViewport();

    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await expect(step(page, 20)).toBeInViewport({ ratio: 1 });
    for (const one of [
      page.getByRole("heading", { level: 1 }),
      double(page),
      quit(page),
    ]) {
      await expect(one).toBeInViewport({ ratio: 1 });
    }
  });

  test("keeps a long name on one line, and all of it for a screen reader", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await open(page, MARMITE);

    const title = page.getByRole("heading", { level: 1, name: NAME });
    await expect(title).toHaveCSS("text-overflow", "ellipsis");
    const { cut, lines } = await title.evaluate((element) => ({
      cut: element.scrollWidth > element.clientWidth,
      lines:
        element.clientHeight / parseFloat(getComputedStyle(element).lineHeight),
    }));
    expect(cut).toBe(true);
    expect(lines).toBeLessThan(1.5);
    await expect(double(page)).toBeInViewport({ ratio: 1 });
    await expect(quit(page)).toBeInViewport({ ratio: 1 });
  });

  test("a recipe with no quantity has no ×2, and a recipe with nothing has no read mode", async ({
    page,
  }) => {
    await open(page, NO_QUANTITY);
    await expect(double(page)).toHaveCount(0);
    await expect(steps(page)).toHaveCount(0);
    // Only one part: its title is there for a screen reader, and takes no room.
    const heading = page.getByRole("heading", { name: "Ingrédients" });
    await expect(heading).toHaveCount(1);
    expect(await shownHeight(heading)).toBeLessThanOrEqual(1);
    const line = ingredient(page, "Yogourt nature");
    await line.tap();
    await expectUsed(line, true);
    await expectUsed(ingredient(page, "Ciboulette, hachée"), false);

    for (const path of ["/recettes/recette-de-budget-002", MARMITE + "-non"]) {
      const response = await page.request.get(path);
      expect(await response.text(), path).not.toMatch(/Mode lecture|Quitter/);
    }
  });
});

test.describe("la mise en page du mode lecture", () => {
  test("at 1000 px and more, the ingredients stay on the left while the large steps scroll", async ({
    page,
  }) => {
    for (const width of [1000, 1024]) {
      await page.setViewportSize({ width, height: 768 });
      await open(page, LONG);
      const left = await box(ingredients(page));
      const right = await box(steps(page));
      expect(left.x + left.width).toBeLessThanOrEqual(right.x);
      await expect(step(page, 1)).toHaveCSS("font-size", "26px");
      await expect(ingredient(page, "Ingrédient de budget 01")).toHaveCSS(
        "font-size",
        "20px",
      );
      // The titles are only for a screen reader.
      for (const name of ["Ingrédients", "Préparation"]) {
        const heading = page.getByRole("heading", { name });
        await expect(heading).toHaveCount(1);
        expect(await shownHeight(heading)).toBeLessThanOrEqual(1);
      }

      await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
      await expect(step(page, 20)).toBeInViewport();
      const column = await box(ingredients(page));
      const bar = await box(page.locator(".reading-bar"));
      expect(column.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
      expect(column.y + column.height).toBeLessThanOrEqual(769);
      // Higher than the window: it scrolls by itself.
      const before = await place(page);
      await ingredients(page).evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await expect(ingredient(page, "Ingrédient de budget 30")).toBeInViewport({
        ratio: 1,
      });
      expect(await place(page)).toBe(before);
    }
  });

  test("below 1000 px, the ingredients come first, and each part shows its title", async ({
    page,
  }) => {
    for (const [width, size] of [
      [999, "26px"],
      [768, "26px"],
      [699, "20px"],
      [390, "20px"],
    ] as const) {
      await page.setViewportSize({ width, height: 844 });
      await open(page, MARMITE);
      const above = await box(ingredients(page));
      const below = await box(steps(page));
      expect(above.y + above.height).toBeLessThanOrEqual(below.y);
      await expect(step(page, 1)).toHaveCSS("font-size", size);
      for (const name of ["Ingrédients", "Préparation"]) {
        const heading = page.getByRole("heading", { name });
        expect(await shownHeight(heading)).toBeGreaterThan(20);
      }
    }
  });

  test("each target is large, and nothing scrolls sideways", async ({
    page,
  }) => {
    for (const width of [320, 390, 768, 1024, 1280]) {
      await page.setViewportSize({ width, height: 768 });
      await open(page, LONG);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        `${width} px`,
      ).toBeLessThanOrEqual(width);
      for (const target of [
        double(page),
        quit(page),
        ingredient(page, "Ingrédient de budget 01"),
        step(page, 1),
      ]) {
        const { width: wide, height } = await box(target);
        expect(wide).toBeGreaterThanOrEqual(44);
        expect(height).toBeGreaterThanOrEqual(44);
      }
    }
  });
});

test.describe("les gestes du mode lecture", () => {
  test("a tap crosses an ingredient out, a second tap brings it back, and nothing is sent", async ({
    page,
    context,
    baseURL,
  }) => {
    // The owner: a tap must not change the shopping list.
    await signIn(context, baseURL!);
    await open(page, MARMITE);
    const sent: string[] = [];
    page.on("request", (request) => sent.push(request.url()));
    const farine = ingredient(page, "Farine fictive");
    const sel = ingredient(page, "Sel fictif");
    await expectUsed(farine, false);

    await farine.tap();
    await sel.tap();
    await expectUsed(farine, true);
    await expectUsed(sel, true);
    await expectUsed(ingredient(page, "Courge fictive"), false);

    await farine.tap();
    await expectUsed(farine, false);
    await expectUsed(sel, true);
    expect(sent).toEqual([]);
  });

  test("a tap highlights one step at a time, and a second tap removes the highlight", async ({
    page,
  }) => {
    await open(page, MARMITE);
    await expectHighlighted(page, null);

    await step(page, 2).tap();
    await expectHighlighted(page, 2);
    await step(page, 5).tap();
    await expectHighlighted(page, 5);
    await step(page, 5).tap();
    await expectHighlighted(page, null);
  });

  test("×2 is one state for the two views", async ({ page }) => {
    await page.goto(MARMITE);
    await double(page).tap();
    await opener(page).tap();
    await expect(double(page)).toHaveAttribute("aria-pressed", "true");
    await expect(ingredient(page, "Farine fictive")).toContainText("3000 g");

    await double(page).tap();
    await expect(double(page)).toHaveAttribute("aria-pressed", "false");
    await expect(ingredient(page, "Farine fictive")).toContainText("1500 g");
    await double(page).tap();
    await quit(page).tap();

    await expectNormal(page);
    await expect(double(page)).toHaveAttribute("aria-pressed", "true");
    await expect(ingredients(page)).toContainText("3000 g · Farine fictive");
  });
});

test.describe("quitter le mode lecture", () => {
  const WAYS: [string, (page: Page) => Promise<unknown>][] = [
    ["Quitter", (page) => quit(page).tap()],
    ["Escape", (page) => page.keyboard.press("Escape")],
    ["the Back button", (page) => page.goBack()],
  ];

  for (const [name, leave] of WAYS) {
    test(`${name} goes back to the place on the page, and the next Back leaves the recipe`, async ({
      page,
    }) => {
      await page.goto("/");
      await page
        .getByRole("link", { name: "Recette de budget", exact: true })
        .tap();
      await expect(opener(page)).toBeEnabled();
      // The browser can bring the page back to its place by itself. An old
      // Safari may not, so the page must do it alone.
      await page.evaluate(() => (history.scrollRestoration = "manual"));
      await scrollPage(page, 200);
      await opener(page).evaluate((button: HTMLElement) => button.click());
      await expectReading(page);
      expect(await place(page)).toBe(0);
      await page.evaluate(() => scrollTo(0, 90));

      await leave(page);

      await expect(opener(page)).toBeEnabled();
      await expect(quit(page)).toBeHidden();
      await expect(page).toHaveURL(LONG);
      await expect.poll(() => place(page)).toBe(200);
      await expect(opener(page)).toBeFocused();
      await page.goBack();
      await expect(page).toHaveURL("/");
    });
  }

  test("Quitter two times at once does not leave the recipe", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("link", { name: NAME }).tap();
    await opener(page).tap();

    // The others come before the browser went back. WebKit makes one step of
    // several history.back(), but other browsers leave the recipe, so this
    // counts them too.
    const steps = await quit(page).evaluate(async (button: HTMLElement) => {
      let steps = 0;
      const back = history.back.bind(history);
      history.back = () => {
        steps++;
        back();
      };
      button.click();
      button.click();
      dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      return steps;
    });

    expect(steps).toBe(1);
    await expect(page).toHaveURL(MARMITE);
    await expectNormal(page);
  });

  test("after Quitter, a scroll and Forward, the way back is the newest place", async ({
    page,
  }) => {
    await page.goto(LONG);
    await page.evaluate(() => (history.scrollRestoration = "manual"));
    await scrollPage(page, 100);
    await opener(page).evaluate((button: HTMLElement) => button.click());
    await page.evaluate(() => (history.scrollRestoration = "manual"));
    await quit(page).tap();
    await expect.poll(() => place(page)).toBe(100);

    await scrollPage(page, 250);
    await page.goForward();
    await expectReading(page);
    await expect.poll(() => place(page)).toBe(0);
    // Also through a reload in the read mode.
    await page.reload();
    await expectReading(page);
    await quit(page).tap();

    await expect(opener(page)).toBeVisible();
    await expect.poll(() => place(page)).toBe(250);
  });
});

test.describe("ce que le mode lecture retient", () => {
  /** Two ingredients, the third step and ×2. */
  async function tapAll(page: Page) {
    await ingredient(page, "Farine fictive").tap();
    await ingredient(page, "Sel fictif").tap();
    await step(page, 3).tap();
    await double(page).tap();
    await expectAll(page);
  }

  async function expectAll(page: Page) {
    await expectUsed(ingredient(page, "Farine fictive"), true);
    await expectUsed(ingredient(page, "Sel fictif"), true);
    await expectUsed(ingredient(page, "Courge fictive"), false);
    await expectHighlighted(page, 3);
    await expect(double(page)).toHaveAttribute("aria-pressed", "true");
    await expect(ingredient(page, "Farine fictive")).toContainText("3000 g");
  }

  test("all of it stays after a reload, and is off when the recipe is opened again", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("link", { name: NAME }).tap();
    await opener(page).tap();
    await tapAll(page);

    await page.reload();
    await expectReading(page);
    await expectAll(page);
    await page.reload();
    await expectReading(page);
    await expectAll(page);
    expect(
      await page.evaluate(() => localStorage.length + sessionStorage.length),
    ).toBe(0);

    // The same address, from a link: a new visit.
    await page.goto("/");
    await page.getByRole("link", { name: NAME }).tap();
    await expectNormal(page);
    await expect(double(page)).toHaveAttribute("aria-pressed", "false");
    await opener(page).tap();
    await expectUsed(ingredient(page, "Farine fictive"), false);
    await expectHighlighted(page, null);
    await expect(ingredient(page, "Farine fictive")).toContainText("1500 g");
  });

  test("Quitter, then a reload: the normal view has the newest ×2, and the read mode the newest taps", async ({
    page,
  }) => {
    await open(page, MARMITE);
    // Older taps, which a reload must not bring back.
    await ingredient(page, "Riz fictif").tap();
    await step(page, 1).tap();
    await quit(page).tap();
    await opener(page).tap();
    await ingredient(page, "Riz fictif").tap();
    await tapAll(page);
    await quit(page).tap();
    await expectNormal(page);

    await page.reload();

    await expectNormal(page);
    await expect(double(page)).toHaveAttribute("aria-pressed", "true");
    await expect(ingredients(page)).toContainText("3000 g · Farine fictive");
    await opener(page).tap();
    await expectAll(page);
    await expectUsed(ingredient(page, "Riz fictif"), false);
  });

  test("Forward has the newest ×2, changed in the normal view", async ({
    page,
  }) => {
    await open(page, MARMITE);
    await quit(page).tap();
    await expectNormal(page);
    await double(page).tap();

    await page.goForward();

    await expectReading(page);
    await expect(double(page)).toHaveAttribute("aria-pressed", "true");
    await expect(ingredient(page, "Farine fictive")).toContainText("3000 g");
  });

  test("if the recipe lost an ingredient meanwhile, a reload drops the taps and keeps the rest", async ({
    page,
  }) => {
    await open(page, MARMITE);
    await tapAll(page);
    await page.route(`**${MARMITE}`, async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      // Without the first ingredient, the flour.
      const body = html.replace(/<li class="row">[\s\S]*?<\/li>/, "");
      expect(body.length).toBeLessThan(html.length);
      await route.fulfill({ response, body });
    });

    await page.reload();

    await expectReading(page);
    await expect(ingredient(page, "Farine fictive")).toHaveCount(0);
    await expectUsed(ingredient(page, "Courge fictive"), false);
    await expectUsed(ingredient(page, "Sel fictif"), false);
    await expectHighlighted(page, null);
    await expect(double(page)).toHaveAttribute("aria-pressed", "true");
    await expect(ingredient(page, "Courge fictive")).toContainText("3 kg");
  });
});

test.describe("l'accès au mode lecture", () => {
  test("works with the keyboard only, and the focus follows", async ({
    page,
  }) => {
    await page.goto(MARMITE);
    await tabTo(page, opener(page));
    await page.keyboard.press("Enter");
    await expectReading(page);
    // In the bar: the name says what opened.
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

    await tabTo(page, double(page));
    await page.keyboard.press("Enter");
    await expect(double(page)).toHaveAttribute("aria-pressed", "true");
    const farine = ingredient(page, "Farine fictive");
    await tabTo(page, farine);
    await expect(farine).not.toHaveCSS("outline-style", "none");
    const before = await place(page);
    await page.keyboard.press("Space");
    await expectUsed(farine, true);
    // Space does not scroll the page.
    expect(await place(page)).toBe(before);
    await page.keyboard.press("Enter");
    await expectUsed(farine, false);
    await tabTo(page, step(page, 2));
    await page.keyboard.press("Enter");
    await expectHighlighted(page, 2);

    await page.keyboard.press("Escape");
    await expectNormal(page);
    await expect(opener(page)).toBeFocused();
  });

  test("with the keyboard, what has the focus is never behind the bar", async ({
    page,
  }) => {
    await open(page, LONG);
    const bar = await box(page.locator(".reading-bar"));
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await step(page, 20).focus();
    // Backwards, so that each step comes from above.
    for (let stops = 0; stops < 12; stops++) {
      await page.keyboard.press("Alt+Shift+Tab");
      const focused = page.locator(":focus");
      await expect(focused).toHaveClass("step");
      await expect
        .poll(async () => (await box(focused)).y)
        .toBeGreaterThanOrEqual(bar.y + bar.height - 1);
    }
  });

  test("without JavaScript, the page is the normal view, and shows nothing that is false", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(baseURL + MARMITE);

    await expect(opener(page)).toBeVisible();
    await expect(opener(page)).toBeDisabled();
    await expect(double(page)).toHaveCount(1);
    await expect(double(page)).toBeDisabled();
    await expect(quit(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.locator("main li [aria-pressed]")).toHaveCount(0);
    await expect(ingredients(page).getByRole("listitem")).toHaveCount(20);
    await context.close();
  });
});
