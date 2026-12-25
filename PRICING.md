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

## Price cut to $9 per 1,000 (the user's decision, 2026-12-24)
- **$0.009 per `reel-transcript`** (now the primary event) **plus $0.01 per `run-start`**, AI breakdown still included. The title states it: "Instagram Reels Transcript Scraper | $9 per 1,000".
- **Why:** the 2026-12-24 diagnosis (`growth/store-research/traction-diagnosis-2026-12-24.md`). YouTube Transcript took off as the cheapest actor in a big market with the price in its title. At $0.085 + $0.05 this actor was the most expensive in the top 10 for "instagram transcript" (8.5x the median), and the Dec 21 checkpoint missed (2 free-plan users).
- **Against the leaders:** steadyfetch $0.015 a reel (4,675 users a month), tubetext $0.01 (2,697). Ours is cheaper per reel; with the run fee it ties tubetext at 10 reels a run and is cheaper above that. Two small actors are cheaper still (apple_yang about $0.0055, scrape-lads $0.0015 + $0.003 a run); matching them would leave about a tenth of a cent a reel.
- **Measured platform cost (the owner's 4 successful test runs, 2048 MB):** $0.0046 to $0.0288 a run. Residential proxy is most of it: 1 to 3 MB a run (the cold first page), about $0.008 to $0.025; compute about $0.0025 a run (0.013 to 0.015 CU). A warm extra reel adds about $0.003 including Groq.
- **Developer share:** 80% of $0.009 = $0.0072 minus about $0.003, so about $0.004 a reel. The run fee (80% of $0.01 = $0.008) covers about half of a run's fixed cost, so a 1-reel run roughly breaks even and 2+ reels are profitable.
- **Examples:** 20 reels in one run $0.19 (was $1.75); a profile's 12 newest reels $0.118 (was $1.07); Apify's $5 free credit covers about 550 reels (was 58).
- **Groq is now the ceiling (measured 2026-12-24 from Groq's rate-limit headers, free tier):** whisper-large-v3-turbo allows **100 requests a day and 1,800 audio seconds an hour**; openai/gpt-oss-120b (the AI breakdown) allows 100 requests a day and 8,000 tokens a minute. The 2,000-a-day figure below is out of date. So the Actor can transcribe about 100 reels a day in all, about $0.90 a day at this price. Past the limit a reel waits up to 90 s, then gets a free "limit reached" row. Upgrading Groq to pay-as-you-go lifts it; its per-minute audio cost is already in the cost above.

## Deepgram for the transcripts (2026-12-25)
- **Why:** the user can't pay for Groq now. Deepgram gives $200 of credit with no card and no expiry, and allows 50 requests at once, so transcripts are no longer capped at about 100 a day.
- **What it costs:** nothing until the credit is used. Listed price: Nova-3 $0.0043 a minute with one language, $0.0052 multilingual, about 43,000 minutes on the credit. A reel whose language detection fails is sent two or three times; Japanese, Chinese, Korean and Urdu are sent twice. `mip_opt_out=true` (no training on the audio) is always sent; Deepgram hints it may change the price, and the key can't read billing, so check the balance in the Deepgram dashboard.
- **When the credit runs out:** Deepgram answers 402 and the Actor uses Whisper on Groq for the rest of the run, which is back to about 100 reels a day. At the listed price a 1-minute reel would then cost $0.0043 against a developer share of $0.0072 minus about $0.002 of proxy and compute, so reels over about a minute would lose money. **Before the credit ends, move to Groq pay-as-you-go ($0.0007 a minute), not to paid Deepgram.**
- **AI breakdown:** three Groq models in turn (gpt-oss-120b, gpt-oss-20b, qwen3.8-27b), 100 requests a day each on the free tier, so about 300 a day.
- **Past that limit a reel still costs $0.009 (the user's decision, 2026-12-25):** the row has `analysis: null` and an `analysisNote`; the README, the form text, the status message and SUMMARY all say so.
- **Fewer wrong charges:** on reels without speech Whisper sometimes made up a sentence ("Thank you.", a song title), and those were charged as transcripts. Nova-3 returned nothing for the same clips, so they are free now.

## English translation by the AI models (2026-12-25)
- **Why:** Whisper's translation of two Swahili reels was nonsense ("hold a woman's hand during the Mku"). Now gpt-oss-120b translates the transcript, with the caption as context.
- **Models:** with a plain instruction gpt-oss-120b and gpt-oss-20b both reversed a key fact ("opposed by" became "nominated by"). The final instructions, with the caption as context, got it right 3 out of 3 times on gpt-oss-120b at low effort. gpt-oss-20b kept getting it wrong or gave no usable answer, so it is not used. Qwen 3.8 is the backup for short transcripts (its free tier allows 1,000 answer tokens a minute). Whisper is the last resort, for languages it knows well.
- **Cost:** no charge event of its own. A translated reel uses one request per 3,000 characters from gpt-oss-120b's 100 a day (a 5-minute reel took 2); with translation on, the breakdown asks the other two models first. So about 100 good translations a day, all users together.
