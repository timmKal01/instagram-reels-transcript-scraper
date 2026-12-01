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
    return words.length <= 2 && words.every((w) => /^(music|applause|silence|laughter|noise|you|thanks?|bye)$/i.test(w));
}

/** The hook: what's said in roughly the first 5 seconds, finished to the end of that sentence when it ends soon after. */
export function hookFrom(segments) {
    const first = segments.filter((s) => s.start < 5);
    if (!first.length) return segments[0]?.text ?? null;
    let text = first.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim();
    const end = text.search(/[.!?](\s|$)/);
    if (end > 0 && end < text.length - 1) text = text.slice(0, end + 1);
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
