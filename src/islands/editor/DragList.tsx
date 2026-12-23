// A list of the recipe editor whose rows move by their handle: with the mouse,
// or with Space, the arrows and Space (spec/SPEC-recipe-editor.md, "Order").
// As src/islands/SortableList.tsx, but the rows have fields. Each list has a
// context of its own, so a row can't go to the other one.
import {
  type Announcements,
  closestCenter,
  DndContext,
  KeyboardSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type ReactNode, useRef } from "react";
import { grip } from "../../lib/icons";
import { HandleSensor } from "../HandleSensor";
import Icon from "../Icon";

interface ListProps {
  /** Fixed, so dnd-kit's own ids are the same on the server. */
  id: string;
  /** In order, with what an announcement calls each row. */
  rows: { key: string; name: string }[];
  /** "un ingrédient" or "une étape". */
  what: string;
  /** The places, from 0. */
  onMove: (from: number, to: number) => void;
  /** The list, with a <DragRow> for each row. */
  children: ReactNode;
}

export default function DragList(props: ListProps) {
  const { id, rows, what, onMove, children } = props;
  const sensors = useSensors(
    useSensor(HandleSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  // Those of the start of the drag: the drop changes the numbers.
  const names = useRef(new Map<string, string>());
  const name = (key: string | number) => names.current.get(String(key)) ?? "";
  const announcements: Announcements = {
    onDragStart: ({ active }) => `${name(active.id)} saisi.`,
    onDragOver: ({ active, over }) =>
      over ? `${name(active.id)} au-dessus de ${name(over.id)}.` : undefined,
    onDragEnd: ({ active }) => `${name(active.id)} déposé.`,
    onDragCancel: ({ active }) => `Déplacement de ${name(active.id)} annulé.`,
  };
  const placeOf = (key: string | number) =>
    rows.findIndex((row) => row.key === key);

  return (
    <DndContext
      id={id}
      sensors={sensors}
      collisionDetection={closestCenter}
      // Before the announcement.
      onDragStart={() => {
        names.current = new Map(rows.map((row) => [row.key, row.name]));
      }}
      onDragEnd={({ active, over }) => {
        if (over) onMove(placeOf(active.id), placeOf(over.id));
      }}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable: `Pour déplacer ${what}, appuyez sur Espace, utilisez les flèches, puis Espace pour déposer ou Échap pour annuler.`,
        },
      }}
    >
      <SortableContext
        items={rows.map(({ key }) => key)}
        strategy={verticalListSortingStrategy}
      >
        {children}
      </SortableContext>
    </DndContext>
  );
}

interface RowProps {
  /** The key of the row. */
  id: string;
  className: string;
  /** Of the handle: "Déplacer l’étape 3". */
  label: string;
  children: ReactNode;
}

/** A row with its handle, the only place where a drag starts. */
export function DragRow({ id, className, label, children }: RowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id,
    // As in EntryRow.tsx: as long as --duration, and the rule of global.css for
    // less motion wins over the inline style.
    transition: { duration: 150, easing: "ease" },
  });

  return (
    <li
      ref={setNodeRef}
      className={isDragging ? `${className} dragging` : className}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <button
        type="button"
        className="handle"
        ref={setActivatorNodeRef}
        aria-label={label}
        // The field with the focus keeps it, so typing goes on after a drag.
        onMouseDown={(event) => event.preventDefault()}
        {...attributes}
        {...listeners}
      >
        <Icon shape={grip} />
      </button>
      {children}
    </li>
  );
}
