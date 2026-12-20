# Chaar Minute · चार मिनट

[![CI](https://github.com/souvikDevloper/chaar-minute/actions/workflows/ci.yml/badge.svg)](https://github.com/souvikDevloper/chaar-minute/actions/workflows/ci.yml) ![Live on AWS ap-south-1](https://img.shields.io/badge/live-AWS%20ap--south--1-ff9900) ![MIT](https://img.shields.io/badge/licence-MIT-blue)

![Chaar Minute: one tap, a neighbour on foot, a voice that never stops](web/public/icons/og-v2.png)

**Winter is when hearts stop most, and when help arrives slowest. Chaar Minute closes the four minutes in between.**

One tap finds the CPR-trained neighbour who can *walk* to a cardiac arrest first, ranked by real walking time. A live Hindi voice coach keeps the bystander's hands moving until that neighbour arrives.

| **0.5 s** | **1 min 43 s** | **1.6 s** | **100 / 100** |
|:--:|:--:|:--:|:--:|
| real SOS → nearest volunteer alerted (Panskura, 20 Dec) | real SOS → trained neighbour at the patient, on foot | to the coach's first Hindi words | emergencies at once, 1,000 volunteers, none lost |

**Live:** https://d25i0i5c2snk7t.cloudfront.net  ·  **Judge mode (no login):** https://d25i0i5c2snk7t.cloudfront.net/judge  ·  **Demo video:** https://youtu.be/_7CSD_OgUhQ

> ### Judge it in 90 seconds
> 1. Open **/judge** and press **Start the emergency**. It is a real incident on the live AWS stack. Only the six volunteers are simulated, and they are labelled as such.
> 2. Allow the microphone. The coach speaks first, in Hindi. Say "वो साँस नहीं ले रहे" (they're not breathing), or tap **नहीं / नहीं** (No / No).
> 3. Watch the right side. Step Functions offers the two nearest by walking time. One ignores, one declines, the next wave accepts, and you see the volunteer walk the real road route on the map.
> 4. Tap **Start compressions** and feel the beat. On a phone lying on a pillow, the accelerometer counts your pushes.
> 5. Press **Ambulance here**. Nova 2 Lite writes a bilingual handover note from the logged facts only.
> 6. The phone then replays what just happened, second by second, with the AWS service behind each step.

---

## Idea and impact

**Who it's for:** anyone in an Indian city who sees someone collapse, plus the CPR-trained people already living around them: nurses, medical students, NSS and NCC cadets, gym trainers and first-aid-certified staff.

**Why they'd use it this season:**

| Fact | Source |
|---|---|
| Cold days raise the short-term risk of cardiac arrest outside hospital by about **19%** (RR 1.19, 23 studies across Asia, Europe and North America). | Maimaitiniyazi et al., *BMC Cardiovasc Disord* 2026 meta-analysis ([PMC13251177](https://pmc.ncbi.nlm.nih.gov/articles/PMC13251177/)) |
| In a Scottish cohort of about 10,900 patients, deaths **before reaching hospital** were higher in winter, while deaths in hospital were not. That pre-hospital gap is exactly what this app works on. | *Heart* 1999 ([PMC1729204](https://pmc.ncbi.nlm.nih.gov/articles/PMC1729204/)) |
| Winter brings crowded moments: wedding-season dance floors and pilgrimages. In the 2025–26 Sabarimala season, **44 of 45 deaths were cardiac**. | Kerala High Court, Sabarimala 2025–26; ThePrint, Vidisha, Feb 2025 |
| Phone instructions alone are not enough. In Telangana's 108 dispatcher-assisted CPR study, **only 117 of 599 callers (20%) did CPR**, even with a dispatcher guiding them. | *Indian J Community Med* 2020 ([PMC7467192](https://pmc.ncbi.nlm.nih.gov/articles/PMC7467192/)) |

So Chaar Minute does two things at once. A **voice that doesn't stop** gets compressions started in the first minutes, and a **trained neighbour on foot** takes over before an ambulance could. It never replaces 108: the **Call 108** button is on every screen.

**Winter-specific features:** a 6 AM winter-morning reminder (EventBridge Scheduler, Dec–Feb, Asia/Kolkata) asks volunteers to go on duty during their morning walk, the time when arrests peak.

## Built on AWS

Region ap-south-1 (Mumbai). The only exception is Nova 2 Sonic in ap-northeast-1, its nearest region. Everything is defined in [`infra/template.yaml`](infra/template.yaml) (SAM).

```mermaid
flowchart LR
  P[Bystander phone<br/>React PWA] -->|SOS| CF[CloudFront]
  CF -->|/api| API[API Gateway HTTP API<br/>Cognito JWT + Lambda authorizer]
  API --> L[Lambda Node 22 arm64]
  L --> DDB[(DynamoDB<br/>single table, geohash GSI)]
  L --> SFN[Step Functions<br/>offer waves via task tokens]
  SFN --> LOC[Amazon Location<br/>walking route matrix]
  SFN -->|Web Push| V[Volunteer phones]
  V -->|I'm going| API
  L --> AVP[Verified Permissions<br/>Cedar: who may see location]
  L --> IOT[IoT Core MQTT/WSS<br/>live map, CPR rate]
  P <-->|/voice WebSocket| ALB[ALB → ECS Fargate] <--> SONIC[Bedrock Nova 2 Sonic<br/>Hindi speech-to-speech + tools]
  SFN --> LITE[Bedrock Nova 2 Lite + Guardrails<br/>handover note]
  V -->|certificate photo| S3[S3] --> TX[Textract]
```

| Service | What it does here | Code |
|---|---|---|
| **Step Functions** | The dispatch engine. It ranks volunteers, then offers waves of two with `waitForTaskToken`: a 20 s timeout moves to the next wave, and a whole wave declining fails fast. If nobody is near, it widens to 4 km. After that it waits for arrival (re-dispatching if overdue), waits for close, and writes the handover. | [`infra/dispatch.asl.json`](infra/dispatch.asl.json), [`dispatch.ts`](backend/src/handlers/dispatch.ts) |
| **Amazon Location** | `CalculateRouteMatrix` (pedestrian) ranks by walking time, with a guard for missing footpaths. `CalculateRoutes` draws the accepted volunteer's walking route on both phones. `ReverseGeocode` names the place for the 108 call. Map tiles come through an API key. | [`geo.ts`](backend/src/lib/geo.ts), [`aws.ts`](backend/src/lib/aws.ts) |
| **Bedrock · Nova 2 Sonic** | A live Hindi/English voice coach over a bidirectional stream. It has two tools: `record_patient_status` writes to DynamoDB and IoT, and `get_help_status` reads the live ETA, so it never invents a helper's name or a time. The phone sends the measured compression rate every 2 s, and the server tells the coach only what is worth saying (too slow, too fast, a pause, a minute done, time to swap), in fresh words each time. | [`voice/server.mjs`](voice/server.mjs) |
| **Bedrock · Nova 2 Lite + Guardrails** | Writes the bilingual handover note from logged facts. Guardrails deny diagnosis and drug advice. The note is checked: any number not in the facts, or a word half in Latin and half in Devanagari, discards it (one retry, then a plain template). The model never sees the place name: it writes `{PLACE}` and the server puts the exact name back, so "Maidan" can't come back as "मीडान". | [`dispatch.ts`](backend/src/handlers/dispatch.ts) |
| **Verified Permissions (Cedar)** | A volunteer's live location exists only after they accept, and the patient's location is visible only to accepted responders while the incident is open. Every decision is logged and shown in the console. | [`template.yaml`](infra/template.yaml) (policies), [`cedar.ts`](backend/src/lib/cedar.ts) |
| **IoT Core** | MQTT over WebSocket, with presigned URLs scoped by an STS session policy to one incident's topics: events, live position and CPR rate. | [`iot.ts`](backend/src/lib/iot.ts), [`live.ts`](web/src/lib/live.ts) |
| **ECS Fargate + ALB** | Hosts the long-lived voice WebSocket. The ALB only accepts CloudFront's prefix list plus a secret origin header. The image is built in **CodeBuild** and stored in **ECR**. | [`template.yaml`](infra/template.yaml), [`build.yaml`](infra/build.yaml) |
| **Cognito** | Volunteer accounts. An optional-auth Lambda authorizer lets anonymous bystanders and signed-in volunteers share routes. | [`small.ts`](backend/src/handlers/small.ts) |
| **Textract** | Reads a CPR certificate photo (name, course, validity) and auto-verifies when it matches. | [`small.ts`](backend/src/handlers/small.ts) |
| **EventBridge Scheduler** | The 6 AM winter-morning reminder, per volunteer. | [`api.ts`](backend/src/handlers/api.ts) |
| **DynamoDB** | A single table with on-duty volunteers indexed by geohash cell, plus offers, events, per-connection rate counters and TTLs. | [`db.ts`](backend/src/lib/db.ts) |
| **CloudFront, S3, Lambda, API Gateway, SSM, CloudWatch, X-Ray** | Hosting, compute, secrets, metrics (`SecondsToFirstCompression`, `SecondsToFirstAccept`), a dashboard and alarms. | [`template.yaml`](infra/template.yaml) |

## Execution

- **The end-to-end test runs against the live stack** ([`scripts/e2e.mjs`](scripts/e2e.mjs)): SOS → ranked → wave 1 (a decline, then a 20 s timeout) → wave 2 accept, plus a backup → arrival → close → handover. Every stage is asserted.
- **Unit tests:** walking-time ranking, offer waves, capability tokens, certificate matching, and the handover safety net that rejects any number not in the logged facts ([`backend/test`](backend/test)). The compression detector is tested on synthetic chest motion at 80–140/min, plus a pause and a still phone ([`cpr.test.ts`](web/src/lib/cpr.test.ts)).
- **CI:** type-check, tests and builds for the backend, web and voice code, plus `cfn-lint` on the templates ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).
- **Real-path test** ([`scripts/real-path.mjs`](scripts/real-path.mjs)): a real (non-demo) SOS where nobody is on duty ranks nobody, widens to 4 km, reports "no volunteers" in under 3 s, offers nothing to anyone, and still writes a correct handover. A fourth SOS from one connection within 10 minutes is refused with "call 108 now". Incidents closed in the middle of dispatch end cleanly.
- **Real volunteer test** ([`scripts/volunteer-flow.mjs`](scripts/volunteer-flow.mjs)): two signed-in volunteer accounts (marked "test") and a real SOS, with nothing simulated.
  - Both volunteers are alerted 1.2 s after the SOS. Before accepting, a volunteer gets 403 on the patient's location (Cedar).
  - The first to accept becomes primary and gets an Amazon Location walking route. The second joins as backup.
  - Once someone arrives, no more alerts go out. The handover has the arrival time and no volunteer names. After close, the location is gone even for the responder.
  - In the same run, a drill reached only the drilling volunteer, even with another volunteer on duty 170 m away.
  - Races are tested on purpose: a backup joins in the same instant the primary arrives, and the primary taps "arrived" twice. Every responder change uses a versioned conditional write that retries, so none is lost ([`responders.test.ts`](backend/test/responders.test.ts) runs ten writers at once against the same rule).
  - Certificate uploads are a presigned POST that S3 itself caps at 10 MB and one image type. An 11 MB file and a wrong type are both refused in the test.
- **Scale test** ([`scripts/scale.mjs`](scripts/scale.mjs)): 1,000 on-duty volunteers in the index around central Kolkata, then 100 judge-mode emergencies started within 10 seconds, each through the full pipeline. The first run found a real bug: 9 of 100 incidents could not see their own simulated volunteers because the geohash index (a DynamoDB GSI) is eventually consistent and lagged under load. Those are now read by key with a strongly consistent read, and the rerun completed 100 of 100.
- **Measured so far:**

| Evidence | Result |
|---|---|
| Voice coach, first audio after connecting (Fargate in Mumbai → Sonic in Tokyo) | **1.6 s** |
| Ranking six volunteers by walking route | **207–352 ms** |
| Full judge-mode incident, SOS to handover (e2e, 17 Dec) | **82 s** |
| E5 scale test: 100 emergencies in 10 s, 1,000 volunteers in the index (17 and 18 Dec) | **100/100 completed** end to end, both runs |
| · create incident (API) | p50 **239 ms**, p95 373 ms |
| · ranking by walking time, under that load | p50 **609 ms**, p95 1.3 s |
| · SOS → volunteer accepts / arrives (judge mode includes a planned 20 s timeout) | p50 **28 s** / **75 s**, p95 29 s / 75 s |
| · every responder's walking route stored (100 primaries + 83 backups) | **183/183** |
| · ambulance here → handover note | p50 **4 s** |
| · handover safety net: Nova added "100–120/min", which was not in the facts, so the note was rebuilt from facts | **1 of 100**, caught |
| Real SOS with nobody on duty: "no volunteers" reported, nobody alerted | **2.7 s** |
| Real SOS to two signed-in volunteers alerted (no push, app open) | **1.3 s**, 31/31 checks pass |
| Backup accepting at the same instant the primary arrives (double-tapped) | **both kept**, arrival logged once |
| Coach during 2.5 min of compressions: slow, on target, a pause ([`voice-cpr.mjs`](scripts/voice-cpr.mjs), 18 Dec) | **10 lines, none repeated**; corrected the slow rate, restarted the pause, asked for a swap at 2 min |
| 3 voice sessions opened at once on one emergency | **2 served** (first audio 1.5 s), 1 refused |
| Prank protection: 4th SOS from one connection in 10 minutes | **refused (429)** |
| Coach announces "help is on the way" and "help has arrived" without being asked | **verified through CloudFront** |
| E1 real runs in a village (Kala Gachia, Panskura, West Bengal, 18–20 Dec): real SOS presses on the live stack, a real volunteer on foot | **27** SOS presses, **6** answered on foot |
| · real SOS → alert sent, ranked by walking time (20 Dec, incidents `93b715ca66e4` and `e794386a46ac`) | **0.45 s** and **0.50 s** (ranking 174 ms and 235 ms) |
| · real SOS → volunteer accepts → volunteer at the patient (`93b715ca66e4`, 14:33 IST) | **8 s** → **103 s** (1 min 43 s) |
| E3 first-time users: 12 people from the village, all over 50, none from the team, with a 74-year-old neighbour as the patient (pillow for compressions) | **12 of 12** used it; no formal SUS score was taken |
| E2 sensor rate accuracy against a metronome | not run before the deadline; the detector is unit-tested on synthetic motion at 80–140/min |

**Safety rules in the code:**
- Coaching follows IRC compression-only life support.
- The phone never claims "no CPR" when it simply had no sensor.
- The screen stays on for the whole emergency (Wake Lock). If the microphone is refused or the coach drops, recorded Hindi/English steps play instead and the coach reconnects without repeating itself.
- Demo incidents never dial 108.
- Simulated volunteers are always labelled.

**Who gets alerted, and when to stop** ([`rules.ts`](backend/src/lib/rules.ts), tested in [`rules.test.ts`](backend/test/rules.test.ts)):
- Demo and drill incidents only ever reach their own simulated volunteers (plus the drilling volunteer). A demo can never wake a real person.
- A real incident only alerts people who are on duty, reachable (push alerts on, or the app open in the last 2 minutes) and inside their duty window. Duty lasts 12 hours, so a forgotten toggle doesn't mean alerts at 3 AM.
- No new wave goes out once a responder has arrived or the bystander has handed over. Responders still walking get a quiet "stand down" alert.
- The arrival deadline scales with the walking time (1.6 × ETA + 90 s, between 4 and 20 minutes). If it passes, the next volunteers are offered and the first one is kept on the case.
- Each live voice session ends when the incident closes, with at most 2 at a time per incident.
- Rate limits per connection: SOS 3 per 10 min, demo 8 per 10 min (and 600 per hour in total), practice 20 per 10 min. The connection is identified by CloudFront's viewer address, which a client cannot spoof.
## Demo video

**[Watch on YouTube](https://youtu.be/_7CSD_OgUhQ)** (2:57), voiced by the team. A real SOS in a village in Panskura, shown on both phones: the bystander presses one button, the live Hindi coach starts, the nearest trained neighbour's phone rings 0.5 s later, he walks there, arrives 1 min 43 s after the SOS and takes over compressions on the beat. Then judge mode with the AWS service behind each step, the 12 first-time users and the measured numbers.

- 0:00 Idea and impact: winter, and the four minutes
- 0:24 The demo: one button, a live Hindi coach (Nova 2 Sonic)
- 0:52 The nearest trained neighbour's phone rings in 0.5 s
- 1:05 There in 1 min 43 s, and he takes over on the beat
- 1:17 Built on AWS: Amazon Location, Step Functions, Nova 2 Sonic, IoT Core, Verified Permissions, Nova 2 Lite
- 1:59 Design and usability: 12 villagers, all over 50, none from the team
- 2:09 Execution: 100 emergencies at once; three screens, Hindi first; try it
- 2:35 Where next, and why it doesn't replace 108

Close-ups of app screens in the video are recordings of the live site.

## Design and usability

- **Built for panic.** The SOS screen is one button, with no login and no form. After that there is one action per screen in huge Hindi text with an English subtitle, and **Call 108** always one tap away.
- **The coach speaks first.** A frozen bystander hears instructions before they have to think of a question. They can interrupt it (barge-in), and it answers "when will help come?" from live data.
- **The beat:** 110/min (the middle of the 100–120 band) as a sound, a vibration and a pulsing circle. With the phone under the hands, the accelerometer shows the live rate and says "faster" or "slower".
- **On a laptop too:** with no motion sensor, practice and judge mode count taps on the circle (or the space bar) with the same detector, so anyone at a desk can feel the band. Tap-counted sessions are stored apart from sensor ones, and a handover says "counted from screen taps". A real emergency never asks for taps: hands stay on the chest.
- **Works without data or location:** if the SOS can't reach the server, or the phone can't get a location, the screen says why and goes straight into offline coaching: Call 108, the recorded Hindi/English steps (cached by the service worker) and the compression beat, with a "try again" button. The GPS warms up as soon as the SOS screen opens, so the tap rarely waits for a cold fix.
- **Built for the 108 call:** the address (Amazon Location reverse geocode) and coordinates are on screen to read out, and one tap shares a map link with family on WhatsApp.
- **iPhone audio:** all sound runs through one Web Audio context unlocked inside the first tap, so the coach and the beat aren't silenced by iOS autoplay rules.
- **For volunteers:** a "Try a test alert" button runs a private drill about 250 m away: the real alert, route and coach, with only simulated neighbours, and nobody else alerted. A mission survives a reload or a locked phone. Arrival is marked automatically within 35 m. The volunteer sees whether the patient is breathing and how long the bystander has been pushing before they get there. iPhone users get the "Add to Home Screen" step that iOS needs before it allows alerts.
- **Privacy:** nobody sees a volunteer's location until they accept, and only while the incident is open (a Cedar policy).

---

## Run and deploy

Requirements: an AWS account with Bedrock access to Nova 2 Sonic and Nova 2 Lite, the SAM CLI, Node 22 and Python 3 with boto3.

```bash
node backend/setup-secrets.mjs                       # token secret + VAPID keys in SSM
aws cloudformation deploy --region ap-south-1 --stack-name chaar-minute-build \
  --template-file infra/build.yaml --capabilities CAPABILITY_IAM
IMAGE=$(bash scripts/build-voice.sh)                 # builds the voice image in CodeBuild
bash scripts/deploy.sh "$IMAGE"                      # SAM stack
python scripts/make-clips.py web/public/audio        # offline coaching clips (Polly)
bash scripts/deploy-web.sh                           # web app → S3 + CloudFront
node scripts/e2e.mjs                                 # end-to-end check
node scripts/real-path.mjs                           # real SOS with nobody on duty + rate limit
node scripts/volunteer-flow.mjs                      # two real test volunteers (.env.test-volunteers) + drill
TABLE=... LOAD_KEY=... node scripts/scale.mjs 100 1000   # scale test (key derived from the token secret)
```

## AI tools used

- **Claude Code** (Anthropic) helped write and debug the code, infrastructure and tests, and wrote the scripts that edit the demo video (ffmpeg).
- **In the product:** Amazon Nova 2 Sonic (voice coach), Amazon Nova 2 Lite (handover note), Amazon Polly (offline clips) and Amazon Textract (certificates).
- **For the demo video:** Amazon Transcribe timed the cuts and on-screen text to the voice-over. The voice-over is the team's own voice; nothing in the video is AI-voiced except the app's own Nova 2 Sonic coach.

## Credits and licences

- Fonts: [Inter](https://rsms.me/inter/), [Instrument Serif](https://fonts.google.com/specimen/Instrument+Serif), [Tiro Devanagari Hindi](https://fonts.google.com/specimen/Tiro+Devanagari+Hindi), [Noto Sans Devanagari](https://fonts.google.com/noto/specimen/Noto+Sans+Devanagari) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/), all under the SIL Open Font License 1.1, via Fontsource.
- Icons: drawn by hand for this project (inline SVG), no icon library.
- Maps: Amazon Location Service. Attribution is shown on every map.
- Libraries: React, React Router, MapLibre GL JS (BSD-3), MQTT.js, qrcode, ws and the AWS SDK for JavaScript.
- Emoji are system glyphs.
- Demo video music: synthesised in code for this video (no samples, no licence needed). Footage: filmed by the team in Panskura.
- Coaching content: Indian Resuscitation Council, *Compression-Only Life Support* guideline (2017, [PMC5702999](https://pmc.ncbi.nlm.nih.gov/articles/PMC5702999/)). Chaar Minute is not a medical device and does not replace 108.

Code: [MIT](LICENSE).
