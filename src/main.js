import { Actor, log } from 'apify';
import { PuppeteerCrawler } from 'crawlee';
import { ProxyAgent } from 'undici';
import { parseReel, findMedia, audioUrlFromDash, reelDetails, isNoSpeech, toSrt, hookFrom, wordsPerMinute } from './reel.js';
import { transcribe, translateToEnglish, analyze, TranscriptionLimitError, MODEL, ANALYSIS_MODEL } from './groq.js';

await Actor.init();

/** Must match the event names in this Actor's pay-per-event pricing on Apify. */
const EVENT_TRANSCRIPT = 'reel-transcript';
const EVENT_RUN = 'run-start';
const EXAMPLE_REELS = ['https://www.instagram.com/reel/DgYYtoZSGsM/'];
const MAX_REELS = [100, 1000];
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
    const entries = asList(input.reels);
    return {
        entries: entries.length ? entries : EXAMPLE_REELS,
        usedExample: !entries.length,
        maxReels,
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
const apiKey = process.env.GROQ_API_KEY;
if (opt.error || !apiKey) {
    // Unusable input ends with one uncharged row saying what to change, not a failed run.
    const error = opt.error ?? 'Speech-to-text is not configured for this Actor (GROQ_API_KEY is missing). Nothing was charged.';
    await Actor.pushData({ rowType: 'error', title: "Couldn't start (not charged)", error, scrapedAt });
    await Actor.setStatusMessage(`Nothing done or charged: ${error}`, { isStatusMessageTerminal: true });
    await Actor.exit();
}
if (opt.usedExample) log.info(`No reels given, so this run uses the example: ${EXAMPLE_REELS.join(', ')}.`);

const summary = { reels: 0, transcripts: 0, noTranscript: 0, errors: 0, audioSeconds: 0, words: 0, stoppedBecause: null };
const requests = [];
const seen = new Set();
for (const entry of opt.entries) {
    const reel = parseReel(entry);
    if (!reel) {
        summary.errors++;
        await Actor.pushData({ rowType: 'error', title: `${entry}: skipped (not charged)`, sourceInput: entry, error: 'Not an Instagram reel or video-post link. Use links like https://www.instagram.com/reel/ABC123xyz/.', scrapedAt });
        continue;
    }
    if (seen.has(reel.shortcode)) continue;
    seen.add(reel.shortcode);
    if (requests.length >= opt.maxReels) { summary.stoppedBecause = `maxReels (${opt.maxReels})`; break; }
    requests.push({ url: reel.url, uniqueKey: reel.shortcode, userData: { shortcode: reel.shortcode, sourceInput: entry } });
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
const tail = (request) => ({ sourceInput: request.userData.sourceInput, ...(opt.usedExample ? { exampleInput: true } : {}), scrapedAt });

// The run fee is charged once, when the first reel page loads from Instagram, so a run that never
// reaches Instagram (browser or proxy failure, every page blocked) costs nothing.
let runFee;
const chargeRunFee = () => (runFee ??= Actor.charge({ eventName: EVENT_RUN }).then((r) => !(r?.eventChargeLimitReached && !r.chargedCount)));

async function pushFree(request, reason, extra = {}) {
    summary.noTranscript++;
    await Actor.pushData({ ...base(request), found: false, ...extra, reason: `${reason} Not charged.`, ...tail(request) });
}

let crawler;
crawler = new PuppeteerCrawler({
    proxyConfiguration: await proxyConfig(),
    maxConcurrency: 3,
    maxRequestRetries: 2,
    navigationTimeoutSecs: 60,
    requestHandlerTimeoutSecs: 180,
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
    async requestHandler({ page, request, session, proxyInfo }) {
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
        if (!details.isVideo) return pushFree(request, 'This post is a photo, not a video, so there is nothing to transcribe.', details);
        if (!details.hasAudio) return pushFree(request, 'This reel has no sound, so there is nothing to transcribe.', details);
        const audioUrl = audioUrlFromDash(found.media.video_dash_manifest) ?? found.media.video_versions?.[0]?.url;
        if (!audioUrl) return pushFree(request, "Instagram didn't give a playable file for this reel.", details);

        const audio = await download(audioUrl, proxyInfo?.url);
        let t;
        try {
            t = await transcribe(audio, { apiKey, language: opt.language, wordTimestamps: opt.includeWordTimestamps });
        } catch (err) {
            if (err instanceof TranscriptionLimitError) return pushFree(request, 'The speech-to-text service reached its limit for now; run this reel again later.', details);
            throw err;
        }
        if (isNoSpeech(t.text)) return pushFree(request, 'No speech in this reel (music or silence), so there is no transcript.', { ...details, durationSeconds: t.duration });

        const wordCount = t.text.split(/\s+/).filter(Boolean).length;
        const extras = {};
        if (opt.translateToEnglish && !/^en(glish)?$/i.test(String(t.language ?? ''))) {
            try { extras.textEnglish = await translateToEnglish(audio, { apiKey }); } catch (err) { extras.translationNote = `Translation unavailable: ${err.message}`; }
        }
        if (opt.analyze) {
            try {
                extras.analysis = await analyze({ apiKey, transcript: t.text, caption: details.caption, account: details.ownerUsername });
                if (!extras.analysis) extras.analysisNote = "The AI breakdown couldn't be read this time; the transcript is complete.";
            } catch (err) {
                extras.analysis = null;
                extras.analysisNote = `AI breakdown unavailable: ${err.message}. The transcript is complete.`;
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
            model: MODEL,
            ...(opt.analyze ? { analysisModel: ANALYSIS_MODEL } : {}),
            ...tail(request),
        };
        const result = await Actor.pushData(row, EVENT_TRANSCRIPT);
        summary.transcripts++;
        summary.words += wordCount;
        summary.audioSeconds += t.duration ?? 0;
        if (result?.eventChargeLimitReached) {
            summary.stoppedBecause = 'maximum cost per run';
            await crawler.autoscaledPool?.abort();
        }
    },
    async failedRequestHandler({ request }, error) {
        summary.errors++;
        await Actor.pushData({ ...base(request), found: false, reason: `Couldn't read this reel from Instagram: ${error.message}. Not charged; try it again later.`, ...tail(request) });
    },
});

if (requests.length) await crawler.run(requests);

await Actor.setValue('SUMMARY', { ...summary, audioMinutes: Math.round(summary.audioSeconds / 6) / 10, scrapedAt });
if (!requests.length && !summary.errors) {
    await Actor.pushData({ rowType: 'note', title: 'No reels in this run (not charged)', note: 'Add reel links to "reels", like https://www.instagram.com/reel/ABC123xyz/.', scrapedAt });
}
await Actor.setStatusMessage(
    `${summary.transcripts} transcript(s) from ${summary.reels} reel(s)`
    + `${summary.noTranscript ? `; ${summary.noTranscript} without a transcript (free)` : ''}`
    + `${summary.errors ? `; ${summary.errors} problem(s), see the uncharged rows` : ''}`
    + `${summary.stoppedBecause ? `; stopped at ${summary.stoppedBecause}` : ''}.`,
    { isStatusMessageTerminal: true },
);
await Actor.exit();
