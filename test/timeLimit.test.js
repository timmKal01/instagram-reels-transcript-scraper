import test from 'node:test';
import assert from 'node:assert/strict';
import { stopTimes, remainingInput } from '../src/timeLimit.js';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const inSeconds = (s) => new Date(NOW + s * 1000);

test('a long run stops starting reels 2 minutes before its limit and stops waiting 20 s before it', () => {
    const t = stopTimes(NOW, inSeconds(3600));
    assert.equal((t.softAt - NOW) / 1000, 3480);
    assert.equal((t.hardAt - NOW) / 1000, 3580);
});

test('a run with a short limit still gets most of its time', () => {
    const t = stopTimes(NOW, inSeconds(60).toISOString());
    assert.equal((t.softAt - NOW) / 1000, 48);
    assert.equal((t.hardAt - NOW) / 1000, 54);
});

test('no limit, or an unreadable one, means no stop', () => {
    assert.equal(stopTimes(NOW, null), null);
    assert.equal(stopTimes(NOW, undefined), null);
    assert.equal(stopTimes(NOW, 'soon'), null);
});

test('the input for the rest keeps the options and lists the reels left instead of the dataset', () => {
    const input = { datasetId: 'abc', maxReels: 1000, translateToEnglish: true, onlyNewReels: true };
    const rest = remainingInput(input, { reels: ['r1', 'r2'], profiles: [], reelsPerProfile: 12, allowance: 2 });
    assert.deepEqual(rest, { maxReels: 2, translateToEnglish: true, onlyNewReels: true, reels: ['r1', 'r2'], profiles: [] });
    assert.equal(input.datasetId, 'abc');
});

test('profiles left count towards maxReels, within what the buyer allowed', () => {
    assert.equal(remainingInput({}, { reels: ['r1'], profiles: ['a', 'b'], reelsPerProfile: 12, allowance: 90 }).maxReels, 25);
    assert.equal(remainingInput({}, { reels: ['r1'], profiles: ['a', 'b'], reelsPerProfile: 12, allowance: 10 }).maxReels, 10);
    // No room for more reels: the profiles would only open pages for nothing.
    const full = remainingInput({}, { reels: ['r1', 'r2'], profiles: ['a'], reelsPerProfile: 12, allowance: 2 });
    assert.deepEqual([full.maxReels, full.profiles], [2, []]);
});
