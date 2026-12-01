// Speech-to-text through Groq's Whisper API (OpenAI-compatible). The key comes from the GROQ_API_KEY environment variable.

export const MODEL = 'whisper-large-v3-turbo';
const ENDPOINT = 'https://api.groq.com/openai/v1/audio/transcriptions';

/** Groq's rate limit stayed in force longer than this run can wait. */
export class TranscriptionLimitError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Seconds to wait from a 429 answer: retry-after, else Groq's reset header ("7.66s", "2m59.56s"), else 10 s. */
export function waitSeconds(headers) {
    const ra = Number(headers.get('retry-after'));
    if (Number.isFinite(ra) && ra > 0) return ra;
    const reset = headers.get('x-ratelimit-reset-audio-seconds') || headers.get('x-ratelimit-reset-requests') || '';
    const m = reset.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?$/);
    if (m && reset) return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
    return 10;
}

/**
 * @param {Buffer} audio the audio file (m4a/mp4 works)
 * @param {{ apiKey: string, language?: string, maxWaitMs?: number }} o
 * @returns {Promise<{ text: string, language: string|null, duration: number|null, segments: {start:number,end:number,text:string}[] }>}
 */
export async function transcribe(audio, { apiKey, language, maxWaitMs = 90_000 }) {
    let waited = 0;
    for (let attempt = 1; attempt <= 6; attempt++) {
        const form = new FormData();
        form.append('file', new Blob([audio], { type: 'audio/mp4' }), 'audio.m4a');
        form.append('model', MODEL);
        form.append('response_format', 'verbose_json');
        if (language) form.append('language', language);
        let res;
        try {
            res = await fetch(ENDPOINT, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form, signal: AbortSignal.timeout(120_000) });
        } catch (err) {
            if (attempt === 6) throw new Error(`speech-to-text request failed: ${err.message}`);
            await sleep(2000 * attempt);
            continue;
        }
        if (res.ok) {
            const j = await res.json();
            return {
                text: String(j.text ?? '').trim(),
                language: j.language ?? null,
                duration: Number.isFinite(j.duration) ? Math.round(j.duration * 10) / 10 : null,
                segments: (j.segments ?? []).map((s) => ({ start: Math.round(s.start * 100) / 100, end: Math.round(s.end * 100) / 100, text: String(s.text ?? '').trim() })).filter((s) => s.text),
            };
        }
        const body = await res.text().catch(() => '');
        if (res.status === 429) {
            const ms = Math.ceil(waitSeconds(res.headers) * 1000) + 500;
            if (waited + ms > maxWaitMs) throw new TranscriptionLimitError('The speech-to-text service is at its rate limit');
            waited += ms;
            await sleep(ms);
            continue;
        }
        if (res.status >= 500 && attempt < 6) { await sleep(2000 * attempt); continue; }
        throw new Error(`speech-to-text answered ${res.status}: ${body.slice(0, 160)}`);
    }
    throw new Error('speech-to-text failed after several tries');
}
