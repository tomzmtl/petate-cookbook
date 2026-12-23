// The ingredient field of a row (spec/SPEC-recipe-editor.md, "Ingredient
// row"): a combobox that searches the catalog the page came with. Nothing is
// selected at first, so Enter never links a product that the owner didn't
// select, except by its exact name.
import {
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  changeRow,
  checkOnLeave,
  choose,
  fieldId,
  restoreName,
  type Row,
  settleRow,
} from "../../lib/recipes/editor-form";
import {
  choiceKey,
  indexOfChoice,
  type ItemChoice,
  itemChoices,
  type SearchItem,
} from "../../lib/recipes/item-choices";
import type { CatalogProduct } from "../../lib/recipes/types";
import { type Edit, isComposing } from "./useRecipeEditor";
import { placeList } from "./visible";

interface Props {
  row: Row;
  /** From 1. */
  number: number;
  catalog: CatalogProduct[];
  items: SearchItem[];
  edit: Edit;
  onCreate: () => void;
}

export default function ItemField(props: Props) {
  const { row, number, catalog, items, edit, onCreate } = props;
  const { key, text } = row;
  const id = fieldId(key, "item");
  const readOnly = row.creating === "product";
  const [open, setOpen] = useState(false);
  // The key of the selected choice, not its place: the list can change.
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const choices = open && !readOnly ? itemChoices(text, items) : [];
  const expanded = choices.length > 0;
  const active = indexOfChoice(choices, activeKey);
  const selected = active === null ? undefined : choices[active];
  // Gone for good: an item that comes back is not selected again.
  if (activeKey !== null && active === null) setActiveKey(null);
  const choiceId = (index: number) => `${id}-choice-${index}`;
  const selectedId = selected && choiceId(active!);

  useEffect(() => {
    if (!selectedId) return;
    document.getElementById(selectedId)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  // Only when it opens: the list stays on its side while the owner types.
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (expanded) placeList(field.current!, list.current!);
  }, [expanded]);

  function show(visible: boolean) {
    setOpen(visible);
    setActiveKey(null);
  }

  const select = (index: number) => setActiveKey(choiceKey(choices[index]));

  function pick(choice: ItemChoice) {
    // A variant of this row is being created: the list stays for a second try.
    if (choice.kind === "create" && row.creating) return;
    show(false);
    if (choice.kind === "create") return onCreate();
    const variantId = choice.kind === "variant" ? choice.variant.id : null;
    edit((form) => choose(form, key, choice.product, variantId));
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (readOnly || isComposing(event)) return;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (!expanded) return show(true);
        const last = choices.length - 1;
        if (event.key === "ArrowDown") {
          select(!selected || active === last ? 0 : active! + 1);
        } else {
          select(!selected || active === 0 ? last : active! - 1);
        }
        return;
      }
      case "Enter":
        event.preventDefault();
        if (selected) return pick(selected);
        show(false);
        edit((form) => settleRow(form, key, catalog));
        return;
      case "Escape":
        event.preventDefault();
        show(false);
        edit((form) => restoreName(form, key));
    }
  }

  return (
    <div className="item">
      <input
        ref={field}
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-label={`Ingrédient ${number}`}
        aria-expanded={expanded}
        aria-controls={expanded ? `${id}-list` : undefined}
        aria-activedescendant={selectedId}
        aria-invalid={row.errors.item ? true : undefined}
        aria-describedby={row.errors.item ? `${id}-error` : undefined}
        readOnly={readOnly}
        value={text}
        onChange={(event) => {
          const { value } = event.target;
          show(true);
          edit((form) => changeRow(form, key, { text: value }));
        }}
        onKeyDown={onKeyDown}
        // The text can be a new product with no change.
        onFocus={() => row.gone === "product" && show(true)}
        onBlur={() => {
          show(false);
          edit((form) =>
            checkOnLeave(settleRow(form, key, catalog), key, "item"),
          );
        }}
      />
      {expanded && (
        <div
          ref={list}
          className="choices"
          id={`${id}-list`}
          role="listbox"
          aria-label="Résultats"
          // The focus stays in the field: leaving it would settle the row
          // before the choice.
          onMouseDown={(event) => event.preventDefault()}
        >
          {choices.map((choice, index) => (
            <div
              key={choiceKey(choice)}
              id={choiceId(index)}
              className={
                choice.kind === "variant"
                  ? "choice variant button chip"
                  : `choice ${choice.kind}`
              }
              role="option"
              aria-selected={index === active}
              aria-label={
                choice.kind === "variant"
                  ? `${choice.product.name} · ${choice.variant.name}`
                  : undefined
              }
              onClick={() => pick(choice)}
            >
              {textOf(choice)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function textOf(choice: ItemChoice): string {
  if (choice.kind === "create") return `Créer le produit « ${choice.name} »`;
  return choice.kind === "variant" ? choice.variant.name : choice.product.name;
}
