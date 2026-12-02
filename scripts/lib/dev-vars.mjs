/**
 * Returns `content` (a .dev.vars file) with `key` set to `value`, keeping
 * every other line as is. The value is single-quoted so `$` isn't expanded.
 *
 * @param {string} content
 * @param {string} key
 * @param {string} value
 * @returns {string}
 */
export function setDevVar(content, key, value) {
  if (/['\r\n]/.test(value)) {
    throw new Error(
      `Can't write ${key}: the value contains a quote or newline`,
    );
  }
  const line = `${key}='${value}'`;
  const lines = content === "" ? [] : content.replace(/\n$/, "").split("\n");
  const index = lines.findIndex((l) => l.startsWith(`${key}=`));
  if (index === -1) lines.push(line);
  else lines[index] = line;
  return lines.join("\n") + "\n";
}
