/**
 * Telling other people that this person is editing (spec section 4.4). If the
 * notice cannot be stored, editing works the same, so problems are left alone.
 */
import * as api from "./api";

/** The notice lasts 7 days after the last typing, so it is enough to say so now and then. */
const TELL_EVERY_MS = 10 * 60 * 1000;

/** What `work` gives, or `otherwise` when it meets a problem. */
export async function orElse<T>(otherwise: T, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof api.Problem)) throw error;
    return otherwise;
  }
}

/** For changes that are deleted outside the editor. */
export const endNotice = (repository: string, path: string) =>
  orElse(undefined, () => api.stopEditing(repository, path));

/** The notice of one open editor. */
export class Notice {
  /** One at a time, so that the end never arrives before the start. */
  private last: Promise<unknown> = Promise.resolve();

  /**
   * `toldAt`: when the service was last told, or 0 if there is no notice.
   * `earlier`: the person already had one, for example from another device, so
   * leaving this editor does not end it.
   */
  constructor(
    private readonly repository: string,
    private readonly path: string,
    private toldAt: number,
    private earlier: boolean,
  ) {}

  typed(): void {
    if (Date.now() - this.toldAt < TELL_EVERY_MS) return;
    this.toldAt = Date.now();
    this.next(() => api.startEditing(this.repository, this.path, true));
  }

  /** The service ended the notice when it published. */
  published(): void {
    this.toldAt = 0;
    this.earlier = false;
  }

  leftUnchanged(): void {
    if (this.toldAt && !this.earlier) this.end();
  }

  end(): void {
    this.toldAt = 0;
    this.earlier = false;
    this.next(() => api.stopEditing(this.repository, this.path));
  }

  private next(work: () => Promise<unknown>): void {
    this.last = this.last.then(() => orElse<unknown>(undefined, work));
  }
}
