import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { segmentsFromWords, joinWords, languageName, readAnswer } from '../src/deepgram.js';
import { createTranscriber } from '../src/speech.js';
import { analyze, translateToEnglish, splitForTranslation, resetAnalysisLimits, ANALYSIS_MODELS, TranscriptionLimitError } from '../src/groq.js';

const realFetch = globalThis.fetch;
let calls;
/** Answers each request with handler({ url, params, body }); records them in `calls`. */
function mockFetch(handler) {
    globalThis.fetch = async (url, init) => {
        const u = new URL(url);
        const call = { host: u.hostname, path: u.pathname, params: Object.fromEntries(u.searchParams), body: typeof init.body === 'string' ? JSON.parse(init.body) : null };
        calls.push(call);
        const { status = 200, json = {}, headers = {} } = handler(call) ?? {};
        return new Response(JSON.stringify(json), { status, headers });
    };
}
beforeEach(() => { calls = []; resetAnalysisLimits(); });
afterEach(() => { globalThis.fetch = realFetch; });

const say = (text, { step = 0.4, confidence = 0.98, language } = {}) => text.split(' ').map((w, i) => ({ word: w.toLowerCase(), punctuated_word: w, start: i * step, end: i * step + step - 0.05, confidence, ...(language ? { language } : {}) }));
const dgAnswer = (text, { detected, sure, ...o } = {}) => ({ json: { metadata: { duration: 12.34 }, results: { channels: [{ ...(detected ? { detected_language: detected, language_confidence: sure ?? 0.99 } : {}), alternatives: [{ transcript: text, words: text ? say(text, o) : [] }] }] } } });
const whisperAnswer = { json: { text: ' Habari ya leo.', language: 'Swahili (macrolanguage)', duration: 3, segments: [{ start: 0, end: 3, text: ' Habari ya leo.' }] } };
const audio = Buffer.from('x');
const isDeepgram = (c) => c.host === 'api.deepgram.com';

test('segments: cut at sentence ends, pauses and length, with a very short sentence kept with the next', () => {
    const w = (word, start, end) => ({ word, start, end });
    assert.deepEqual(segmentsFromWords([w('Hi.', 0, 0.3), w('My', 0.4, 0.5), w('name', 0.5, 0.8), w('is', 0.8, 1), w('Joy.', 1, 1.4), w('Then', 1.5, 1.8), w('stop', 1.8, 2), w('later', 3.2, 3.6)], 'en'), [
        { start: 0, end: 1.4, text: 'Hi. My name is Joy.' }, { start: 1.5, end: 2, text: 'Then stop' }, { start: 3.2, end: 3.6, text: 'later' },
    ]);
    const long = segmentsFromWords(Array.from({ length: 80 }, (_, i) => w('word', i * 0.3, i * 0.3 + 0.28)), 'en');
    assert.ok(long.every((s) => s.text.length <= 90 && s.end - s.start <= 7.5));
    assert.equal(long.map((s) => s.text).join(' ').split(' ').length, 80);
    assert.deepEqual(segmentsFromWords([], 'en'), []);
});

test('words are joined the way the language is written', () => {
    assert.equal(joinWords(['愛', 'の', '中', 'で'], 'ja'), '愛の中で');
    assert.equal(joinWords(['私', 'は', 'New', 'York', 'に'], 'ja'), '私はNew Yorkに');
    assert.equal(joinWords(['hola', 'a', 'todos'], 'es'), 'hola a todos');
});

test('language names match the ones Whisper gives', () => {
    assert.deepEqual(['en', 'es-419', 'de-CH', 'pt-BR', 'sw', 'ar', 'no'].map(languageName), ['English', 'Spanish', 'German', 'Portuguese', 'Swahili', 'Arabic', 'Norwegian']);
    assert.equal(languageName(null), null);
});

test('multilingual answers: the language most words are in', () => {
    const a = readAnswer({ results: { channels: [{ alternatives: [{ transcript: 'a b c', languages: ['en', 'hi'], words: [{ word: 'a', language: 'hi', confidence: 1 }, { word: 'b', language: 'hi', confidence: 1 }, { word: 'c', language: 'en', confidence: 0.7 }] }] }] } }, { language: 'multi' });
    assert.equal(a.language, 'hi');
    assert.equal(Math.round(a.confidence * 10) / 10, 0.9);
});

test('a clearly detected language takes one request, opted out of model training', async () => {
    mockFetch(() => dgAnswer('Hello there everyone.', { detected: 'en' }));
    const t = await createTranscriber({ deepgramKey: 'd', groqKey: 'g' })(audio, {});
    assert.equal(calls.length, 1);
    assert.equal(calls[0].params.mip_opt_out, 'true');
    assert.deepEqual([t.text, t.language, t.model, t.duration], ['Hello there everyone.', 'English', 'nova-3', 12.3]);
});

test('a language detection misses goes to the multilingual mode', async () => {
    mockFetch((c) => (c.params.detect_language ? dgAnswer('', { detected: 'de', sure: 0.22 }) : dgAnswer('نتحدث طبعا عن المملكه', { language: 'ar' })));
    const t = await createTranscriber({ deepgramKey: 'd', groqKey: 'g' })(audio, {});
    assert.deepEqual([t.language, t.model, calls.length], ['Arabic', 'nova-3', 2]);
});

test('a language Deepgram cannot place: Whisper names it and Deepgram writes it', async () => {
    mockFetch((c) => (!isDeepgram(c) ? whisperAnswer : c.params.language === 'sw' ? dgAnswer('Habari ya leo asubuhi.') : dgAnswer('garbled words', { detected: 'pt', sure: 0.3, language: 'he', confidence: 0.5 })));
    const t = await createTranscriber({ deepgramKey: 'd', groqKey: 'g' })(audio, {});
    assert.deepEqual([t.text, t.language, t.model], ['Habari ya leo asubuhi.', 'Swahili', 'nova-3']);
});

test('when Deepgram is not sure of it in that language either, Whisper\'s transcript is kept', async () => {
    mockFetch((c) => (!isDeepgram(c) ? whisperAnswer : c.params.detect_language ? dgAnswer('A', { detected: 'pt', sure: 0.34, confidence: 0.3 }) : dgAnswer('garbled words here', { language: 'he', confidence: 0.64 })));
    const t = await createTranscriber({ deepgramKey: 'd', groqKey: 'g' })(audio, {});
    assert.deepEqual([t.text, t.language, t.model], ['Habari ya leo.', 'Swahili', 'whisper-large-v3-turbo']);
});

test('nothing heard by detection or the multilingual mode is no speech, without asking Whisper', async () => {
    mockFetch(() => dgAnswer('', { detected: 'id', sure: 0.3 }));
    const t = await createTranscriber({ deepgramKey: 'd', groqKey: 'g' })(audio, {});
    assert.equal(t.noSpeech, true);
    assert.equal(t.duration, 12.3);
    assert.ok(calls.every(isDeepgram));
});

test('Urdu detected as Hindi is redone in Urdu when the caption is in Urdu script', async () => {
    mockFetch((c) => (c.params.language === 'ur' ? dgAnswer('پیٹرول کی بچت') : dgAnswer('पेट्रोल की बचत', { detected: 'hi' })));
    const tr = createTranscriber({ deepgramKey: 'd', groqKey: 'g' });
    assert.equal((await tr(audio, { caption: 'پیٹرول کی بچت #BBCUrdu' })).language, 'Urdu');
    assert.equal((await tr(audio, { caption: 'पेट्रोल की बचत' })).language, 'Hindi');
});

test('Japanese is redone without smart formatting, with words counted', async () => {
    mockFetch((c) => (c.params.language === 'ja' ? dgAnswer('もう それ で 十分。') : dgAnswer('もう それ で 10分。', { detected: 'ja' })));
    const t = await createTranscriber({ deepgramKey: 'd', groqKey: 'g' })(audio, {});
    assert.equal(calls[1].params.smart_format, undefined);
    assert.equal(t.segments[0].text, 'もうそれで十分。');
    assert.equal(t.wordCount, 4);
});

test('a chosen language is used, and detected instead when nothing is heard in it', async () => {
    mockFetch((c) => (c.params.language === 'de' ? dgAnswer('') : dgAnswer('It is in English.', { detected: 'en' })));
    const t = await createTranscriber({ deepgramKey: 'd', groqKey: 'g' })(audio, { language: 'de' });
    assert.deepEqual([t.language, calls.length], ['English', 2]);
});

test('used-up credit or a refused key: Whisper takes over for the whole run', async () => {
    for (const status of [401, 402]) {
        calls = [];
        const warnings = [];
        mockFetch((c) => (isDeepgram(c) ? { status } : whisperAnswer));
        const tr = createTranscriber({ deepgramKey: 'd', groqKey: 'g', warn: (m) => warnings.push(m) });
        assert.equal((await tr(audio, {})).model, 'whisper-large-v3-turbo');
        await tr(audio, {});
        assert.equal(calls.filter(isDeepgram).length, 1);
        assert.equal(warnings.length, 1);
    }
});

test('a busy Deepgram is retried; an unsupported language goes to Whisper for that reel only', async () => {
    let n = 0;
    mockFetch(() => (++n === 1 ? { status: 429 } : dgAnswer('Fine now, thank you all.', { detected: 'en' })));
    assert.equal((await createTranscriber({ deepgramKey: 'd', groqKey: 'g' })(audio, {})).model, 'nova-3');
    mockFetch((c) => (!isDeepgram(c) ? whisperAnswer : c.params.language === 'xx' ? { status: 400 } : dgAnswer('Back to normal here.', { detected: 'en' })));
    const tr = createTranscriber({ deepgramKey: 'd', groqKey: 'g' });
    assert.equal((await tr(audio, { language: 'xx' })).model, 'whisper-large-v3-turbo');
    assert.equal((await tr(audio, {})).model, 'nova-3');
});

test('without a Deepgram key, Whisper does everything', async () => {
    mockFetch(() => whisperAnswer);
    assert.equal((await createTranscriber({ groqKey: 'g' })(audio, {})).model, 'whisper-large-v3-turbo');
    assert.ok(!calls.some(isDeepgram));
});

const good = { json: { choices: [{ message: { content: '{"summary":"A summary.","keyPoints":["a"],"topics":["b"],"callToAction":null,"format":"tips","hookStyle":"question"}' } }] } };
const dayLimit = { status: 429, headers: { 'retry-after': '864' } };

test('AI breakdown: a model at its limit is skipped for the rest of the run', async () => {
    mockFetch((c) => (c.body.model === ANALYSIS_MODELS[0] ? dayLimit : good));
    const a = await analyze({ apiKey: 'g', transcript: 'x' });
    assert.deepEqual([a.model, a.analysis.summary], [ANALYSIS_MODELS[1], 'A summary.']);
    await analyze({ apiKey: 'g', transcript: 'y' });
    assert.equal(calls.filter((c) => c.body.model === ANALYSIS_MODELS[0]).length, 1);
});

test('AI breakdown: every model at its daily limit gives a limit error at once, no waiting', async () => {
    mockFetch(() => dayLimit);
    const t0 = Date.now();
    await assert.rejects(analyze({ apiKey: 'g', transcript: 'x' }), TranscriptionLimitError);
    assert.ok(Date.now() - t0 < 1000);
    assert.equal(calls.length, ANALYSIS_MODELS.length);
});

test('AI breakdown: a short limit on every model is waited out', async () => {
    let n = 0;
    mockFetch(() => (++n <= 3 ? { status: 429, headers: { 'retry-after': '0.1' } } : good));
    assert.ok((await analyze({ apiKey: 'g', transcript: 'x' })).analysis);
});

test('AI breakdown: an unusable answer or an error moves to the next model', async () => {
    mockFetch((c) => (c.body.model === ANALYSIS_MODELS[0] ? { json: { choices: [{ message: { content: 'sorry' } }] } } : c.body.model === ANALYSIS_MODELS[1] ? { status: 400 } : good));
    assert.equal((await analyze({ apiKey: 'g', transcript: 'x' })).model, ANALYSIS_MODELS[2]);
    mockFetch(() => ({ json: { choices: [{ message: { content: 'sorry' } }] } }));
    assert.deepEqual(await analyze({ apiKey: 'g', transcript: 'x' }), { analysis: null, model: null });
});

const answer = (o, finish_reason = 'stop') => ({ json: { choices: [{ finish_reason, message: { content: JSON.stringify(o) } }] } });
const reel = { apiKey: 'g', audio, text: 'Unawezaje kusafiri na kufika salama', segments: [], language: 'Swahili', caption: 'Sikukuu' };
const isChat = (c) => c.path.endsWith('/chat/completions');

test('translation: the best model translates the transcript, with the caption as context', async () => {
    mockFetch(() => answer({ english: 'How can you travel and arrive safely' }));
    assert.deepEqual(await translateToEnglish(reel), { text: 'How can you travel and arrive safely', model: ANALYSIS_MODELS[0] });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body.reasoning_effort, 'low');
    assert.deepEqual(JSON.parse(calls[0].body.messages[1].content), { language: 'Swahili', caption: 'Sikukuu', transcript: reel.text });
});

test('translation: a short wait for the best model beats a weaker one; at its daily limit the next is used, never gpt-oss-20b', async () => {
    let n = 0;
    mockFetch(() => (++n === 1 ? { status: 429, headers: { 'retry-after': '0.1' } } : answer({ english: 'How can you travel and arrive' })));
    assert.equal((await translateToEnglish(reel)).model, ANALYSIS_MODELS[0]);
    resetAnalysisLimits();
    calls = [];
    mockFetch((c) => (c.body.model === ANALYSIS_MODELS[0] ? dayLimit : answer({ english: 'How can you travel and arrive' })));
    assert.equal((await translateToEnglish(reel)).model, ANALYSIS_MODELS[2]);
    assert.ok(!calls.some((c) => c.body.model === ANALYSIS_MODELS[1]));
});

test('translation: near the time limit, a free model is used instead of waiting for the best one', async () => {
    mockFetch((c) => (c.body.model === ANALYSIS_MODELS[0] ? { status: 429, headers: { 'retry-after': '5' } } : answer({ english: 'How can you travel and arrive' })));
    assert.equal((await translateToEnglish({ ...reel, maxWaitMs: 1000 })).model, ANALYSIS_MODELS[2]);
});

test('translation: Whisper steps in only for languages it knows well', async () => {
    mockFetch((c) => (isChat(c) ? dayLimit : { json: { text: ' Hello everyone.' } }));
    assert.deepEqual(await translateToEnglish({ ...reel, language: 'Spanish' }), { text: 'Hello everyone.', model: 'whisper-large-v3' });
    calls = [];
    await assert.rejects(translateToEnglish(reel), TranscriptionLimitError);
    assert.ok(calls.every(isChat));
});

test('translation: an answer that is cut off, far too short or refused as too large is not used', async () => {
    const long = 'neno '.repeat(100).trim();
    for (const bad of [answer({ english: 'word '.repeat(60) }, 'length'), answer({ english: 'A summary.' }), { status: 429, json: { error: { message: 'Request too large for model' } } }]) {
        resetAnalysisLimits();
        mockFetch((c) => (c.body.model === ANALYSIS_MODELS[2] ? answer({ english: 'word '.repeat(100) }) : bad));
        assert.equal((await translateToEnglish({ ...reel, text: long })).model, ANALYSIS_MODELS[2]);
    }
});

test('translation: a long transcript is translated in parts, in order, with nothing lost', async () => {
    const segments = Array.from({ length: 200 }, (_, i) => ({ start: i, end: i + 1, text: `neno${i} `.repeat(8).trim() }));
    const text = segments.map((s) => s.text).join(' ');
    const parts = splitForTranslation(segments, text);
    assert.ok(parts.length > 1 && parts.every((p) => p.length <= 3000));
    assert.equal(parts.join(' '), text);
    mockFetch((c) => answer({ english: JSON.parse(c.body.messages[1].content).transcript.toUpperCase() }));
    assert.equal((await translateToEnglish({ ...reel, text, segments })).text, text.toUpperCase());
});

test('the AI breakdown leaves the best model to translations when both are on', async () => {
    mockFetch(() => good);
    assert.equal((await analyze({ apiKey: 'g', transcript: 'x', sparingBest: true })).model, ANALYSIS_MODELS[1]);
});
