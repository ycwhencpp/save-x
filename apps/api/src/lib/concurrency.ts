import type { PlatformId } from "@quickiest/shared";

/** Simple async semaphore: at most `limit` concurrent executions. */
class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) {
        next();
      }
    }
  }
}

const defaultLimits: Record<PlatformId, number> = {
  zepto: 8,
  blinkit: 12,
  instamart: 10,
  bbnow: 8,
  amazon_now: 8,
  flipkart_minutes: 8
};

const semaphores = new Map<PlatformId, Semaphore>();

const getSemaphore = (platform: PlatformId): Semaphore => {
  let s = semaphores.get(platform);
  if (!s) {
    const n = defaultLimits[platform] ?? 8;
    s = new Semaphore(n);
    semaphores.set(platform, s);
  }
  return s;
};

export const runWithVendorConcurrency = async <T>(
  platform: PlatformId,
  fn: () => Promise<T>
): Promise<T> => getSemaphore(platform).run(fn);
