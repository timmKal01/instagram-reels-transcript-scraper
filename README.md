# Instagram Reels Transcript Scraper | $9 per 1,000

Paste Instagram reel links or profiles and get what's said in each reel as clean text, plus an AI breakdown of the reel: a short summary, the key points, topic tags, the call to action, the format and the hook. Timestamps, word-by-word timing, SRT subtitles and English translation are there when you need them. Each row also carries the reel's caption, account, likes, comments, hashtags and post date, and reels with no speech cost nothing.

Built for creators and marketers studying what works in reels, repurposing reels into posts, threads and newsletters, and feeding transcripts to AI tools.

![How it fits together: reel links, profiles or a dataset go in; transcripts, AI breakdowns and English translations come out](https://raw.githubusercontent.com/timmKal01/instagram-reels-transcript-scraper/master/how-it-fits-together.svg)

![How it works: one run on a creator, a transcript with its hook, the AI breakdown, a Swahili reel in English, then the dataset](https://raw.githubusercontent.com/timmKal01/instagram-reels-transcript-scraper/master/assets/demo-how-it-works.gif)

## Already using Apify's Instagram Reel Scraper?

Keep using it to find reels, and use this Actor for the transcripts. You also get the AI breakdown, for less than its own transcript add-on:

| 1,000 reels, scraping included | With Apify's transcript add-on | With this Actor |
|---|---|---|
| Up to 1 minute each, Free plan | $50.60 | **$11.61** |
| Up to 1 minute each, Business plan | $28.00 | **$10.01** |
| 1 to 2 minutes each, Free plan | $98.60 | **$11.61** |
| 1 to 2 minutes each, Business plan | $55.00 | **$10.01** |

The add-on is charged for each started minute of a reel. This Actor charges per reel, whatever its length. The AI breakdown covers about 300 reels a day across all users; past that you still get the full transcript (see [Pricing](#pricing)).

1. Run the Reel Scraper as usual, with `includeTranscript` off.
2. Copy the ID of the run's dataset.
3. Paste it into `datasetId` here, and set `maxReels` to the number of reels you want (100 unless you change it).

If you'd rather have everything from a single run, the add-on is simpler. Prices checked on 25 December 2026.

## What you get

- **Whole profiles:** give a handle like `hubermanlab` and get its newest reels, up to 12 (what Instagram shows logged-out visitors), each with its play count and whether it's pinned.
- **More than 12 reels per account:** give the dataset of an Instagram scraper run (for example Apify's Instagram Scraper or Instagram Reel Scraper) and every video in it is transcribed. Photo and carousel rows are skipped for free.
- **Only new reels, on a schedule:** turn on `onlyNewReels` and each run skips reels an earlier run already did, without opening or charging them. Save the run as a task, schedule it, and you get each account's new reels as they're posted.
- **The spoken words as text:** `text` is the whole transcript; `segments` has each phrase with its start and end time in seconds. Turn on `includeSrt` for an SRT subtitle file.
- **An AI breakdown of the reel (`analysis`):** a 2-sentence summary, 2 to 5 key points, topic tags, the call to action ("Comment MEMORY and I'll DM you the link"), the format (tutorial, tips, story, promo...) and the hook style (question, statistic, bold claim...). Included in the price, up to a daily limit (see Pricing); turn it off with `analyze: false`.
- **The hook and pace:** `hook` is what's said in the first seconds, and `wordsPerMinute` is how fast it's said.
- **Word-by-word timing:** turn on `includeWordTimestamps` for every word with its start and end time, for captions and clip editing.
- **Many languages, with English:** the spoken language is detected for each reel. If a reel comes back in the wrong language or script, set `language` (such as `ur` for Urdu). Turn on `translateToEnglish` to add `textEnglish` for reels in other languages, translated by AI from the transcript with the caption as context.
- **The reel's details at no extra cost:** account, full name, verified badge, caption, hashtags, mentions, likes, comments, post date, location, thumbnail and Instagram's own description of the video.
- **No account or login needed.** It reads public reels the way a logged-out visitor sees them.
- **You only pay for transcripts.** A reel with no speech, a photo post, a private or removed reel, or a link that isn't Instagram gets a free row saying why.

## Input examples

A few reels:

```json
{
    "reels": [
        "https://www.instagram.com/reel/DgYYtoZSGsM/",
        "https://www.instagram.com/reel/DZn_a_tsZDj/?igsh=abc123"
    ]
}
```

The 5 newest reels of two accounts, skipping pinned reels:

```json
{
    "profiles": ["hubermanlab", "https://www.instagram.com/garyvee/"],
    "reelsPerProfile": 5,
    "includePinned": false
}
```

Every video from an Instagram scraper run, for more than 12 reels per account:

```json
{
    "datasetId": "aBcD1234eFgH5678i",
    "maxReels": 300
}
```

A daily watch of two accounts that only transcribes reels it hasn't done before:

```json
{
    "profiles": ["hubermanlab", "garyvee"],
    "reelsPerProfile": 5,
    "includePinned": false,
    "onlyNewReels": true,
    "seenListName": "my-creators"
}
```

Spanish reels translated into English, with word timing and SRT files:

```json
{
    "reels": ["https://www.instagram.com/reel/DfaZbj9sprw/"],
    "translateToEnglish": true,
    "includeWordTimestamps": true,
    "includeSrt": true
}
```

## Output

One row per reel. A real row (the transcript and segments are cut short here):

```json
{
    "rowType": "transcript",
    "url": "https://www.instagram.com/reel/DgYYtoZSGsM/",
    "shortcode": "DgYYtoZSGsM",
    "found": true,
    "ownerUsername": "hubermanlab",
    "ownerFullName": "Andrew Huberman, Ph.D.",
    "ownerVerified": true,
    "hashtags": ["neuroscience", "science", "ciência", "memory", "neurociencia"],
    "postedAt": "2026-11-30T21:59:38.000Z",
    "likeCount": 6640,
    "commentCount": 563,
    "durationSeconds": 34.4,
    "language": "English",
    "wordCount": 97,
    "wordsPerMinute": 172,
    "hook": "In 2010, literally the first study in fifty years and hundreds of millions of women taking",
    "text": "In 2010, literally the first study in fifty years and hundreds of millions of women taking hormonal contraception ...",
    "analysis": {
        "summary": "The reel discusses a study showing that women on hormonal contraception recall the gist of emotional events similarly to men, rather than detailed memories.",
        "keyPoints": [
            "Hormonal contraception affects memory recall",
            "Women on contraception remember gist like men",
            "Study contrasts with early cycle low hormone state"
        ],
        "topics": ["memory", "hormonal contraception", "gender differences", "neuroscience"],
        "callToAction": "Comment MEMORY and I will DM you a link to the full episode",
        "format": "tips",
        "hookStyle": "statistic"
    },
    "segments": [
        { "start": 0, "end": 5.92, "text": "In 2010, literally the first study in fifty years and hundreds of millions of women taking" }
    ],
    "transcriptSource": "speech-to-text",
    "model": "nova-3",
    "analysisModel": "openai/gpt-oss-120b"
}
```

A reel without a transcript comes back free, with `found: false` and a `reason`, for example "No speech in this reel (music or silence), so there is no transcript. Not charged."

| Field | What it is |
|---|---|
| `rowType` | `transcript` for every reel; `error` for an input that isn't a reel or profile, a profile with no reels to read, or a dataset that can't be read; `note` when a run has nothing to do (or nothing new), or stopped at its time limit |
| `found` | `true` when the row has a transcript (charged), `false` when not (free, see `reason`) |
| `text` | The whole transcript as one block of text |
| `analysis` | The AI breakdown: `summary`, `keyPoints`, `topics`, `callToAction`, `format`, `hookStyle` (when `analyze` is on, the default) |
| `analysisNote` | Only on rows without a breakdown: why it is missing (`analysis` is then `null`). The transcript is complete and charged as usual |
| `model`, `analysisModel` | Which speech-to-text model wrote the transcript, and which AI model wrote the breakdown |
| `hook`, `wordsPerMinute` | What's said in the first seconds, and the speaking pace |
| `segments` | Spoken phrases with `start` and `end` in seconds (when `includeSegments` is on, the default) |
| `words` | Every word with `start` and `end` (when `includeWordTimestamps` is on) |
| `textEnglish`, `translationModel` | The transcript translated into English, for reels in other languages (when `translateToEnglish` is on), and the AI model that translated it. `textEnglish` is `null` with a `translationNote` when no translation could be made |
| `srt` | The transcript as an SRT file (when `includeSrt` is on) |
| `language`, `durationSeconds`, `wordCount` | The detected language, the audio length and the number of words |
| `ownerUsername`, `ownerFullName`, `ownerVerified` | The account that posted the reel |
| `caption`, `hashtags`, `mentions` | The caption, and the hashtags and accounts it mentions |
| `profile`, `pinned`, `playCount` | For reels taken from a profile: the profile, whether the reel is pinned there, and its play count. Reels from a dataset carry `profile` and `playCount` when the dataset had them, plus `datasetId` |
| `postedAt`, `likeCount`, `commentCount`, `location` | When it was posted and how it's doing. `likeCount` is null when the account hides likes |
| `thumbnailUrl`, `altText` | The cover image and Instagram's description of the video |

The run's totals are saved in the key-value store record `SUMMARY`, including how many dataset rows were read and how many reels were skipped as done before.

## How it works

The Actor opens each profile's reels tab and each public reel page the way a logged-out visitor would, takes the reel's audio track, and transcribes it with Deepgram's Nova-3 speech-to-text model. When Nova-3 can't tell the language, or Deepgram can't be reached, it uses Whisper large-v3 turbo, run by Groq. The AI breakdown comes from gpt-oss-120b, or from gpt-oss-20b or Qwen 3.8 when that one is busy, all run by Groq and reading only the transcript, caption and account name. gpt-oss-120b also translates into English (Qwen 3.8 or Whisper when it is busy). Nothing else is sent to them, and Deepgram is told not to keep the audio for training its models.

- **Public reels only.** Private accounts and reels Instagram hides from logged-out visitors get a free row.
- **It's machine transcription.** It's accurate for clear speech, but names and slang can come out misspelled, and Instagram doesn't publish captions for reels to check against. A reel in a rare language can come back as "no speech"; set `language` and run it again.
- **AI translation can get details wrong,** more often in less common languages. Check names, numbers and who did what before you quote one.
- **Up to 12 reels per profile:** Instagram shows logged-out visitors a profile's 12 newest reels, pinned ones first, and nothing more. This Actor never logs in. For more, run an Instagram scraper on the account and give its dataset here, or paste the reel links.
- **Play counts come with profile reels only:** a reel's own page doesn't show them to logged-out visitors, so reels given as links have no `playCount`.
- **Big runs:** plan on roughly an hour for 1,000 reels. A run that gets close to its time limit (4 hours unless you change it) finishes cleanly instead of failing: you keep every row, the last row says how many reels are left, and the key-value store record `REMAINING` is a ready input for a new run that does the rest. Reels it didn't get to aren't charged.

## Pricing

Pay per result, no subscription:

| | Price |
|---|---|
| Each reel transcribed, with the AI breakdown, hook, timestamps and every option above | **$0.009** ($9 per 1,000) |
| Each run, charged once when the first reel loads from Instagram | $0.01 |

**The AI breakdown has a daily limit** of roughly 300 reels, shared by everyone who uses this Actor. Past it, a reel still gets its full transcript at the same $0.009, with `analysis: null` and an `analysisNote` saying so. The run's status message and `SUMMARY` count those reels. English translations come out of the same daily allowance, and a reel past it has a `translationNote`. If you only need transcripts, turn `analyze` off.

Free: reading profiles and datasets, reels skipped as done before, reels with no speech, photo posts, private or removed reels and profiles, links that aren't reels, runs with nothing to read, and runs that can't reach Instagram. For example, 20 reels in one run cost $0.19, a profile's 12 newest reels cost $0.118, and 1,000 reels in one run cost $9.01. Apify's free plan includes $5 of usage a month, which covers about 550 reels. Set a maximum cost per run in Apify and the Actor stops when it's reached.

## Related

- [YouTube Transcript & Subtitles Scraper](https://apify.com/m_ctim/youtube-transcript-scraper): transcripts of YouTube videos, Shorts, channels and playlists.

Questions or a reel that didn't work? Open an issue on the Issues tab.
