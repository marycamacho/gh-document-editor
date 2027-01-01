/**
 * One editor for each document in a browser. Tabs share the text kept on the
 * device, so two editors would replace each other's text (spec section 4.3).
 */

export type Release = () => void;

/**
 * Reserves `name` for this tab. Null when another tab, or another editor in this
 * one, has it. The browser releases it by itself when the tab closes or crashes.
 */
export function claim(name: string): Promise<Release | null> {
  // Every supported browser has this. Without it, editing still works.
  if (!navigator.locks) return Promise.resolve(() => undefined);
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(name, { ifAvailable: true }, (lock) => {
        if (!lock) return resolve(null);
        return new Promise<void>((release) => resolve(release));
      })
      .catch(reject);
  });
}
