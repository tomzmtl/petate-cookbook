// dnd-kit's pointer sensor, except that it leaves a text field's caret alone.
//
// So that a mouse drag doesn't select the page's text, dnd-kit empties the
// document's selection when a drag starts, then again on every
// `selectionchange` until 50 ms after the drop. A field's caret is part of
// that selection. Emptied, the field keeps the focus (and the phone its
// keyboard) but takes no more letters until it's tapped again. The search
// field keeps the focus after every add, so "add, drag it into place, type
// the next one" typed into nothing; and letters typed within the 50 ms
// stopped after the first.
import { PointerSensor } from "@dnd-kit/core";

// dnd-kit types this method as private and has no option for it. If an
// upgrade renames it, tests/unit/handle-sensor.test.ts fails.
interface ClearsSelection {
  removeTextSelection(): void;
}
const pointerSensor = PointerSensor.prototype as unknown as ClearsSelection;

export class HandleSensor extends PointerSensor {}

(HandleSensor.prototype as unknown as ClearsSelection).removeTextSelection =
  function (this: ClearsSelection) {
    const focused = document.activeElement?.tagName;
    if (focused === "INPUT" || focused === "TEXTAREA") return;
    pointerSensor.removeTextSelection.call(this);
  };
