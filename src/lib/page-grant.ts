// The header proxy.ts sets when an agent opens an /admin page ticked for them
// (permissions.ts): an HMAC of their session id, so it can't be forged by the browser.
// Plain constant module: proxy.ts and auth.ts both import it.

export const PAGE_GRANT_HEADER = "x-brx-page-grant";
