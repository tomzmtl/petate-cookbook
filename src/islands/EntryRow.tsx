// One entry of the list or the cart. The row is one button: a tap puts it
// in the cart, or (in the cart) brings it back. On the list, a handle on the
// right is the only place a drag can start, so a tap can never turn into a
// drag, and scrolling works everywhere else. Under the name, the recipes that
// want the item (spec/SPEC-recipes.md), as a part of the same button.
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { itemName } from "../lib/list/name";
import type { ListEntry } from "../lib/list/types";

interface Props {
  entry: ListEntry;
  onTap: (entry: ListEntry) => void;
}

/** A row of the cart: tap only. */
export default function EntryRow({ entry, onTap }: Props) {
  return (
    <li>
      <TapButton entry={entry} onTap={onTap} />
    </li>
  );
}

/** A row of the list still to buy: tap, or drag by its handle. */
export function SortableEntryRow({ entry, onTap }: Props) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: entry.id });

  return (
    <li
      ref={setNodeRef}
      className={isDragging ? "dragging" : undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <TapButton entry={entry} onTap={onTap} />
      <button
        type="button"
        className="handle"
        ref={setActivatorNodeRef}
        aria-label={`Déplacer ${label(entry)}`}
        {...attributes}
        {...listeners}
      />
    </li>
  );
}

function TapButton({ entry, onTap }: Props) {
  return (
    <button type="button" className="entry" onClick={() => onTap(entry)}>
      <span className="name">{label(entry)}</span>
      {entry.recipes.length > 0 && (
        <>
          {/* A space, or a screen reader joins the last and first words. */}{" "}
          <span className="recipes">
            {entry.recipes.map((recipe) => recipe.name).join(", ")}
          </span>
        </>
      )}
    </button>
  );
}

/** "Olives · kalamata", or just "Olives". Never the recipes. */
export function label(entry: ListEntry): string {
  return itemName(entry.productName, entry.variantName);
}
