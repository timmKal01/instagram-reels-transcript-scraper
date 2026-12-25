// Reel links, and the data Instagram puts in a logged-out reel page. Pure functions, no network.

/** A reel or video-post link → { shortcode, url }, or null when it isn't one. */
export function parseReel(input) {
    const s = String(input ?? '').trim();
    if (!s) return null;
    let u;
    try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
    if (!/(^|\.)instagram\.com$/i.test(u.hostname) && !/(^|\.)instagr\.am$/i.test(u.hostname)) return null;
    const m = u.pathname.match(/^\/(?:[A-Za-z0-9._]+\/)?(reels?|p|tv)\/([A-Za-z0-9_-]{5,60})/);
    if (!m) return null;
    const kind = m[1] === 'p' ? 'p' : 'reel';
    return { shortcode: m[2], url: `https://www.instagram.com/${kind}/${m[2]}/` };
}

// First path parts on instagram.com that are pages, not accounts.
const NOT_ACCOUNTS = new Set(['reel', 'reels', 'p', 'tv', 'explore', 'accounts', 'stories', 'direct', 'about', 'developer', 'legal',
    'privacy', 'terms', 'web', 'api', 'graphql', 'challenge', 'emails', 'session', 'login', 'signup', 'oauth', 'static', 'www', 'instagram.com']);
const HANDLE = /^[A-Za-z0-9._]{1,30}$/;

/**
 * A public profile from a handle ("hubermanlab", "@hubermanlab") or a profile link
 * (https://www.instagram.com/hubermanlab/, .../hubermanlab/reels/, with or without ?igsh=), or null.
 * Its URL is the profile's reels tab, which lists the newest reels.
 */
export function parseProfile(input) {
    const s = String(input ?? '').trim();
    if (!s) return null;
    let name;
    if (/^https?:\/\//i.test(s) || s.includes('/') || /instagram\.com|instagr\.am/i.test(s)) {
        let u;
        try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
        if (!/(^|\.)instagram\.com$/i.test(u.hostname)) return null;
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts.length < 1 || parts.length > 2 || (parts[1] && parts[1].toLowerCase() !== 'reels')) return null;
        name = parts[0];
    } else {
        name = s.replace(/^@/, '');
    }
    if (!HANDLE.test(name) || NOT_ACCOUNTS.has(name.toLowerCase())) return null;
    const username = name.toLowerCase();
    return { username, url: `https://www.instagram.com/${username}/reels/` };
}

/**
 * The reels a profile's reels tab lists for logged-out visitors (up to 12, pinned ones first), in page order.
 * @returns {{ found: boolean, reels: { shortcode: string, pinned: boolean, playCount: number|null }[] }}
 *   found: the list was on the page (it can still be empty).
 */
export function profileReels(html) {
    const reels = [];
    let found = false;
    for (const m of String(html ?? '').matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
        if (!m[1].includes('polaris_clips_connection')) continue;
        let json;
        try { json = JSON.parse(m[1]); } catch { continue; }
        const conn = walk(json, (o) => (o.polaris_clips_connection && typeof o.polaris_clips_connection === 'object' ? o.polaris_clips_connection : undefined));
        if (!conn) continue;
        found = true;
        for (const e of conn.edges ?? []) {
            const n = e?.node;
            if (!n?.code || reels.some((r) => r.shortcode === n.code)) continue;
            reels.push({
                shortcode: n.code,
                pinned: Array.isArray(n.clips_tab_pinned_user_ids) && n.clips_tab_pinned_user_ids.length > 0,
                playCount: Number.isFinite(n.play_count) ? n.play_count : null,
            });
        }
    }
    return { found, reels };
}

const count = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);

/**
 * A reel from one row of another Actor's dataset (Apify's Instagram Scraper, Instagram Reel Scraper and similar):
 * the shortcode from shortCode/shortcode/code or a post link in url/postUrl/reelUrl. Rows typed as photos or
 * carousels come back with notVideo, so they can be skipped without opening them. Null when the row has no reel.
 * @returns {{ shortcode: string, url: string, notVideo: boolean, playCount: number|null, profile: string|null } | null}
 */
export function reelFromDatasetItem(item) {
    if (!item || typeof item !== 'object') return null;
    let link = null;
    for (const u of [item.url, item.postUrl, item.reelUrl, item.link]) {
        if (typeof u === 'string' && (link = parseReel(u))) break;
    }
    const code = [item.shortCode, item.shortcode, item.code].find((c) => typeof c === 'string' && /^[A-Za-z0-9_-]{5,60}$/.test(c));
    const shortcode = code ?? link?.shortcode;
    if (!shortcode) return null;
    const type = String(item.type ?? item.mediaType ?? '').toLowerCase();
    const product = String(item.productType ?? item.product_type ?? '').toLowerCase();
    const flag = item.isVideo ?? item.is_video;
    const video = product === 'clips' || /video/.test(type) || flag === true || Boolean(item.videoUrl);
    const typed = Boolean(type || product) || typeof flag === 'boolean';
    return {
        shortcode,
        // Reels and videos open as /reel/ pages; a row with no type keeps the kind of link it gave.
        url: video || !link || link.shortcode !== shortcode ? `https://www.instagram.com/reel/${shortcode}/` : link.url,
        notVideo: typed && !video,
        playCount: count(item.videoPlayCount ?? item.playCount ?? item.videoViewCount ?? item.plays),
        profile: typeof item.ownerUsername === 'string' ? item.ownerUsername : null,
    };
}

/** "missing" when Instagram says the profile isn't available, "private" for a private account, else null. */
export function profileState(html, title = '') {
    const h = String(html ?? '');
    if (/isn't available/i.test(title) || h.includes('PolarisErrorRoot')) return 'missing';
    if (h.includes('"is_private":true')) return 'private';
    return null;
}

function walk(node, visit, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 60) return undefined;
    const hit = visit(node);
    if (hit !== undefined) return hit;
    for (const v of Object.values(node)) {
        const r = walk(v, visit, depth + 1);
        if (r !== undefined) return r;
    }
    return undefined;
}

/**
 * Finds the reel in the page's embedded JSON.
 * @returns {{ media: object } | { gated: true } | null} gated: Instagram hides it from logged-out visitors
 *   (private account, age or region limit); null: the data isn't on the page (yet).
 */
export function findMedia(html, shortcode) {
    const scripts = [...String(html ?? '').matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    let gated = false;
    for (const text of scripts) {
        if (!text.includes('xig_polaris_media') && !text.includes('video_dash_manifest')) continue;
        let json;
        try { json = JSON.parse(text); } catch { continue; }
        const media = walk(json, (o) => (o.code === shortcode && ('video_dash_manifest' in o || 'media_type' in o) ? o : undefined));
        if (media) return { media };
        const polaris = walk(json, (o) => ('xig_polaris_media' in o ? o.xig_polaris_media : undefined));
        if (polaris && polaris.if_not_gated_logged_out === null) gated = true;
    }
    return gated ? { gated: true } : null;
}

/** The audio-only track from a DASH manifest (lowest bitrate is plenty for speech-to-text), or null. */
export function audioUrlFromDash(manifest) {
    const xml = String(manifest ?? '');
    const set = xml.match(/<AdaptationSet[^>]*contentType="audio"[\s\S]*?<\/AdaptationSet>/);
    if (!set) return null;
    const reps = [...set[0].matchAll(/<Representation\b([^>]*)>([\s\S]*?)<\/Representation>/g)]
        .map((m) => ({ bw: Number((m[1].match(/bandwidth="(\d+)"/) || [])[1]) || Infinity, url: (m[2].match(/<BaseURL>([^<]+)<\/BaseURL>/) || [])[1] }))
        .filter((r) => r.url)
        .sort((a, b) => a.bw - b.bw);
    const url = reps[0]?.url ?? (set[0].match(/<BaseURL>([^<]+)<\/BaseURL>/) || [])[1];
    return url ? url.replace(/&amp;/g, '&') : null;
}

const iso = (seconds) => (Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null);

/** The reel's details for the output row (everything Instagram shows logged out, except the transcript). */
export function reelDetails(media) {
    const caption = media.caption?.text ?? null;
    const countsHidden = media.like_and_view_counts_disabled === true;
    return {
        shortcode: media.code,
        ownerUsername: media.user?.username ?? null,
        ownerFullName: media.user?.full_name || null,
        ownerVerified: media.user?.is_verified ?? null,
        caption,
        hashtags: caption ? [...new Set([...caption.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]))] : [],
        mentions: caption ? [...new Set([...caption.matchAll(/@([A-Za-z0-9._]+)/g)].map((m) => m[1].replace(/\.$/, '')))] : [],
        postedAt: iso(media.taken_at),
        likeCount: countsHidden ? null : media.like_count ?? null,
        commentCount: media.comment_count ?? null,
        location: media.location?.name ?? null,
        isVideo: Boolean(media.video_dash_manifest || media.video_versions?.length),
        hasAudio: media.has_audio !== false,
        width: media.original_width ?? null,
        height: media.original_height ?? null,
        thumbnailUrl: media.display_uri ?? media.image_versions2?.candidates?.[0]?.url ?? null,
        altText: media.accessibility_caption ?? null,
    };
}

/** Whisper's answer for a reel with no speech (music, silence) is a word or two like "Music" or ".". */
export function isNoSpeech(text) {
    const words = String(text ?? '').replace(/[[\]().,!?♪♫]/g, ' ').split(/\s+/).filter(Boolean);
    if (words.length === 0) return true;
    return words.length <= 3 && words.every((w) => /^(music|applause|silence|laughter|noise|the|you|thanks?|bye)$/i.test(w));
}

/** The hook: what's said in roughly the first 5 seconds, finished to the end of that sentence when it ends soon after. */
export function hookFrom(segments) {
    const first = segments.filter((s) => s.start < 5);
    if (!first.length) return segments[0]?.text ?? null;
    // A pause after the first word or two isn't the hook yet: take the next phrase too.
    while (first.length < segments.length && first.map((s) => s.text).join(' ').length < 12) first.push(segments[first.length]);
    let text = first.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim();
    // Cut at the end of the first sentence that is more than a "Hi.".
    const end = [...text.matchAll(/[.!?](?=\s|$)/g)].map((m) => m.index).find((i) => i >= 8);
    if (end !== undefined && end < text.length - 1) text = text.slice(0, end + 1);
    return text.slice(0, 300) || null;
}

/** Speaking pace over the time someone is actually talking (first segment start to last segment end). */
export function wordsPerMinute(wordCount, segments) {
    if (!segments.length || !wordCount) return null;
    const minutes = (segments[segments.length - 1].end - segments[0].start) / 60;
    return minutes > 0.05 ? Math.round(wordCount / minutes) : null;
}

function srtTime(seconds) {
    const ms = Math.max(0, Math.round(seconds * 1000));
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor((ms % 3_600_000) / 60_000))}:${pad(Math.floor((ms % 60_000) / 1000))},${pad(ms % 1000, 3)}`;
}

/** Segments ({ start, end, text } in seconds) as an SRT subtitle file. */
export function toSrt(segments) {
    return segments.map((s, i) => `${i + 1}\n${srtTime(s.start)} --> ${srtTime(Math.max(s.end, s.start))}\n${s.text}\n`).join('\n');
}
