/**
 * The last repository used on this device (spec section 3.2). A browser can
 * refuse storage, for example in private windows. The app then starts at the
 * repository list.
 */
const KEY = "wordwell-repository";

export function lastRepository(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function rememberRepository(repository: string | null): void {
  try {
    if (repository) localStorage.setItem(KEY, repository);
    else localStorage.removeItem(KEY);
  } catch {
    // Nothing is lost except the shortcut.
  }
}
