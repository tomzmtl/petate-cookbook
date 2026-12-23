import { devices, expect, test, type Page } from "@playwright/test";
import { collectErrors } from "./errors";
import { signIn } from "./session";

// The navigation of the signed-in owner, what the public gets in its place, and
// the width of each page (spec/SPEC-fiche-redesign.md, "Navigation"). The data
// comes from tests/support/recipes.sql and prepare-db.mjs, and these tests only
// read it. The sizes of the phone are set here, so this runs on the iPad only.

const MARMITE = "/recettes/marmite-fictive";
const LONG = "/recettes/recette-de-budget";
const DRAFT = "/recettes/assiette-fictive";
const UNKNOWN = "/recettes/recette-inconnue";
const OLIVES = "/inventaire/f1c71f00-0000-4000-8000-000000000114";
const NO_PRODUCT = "/inventaire/f1c71f00-0000-4000-8000-0000000009ff";
const EDIT = "/editeur/f1c71f00-0000-4000-8000-000000000301";
const NO_RECIPE = "/editeur/f1c71f00-0000-4000-8000-0000000009ff";

const PHONE = { width: 390, height: 844 };
const IPAD = { width: 1024, height: 768 };

type Place = "Recettes" | "Liste" | "Inventaire";
const PLACES: [Place, string][] = [
  ["Recettes", "/"],
  ["Liste", "/liste"],
  ["Inventaire", "/inventaire"],
];

/** Each page of the owner, and the place that it belongs to. */
const PAGES: [path: string, place: Place, exact: boolean][] = [
  ["/", "Recettes", true],
  [LONG, "Recettes", false],
  [DRAFT, "Recettes", false],
  [UNKNOWN, "Recettes", false],
  ["/liste", "Liste", true],
  ["/inventaire", "Inventaire", true],
  [OLIVES, "Inventaire", false],
  [OLIVES + "?supprimer", "Inventaire", false],
  [NO_PRODUCT, "Inventaire", false],
  ["/editeur", "Recettes", false],
  [EDIT, "Recettes", false],
  [NO_RECIPE, "Recettes", false],
];

let errors: string[] = [];

test.beforeEach(({ page }) => {
  errors = collectErrors(page);
});

test.afterEach(() => {
  // Except the browser's own line about a 404.
  expect(errors.filter((text) => !/status of 404/.test(text))).toEqual([]);
});

function navigation(page: Page) {
  return page.getByRole("navigation", { name: "Navigation" });
}

test.describe("la navigation, connecté", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signIn(context, baseURL!);
  });

  for (const [path, place, exact] of PAGES) {
    test(`${path} has the three places, in view at each width`, async ({
      page,
    }) => {
      for (const size of [PHONE, IPAD]) {
        await page.setViewportSize(size);
        await page.goto(path);
        const links = navigation(page).getByRole("link");
        await expect(links).toHaveText(PLACES.map(([name]) => name));
        // At the bottom on the phone, but never in the editor.
        const atBottom = size === PHONE && !path.startsWith("/editeur");
        for (const [index, [name, href]] of PLACES.entries()) {
          const link = links.nth(index);
          await expect(link).toHaveAttribute("href", href);
          const current = name === place;
          expect(await link.getAttribute("aria-current"), name).toBe(
            current ? (exact ? "page" : "true") : null,
          );
          // Not only with a colour.
          await expect(link).toHaveCSS("font-weight", current ? "700" : "400");
          await expect(link.locator("svg")).toBeVisible({ visible: atBottom });
          const box = (await link.boundingBox())!;
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.height).toBeGreaterThanOrEqual(44);
        }

        // At the top of the page, and at its end.
        for (const y of [0, 100_000]) {
          await page.evaluate((top) => scrollTo(0, top), y);
          const bar = (await navigation(page).boundingBox())!;
          if (atBottom) {
            expect(Math.round(bar.y + bar.height)).toBe(size.height);
            expect(bar.width).toBe(size.width);
          } else {
            expect(bar.y).toBeGreaterThanOrEqual(0);
            expect(bar.y + bar.height).toBeLessThanOrEqual(64);
          }
          for (const link of await links.all()) {
            await expect(link).toBeInViewport({ ratio: 1 });
          }
        }
        // The bar does not cover the end of the page.
        if (atBottom) {
          const card = (await page.locator("main .card").boundingBox())!;
          const bar = (await navigation(page).boundingBox())!;
          expect(card.y + card.height).toBeLessThanOrEqual(bar.y);
        }
      }
    });
  }

  test("each place is one tap away", async ({ page }) => {
    for (const size of [PHONE, IPAD]) {
      await page.setViewportSize(size);
      await page.goto(LONG);
      for (const [name, href] of [...PLACES].reverse()) {
        await page.evaluate(() => scrollTo(0, 100_000));
        await navigation(page).getByRole("link", { name }).tap();
        await expect(page).toHaveURL(href);
      }
    }
  });

  test("/connexion has no navigation", async ({ page }) => {
    await page.goto("/connexion");
    await expect(page.getByLabel("Mot de passe")).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByRole("link")).toHaveCount(0);
  });

  test("Se déconnecter is at the end of the inventaire, and not on the list", async ({
    page,
  }) => {
    await page.goto("/liste");
    await expect(page.getByRole("main").getByRole("link")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Se déconnecter" }),
    ).toHaveCount(0);

    await page.goto("/inventaire");
    const signOut = page.getByRole("button", { name: "Se déconnecter" });
    await expect(signOut).toBeVisible();
    const last = page.getByRole("main").getByRole("listitem").last();
    expect((await signOut.boundingBox())!.y).toBeGreaterThan(
      (await last.boundingBox())!.y,
    );
  });

  test("a recipe has a way back on the phone, and a product at each width", async ({
    page,
  }) => {
    for (const size of [PHONE, IPAD]) {
      await page.setViewportSize(size);
      const back = (name: Place) =>
        page
          .getByRole("link", { name, exact: true })
          .and(page.locator("body *:not(nav) > a"));
      for (const path of [MARMITE, UNKNOWN]) {
        await page.goto(path);
        await expect(back("Recettes")).toHaveCount(size === PHONE ? 1 : 0);
      }
      await page.goto(OLIVES + "?q=oliv");
      await expect(back("Inventaire")).toBeVisible();
      await expect(back("Inventaire")).toHaveAttribute(
        "href",
        "/inventaire?q=oliv",
      );
    }
  });

  test("a link with the focus is never behind a bar", async ({ page }) => {
    for (const size of [PHONE, IPAD]) {
      await page.setViewportSize(size);
      await page.goto("/inventaire");
      await page.getByLabel("Rechercher ou ajouter").focus();
      const nav = (await navigation(page).boundingBox())!;
      const [top, bottom] =
        size === PHONE ? [0, nav.y] : [nav.y + nav.height, size.height];
      // Down past the end of the window, then up again past its top.
      for (const [key, presses] of [
        ["Alt+Tab", 25],
        ["Alt+Shift+Tab", 20],
      ] as const) {
        for (let count = 0; count < presses; count++) {
          await page.keyboard.press(key);
          const focused = page.locator("main :focus");
          await expect(async () => {
            const box = (await focused.boundingBox())!;
            expect(box.y).toBeGreaterThanOrEqual(top);
            expect(box.y + box.height).toBeLessThanOrEqual(bottom);
          }).toPass({ timeout: 2000 });
        }
        // It did scroll.
        if (key === "Alt+Tab") {
          expect(await page.evaluate(() => scrollY)).toBeGreaterThan(100);
        }
      }
    }
  });

  test("in two columns, the ingredients stay below the bar", async ({
    page,
  }) => {
    await page.goto(LONG);
    await page.evaluate(() => scrollTo(0, 100_000));
    const nav = (await navigation(page).boundingBox())!;
    const column = (await page
      .getByRole("region", { name: /^Ingrédients/ })
      .boundingBox())!;
    expect(column.y).toBeGreaterThanOrEqual(nav.y + nav.height);
    expect(column.y + column.height).toBeLessThanOrEqual(IPAD.height);
    await expect(
      page.getByRole("heading", { name: /^Ingrédients/ }),
    ).toBeInViewport({ ratio: 1 });
  });

  test("with a mouse, the actions are at the right end of the bar, and at the top on a narrow window", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      ...devices["Desktop Safari"],
      baseURL,
    });
    await signIn(context, baseURL!);
    const page = await context.newPage();
    const box = async (role: "link" | "button", name: string) =>
      (await page.getByRole(role, { name }).boundingBox())!;

    await page.goto("/");
    const create = await box("link", "Nouvelle recette");
    expect(create.y + create.height).toBeLessThanOrEqual(64);
    expect(create.x + create.width).toBeGreaterThan(1280 - 40);

    await page.goto(MARMITE);
    const modify = await box("link", "Modifier");
    const read = await box("button", "Mode lecture");
    expect(modify.x + modify.width).toBeLessThanOrEqual(read.x);
    expect(read.x + read.width).toBeGreaterThan(1280 - 40);
    expect(read.y + read.height).toBeLessThanOrEqual(64);

    await page.setViewportSize(PHONE);
    for (const [path, name] of [
      ["/", "Nouvelle recette"],
      [MARMITE, "Modifier"],
    ]) {
      await page.goto(path);
      const action = await box("link", name);
      const title = (await page
        .getByRole("heading", { level: 1 })
        .boundingBox())!;
      expect(action.y + action.height).toBeLessThanOrEqual(title.y);
    }
    await context.close();
  });
});

test.describe("la navigation, vue du public", () => {
  test("a visitor has the way back and Connexion, and no navigation", async ({
    page,
  }) => {
    for (const size of [PHONE, IPAD]) {
      await page.setViewportSize(size);
      for (const path of [MARMITE, UNKNOWN, DRAFT]) {
        await page.goto(path);
        await expect(page.getByRole("navigation")).toHaveCount(0);
        await expect(page.getByRole("link")).toHaveText(["Recettes"]);
        await expect(page.getByRole("link")).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole("link")).toHaveAttribute("href", "/");
      }
      await page.goto("/");
      await expect(page.getByRole("navigation")).toHaveCount(0);
      await expect(page.getByRole("link").last()).toHaveText("Connexion");
    }
  });

  test("the public pages have no trace of what only the owner sees, in their HTML, styles and scripts", async ({
    page,
    request,
    context,
    baseURL,
  }) => {
    // The addresses, the texts, and the class names of the owner's styles.
    const TRACES = [
      /\/liste|\/inventaire|\/deconnexion|\/api\//i,
      /liste\b|inventaire|panier|brouillon|déconnecter|\bdraft/i,
      /<nav\b|["'}, ]nav\b|navigation|aria-current|--bar-top/i,
      /\.mark\b|class="[^"]*\bmark\b/,
      /\.action\b|class="[^"]*\baction\b|add-(absent|listed|added|cart)/,
      /\.(danger|quiet|chip|handle|check|search-field|icon-button|mouse-only)\b/,
    ];
    /** All that the browser gets for this page, by address. */
    const receive = async (path: string) => {
      const files = new Set<string>();
      const add = (one: { url(): string; resourceType(): string }) => {
        if (/^(script|stylesheet)$/.test(one.resourceType())) {
          files.add(one.url());
        }
      };
      page.on("request", add);
      const response = await page.goto(path, { waitUntil: "load" });
      page.off("request", add);
      const texts = [[path, await response!.text()]];
      for (const file of files) {
        texts.push([file, await (await request.get(file)).text()]);
      }
      return texts;
    };

    for (const path of ["/", MARMITE, LONG, DRAFT, UNKNOWN, "/connexion"]) {
      const texts = await receive(path);
      expect(
        texts.some(([file]) => file.endsWith(".css")),
        path,
      ).toBe(true);
      for (const [file, text] of texts) {
        for (const trace of TRACES) {
          expect(text.match(trace)?.[0], `${path}: ${file}`).toBeUndefined();
        }
      }
    }

    // The same search finds each of them in what the owner gets.
    await signIn(context, baseURL!);
    const owner = [...(await receive("/")), ...(await receive(DRAFT))]
      .map(([, text]) => text)
      .join("\n");
    for (const trace of TRACES) expect(owner).toMatch(trace);
  });
});

test.describe("la largeur des pages", () => {
  /** The page is not wider than the window. */
  async function expectFits(page: Page, what: string) {
    const { scrollWidth, innerWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    const { width } = page.viewportSize()!;
    expect(innerWidth, what).toBe(width);
    expect(scrollWidth, what).toBeLessThanOrEqual(width);
  }

  for (const width of [320, 390, 768, 1024, 1280]) {
    test(`nothing scrolls sideways at ${width} px`, async ({
      page,
      context,
      baseURL,
    }) => {
      await page.setViewportSize({ width, height: 768 });
      const PUBLIC = [
        "/",
        MARMITE,
        LONG,
        "/recettes/trempette-fictive",
        UNKNOWN,
        "/connexion",
      ];
      for (const path of PUBLIC) {
        await page.goto(path);
        await expectFits(page, `${path}, public`);
      }

      await signIn(context, baseURL!);
      for (const path of [
        ...PUBLIC,
        DRAFT,
        "/liste",
        "/inventaire",
        "/inventaire?q=un+nom+bien+trop+long+pour+un+seul+bouton+de+la+page",
        OLIVES,
        OLIVES + "?supprimer",
        NO_PRODUCT,
      ]) {
        await page.goto(path);
        await expectFits(page, `${path}, signed in`);
      }

      // What a tap opens: a variant, and the results of a search.
      await page.goto(OLIVES);
      await page.getByText("kalamata", { exact: true }).tap();
      await expect(page.getByLabel("Variante kalamata")).toBeVisible();
      await expectFits(page, "a variant");
      await page.goto("/liste");
      await page.getByRole("searchbox").fill("fictif");
      await expect(page.getByText("Fromage fictif").first()).toBeVisible();
      await expectFits(page, "a search on the list");
    });
  }

  for (const width of [1000, 1280, 1440]) {
    test(`the editor does not scroll sideways at ${width} px`, async ({
      page,
      context,
      baseURL,
    }) => {
      await signIn(context, baseURL!);
      await page.setViewportSize({ width, height: 800 });
      for (const path of ["/editeur", EDIT, NO_RECIPE]) {
        await page.goto(path);
        await expectFits(page, path);
      }
    });
  }
});
