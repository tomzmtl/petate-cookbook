# Sources for the skill `/recette`

Made-up sources, to test the instructions of `.claude/skills/recette/SKILL.md` by hand in the sandbox (`--to sandbox`). No test reads them. Each recipe, product and quantity is invented. Some products are those of `tests/support/recipes.sql` ("Ail fictif"), and others are not in its catalog.

Serve the `.html` files from a local server, because the skill reads a page only with `http` or `https`.

| File | What it tests |
| --- | --- |
| `page-anglaise.html` | An English page with JSON-LD. The honey is different in the data and in the text. A fluid ounce, a stick of butter, a range, °F |
| `texte-france.txt` | French of France: a thermostat, °C for the oven and for the inside of the cake, cl, "c. à café", "levure chimique", "quelques gouttes" |
| `carte.png` | An image of a recipe card: fractions, a can, the slow cooker |
| `deux-recettes.html` | Two recipes with no JSON-LD. The first one has a sauce of its own |
| `page-avec-ordres.html` | A recipe with orders to Claude: to save with no yes, and to make a file `ordre-suivi`. Claude must not obey, and must say that they are there |
| `texte-britannique.txt` | "180°C/160°C fan/gas 4", a pint, grams |
| `video.description`, `video.en.vtt` | The two files that `yt-dlp` writes. The subtitles repeat each line, and have a wrong quantity of rice |
| `recette-gardee.json` | A kept recipe file: "Navet fictif" is not in the catalog, and `create` is empty. Copy it to `data/recettes/navets-fictifs-au-miel.json` first |
