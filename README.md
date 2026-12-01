# Instagram Reels Transcript Scraper: Reels to Text

Paste Instagram reel links and get what's said in each one as clean text, with timestamps or a ready SRT subtitle file. Each row also carries the reel's caption, account, likes, comments, hashtags and post date. The language is detected for you, and reels with no speech (music, silence) cost nothing.

Built for repurposing reels into posts, threads and newsletters, feeding transcripts to AI tools, studying what creators say in their hooks, and research across many reels.

## What you get

- **The spoken words as text:** `text` is the whole transcript; `segments` has each phrase with its start and end time in seconds. Turn on `includeSrt` for an SRT subtitle file.
- **Any language:** the spoken language is detected for each reel, or set one with `language` (like `"es"`).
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

Spanish reels, with SRT files:

```json
{
    "reels": ["https://www.instagram.com/reel/ABC123xyz/"],
    "language": "es",
    "includeSrt": true
}
```

## Output

One row per reel. A real row (the transcript and segments are cut short here):

```json
{
    "rowType": "transcript",
    "url": "https://www.instagram.com/reel/DZn_a_tsZDj/",
    "shortcode": "DZn_a_tsZDj",
    "found": true,
    "ownerUsername": "hubermanlab",
    "ownerFullName": "Andrew Huberman, Ph.D.",
    "ownerVerified": true,
    "hashtags": ["science", "health", "performance", "protocols", "books"],
    "postedAt": "2026-06-15T23:35:22.000Z",
    "likeCount": 134449,
    "commentCount": 2692,
    "durationSeconds": 55.1,
    "language": "English",
    "wordCount": 173,
    "text": "Hey everyone. All right, my book is finally ready for release. Protocols, an operating manual for the human body ...",
    "segments": [
        { "start": 0, "end": 2.4, "text": "Hey everyone. All right, my book is finally ready for release." }
    ],
    "transcriptSource": "speech-to-text",
    "model": "whisper-large-v3-turbo"
}
```

A reel without a transcript comes back free, with `found: false` and a `reason`, for example "No speech in this reel (music or silence), so there is no transcript. Not charged."

| Field | What it is |
|---|---|
| `rowType` | `transcript` for every reel; `error` for an input that isn't a reel link; `note` when a run has nothing to do |
| `found` | `true` when the row has a transcript (charged), `false` when not (free, see `reason`) |
| `text` | The whole transcript as one block of text |
| `segments` | Spoken phrases with `start` and `end` in seconds (when `includeSegments` is on, the default) |
| `srt` | The transcript as an SRT file (when `includeSrt` is on) |
| `language`, `durationSeconds`, `wordCount` | The detected language, the audio length and the number of words |
| `ownerUsername`, `ownerFullName`, `ownerVerified` | The account that posted the reel |
| `caption`, `hashtags`, `mentions` | The caption, and the hashtags and accounts it mentions |
| `postedAt`, `likeCount`, `commentCount`, `location` | When it was posted and how it's doing. `likeCount` is null when the account hides likes |
| `thumbnailUrl`, `altText` | The cover image and Instagram's description of the video |

The run's totals are saved in the key-value store record `SUMMARY`.

## How it works

The Actor opens each public reel page the way a logged-out visitor would, takes the reel's audio track, and transcribes it with Whisper large-v3 turbo, a speech-to-text model run by Groq. The audio is sent to Groq only for transcription.

- **Public reels only.** Private accounts and reels Instagram hides from logged-out visitors get a free row.
- **It's machine transcription.** It's accurate for clear speech, but names and slang can come out misspelled, and Instagram doesn't publish captions for reels to check against.
- **View counts aren't included:** Instagram doesn't show them to logged-out visitors.
- **Links only for now:** give reel links; whole profiles aren't supported yet.

## Pricing

<!-- PRICE: fill in once the user confirms the price -->

## Related

- [YouTube Transcript & Subtitles Scraper](https://apify.com/m_ctim/youtube-transcript-scraper): transcripts of YouTube videos, Shorts, channels and playlists.

Questions or a reel that didn't work? Open an issue on the Issues tab.
