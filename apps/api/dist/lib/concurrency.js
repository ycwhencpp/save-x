/** Simple async semaphore: at most `limit` concurrent executions. */
class Semaphore {
    limit;
    active = 0;
    queue = [];
    constructor(limit) {
        this.limit = limit;
    }
    async run(fn) {
        if (this.active >= this.limit) {
            await new Promise((resolve) => this.queue.push(resolve));
        }
        this.active += 1;
        try {
            return await fn();
        }
        finally {
            this.active -= 1;
            const next = this.queue.shift();
            if (next) {
                next();
            }
        }
    }
}
const defaultLimits = {
    zepto: 8,
    blinkit: 12,
    instamart: 10,
    bbnow: 8,
    amazon_now: 8,
    flipkart_minutes: 8
};
const semaphores = new Map();
const getSemaphore = (platform) => {
    let s = semaphores.get(platform);
    if (!s) {
        const n = defaultLimits[platform] ?? 8;
        s = new Semaphore(n);
        semaphores.set(platform, s);
    }
    return s;
};
export const runWithVendorConcurrency = async (platform, fn) => getSemaphore(platform).run(fn);
