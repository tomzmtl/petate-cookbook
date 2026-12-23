-- Made-up products and recipes, for the sandbox (npm run db:seed:sandbox) and
-- the e2e tests (tests/e2e/prepare-db.mjs). Every id and time is fixed, and a
-- second load brings the rows back. It deletes nothing, and it leaves the
-- place of a product in the store order as it is. Nothing here is from a real
-- recipe: the repo is public.
--
-- The recipes:
--   /recettes/marmite-fictive    Published. Each way to show a line:
--     g, kg, ml, l               1500 g, 1,5 kg, 750 ml, 0,25 l
--     lb, oz, tsp, tbsp          2 ½ lb, 5,4 oz (no fraction matches), ⅛, ¾
--     cup                        1 ½ tasse, 2 tasses, ⅓ tasse, ½ tasse
--     a free word                3 gousses d’ail, 2 petites boîtes, ⅔ branche,
--                                1 pincée
--     no unit                    2 · Oignon fictif, en quartiers
--     an unknown code            1 ¼ pinch
--     no quantity                Sel fictif
--     no product                 Poivre du moulin, Épices mélangées
--     a product with a variant   Fromage fictif · râpé, and others
--     a product with a label     Tomates du jardin (Tomates fictives · en dés)
--     two lines with one pair    Olives fictives · kalamata, and the label
--                                Quelques olives
--     Step 4 has <b>texte</b>, which the page must show as it is.
--   /recettes/salade-fictive     Published. Uses two pairs of the first one:
--                                Olives fictives · kalamata, and Ail fictif.
--   /recettes/trempette-fictive  Published. No quantity, no product, no steps.
--   /recettes/assiette-fictive   A draft, with lines and steps. Its name comes
--                                first in the alphabet.
--
-- For the deletions in the catalog:
--   used by one recipe    Farine fictive, and the variant Fromage fictif · râpé
--   used by two recipes   Ail fictif (two published), Miel fictif (one is a
--                         draft)
--   used by no recipe     Thon fictif, with its variant en conserve, and the
--                         variant Olives fictives · vertes

INSERT INTO products
  (id, name, unique_key, name_key, position, created_at, updated_at)
VALUES
  ('f1c71f00-0000-4000-8000-000000000101', 'Ail fictif', 'ail fictif', 'ail fictif', 'b5Fr3c1', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000102', 'Bouillon fictif', 'bouillon fictif', 'bouillon fictif', 'b5Fr3c2', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000103', 'Céleri fictif', 'céleri fictif', 'celeri fictif', 'b5Fr3c3', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000104', 'Courge fictive', 'courge fictive', 'courge fictive', 'b5Fr3c4', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000105', 'Eau fictive', 'eau fictive', 'eau fictive', 'b5Fr3c5', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000106', 'Farine fictive', 'farine fictive', 'farine fictive', 'b5Fr3c6', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000107', 'Fromage fictif', 'fromage fictif', 'fromage fictif', 'b5Fr3c7', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000108', 'Haricots fictifs', 'haricots fictifs', 'haricots fictifs', 'b5Fr3c8', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000109', 'Huile fictive', 'huile fictive', 'huile fictive', 'b5Fr3c9', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000110', 'Lentilles fictives', 'lentilles fictives', 'lentilles fictives', 'b5Fr3cA', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000111', 'Miel fictif', 'miel fictif', 'miel fictif', 'b5Fr3cB', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000112', 'Muscade fictive', 'muscade fictive', 'muscade fictive', 'b5Fr3cC', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000113', 'Oignon fictif', 'oignon fictif', 'oignon fictif', 'b5Fr3cD', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000114', 'Olives fictives', 'olives fictives', 'olives fictives', 'b5Fr3cE', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000115', 'Riz fictif', 'riz fictif', 'riz fictif', 'b5Fr3cF', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000116', 'Sel fictif', 'sel fictif', 'sel fictif', 'b5Fr3cG', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000117', 'Thon fictif', 'thon fictif', 'thon fictif', 'b5Fr3cH', 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000118', 'Tomates fictives', 'tomates fictives', 'tomates fictives', 'b5Fr3cI', 1767225600000, 1767225600000)
ON CONFLICT (id) DO UPDATE SET
  name = excluded.name,
  unique_key = excluded.unique_key,
  name_key = excluded.name_key,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at;

INSERT INTO product_variants
  (id, product_id, name, unique_key, name_key, position, created_at, updated_at)
VALUES
  ('f1c71f00-0000-4000-8000-000000000201', 'f1c71f00-0000-4000-8000-000000000107', 'râpé', 'râpé', 'rape', 0, 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000202', 'f1c71f00-0000-4000-8000-000000000109', 'noisette', 'noisette', 'noisette', 0, 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000203', 'f1c71f00-0000-4000-8000-000000000114', 'vertes', 'vertes', 'vertes', 0, 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000204', 'f1c71f00-0000-4000-8000-000000000114', 'kalamata', 'kalamata', 'kalamata', 1, 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000205', 'f1c71f00-0000-4000-8000-000000000117', 'en conserve', 'en conserve', 'en conserve', 0, 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000206', 'f1c71f00-0000-4000-8000-000000000118', 'en dés', 'en dés', 'en des', 0, 1767225600000, 1767225600000)
ON CONFLICT (id) DO UPDATE SET
  product_id = excluded.product_id,
  name = excluded.name,
  unique_key = excluded.unique_key,
  name_key = excluded.name_key,
  position = excluded.position,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at;

INSERT INTO recipes
  (id, slug, name, name_key, draft, steps, created_at, updated_at)
VALUES
  ('f1c71f00-0000-4000-8000-000000000301', 'marmite-fictive', 'Marmite fictive du dimanche', 'marmite fictive du dimanche', 0, json_array(
    'Laver les légumes et les couper en morceaux.',
    'Mettre la farine dans un grand bol, puis ajouter l’eau en mélangeant.',
    'Faire chauffer l’huile à feu moyen. Ajouter l’ail et l’oignon, et remuer pendant 5 minutes.',
    'Cette étape contient <b>texte</b> : la page montre les signes, et rien n’est en gras.',
    'Ajouter la courge, les haricots et le bouillon. Couvrir et laisser mijoter 40 minutes.',
    'Ajouter le riz et les lentilles, puis poursuivre la cuisson 20 minutes.',
    'Couvrir de fromage, décorer avec les olives et servir.'
  ), 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000302', 'salade-fictive', 'Salade fictive', 'salade fictive', 0, json_array(
    'Couper les légumes.',
    'Mélanger le tout et servir.'
  ), 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000303', 'trempette-fictive', 'Trempette fictive', 'trempette fictive', 0, json_array(), 1767225600000, 1767225600000),
  ('f1c71f00-0000-4000-8000-000000000304', 'assiette-fictive', 'Assiette fictive', 'assiette fictive', 1, json_array(
    'Couper les fruits.',
    'Verser le miel et servir froid.'
  ), 1767225600000, 1767225600000)
ON CONFLICT (id) DO UPDATE SET
  slug = excluded.slug,
  name = excluded.name,
  name_key = excluded.name_key,
  draft = excluded.draft,
  steps = excluded.steps,
  created_at = excluded.created_at,
  updated_at = excluded.updated_at;

INSERT INTO recipe_ingredients
  (id, recipe_id, position, quantity, unit, unit_word, product_id, variant_id, label, note)
VALUES
  ('f1c71f00-0000-4000-8000-000000040101', 'f1c71f00-0000-4000-8000-000000000301', 0, 1500, 'g', NULL, 'f1c71f00-0000-4000-8000-000000000106', NULL, NULL, NULL),
  ('f1c71f00-0000-4000-8000-000000040102', 'f1c71f00-0000-4000-8000-000000000301', 1, 1.5, 'kg', NULL, 'f1c71f00-0000-4000-8000-000000000104', NULL, NULL, 'en cubes'),
  ('f1c71f00-0000-4000-8000-000000040103', 'f1c71f00-0000-4000-8000-000000000301', 2, 750, 'ml', NULL, 'f1c71f00-0000-4000-8000-000000000102', NULL, NULL, 'chaud'),
  ('f1c71f00-0000-4000-8000-000000040104', 'f1c71f00-0000-4000-8000-000000000301', 3, 0.25, 'l', NULL, 'f1c71f00-0000-4000-8000-000000000105', NULL, NULL, NULL),
  ('f1c71f00-0000-4000-8000-000000040105', 'f1c71f00-0000-4000-8000-000000000301', 4, 2.5, 'lb', NULL, 'f1c71f00-0000-4000-8000-000000000108', NULL, NULL, 'trempés la veille'),
  ('f1c71f00-0000-4000-8000-000000040106', 'f1c71f00-0000-4000-8000-000000000301', 5, 5.4, 'oz', NULL, 'f1c71f00-0000-4000-8000-000000000107', 'f1c71f00-0000-4000-8000-000000000201', NULL, NULL),
  ('f1c71f00-0000-4000-8000-000000040107', 'f1c71f00-0000-4000-8000-000000000301', 6, 0.125, 'tsp', NULL, 'f1c71f00-0000-4000-8000-000000000112', NULL, NULL, NULL),
  ('f1c71f00-0000-4000-8000-000000040108', 'f1c71f00-0000-4000-8000-000000000301', 7, 0.75, 'tbsp', NULL, 'f1c71f00-0000-4000-8000-000000000109', 'f1c71f00-0000-4000-8000-000000000202', NULL, NULL),
  ('f1c71f00-0000-4000-8000-000000040109', 'f1c71f00-0000-4000-8000-000000000301', 8, 1.5, 'cup', NULL, 'f1c71f00-0000-4000-8000-000000000115', NULL, NULL, NULL),
  ('f1c71f00-0000-4000-8000-000000040110', 'f1c71f00-0000-4000-8000-000000000301', 9, 2, 'cup', NULL, 'f1c71f00-0000-4000-8000-000000000110', NULL, NULL, NULL),
  ('f1c71f00-0000-4000-8000-000000040111', 'f1c71f00-0000-4000-8000-000000000301', 10, 0.3333333333333333, 'cup', NULL, 'f1c71f00-0000-4000-8000-000000000111', NULL, NULL, NULL),
  ('f1c71f00-0000-4000-8000-000000040112', 'f1c71f00-0000-4000-8000-000000000301', 11, 3, NULL, 'gousse d’ail', 'f1c71f00-0000-4000-8000-000000000101', NULL, NULL, 'émincées'),
  ('f1c71f00-0000-4000-8000-000000040113', 'f1c71f00-0000-4000-8000-000000000301', 12, 2, NULL, 'petite boîte', 'f1c71f00-0000-4000-8000-000000000118', 'f1c71f00-0000-4000-8000-000000000206', 'Tomates du jardin', NULL),
  ('f1c71f00-0000-4000-8000-000000040114', 'f1c71f00-0000-4000-8000-000000000301', 13, 0.6666666666666666, NULL, 'branche', 'f1c71f00-0000-4000-8000-000000000103', NULL, NULL, NULL),
  ('f1c71f00-0000-4000-8000-000000040115', 'f1c71f00-0000-4000-8000-000000000301', 14, 2, NULL, NULL, 'f1c71f00-0000-4000-8000-000000000113', NULL, NULL, 'en quartiers'),
  ('f1c71f00-0000-4000-8000-000000040116', 'f1c71f00-0000-4000-8000-000000000301', 15, NULL, NULL, NULL, 'f1c71f00-0000-4000-8000-000000000116', NULL, NULL, NULL),
  ('f1c71f00-0000-4000-8000-000000040117', 'f1c71f00-0000-4000-8000-000000000301', 16, 1, NULL, 'pincée', NULL, NULL, 'Poivre du moulin', NULL),
  ('f1c71f00-0000-4000-8000-000000040118', 'f1c71f00-0000-4000-8000-000000000301', 17, 0.5, 'cup', NULL, 'f1c71f00-0000-4000-8000-000000000114', 'f1c71f00-0000-4000-8000-000000000204', NULL, NULL),
  ('f1c71f00-0000-4000-8000-000000040119', 'f1c71f00-0000-4000-8000-000000000301', 18, NULL, NULL, NULL, 'f1c71f00-0000-4000-8000-000000000114', 'f1c71f00-0000-4000-8000-000000000204', 'Quelques olives', 'pour décorer'),
  ('f1c71f00-0000-4000-8000-000000040120', 'f1c71f00-0000-4000-8000-000000000301', 19, 1.25, 'pinch', NULL, NULL, NULL, 'Épices mélangées', NULL),
  ('f1c71f00-0000-4000-8000-000000040201', 'f1c71f00-0000-4000-8000-000000000302', 0, 1, NULL, NULL, NULL, NULL, 'Concombre', NULL),
  ('f1c71f00-0000-4000-8000-000000040202', 'f1c71f00-0000-4000-8000-000000000302', 1, 1, 'cup', NULL, 'f1c71f00-0000-4000-8000-000000000114', 'f1c71f00-0000-4000-8000-000000000204', NULL, NULL),
  ('f1c71f00-0000-4000-8000-000000040203', 'f1c71f00-0000-4000-8000-000000000302', 2, 1, NULL, 'gousse', 'f1c71f00-0000-4000-8000-000000000101', NULL, NULL, 'hachée'),
  ('f1c71f00-0000-4000-8000-000000040301', 'f1c71f00-0000-4000-8000-000000000303', 0, NULL, NULL, NULL, NULL, NULL, 'Yogourt nature', NULL),
  ('f1c71f00-0000-4000-8000-000000040302', 'f1c71f00-0000-4000-8000-000000000303', 1, NULL, NULL, NULL, NULL, NULL, 'Ciboulette', 'hachée'),
  ('f1c71f00-0000-4000-8000-000000040401', 'f1c71f00-0000-4000-8000-000000000304', 0, 4, NULL, NULL, NULL, NULL, 'Abricots', 'coupés en deux'),
  ('f1c71f00-0000-4000-8000-000000040402', 'f1c71f00-0000-4000-8000-000000000304', 1, 2, 'tbsp', NULL, 'f1c71f00-0000-4000-8000-000000000111', NULL, NULL, NULL)
ON CONFLICT (id) DO UPDATE SET
  recipe_id = excluded.recipe_id,
  position = excluded.position,
  quantity = excluded.quantity,
  unit = excluded.unit,
  unit_word = excluded.unit_word,
  product_id = excluded.product_id,
  variant_id = excluded.variant_id,
  label = excluded.label,
  note = excluded.note;
