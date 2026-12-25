import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReel, parseProfile, profileReels, profileState, reelFromDatasetItem, findMedia, audioUrlFromDash, reelDetails, isNoSpeech, toSrt, hookFrom, wordsPerMinute } from '../src/reel.js';
import { waitSeconds, cleanAnalysis } from '../src/groq.js';

test('hook: the words of roughly the first 5 seconds, cut at the end of that sentence', () => {
    const segs = [{ start: 0, end: 2.4, text: 'Hey everyone.' }, { start: 2.4, end: 6, text: 'All right, my book is finally ready. It covers sleep.' }, { start: 6, end: 9, text: 'Later part.' }];
    assert.equal(hookFrom(segs), 'Hey everyone.');
    assert.equal(hookFrom([{ start: 0, end: 4, text: 'In 2010, literally the first study in 50 years' }, { start: 4, end: 8, text: 'showed something. Then more' }]), 'In 2010, literally the first study in 50 years showed something.');
    assert.equal(hookFrom([{ start: 7, end: 9, text: 'Late start' }]), 'Late start');
    assert.equal(hookFrom([]), null);
    assert.equal(hookFrom([{ start: 0, end: 0.4, text: 'I' }, { start: 5.2, end: 9, text: "feel like it's magic. And so" }]), "I feel like it's magic.");
    assert.equal(hookFrom([{ start: 0, end: 3, text: 'Hi. My name is Joy. I run.' }]), 'Hi. My name is Joy.');
});

test('speaking pace over the talking time', () => {
    assert.equal(wordsPerMinute(97, [{ start: 0, end: 10, text: 'a' }, { start: 10, end: 34, text: 'b' }]), 171);
    assert.equal(wordsPerMinute(0, []), null);
});

test('AI breakdown: cleaned up, wrong values replaced, unusable answers dropped', () => {
    const a = cleanAnalysis('{"summary":" Two-sentence summary. ","keyPoints":["a","b","",null],"topics":["Sleep","Hormones"],"callToAction":"Comment MEMORY for the link","format":"Tips","hookStyle":"wild guess"}');
    assert.deepEqual(a, { summary: 'Two-sentence summary.', keyPoints: ['a', 'b'], topics: ['sleep', 'hormones'], callToAction: 'Comment MEMORY for the link', format: 'tips', hookStyle: 'other' });
    assert.equal(cleanAnalysis('{"summary":"x","callToAction":"none"}').callToAction, null);
    assert.equal(cleanAnalysis('not json'), null);
    assert.equal(cleanAnalysis('{"keyPoints":[]}'), null);
});

test('reel links in every common form', () => {
    for (const s of [
        'https://www.instagram.com/reel/DgYYtoZSGsM/',
        'https://instagram.com/reels/DgYYtoZSGsM?igsh=abc',
        'instagram.com/reel/DgYYtoZSGsM',
        'https://www.instagram.com/hubermanlab/reel/DgYYtoZSGsM/',
        'https://www.instagram.com/tv/DgYYtoZSGsM/',
    ]) assert.deepEqual(parseReel(s), { shortcode: 'DgYYtoZSGsM', url: 'https://www.instagram.com/reel/DgYYtoZSGsM/' }, s);
    assert.deepEqual(parseReel('https://www.instagram.com/p/CxYz12345/'), { shortcode: 'CxYz12345', url: 'https://www.instagram.com/p/CxYz12345/' });
    for (const s of ['', 'hubermanlab', 'https://www.instagram.com/hubermanlab/', 'https://www.youtube.com/watch?v=abc', 'https://example.com/reel/DgYYtoZSGsM']) assert.equal(parseReel(s), null, s);
});

const page = (json) => `<html><script type="application/json" data-sjs>${JSON.stringify(json)}</script></html>`;
const media = {
    code: 'DgYYtoZSGsM', media_type: 2, taken_at: 1796075978, like_count: 4120, comment_count: 356, product_type: 'clips', has_audio: true,
    user: { username: 'hubermanlab', full_name: 'Andrew Huberman, Ph.D.', is_verified: true },
    caption: { text: 'Hormones and sleep #science #Health with @someone. More soon' },
    location: { name: 'Los Angeles' }, original_width: 720, original_height: 1280, display_uri: 'https://cdn/x.jpg',
    video_dash_manifest: '<MPD><AdaptationSet contentType="video"><Representation bandwidth="900000"><BaseURL>https://cdn/v.mp4</BaseURL></Representation></AdaptationSet>'
        + '<AdaptationSet contentType="audio"><Representation bandwidth="96000"><BaseURL>https://cdn/a96.mp4?x=1&amp;y=2</BaseURL></Representation>'
        + '<Representation bandwidth="48000"><BaseURL>https://cdn/a48.mp4?x=1&amp;y=2</BaseURL></Representation></AdaptationSet></MPD>',
};

test('page data: the reel found deep in the JSON, gated reels told apart', () => {
    const html = page({ require: [[0, 0, 0, { __bbox: { result: { data: { xig_polaris_media: { if_not_gated_logged_out: media } } } } }]] });
    assert.equal(findMedia(html, 'DgYYtoZSGsM').media.code, 'DgYYtoZSGsM');
    assert.equal(findMedia(html, 'OtherCode123'), null);
    assert.deepEqual(findMedia(page({ data: { xig_polaris_media: { if_not_gated_logged_out: null } } }), 'DgYYtoZSGsM'), { gated: true });
    assert.equal(findMedia('<html>no data</html>', 'DgYYtoZSGsM'), null);
});

test('audio: the lowest-bitrate audio track, with &amp; decoded', () => {
    assert.equal(audioUrlFromDash(media.video_dash_manifest), 'https://cdn/a48.mp4?x=1&y=2');
    assert.equal(audioUrlFromDash('<MPD><AdaptationSet contentType="video"></AdaptationSet></MPD>'), null);
    assert.equal(audioUrlFromDash(null), null);
});

test('details: owner, caption, hashtags, mentions, date and counts', () => {
    const d = reelDetails(media);
    assert.equal(d.ownerUsername, 'hubermanlab');
    assert.equal(d.ownerVerified, true);
    assert.deepEqual(d.hashtags, ['science', 'Health']);
    assert.deepEqual(d.mentions, ['someone']);
    assert.equal(d.postedAt, new Date(1796075978 * 1000).toISOString());
    assert.equal(d.likeCount, 4120);
    assert.equal(d.location, 'Los Angeles');
    assert.equal(d.isVideo, true);
    assert.equal(reelDetails({ ...media, like_and_view_counts_disabled: true }).likeCount, null);
    assert.equal(reelDetails({ code: 'x', media_type: 1 }).isVideo, false);
});

test('no-speech answers from Whisper are caught, real speech is not', () => {
    for (const t of ['', '.', 'Thank you.', 'The Thank you.', 'Music', '[Music]', 'Music Music', ' Applause. ', '♪']) assert.equal(isNoSpeech(t), true, JSON.stringify(t));
    for (const t of ['Hey everyone. All right, my book is finally ready', 'Music is how I relax every evening', 'Thanks for watching, see you tomorrow']) assert.equal(isNoSpeech(t), false, t);
});

test('SRT from segments', () => {
    assert.equal(toSrt([{ start: 0.5, end: 3, text: 'a' }, { start: 3661.25, end: 3662.75, text: 'b' }]),
        '1\n00:00:00,500 --> 00:00:03,000\na\n\n2\n01:01:01,250 --> 01:01:02,750\nb\n');
});

test('rate-limit waits read from Groq headers', () => {
    const h = (o) => new Headers(o);
    assert.equal(waitSeconds(h({ 'retry-after': '12' })), 12);
    assert.equal(waitSeconds(h({ 'x-ratelimit-reset-audio-seconds': '2m59.5s' })), 179.5);
    assert.equal(waitSeconds(h({ 'x-ratelimit-reset-requests': '7.66s' })), 7.66);
    assert.equal(waitSeconds(h({})), 10);
});

test('profiles from handles and profile links; reel links and other pages are not profiles', () => {
    const want = { username: 'hubermanlab', url: 'https://www.instagram.com/hubermanlab/reels/' };
    for (const s of ['hubermanlab', '@hubermanlab', ' HubermanLab ', 'https://www.instagram.com/hubermanlab/', 'instagram.com/hubermanlab',
        'https://instagram.com/hubermanlab/reels/', 'https://www.instagram.com/hubermanlab/?igsh=abc123', 'https://m.instagram.com/hubermanlab']) {
        assert.deepEqual(parseProfile(s), want, s);
    }
    assert.deepEqual(parseProfile('@nat.geo_1'), { username: 'nat.geo_1', url: 'https://www.instagram.com/nat.geo_1/reels/' });
    for (const s of ['', '@', 'https://www.instagram.com/reel/DgYYtoZSGsM/', 'https://www.instagram.com/hubermanlab/reel/DgYYtoZSGsM/',
        'https://www.instagram.com/p/CxYz12345/', 'https://www.instagram.com/explore/', 'https://www.instagram.com/', 'instagram.com',
        'https://www.instagram.com/hubermanlab/tagged/', 'https://www.youtube.com/@hubermanlab', 'two words', 'a'.repeat(31), 'reels']) {
        assert.equal(parseProfile(s), null, s);
    }
});

test('a profile page: its reels in order, pinned ones marked, play counts kept', () => {
    const node = (code, plays, pinned = []) => ({ node: { code, play_count: plays, clips_tab_pinned_user_ids: pinned, product_type: 'clips' } });
    const html = page({ require: [['x', { data: { user: { polaris_clips_connection: { edges: [node('OLDPINNED1', 2315237, ['4293712500']), node('NEWEST0001', 466595), node('NEWEST0001', 1), node('SECOND0002', null)] } } } }]] });
    assert.deepEqual(profileReels(html), { found: true, reels: [
        { shortcode: 'OLDPINNED1', pinned: true, playCount: 2315237 },
        { shortcode: 'NEWEST0001', pinned: false, playCount: 466595 },
        { shortcode: 'SECOND0002', pinned: false, playCount: null },
    ] });
    assert.deepEqual(profileReels(page({ polaris_clips_connection: { edges: [] } })), { found: true, reels: [] });
    assert.deepEqual(profileReels('<html>nothing</html>'), { found: false, reels: [] });
});

test('missing and private profiles told apart', () => {
    assert.equal(profileState('<html></html>', "Profile isn't available • Instagram"), 'missing');
    assert.equal(profileState('<div id="PolarisErrorRoot"></div>', 'Instagram'), 'missing');
    assert.equal(profileState('{"is_private":true}', 'Someone (@someone)'), 'private');
    assert.equal(profileState('{"polaris_clips_connection":{}}', 'Andrew Huberman (@hubermanlab)'), null);
});

test('dataset rows: reels from Instagram scraper results, photos marked, plays and account kept', () => {
    // Shapes of Apify's Instagram Scraper / Reel Scraper rows (fields trimmed).
    assert.deepEqual(reelFromDatasetItem({ type: 'Video', productType: 'clips', shortCode: 'DglkR-Zu85O', url: 'https://www.instagram.com/p/DglkR-Zu85O/', videoPlayCount: 78540, ownerUsername: 'garyvee' }),
        { shortcode: 'DglkR-Zu85O', url: 'https://www.instagram.com/reel/DglkR-Zu85O/', notVideo: false, playCount: 78540, profile: 'garyvee' });
    assert.equal(reelFromDatasetItem({ type: 'Image', shortCode: 'CxYz12345', url: 'https://www.instagram.com/p/CxYz12345/' }).notVideo, true);
    assert.equal(reelFromDatasetItem({ type: 'Sidecar', shortCode: 'CxYz12346' }).notVideo, true);
    assert.equal(reelFromDatasetItem({ type: 'Video', productType: 'feed', code: 'CxYz12347', videoViewCount: '12' }).playCount, 12);
    // Only a link: the reel is taken from it, with no type to judge by.
    assert.deepEqual(reelFromDatasetItem({ url: 'https://www.instagram.com/reel/DgOeKHZN_xd/?igsh=x' }),
        { shortcode: 'DgOeKHZN_xd', url: 'https://www.instagram.com/reel/DgOeKHZN_xd/', notVideo: false, playCount: null, profile: null });
    assert.deepEqual(reelFromDatasetItem({ postUrl: 'https://www.instagram.com/p/CxYz12348/' }).url, 'https://www.instagram.com/p/CxYz12348/');
    for (const row of [null, {}, { foo: 'bar' }, { url: 'https://www.instagram.com/hubermanlab/' }, { shortCode: 'bad code!' }]) assert.equal(reelFromDatasetItem(row), null, JSON.stringify(row));
});
