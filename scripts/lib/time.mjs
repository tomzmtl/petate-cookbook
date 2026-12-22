// The time in the names of the files that the scripts write, on this
// machine's clock, not in UTC.

/** @param {number} n */
const two = (n) => String(n).padStart(2, "0");

/**
 * YYYY-MM-DD
 *
 * @param {Date} date
 * @returns {string}
 */
export function localDate(date) {
  return [
    date.getFullYear(),
    two(date.getMonth() + 1),
    two(date.getDate()),
  ].join("-");
}

/**
 * YYYY-MM-DD-HHmmss
 *
 * @param {Date} date
 * @returns {string}
 */
export function localTime(date) {
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()];
  return `${localDate(date)}-${time.map(two).join("")}`;
}
