// The list still to buy, reorderable by dragging a row's handle (finger,
// mouse, or the keyboard: Space, arrows, Space). A drop becomes a move in
// the global store order (dropNeighbours), so later lists come out the same.
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { dropNeighbours, type Move } from "../lib/list/order";
import type { ListEntry } from "../lib/list/types";
import { label, SortableEntryRow } from "./EntryRow";

interface Props {
  entries: ListEntry[];
  onTap: (entry: ListEntry) => void;
  /** The drop, as a store-order move, with where the dragged row went. */
  onMove: (move: Move, from: number, to: number) => void;
}

export default function SortableList({ entries, onTap, onMove }: Props) {
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const names = new Map(entries.map((entry) => [entry.id, label(entry)]));
  const name = (id: string | number) => `« ${names.get(String(id)) ?? ""} »`;
  const announcements: Announcements = {
    onDragStart: ({ active }) => `${name(active.id)} saisi.`,
    onDragOver: ({ active, over }) =>
      over ? `${name(active.id)} au-dessus de ${name(over.id)}.` : undefined,
    onDragEnd: ({ active }) => `${name(active.id)} déposé.`,
    onDragCancel: ({ active }) => `Déplacement de ${name(active.id)} annulé.`,
  };

  function dragEnd({ active, over }: DragEndEvent) {
    if (!over) return;
    const from = entries.findIndex((entry) => entry.id === active.id);
    const to = entries.findIndex((entry) => entry.id === over.id);
    const move = dropNeighbours(entries, from, to);
    if (move) onMove(move, from, to);
  }

  return (
    // `id` keeps dnd-kit's accessibility ids the same on the server and in
    // the browser, so hydration matches.
    <DndContext
      id="liste"
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={dragEnd}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            "Pour déplacer un article, appuyez sur Espace, utilisez les flèches, puis Espace pour le déposer ou Échap pour annuler.",
        },
      }}
    >
      <SortableContext
        items={entries.map((entry) => entry.id)}
        strategy={verticalListSortingStrategy}
      >
        <ul className="entries" aria-label="À acheter">
          {entries.map((entry) => (
            <SortableEntryRow key={entry.id} entry={entry} onTap={onTap} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}
