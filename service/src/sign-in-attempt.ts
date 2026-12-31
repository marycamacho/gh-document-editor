import { DurableObject } from "cloudflare:workers";

export const ATTEMPT_LIFETIME_MS = 10 * 60 * 1000;

interface Attempt {
  state: string;
  codeVerifier: string;
  expiresAt: number;
}

/**
 * One trip to GitHub's approval page. Holds what is needed to prove that the
 * browser coming back is the one that left, and can be used once.
 */
export class SignInAttempt extends DurableObject<Env> {
  async start(state: string, codeVerifier: string): Promise<void> {
    const expiresAt = Date.now() + ATTEMPT_LIFETIME_MS;
    await this.ctx.storage.put<Attempt>("attempt", { state, codeVerifier, expiresAt });
    await this.ctx.storage.setAlarm(expiresAt);
  }

  /** The PKCE verifier when `state` matches, otherwise null. Always ends the attempt. */
  async finish(state: string): Promise<string | null> {
    const attempt = await this.ctx.storage.get<Attempt>("attempt");
    if (!attempt) return null;
    await this.clear();
    if (attempt.state !== state || Date.now() >= attempt.expiresAt) return null;
    return attempt.codeVerifier;
  }

  override async alarm(): Promise<void> {
    await this.clear();
  }

  private async clear(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}
