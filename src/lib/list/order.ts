// What a drag on the list means for the store order. Shared by server and
// browser: no server imports.

export interface Move {
  productId: string;
  /** The product it goes right after in the store order (null: the top). */
  after: string | null;
  /** The product it goes before (null: the bottom). */
  before: string | null;
}

/**
 * The move for dragging the entry at `from` to `to` in the list still to
 * buy (in display order), or null when nothing would change. A product's
 * entries (plain and variants) move together, so the neighbours are the
 * nearest *other* products above and below the drop point; dropped between
 * another product's entries, it goes after that product's whole group.
 */
export function dropNeighbours(
  entries: readonly { productId: string }[],
  from: number,
  to: number,
): Move | null {
  if (from < 0 || from >= entries.length || to < 0 || to >= entries.length) {
    return null;
  }
  const productId = entries[from].productId;
  const reordered = [...entries];
  const [dragged] = reordered.splice(from, 1);
  reordered.splice(to, 0, dragged);

  const target = neighbours(reordered, to, productId);
  const current = neighbours(entries, from, productId);
  if (target.after === null && target.before === null) return null;
  if (target.after === current.after && target.before === current.before) {
    return null;
  }
  return { productId, ...target };
}

function neighbours(
  list: readonly { productId: string }[],
  index: number,
  productId: string,
): { after: string | null; before: string | null } {
  let after: string | null = null;
  for (let i = index - 1; i >= 0; i--) {
    if (list[i].productId !== productId) {
      after = list[i].productId;
      break;
    }
  }
  let before: string | null = null;
  for (let i = index + 1; i < list.length; i++) {
    const other = list[i].productId;
    if (other !== productId && other !== after) {
      before = other;
      break;
    }
  }
  return { after, before };
}
