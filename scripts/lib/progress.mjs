// Shows how far a long command is. Pure: no Node import, so the unit tests can
// run it in workerd.

const CLEAR_LINE = "\r\x1b[K";

/**
 * In a terminal, one line that changes in place. Elsewhere, such as in a pipe,
 * one plain line for each start, and no counts.
 *
 * Call `end` before any other output: it ends an open line, and does nothing
 * when there is none.
 *
 * @param {{ isTTY?: boolean, write: (text: string) => unknown }} stream
 */
export function createProgress(stream) {
  let open = false;
  let title = "";
  let note = "";

  function end() {
    if (open) stream.write("\n");
    open = false;
  }

  return {
    /**
     * @param {string} newTitle
     * @param {string} newNote shown after the count
     */
    start(newTitle, newNote) {
      end();
      title = newTitle;
      note = newNote;
      open = stream.isTTY === true;
      stream.write(open ? CLEAR_LINE + title : `${title}\n`);
    },
    /**
     * @param {number} number
     * @param {number} total
     */
    count(number, total) {
      if (stream.isTTY !== true) return;
      open = true;
      stream.write(`${CLEAR_LINE}${title} ${number} of ${total} (${note})`);
    },
    end,
  };
}
