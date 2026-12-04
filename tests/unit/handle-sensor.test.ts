import { afterEach, describe, expect, it, vi } from "vitest";
import { HandleSensor } from "../../src/islands/HandleSensor";

// HandleSensor replaces a method that dnd-kit keeps private. These tests
// call it the way dnd-kit does, so an upgrade that renames or reshapes it
// fails here, not on the phone.
describe("HandleSensor", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Runs dnd-kit's selection clearing with the focus on a `tagName`. */
  function clearSelectionWithFocusOn(tagName: string | null) {
    const removeAllRanges = vi.fn();
    const page = {
      activeElement: tagName ? { tagName } : null,
      getSelection: () => ({ removeAllRanges }),
    };
    vi.stubGlobal("document", page);
    // dnd-kit's own method reads the sensor's document.
    const sensor = Object.create(HandleSensor.prototype) as {
      document: unknown;
      removeTextSelection(): void;
    };
    sensor.document = page;
    sensor.removeTextSelection();
    return removeAllRanges;
  }

  it("leaves the caret alone while the focus is in a text field", () => {
    expect(clearSelectionWithFocusOn("INPUT")).not.toHaveBeenCalled();
    expect(clearSelectionWithFocusOn("TEXTAREA")).not.toHaveBeenCalled();
  });

  it("clears selected text anywhere else, as dnd-kit does", () => {
    expect(clearSelectionWithFocusOn("BUTTON")).toHaveBeenCalledOnce();
    expect(clearSelectionWithFocusOn("BODY")).toHaveBeenCalledOnce();
    expect(clearSelectionWithFocusOn(null)).toHaveBeenCalledOnce();
  });
});
