// Loaded with `node --import` before a script that a test runs: `fetch` then
// refuses each host that isn't this computer. An error in the script thus
// can't send a made-up passphrase, or any other request, to production.

const LOCAL = ["127.0.0.1", "localhost"];
const realFetch = globalThis.fetch;

globalThis.fetch = (input, options) => {
  const { hostname } = new URL(input instanceof Request ? input.url : input);
  if (!LOCAL.includes(hostname)) {
    const message = `only-local-fetch refused ${hostname}`;
    console.error(message);
    throw new Error(message);
  }
  return realFetch(input, options);
};
