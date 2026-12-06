# Pricing notes (2026-12-01)

## Measured cost per reel (local runs through Apify's US residential proxy)
| Part | Cost |
|---|---|
| Residential proxy | about 0.15 to 0.18 MB a reel once the browser cache is warm, about $0.0013; the first page of a run is about 1 to 2 MB, about $0.01 to $0.02 once per run |
| Groq whisper-large-v3-turbo | $0.04 an hour of audio, about $0.0007 a minute (10 s minimum per request) |
| Compute | a browser at 2 GB, about 5 to 20 s a reel, about $0.0006 to $0.002 |
| Audio download | straight from Instagram's CDN, no proxy |
| **Total** | **about $0.003 a reel, plus about $0.01 to $0.02 a run** |

Developer revenue is 80% of the price, minus these costs.

## Competitors (Apify Store, 2026-12-01)
- steadyfetch: $0.015 a reel (4,679 users a month)
- tubetext: $0.01 a reel + $0.003 an extra minute (1,064)
- apple_yang: $0.0045 per speech-to-text (716)
- afanasenko: $0.075 a reel (654)
- sian.agency: $0.028 (187)
- truefetch: $0.40 a transcript (16)

## Price (the user's decision, 2026-12-01)
- **$0.25 per `reel-transcript`** (one per reel that returns a transcript) **plus $0.05 per `run-start`** (charged once in code, when the first reel page loads from Instagram, so a run that never reaches Instagram isn't charged; until the 2026-12-01 fix it was charged before the browser started, and the first platform test paid $0.05 for a browser that never launched). The user said "make it worth it".
- **I had recommended $0.01 a reel plus $0.02 a run.** At $0.25 the price is 17 times the leader's (steadyfetch, $0.015); the only actor priced near it (truefetch, $0.40) has 16 users a month.
- **What the price includes**, so it's worth it: the transcript, an AI breakdown from gpt-oss-120b on Groq (summary, key points, topics, call to action, format, hook style), the hook and words per minute, plus optional word timestamps, English translation and SRT.
- **Cost per reel:** about $0.003 to $0.005, with the analysis adding about $0.0003. Developer share: about $0.197 a reel.
- **Free rows aren't charged.** No `apify-actor-start` or `apify-default-dataset-item` events, so the run fee doesn't scale with memory.

## Groq limits
- **Free tier:** about 8 hours of audio a day, 2,000 requests a day, and 20 requests a minute. When the limit is hit, the Actor waits up to 90 s, then gives that reel a free row.
- **Pay-as-you-go:** upgrade if usage grows.
- **The key:** the `GROQ_API_KEY` environment variable on the Actor (secret). Locally it's in `~/.groq/.env`.

## Price cut (the user's decision, 2026-12-03)
- **$0.085 per `reel-transcript` plus $0.05 per `run-start`**, live from 2026-12-03T08:47:51Z (a second pricing record; the first, $0.25 + $0.05, is kept as Apify requires).
- **Why:** at $0.25 it was 17 times the leader's price, outside the top 100 for every Instagram transcript search, with no outside runs on day one. $0.085 sits just above afanasenko ($0.075, 654 users a month), the closest priced actor with real use. I had suggested splitting it ($0.02 transcript + $0.03 AI breakdown); the user chose one price.
- **Developer share:** about 80% of $0.085 = $0.068, minus $0.003 to $0.005 cost, so about $0.064 a reel. The run fee (80% of $0.05 = $0.04) covers the cold first page through the proxy (about $0.017 measured in platform test `htb3hf3hFgwRSgCvJ`).
- **Example:** 20 reels in one run cost the buyer $1.75 (was $5.05). Apify's $5 free credit now covers about 58 reels in one run.

## Profiles (2026-12-06)
- **Reading a profile is free.** Its reels tab is about 120 to 150 KB through the residential proxy (about $0.001), and each reel taken from it is charged as a normal `reel-transcript`. No new event.
- **A profile's 12 newest reels cost the buyer $1.07** ($0.05 + 12 x $0.085). Logged out, Instagram shows 12 reels per profile at most.
- Local spike and tests: `growth/store-research/instagram-profile-spike-2026-12-06.md`.
