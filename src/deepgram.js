// Speech-to-text through Deepgram Nova-3. The key comes from the DEEPGRAM_API_KEY environment variable.
// Audio is sent with mip_opt_out, so Deepgram doesn't keep it to train its models.

export const DEEPGRAM_MODEL = 'nova-3';
const ENDPOINT = 'https://api.deepgram.com/v1/listen';

/** Deepgram can't be used right now. `lasting` means not for the rest of this run either (key refused, credit used up). */
export class DeepgramUnavailable extends Error {
    constructor(message, lasting = false) { super(message); this.lasting = lasting; }
}

// Below these, a transcript was wrong in tests (Swahili read as Hebrew scored 0.64; right ones scored 0.91 or more).
const MIN_LANGUAGE_CONFIDENCE = 0.6;
const MIN_WORD_CONFIDENCE = 0.8;
// Smart formatting (numbers as digits, dates, money) breaks these: Japanese 十分 "enough" came back as 10分 "10 minutes".
const NO_SMART_FORMAT = new Set(['ja', 'zh', 'ko', 'th', 'ar', 'fa', 'ur', 'he']);
// Written without spaces between words.
const NO_SPACES = new Set(['ja', 'zh', 'th']);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (n) => Math.round(n * 100) / 100;
const base = (code) => String(code ?? '').toLowerCase().split('-')[0];

/** "es" or "es-419" to "Spanish", the same names Whisper gives. */
export function languageName(code) {
    if (!base(code)) return null;
    try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(base(code)); } catch { return String(code); }
}

/** Words joined the way the language is written: no spaces in Japanese, Chinese and Thai, except between Latin words. */
export function joinWords(words, language) {
    if (!NO_SPACES.has(base(language))) return words.join(' ');
    return words.reduce((out, w) => out + (/[A-Za-z]$/.test(out) && /^[A-Za-z]/.test(w) ? ' ' : '') + w, '');
}

/** Subtitle-sized phrases from word timings: cut at sentence ends, pauses, and before a phrase gets too long. */
export function segmentsFromWords(words, language) {
    const maxChars = NO_SPACES.has(base(language)) ? 30 : 90;
    const out = [];
    let cur = [];
    words.forEach((w, i) => {
        cur.push(w);
        const text = joinWords(cur.map((x) => x.word), language);
        const next = words[i + 1];
        const span = w.end - cur[0].start;
        const sentenceEnd = /[.!?。！？।۔؟…]["'”’»)]*$/.test(w.word) && (span >= 1 || text.length >= 15);
        const clauseEnd = /[,;:、،，]$/.test(w.word) && text.length >= maxChars * 0.65;
        if (!next || sentenceEnd || clauseEnd || next.start - w.end >= 0.8 || span >= 7 || text.length + next.word.length >= maxChars) {
            out.push({ start: cur[0].start, end: w.end, text });
            cur = [];
        }
    });
    return out;
}

/** One Deepgram request, retried on a busy or failing server. Throws DeepgramUnavailable when it can't answer. */
async function listen(audio, apiKey, params) {
    const url = `${ENDPOINT}?${new URLSearchParams({ model: DEEPGRAM_MODEL, mip_opt_out: 'true', ...params })}`;
    for (let attempt = 1; ; attempt++) {
        let res;
        let body;
        try {
            res = await fetch(url, {
                method: 'POST',
                headers: { Authorization: `Token ${apiKey}`, 'Content-Type': 'audio/mp4' },
                body: audio,
                signal: AbortSignal.timeout(60_000),
            });
            body = await res.text();
        } catch (err) {
            if (attempt >= 2) throw new DeepgramUnavailable(`Deepgram request failed: ${err.message}`);
            await sleep(1500);
            continue;
        }
        if (res.ok) {
            let j;
            try { j = JSON.parse(body); } catch { throw new DeepgramUnavailable("Deepgram's answer couldn't be read"); }
            return readAnswer(j, params);
        }
        if ([401, 402, 403].includes(res.status)) throw new DeepgramUnavailable(`Deepgram answered ${res.status} (key refused or credit used up)`, true);
        if ((res.status === 429 || res.status >= 500) && attempt < 4) { await sleep(1000 * attempt); continue; }
        throw new DeepgramUnavailable(`Deepgram answered ${res.status}: ${body.slice(0, 160)}`);
    }
}

/** Deepgram's JSON as { text, language, languageConfidence, confidence, duration, words }. */
export function readAnswer(j, params = {}) {
    const channel = j?.results?.channels?.[0] ?? {};
    const alt = channel.alternatives?.[0] ?? {};
    const raw = (alt.words ?? []).filter((w) => String(w.punctuated_word ?? w.word ?? '').trim());
    const words = raw.map((w) => ({ word: String(w.punctuated_word ?? w.word).trim(), start: r2(w.start), end: r2(w.end) }));
    let language = channel.detected_language ?? params.language ?? null;
    if (params.language === 'multi') {
        // Each word carries its language here; the most common one is the reel's.
        const counts = {};
        for (const w of raw) if (w.language) counts[w.language] = (counts[w.language] ?? 0) + 1;
        language = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? alt.languages?.[0] ?? null;
    }
    const duration = j?.metadata?.duration;
    return {
        text: String(alt.transcript ?? '').replace(/\s+/g, ' ').trim(),
        language,
        languageConfidence: channel.language_confidence ?? null,
        confidence: raw.length ? raw.reduce((s, w) => s + (w.confidence ?? 0), 0) / raw.length : 0,
        duration: Number.isFinite(duration) ? Math.round(duration * 10) / 10 : null,
        words,
    };
}

const formatFor = (language) => (NO_SMART_FORMAT.has(base(language)) ? { punctuate: 'true' } : { smart_format: 'true' });
const isUrduCaption = (caption) => /[\u0600-\u06FF]/.test(caption ?? '') && !/[\u0900-\u097F]/.test(caption ?? '');

const done = (a) => ({
    text: a.text,
    language: languageName(a.language),
    duration: a.duration,
    segments: segmentsFromWords(a.words, a.language),
    words: a.words,
    ...(NO_SPACES.has(base(a.language)) ? { wordCount: a.words.length } : {}),
});

// Languages Nova-3 transcribes when told, but its detection misses. Keyed by the name Whisper gives them.
const TOLD_ONLY = Object.fromEntries(['af', 'am', 'ar', 'as', 'az', 'be', 'bn', 'bs', 'cy', 'eu', 'fa', 'gl', 'gu', 'ha', 'he', 'hr', 'hy', 'is',
    'ka', 'kk', 'kn', 'lg', 'mk', 'ml', 'mn', 'mr', 'ne', 'pa', 'ps', 'si', 'sl', 'sq', 'sr', 'sw', 'ta', 'te', 'tl', 'ur', 'uz', 'yo', 'zu'].map((c) => [languageName(c), c]));

/** Transcribes in a language another model named, or returns null when Nova-3 doesn't know it or isn't sure of the words. */
export async function deepgramInLanguage(audio, { apiKey, languageName: name }) {
    const language = TOLD_ONLY[name];
    if (!language) return null;
    const a = await listen(audio, apiKey, { language, ...formatFor(language) });
    return a.words.length && a.confidence >= MIN_WORD_CONFIDENCE ? done(a) : null;
}

/**
 * Transcribes one reel. Returns the transcript, or { noSpeech: true }, or { unsure: true } when Deepgram heard
 * speech in a language it can't place, so another model should try.
 * @param {Buffer} audio
 * @param {{ apiKey: string, language?: string|null, caption?: string|null }} o
 */
export async function deepgramTranscribe(audio, { apiKey, language, caption }) {
    if (language) {
        const given = await listen(audio, apiKey, { language, ...formatFor(language) });
        if (given.words.length) return done(given);
        // Nothing heard in that language: the reel may be in another one, so detect it below.
    }

    const detected = await listen(audio, apiKey, { detect_language: 'true', smart_format: 'true' });
    if (detected.words.length && detected.languageConfidence >= MIN_LANGUAGE_CONFIDENCE && detected.confidence >= MIN_WORD_CONFIDENCE) {
        // Spoken Urdu is detected as Hindi and written in Hindi script; the caption's script tells them apart.
        const better = base(detected.language) === 'hi' && isUrduCaption(caption) ? 'ur' : detected.language;
        if (NO_SMART_FORMAT.has(base(better))) {
            const again = await listen(audio, apiKey, { language: better, ...formatFor(better) });
            if (again.words.length) return done(again);
        }
        return done(detected);
    }

    // Detection covers 35 languages. The multilingual mode knows more (Arabic, Hebrew, Persian...).
    const multi = await listen(audio, apiKey, { language: 'multi', smart_format: 'true' });
    if (multi.words.length && multi.confidence >= MIN_WORD_CONFIDENCE) return done(multi);
    if (!multi.words.length && !detected.words.length) return { noSpeech: true, duration: multi.duration ?? detected.duration };
    return { unsure: true, duration: multi.duration ?? detected.duration };
}
