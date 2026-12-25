// A run that reaches its time limit is cut off by Apify and shown as failed. These two decide when to stop before
// that, and what a new run needs to do the rest.

/** When to stop starting reels (`softAt`) and when to stop waiting for the ones in progress (`hardAt`), in ms; null without a limit. */
export function stopTimes(now, timeoutAt) {
    const end = timeoutAt ? new Date(timeoutAt).getTime() : NaN;
    if (!Number.isFinite(end)) return null;
    // 2 minutes and 20 seconds before the end, or less for a run with a short limit.
    const left = Math.max(end - now, 0);
    return { softAt: end - Math.min(120_000, left / 5), hardAt: end - Math.min(20_000, left / 10) };
}

/**
 * The input for a new run that does what this one didn't get to: the same options, with the reels and profiles left.
 * `allowance` is how many more reels the buyer's maxReels leaves room for.
 */
export function remainingInput(input, { reels, profiles, reelsPerProfile, allowance }) {
    const { datasetId, ...options } = input; // its reels that are left are listed one by one
    const room = Math.max(allowance - reels.length, 0);
    const fromProfiles = Math.min(room, profiles.length * reelsPerProfile);
    return { ...options, reels, profiles: room ? profiles : [], maxReels: Math.max(reels.length + fromProfiles, 1) };
}
