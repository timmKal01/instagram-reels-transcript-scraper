// Which service transcribes a reel: Deepgram first, Whisper on Groq when Deepgram can't.
import { deepgramTranscribe, deepgramInLanguage, DeepgramUnavailable, DEEPGRAM_MODEL } from './deepgram.js';
import { transcribe, MODEL as WHISPER_MODEL } from './groq.js';

/**
 * Returns transcribeReel(audio, { language, caption, wordTimestamps }), which gives the transcript plus `model`,
 * or { noSpeech: true }. Throws TranscriptionLimitError when Whisper was needed and is at its limit.
 */
export function createTranscriber({ deepgramKey, groqKey, warn = () => {} }) {
    let deepgramOff = !deepgramKey;
    return async function transcribeReel(audio, { language, caption, wordTimestamps = false } = {}) {
        let unsure = false;
        if (!deepgramOff) {
            try {
                const t = await deepgramTranscribe(audio, { apiKey: deepgramKey, language, caption });
                if (t.noSpeech || !t.unsure) return { ...t, model: DEEPGRAM_MODEL };
                if (!groqKey) return { noSpeech: true, duration: t.duration, model: DEEPGRAM_MODEL };
                unsure = true;
            } catch (err) {
                if (!(err instanceof DeepgramUnavailable) || !groqKey) throw err;
                if (err.lasting) deepgramOff = true;
                warn(`${err.message}. Using Whisper instead${err.lasting ? ' for the rest of this run' : ''}.`);
            }
        }
        const w = await transcribe(audio, { apiKey: groqKey, language, wordTimestamps, maxWaitMs: 60_000 });
        if (unsure) {
            // Whisper names more languages, but Nova-3 writes them better once told (clearly so for Swahili).
            const told = await deepgramInLanguage(audio, { apiKey: deepgramKey, languageName: w.language }).catch(() => null);
            if (told) return { ...told, model: DEEPGRAM_MODEL };
        }
        return { ...w, model: WHISPER_MODEL };
    };
}
