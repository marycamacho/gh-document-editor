/**
 * Where the person is, kept in the part of the address after "#". Browsers never
 * send that part to a server, so private repository and document names stay out
 * of every request log.
 */
export interface Route {
  /** "owner/name", or null for the repository list. */
  repository: string | null;
  path: string | null;
  /** A heading in the document. */
  anchor: string | null;
}

export const REPOSITORY_LIST = "#/";
const NOWHERE: Route = { repository: null, path: null, anchor: null };

export function routeTo(repository: string, path = "", anchor = ""): string {
  const parts = [...repository.split("/"), ...(path ? path.split("/") : [])];
  const address = `${REPOSITORY_LIST}${parts.map(encodeURIComponent).join("/")}`;
  return anchor ? `${address}#${encodeURIComponent(anchor)}` : address;
}

export function parseRoute(hash: string): Route {
  if (!hash.startsWith(REPOSITORY_LIST)) return NOWHERE;
  const [address = "", anchor = ""] = hash.slice(REPOSITORY_LIST.length).split("#", 2);
  try {
    const [owner, name, ...path] = address.split("/").map(decodeURIComponent);
    if (!owner || !name) return NOWHERE;
    return {
      repository: `${owner}/${name}`,
      path: path.join("/") || null,
      anchor: decodeURIComponent(anchor) || null,
    };
  } catch {
    return NOWHERE;
  }
}
