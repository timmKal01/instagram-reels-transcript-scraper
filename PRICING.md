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

## Price
- **My recommendation:** $0.01 a reel plus $0.02 a run.
- **The user's answer (2026-12-01):** "$0.25". Waiting for them to confirm whether that's per reel or per 1,000 reels. Per 1,000 would be $0.00025 a reel, below the cost.
- **Charge event:** `reel-transcript`, one per reel that returns a transcript. Free rows aren't charged.

## Groq limits
- **Free tier:** about 8 hours of audio a day, 2,000 requests a day, and 20 requests a minute. When the limit is hit, the Actor waits up to 90 s, then gives that reel a free row.
- **Pay-as-you-go:** upgrade if usage grows.
- **The key:** the `GROQ_API_KEY` environment variable on the Actor (secret). Locally it's in `~/.groq/.env`.
