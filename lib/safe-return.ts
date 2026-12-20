// Where to go after signing in, from the ?returnTo= of the page: only ever a path of this site.
// Browsers read "\" as "/" and ignore tabs and line breaks in an address, so "/\evil.example" and
// "/<tab>/evil.example" would leave the site although they start with a single "/". The address is therefore
// resolved the way a browser does, and anything that lands on another host gets the fallback.
const BASE = "https://same-site.invalid";

export function safeReturnTo(value: string | null | undefined, fallback: string) {
  if (!value?.startsWith("/")) return fallback;
  try {
    const url = new URL(value, BASE);
    const path = `${url.pathname}${url.search}${url.hash}`;
    return url.origin === BASE && !path.startsWith("//") ? path : fallback;
  } catch {
    return fallback;
  }
}
