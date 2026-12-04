// One entry of the list or the cart. The whole row is one button: a tap
// puts it in the cart, or (in the cart) brings it back.
import type { ListEntry } from "../lib/list/types";

interface Props {
  entry: ListEntry;
  onTap: (entry: ListEntry) => void;
}

export default function EntryRow({ entry, onTap }: Props) {
  return (
    <li>
      <button type="button" className="entry" onClick={() => onTap(entry)}>
        {label(entry)}
      </button>
    </li>
  );
}

/** "Olives · kalamata", or just "Olives". */
function label(entry: ListEntry): string {
  return entry.variantName
    ? `${entry.productName} · ${entry.variantName}`
    : entry.productName;
}
