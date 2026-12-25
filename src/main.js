import { Actor, log } from 'apify';
import { PuppeteerCrawler } from 'crawlee';
import { ProxyAgent } from 'undici';
import { parseReel, parseProfile, profileReels, profileState, reelFromDatasetItem, findMedia, audioUrlFromDash, reelDetails, isNoSpeech, toSrt, hookFrom, wordsPerMinute } from './reel.js';
import { translateToEnglish, analyze, TranscriptionLimitError } from './groq.js';
import { createTranscriber } from './speech.js';
import { stopTimes, remainingInput } from './timeLimit.js';

await Actor.init();

/** Must match the event names in this Actor's pay-per-event pricing on Apify. */
const EVENT_TRANSCRIPT = 'reel-transcript';
const EVENT_RUN = 'run-start';
const EXAMPLE_REELS = ['https://www.instagram.com/reel/DgYYtoZSGsM/'];
const MAX_REELS = [100, 1000];
// Instagram shows logged-out visitors the 12 newest reels of a profile; seeing more needs a login.
const PROFILE_REELS_CAP = 12;
// "Only new reels": what earlier runs settled is kept in the buyer's own named key-value store (one per list name).
const SEEN_STORE = 'instagram-reels-transcript-seen';
const SEEN_KEY = 'reels';
const SEEN_LIMIT = 50_000;
const DATASET_PAGE = 1000;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // Groq's file limit
// Blocked in the browser through CDP, which keeps the cache: after the first page, a reel costs about 0.2 MB of proxy traffic.
const BLOCKED = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg', '.ico', '.mp4', '.m4a', '.woff', '.woff2', '.ttf', '.css', 'bytestart'];
const scrapedAt = new Date().toISOString();

const asList = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : String(v).split(/[\s,]+/))
    .map((x) => (typeof x === 'object' && x !== null ? x.url ?? x.value ?? '' : x))
    .map((x) => String(x ?? '').trim())
    .filter(Boolean);

/** The input as options, or { error } with what to change. */
function readInput(input) {
    const maxReels = input.maxReels ?? MAX_REELS[0];
    if (!Number.isInteger(maxReels) || maxReels < 1 || maxReels > MAX_REELS[1]) return { error: `maxReels must be a whole number from 1 to ${MAX_REELS[1]}.` };
    const language = String(input.language ?? '').trim().toLowerCase();
    if (language && !/^[a-z]{2,3}$/.test(language)) return { error: 'language must be a language code like "en", "es" or "pt", or empty to detect it.' };
    const reelsPerProfile = input.reelsPerProfile ?? PROFILE_REELS_CAP;
    if (!Number.isInteger(reelsPerProfile) || reelsPerProfile < 1 || reelsPerProfile > PROFILE_REELS_CAP) {
        return { error: `reelsPerProfile must be a whole number from 1 to ${PROFILE_REELS_CAP} (Instagram shows logged-out visitors a profile's ${PROFILE_REELS_CAP} newest reels).` };
    }
    const datasetId = typeof input.datasetId === 'string' ? input.datasetId.trim() : '';
    const seenListName = typeof input.seenListName === 'string' ? input.seenListName.trim() : '';
    if (seenListName && !/^[a-z0-9](?:[a-z0-9-]{1,61})[a-z0-9]$/.test(seenListName)) {
        return { error: `"${seenListName}" can't be a list name. Use 3 to 63 lowercase letters, digits and hyphens, e.g. "client-acme".` };
    }
    const entries = asList(input.reels);
    const profiles = asList(input.profiles);
    const usedExample = !entries.length && !profiles.length && !datasetId;
    return {
        entries: usedExample ? EXAMPLE_REELS : entries,
        profiles,
        datasetId: datasetId || null,
        onlyNew: input.onlyNewReels === true,
        seenListName: seenListName || null,
        usedExample,
        maxReels,
        reelsPerProfile,
        includePinned: input.includePinned !== false,
        language: language || null,
        analyze: input.analyze !== false,
        includeSegments: input.includeSegments !== false,
        includeWordTimestamps: input.includeWordTimestamps === true,
        includeSrt: input.includeSrt === true,
        translateToEnglish: input.translateToEnglish === true,
    };
}

const input = (await Actor.getInput()) ?? {};
const opt = readInput(input);
const groqKey = process.env.GROQ_API_KEY;
const deepgramKey = process.env.DEEPGRAM_API_KEY;
if (opt.error || !(deepgramKey || groqKey)) {
    // Unusable input ends with one uncharged row saying what to change, not a failed run.
    const error = opt.error ?? 'Speech-to-text is not configured for this Actor (DEEPGRAM_API_KEY and GROQ_API_KEY are missing). Nothing was charged.';
    await Actor.pushData({ rowType: 'error', title: "Couldn't start (not charged)", error, scrapedAt });
    await Actor.setStatusMessage(`Nothing done or charged: ${error}`, { isStatusMessageTerminal: true });
    await Actor.exit();
}
const transcribeReel = createTranscriber({ deepgramKey, groqKey, warn: (m) => log.warning(m) });
if (opt.usedExample) log.info(`No reels given, so this run uses the example: ${EXAMPLE_REELS.join(', ')}.`);

const summary = {
    reels: 0, transcripts: 0, noTranscript: 0, errors: 0, profiles: 0, reelsFromProfiles: 0,
    datasetRowsRead: 0, reelsFromDataset: 0, datasetRowsNotVideo: 0, datasetRowsWithoutReel: 0,
    skippedAsSeen: 0, withoutAnalysis: 0, withoutTranslation: 0, audioSeconds: 0, words: 0, transcribedBy: {}, stoppedBecause: null,
};

// Apify can move a long run to another machine, which starts this file again. What's done is kept, so a moved run
// carries on: no reel is charged or listed twice, and the totals go on from where they were.
const STATE_KEY = 'RUN_STATE';
const progress = await Actor.useState(STATE_KEY, { done: [], profileReels: [], summary: null });
const restarted = Boolean(progress.summary);
const done = new Set(progress.done);
// The SDK saves this once when a move is announced. The reels still in progress finish after that, so each saves it again.
let moving = false;
let lastSave = Promise.resolve();
Actor.on('migrating', () => { moving = true; });
const saveIfMoving = () => (moving ? (lastSave = lastSave.then(() => Actor.setValue(STATE_KEY, progress))) : undefined);
const markDone = (key) => { if (!done.has(key)) { done.add(key); progress.done.push(key); } };

// Reels an earlier run settled (transcribed, or found to have no speech or no video) are skipped before they're
// opened, so they cost nothing. Reels that failed or were hidden are not remembered, so a later run tries them again.
const seenStore = opt.onlyNew ? await Actor.openKeyValueStore(opt.seenListName || SEEN_STORE) : null;
const seenBefore = new Set(seenStore ? (await seenStore.getValue(SEEN_KEY)) ?? [] : []);
const settled = [];
let savedSettled = 0;
async function saveSeen(force = false) {
    if (!seenStore || settled.length === savedSettled || (!force && settled.length - savedSettled < 20)) return;
    const n = settled.length;
    await seenStore.setValue(SEEN_KEY, [...seenBefore, ...settled.slice(0, n)].slice(-SEEN_LIMIT));
    savedSettled = n;
}
async function settle(shortcode) {
    if (!seenStore || seenBefore.has(shortcode) || settled.includes(shortcode)) return;
    settled.push(shortcode);
    await saveSeen();
}
const requests = [];
const profileRequests = [];
const seen = new Set();
const seenProfiles = new Set();
const queued = new Map(); // shortcode -> link, for the list of reels left if the time runs out
let queuedReels = 0;

/** Queues a reel unless it's already queued or maxReels is reached; false when the cap stopped it. */
function queueReel(list, shortcode, url, userData) {
    if (seen.has(shortcode)) return true;
    if (seenBefore.has(shortcode) && !done.has(shortcode)) { seen.add(shortcode); summary.skippedAsSeen++; return true; }
    if (queuedReels >= opt.maxReels) { summary.stoppedBecause = `maxReels (${opt.maxReels})`; return false; }
    seen.add(shortcode);
    queuedReels++;
    queued.set(shortcode, url);
    list.push({ url, uniqueKey: shortcode, userData: { shortcode, ...userData } });
    return true;
}

function queueProfile(profile, entry) {
    if (seenProfiles.has(profile.username)) return;
    seenProfiles.add(profile.username);
    // One retry: a profile that doesn't load twice gets a free row rather than four slow tries.
    profileRequests.push({ url: profile.url, uniqueKey: `profile:${profile.username}`, label: 'PROFILE', maxRetries: 1, userData: { username: profile.username, sourceInput: entry } });
}

async function skipRow(entry, error) {
    summary.errors++;
    if (restarted) return; // its row is already there
    await Actor.pushData({ rowType: 'error', title: `${entry}: skipped (not charged)`, sourceInput: entry, error, scrapedAt });
}

for (const entry of opt.entries) {
    const reel = parseReel(entry);
    if (reel) {
        if (!queueReel(requests, reel.shortcode, reel.url, { sourceInput: entry })) break;
        continue;
    }
    const profile = parseProfile(entry);
    if (profile) queueProfile(profile, entry);
    else await skipRow(entry, 'Not an Instagram reel, video-post or profile link. Use links like https://www.instagram.com/reel/ABC123xyz/ or a profile like https://www.instagram.com/hubermanlab/.');
}
for (const entry of opt.profiles) {
    const profile = parseProfile(entry);
    const reel = profile ? null : parseReel(entry);
    if (profile) queueProfile(profile, entry);
    else if (reel) queueReel(requests, reel.shortcode, reel.url, { sourceInput: entry });
    else await skipRow(entry, 'Not an Instagram profile. Use a handle like hubermanlab or @hubermanlab, or a link like https://www.instagram.com/hubermanlab/.');
}

/**
 * Reels from another Actor's dataset (e.g. Apify's Instagram Scraper), read page by page until maxReels is queued.
 * This is the way to more than 12 reels a profile: that scraper lists the posts, and each reel page here still
 * loads logged out. Photo rows are skipped without being opened; a dataset that can't be read gets a free row.
 */
async function queueDataset(datasetId) {
    const client = Actor.apifyClient.dataset(datasetId);
    const sourceInput = `dataset ${datasetId}`;
    for (let offset = 0; ;) {
        let page;
        try {
            page = await client.listItems({ offset, limit: DATASET_PAGE, clean: true });
        } catch (err) {
            const hint = Actor.isAtHome() ? '' : ' Locally this needs an Apify token.';
            return skipRow(sourceInput, `Couldn't read this dataset: ${err.message}. Check the ID (open the scraper's run, then Storage > Dataset).${hint}`);
        }
        for (const item of page.items) {
            summary.datasetRowsRead++;
            const r = reelFromDatasetItem(item);
            if (!r) { summary.datasetRowsWithoutReel++; continue; }
            if (r.notVideo) { summary.datasetRowsNotVideo++; continue; }
            const before = queuedReels;
            const extra = { datasetId, ...(r.profile ? { profile: r.profile } : {}), ...(r.playCount !== null ? { playCount: r.playCount } : {}) };
            if (!queueReel(requests, r.shortcode, r.url, { sourceInput, extra })) return;
            summary.reelsFromDataset += queuedReels - before;
        }
        offset += page.items.length;
        if (!page.items.length || offset >= page.total) break;
    }
    if (!summary.reelsFromDataset && !summary.skippedAsSeen) {
        await skipRow(sourceInput, `No reels found in this dataset (${summary.datasetRowsRead} rows read: ${summary.datasetRowsNotVideo} photo or carousel posts, `
            + `${summary.datasetRowsWithoutReel} without a post link). Use the results of an Instagram post, reel or profile scraper.`);
    }
}
if (opt.datasetId && queuedReels < opt.maxReels) await queueDataset(opt.datasetId);
if (restarted) {
    for (const [shortcode, url] of progress.profileReels) {
        if (!queued.has(shortcode)) { seen.add(shortcode); queued.set(shortcode, url); queuedReels++; }
    }
    Object.assign(summary, progress.summary);
    log.info(`This run was moved to another machine; carrying on after ${done.size} reel(s) and profile(s).`);
}
progress.summary = summary;

// Apify cuts a run off at its time limit and shows it as failed. So this run stops starting reels a little before,
// and close to the end it stops waiting for the ones in progress (those aren't charged).
const stops = stopTimes(Date.now(), Actor.getEnv().timeoutAt);
let timeRanOut = false;
let closed = false;
const delivering = new Set();

/** Saves a reel's row (and charges it, with an event), unless the run has closed. The reel then counts as done. */
async function deliver(request, row, event) {
    if (closed) return null;
    const saving = event ? Actor.pushData(row, event) : Actor.pushData(row);
    delivering.add(saving);
    try {
        const result = await saving;
        if (!(result?.eventChargeLimitReached && !result?.chargedCount)) markDone(request.uniqueKey);
        return result;
    } finally {
        delivering.delete(saving);
    }
}

async function proxyConfig() {
    try {
        return (await Actor.createProxyConfiguration({ groups: ['RESIDENTIAL'], countryCode: 'US' })) ?? undefined;
    } catch (err) {
        log.warning(`Residential proxy not available, going direct: ${err.message}`);
        return undefined;
    }
}

/** Downloads the audio straight from Instagram's CDN (its links are signed and work from anywhere), else through the proxy. */
async function download(url, proxyUrl) {
    let last;
    for (const via of [null, proxyUrl].filter((v, i) => i === 0 || v)) {
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(60_000), ...(via ? { dispatcher: new ProxyAgent(via) } : {}) });
            if (!res.ok) { last = new Error(`audio download answered ${res.status}`); continue; }
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > MAX_AUDIO_BYTES) throw new Error('the audio is larger than 25 MB');
            return buf;
        } catch (err) { last = err; }
    }
    throw last ?? new Error('audio download failed');
}

const base = (request) => ({ rowType: 'transcript', url: request.url, shortcode: request.userData.shortcode });
// Reels found through a profile also carry the profile, whether the reel is pinned there and its play count; reels from
// a dataset carry the dataset ID and what that row said (account, plays).
const tail = (request) => ({ ...(request.userData.extra ?? {}), sourceInput: request.userData.sourceInput, ...(opt.usedExample ? { exampleInput: true } : {}), scrapedAt });

async function profileProblem(request, reason) {
    summary.errors++;
    const { username, sourceInput } = request.userData;
    await deliver(request, { rowType: 'error', title: `@${username}: no reels read (not charged)`, profile: username, url: request.url, found: false, reason: `${reason} Not charged.`, sourceInput, scrapedAt });
}

/** A profile's reels tab: queue its newest reels (up to reelsPerProfile), or a free row saying why there are none. */
async function handleProfile({ page, request, session }) {
    const { username, sourceInput } = request.userData;
    await page.waitForFunction(() => {
        const h = document.documentElement.innerHTML;
        return h.includes('polaris_clips_connection') || h.includes('PolarisErrorRoot') || location.pathname.startsWith('/accounts/login');
    }, { timeout: 25_000, polling: 500 }).catch(() => {});
    if (new URL(page.url()).pathname.startsWith('/accounts/login')) {
        session?.retire();
        throw new Error('Instagram showed a login page');
    }
    const html = await page.content();
    const state = profileState(html, await page.title());
    if (state === 'missing') return profileProblem(request, "Instagram says this profile isn't available: it doesn't exist, was renamed or was removed.");
    const list = profileReels(html);
    if (!list.found) {
        if (state === 'private') return profileProblem(request, 'This account is private, so Instagram hides its reels from logged-out visitors.');
        session?.markBad();
        throw new Error("the profile's reels didn't load");
    }
    summary.profiles++;
    const picked = list.reels.filter((r) => opt.includePinned || !r.pinned).slice(0, opt.reelsPerProfile);
    if (!picked.length) {
        return profileProblem(request, list.reels.length ? 'This profile only shows pinned reels, and includePinned is off.' : 'This profile has no reels that Instagram shows to logged-out visitors.');
    }
    const add = [];
    for (const r of picked) {
        if (!queueReel(add, r.shortcode, `https://www.instagram.com/reel/${r.shortcode}/`, { sourceInput, extra: { profile: username, pinned: r.pinned, playCount: r.playCount } })) break;
    }
    summary.reelsFromProfiles += add.length;
    if (add.length) await crawler.addRequests(add);
    progress.profileReels.push(...add.map((r) => [r.uniqueKey, r.url]));
    markDone(request.uniqueKey);
}

// The run fee is charged once, when the first reel page loads from Instagram, so a run that never
// reaches Instagram (browser or proxy failure, every page blocked) costs nothing.
let runFee;
const chargeRunFee = () => (runFee ??= Actor.getChargingManager().getChargedEventCount(EVENT_RUN) > 0
    ? Promise.resolve(true) // already charged, before the run was moved
    : Actor.charge({ eventName: EVENT_RUN }).then((r) => !(r?.eventChargeLimitReached && !r.chargedCount)));

async function pushFree(request, reason, extra = {}) {
    if (closed) return;
    summary.noTranscript++;
    await deliver(request, { ...base(request), found: false, ...extra, reason: `${reason} Not charged.`, ...tail(request) });
}

let crawler;

/** A reel page: its details, the transcript and the options, saved as one row. */
async function handlePage({ page, request, session, proxyInfo }) {
    if (done.has(request.uniqueKey)) return; // delivered just before the run was moved
    if (request.label === 'PROFILE') return handleProfile({ page, request, session });
    const { shortcode } = request.userData;
    await page.waitForFunction(() => {
        const h = document.documentElement.innerHTML;
        return h.includes('video_dash_manifest') || h.includes('"if_not_gated_logged_out":null') || h.includes('"media_type":1') || location.pathname.startsWith('/accounts/login');
    }, { timeout: 25_000, polling: 500 }).catch(() => {});
    if (new URL(page.url()).pathname.startsWith('/accounts/login')) {
        session?.retire();
        throw new Error('Instagram showed a login page');
    }
    const found = findMedia(await page.content(), shortcode);
    if (!found) {
        session?.markBad();
        throw new Error("the reel's data didn't load");
    }
    if (!(await chargeRunFee())) {
        summary.stoppedBecause = 'maximum cost per run (too low for the run fee)';
        await crawler.autoscaledPool?.abort();
        return;
    }
    summary.reels++;
    if (found.gated) return pushFree(request, "Instagram doesn't show this reel to logged-out visitors (a private account, or an age or region limit).");
    const details = reelDetails(found.media);
    if (!details.isVideo) { await settle(shortcode); return pushFree(request, 'This post is a photo, not a video, so there is nothing to transcribe.', details); }
    if (!details.hasAudio) { await settle(shortcode); return pushFree(request, 'This reel has no sound, so there is nothing to transcribe.', details); }
    const audioUrl = audioUrlFromDash(found.media.video_dash_manifest) ?? found.media.video_versions?.[0]?.url;
    if (!audioUrl) return pushFree(request, "Instagram didn't give a playable file for this reel.", details);

    const audio = await download(audioUrl, proxyInfo?.url);
    let t;
    try {
        t = await transcribeReel(audio, { language: opt.language, caption: details.caption, wordTimestamps: opt.includeWordTimestamps });
    } catch (err) {
        if (err instanceof TranscriptionLimitError) return pushFree(request, 'The speech-to-text service reached its limit for now; run this reel again later.', details);
        throw err;
    }
    if (t.noSpeech || isNoSpeech(t.text)) {
        await settle(shortcode);
        return pushFree(request, 'No speech in this reel (music or silence), so there is no transcript.', { ...details, durationSeconds: t.duration });
    }

    const wordCount = t.wordCount ?? t.text.split(/\s+/).filter(Boolean).length;
    const extras = {};
    if (opt.translateToEnglish && !/^en(glish)?$/i.test(String(t.language ?? ''))) {
        try {
            const tr = await translateToEnglish({ apiKey: groqKey, audio, text: t.text, segments: t.segments, language: t.language, caption: details.caption });
            extras.textEnglish = tr.text;
            extras.translationModel = tr.model;
        } catch (err) {
            const why = err instanceof TranscriptionLimitError ? "the Actor's daily limit for AI translations is used up for now" : 'the AI service had a problem';
            extras.textEnglish = null;
            extras.translationNote = `No English translation for this reel: ${why}. The transcript is complete and charged as usual.`;
            summary.withoutTranslation++;
            log.warning(`${shortcode}: no translation (${err.message}).`);
        }
    }
    let analysisModel;
    if (opt.analyze) {
        extras.analysis = null;
        try {
            const a = await analyze({ apiKey: groqKey, transcript: t.text, caption: details.caption, account: details.ownerUsername, sparingBest: opt.translateToEnglish });
            extras.analysis = a.analysis;
            analysisModel = a.model;
            if (!a.analysis) extras.analysisNote = "No AI breakdown for this reel: the AI's answer couldn't be read. The transcript is complete and charged as usual.";
        } catch (err) {
            const why = err instanceof TranscriptionLimitError ? "the Actor's daily limit for AI breakdowns is used up for now" : 'the AI service had a problem';
            extras.analysisNote = `No AI breakdown for this reel: ${why}. The transcript is complete and charged as usual.`;
            log.warning(`${shortcode}: no AI breakdown (${err.message}).`);
        }
    }
    const row = {
        ...base(request),
        found: true,
        ...details,
        durationSeconds: t.duration,
        language: t.language,
        wordCount,
        wordsPerMinute: wordsPerMinute(wordCount, t.segments),
        hook: hookFrom(t.segments),
        text: t.text,
        ...extras,
        ...(opt.includeSegments ? { segments: t.segments } : {}),
        ...(opt.includeWordTimestamps ? { words: t.words } : {}),
        ...(opt.includeSrt ? { srt: toSrt(t.segments) } : {}),
        transcriptSource: 'speech-to-text',
        model: t.model,
        ...(analysisModel ? { analysisModel } : {}),
        ...tail(request),
    };
    if (closed) return;
    const result = await deliver(request, row, EVENT_TRANSCRIPT);
    summary.transcripts++;
    summary.transcribedBy[t.model] = (summary.transcribedBy[t.model] ?? 0) + 1;
    if (opt.analyze && !extras.analysis) summary.withoutAnalysis++;
    summary.words += wordCount;
    summary.audioSeconds += t.duration ?? 0;
    // Remembered only once delivered: a row held back by the buyer's spending limit is tried again next time.
    if (!(result?.eventChargeLimitReached && !result?.chargedCount)) await settle(shortcode);
    if (result?.eventChargeLimitReached) {
        summary.stoppedBecause = 'maximum cost per run';
        await crawler.autoscaledPool?.abort();
    }
}

crawler = new PuppeteerCrawler({
    proxyConfiguration: await proxyConfig(),
    maxConcurrency: 3,
    maxRequestRetries: 2,
    navigationTimeoutSecs: 60,
    requestHandlerTimeoutSecs: 360,
    useSessionPool: true,
    persistCookiesPerSession: true,
    // One session at a time keeps one browser and one warm cache; a blocked session is retired for a new one.
    sessionPoolOptions: { maxPoolSize: 1 },
    launchContext: {
        useIncognitoPages: false,
        launchOptions: { headless: true, executablePath: process.env.CHROME_PATH || undefined, args: ['--disable-gpu', '--lang=en-US'] },
    },
    preNavigationHooks: [async ({ blockRequests }, gotoOptions) => {
        await blockRequests({ urlPatterns: BLOCKED });
        gotoOptions.waitUntil = 'domcontentloaded';
    }],
    async requestHandler(context) {
        await handlePage(context);
        await saveIfMoving();
    },
    async failedRequestHandler({ request }, error) {
        if (closed) return;
        if (request.label === 'PROFILE') {
            return profileProblem(request, `Couldn't read this profile's reels from Instagram (${error.message}); it may be private. Try it again later.`);
        }
        summary.errors++;
        await deliver(request, { ...base(request), found: false, reason: `Couldn't read this reel from Instagram: ${error.message}. Not charged; try it again later.`, ...tail(request) });
        await saveIfMoving();
    },
});

if (requests.length || profileRequests.length) {
    const crawl = crawler.run([...requests, ...profileRequests]);
    if (stops) {
        const at = (ms) => new Promise((resolve) => { setTimeout(resolve, Math.max(ms - Date.now(), 0)).unref(); });
        at(stops.softAt).then(() => { timeRanOut = true; crawler.stop("Close to the run's time limit: finishing the reels in progress and starting no more."); });
        await Promise.race([crawl, at(stops.hardAt)]);
    } else {
        await crawl;
    }
    closed = true;
    await Promise.allSettled([...delivering]);
    await new Promise(setImmediate); // lets those reels update the totals
}
await saveSeen(true);

// What the time limit left undone, as a ready input for a new run.
const reelsLeft = timeRanOut ? [...queued].filter(([shortcode]) => !done.has(shortcode)).map(([, url]) => url) : [];
const profilesLeft = timeRanOut ? [...seenProfiles].filter((username) => !done.has(`profile:${username}`)) : [];
const leftText = [reelsLeft.length && `${reelsLeft.length} reel(s)`, profilesLeft.length && `${profilesLeft.length} profile(s)`].filter(Boolean).join(' and ');
if (leftText) {
    summary.stoppedBecause = "the run's time limit";
    summary.reelsLeft = reelsLeft.length;
    const allowance = opt.maxReels - (queued.size - reelsLeft.length);
    await Actor.setValue('REMAINING', remainingInput(input, { reels: reelsLeft, profiles: profilesLeft, reelsPerProfile: opt.reelsPerProfile, allowance }));
    await Actor.pushData({
        rowType: 'note',
        title: `Stopped at the time limit: ${leftText} left (not charged)`,
        note: "The run finished cleanly just before its time limit, so every row above is complete. To do the rest, open this run's key-value store, copy the record REMAINING and start a new run with it as the JSON input, or give the run a longer time limit.",
        reelsLeft: reelsLeft.length,
        ...(profilesLeft.length ? { profilesLeft: profilesLeft.length } : {}),
        scrapedAt,
    });
}

await Actor.setValue('SUMMARY', { ...summary, audioMinutes: Math.round(summary.audioSeconds / 6) / 10, scrapedAt });
if (opt.onlyNew && summary.skippedAsSeen && !summary.reels && !summary.errors && !leftText) {
    await Actor.pushData({ rowType: 'note', title: 'No new reels (not charged)', note: `All ${summary.skippedAsSeen} reel(s) found were transcribed or checked by an earlier run, so nothing was opened or charged.`, seenList: opt.seenListName || SEEN_STORE, scrapedAt });
} else if (!requests.length && !profileRequests.length && !summary.errors) {
    await Actor.pushData({ rowType: 'note', title: 'No reels in this run (not charged)', note: 'Add reel links to "reels", like https://www.instagram.com/reel/ABC123xyz/, or profiles to "profiles", like hubermanlab.', scrapedAt });
}
await Actor.setStatusMessage(
    `${summary.transcripts} transcript(s) from ${summary.reels} reel(s)`
    + `${summary.profiles ? ` (${summary.reelsFromProfiles} found on ${summary.profiles} profile(s))` : ''}`
    + `${summary.reelsFromDataset ? ` (${summary.reelsFromDataset} from the dataset)` : ''}`
    + `${summary.skippedAsSeen ? `; ${summary.skippedAsSeen} skipped as done before` : ''}`
    + `${summary.withoutAnalysis ? `; ${summary.withoutAnalysis} without the AI breakdown (see analysisNote)` : ''}`
    + `${summary.withoutTranslation ? `; ${summary.withoutTranslation} without a translation (see translationNote)` : ''}`
    + `${summary.noTranscript ? `; ${summary.noTranscript} without a transcript (free)` : ''}`
    + `${summary.errors ? `; ${summary.errors} problem(s), see the uncharged rows` : ''}`
    + `${summary.stoppedBecause ? `; stopped at ${summary.stoppedBecause}` : ''}${leftText ? ` with ${leftText} left (not charged; see the last row)` : ''}.`,
    { isStatusMessageTerminal: true },
);
await Actor.exit();
