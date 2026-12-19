# FreeReel — free AI video studio in your browser

**Type an idea. Get a finished video.** FreeReel turns one sentence into a narrated, captioned, ready-to-post video with **real AI image-to-video motion** — not just a pan-and-zoom slideshow.

Everything runs in the browser. There is no backend, no account, no API key to paste, no FreeReel watermark and nothing to pay. The whole app is a static site (Vite + React + TypeScript) that deploys to GitHub Pages for free.

---

## What it does

1. **Script** — A free AI writer turns your idea into a hook → build-up → payoff storyboard. Falls back to a volunteer open model on AI Horde, then to a built-in offline storyboard engine.
2. **Scene art** — Each scene is painted by free AI image models (Pollinations' free Sana tier), with an optional AI Horde fallback and a procedural on-device painter as the last resort.
3. **AI motion (real image-to-video)** — Every finished still is sent to a public Hugging Face **ZeroGPU** Space running an open image-to-video model:
   - **Wan 2.2 Fast** (`zerogpu-aoti/wan2-2-fp8da-aoti-faster`, backup mirror `linoyts/wan2-2-i2v-rCM`) — default. 16 fps, 832×480 (16:9), 480×832 (9:16) or 640×640 (1:1). It runs on a `large` GPU slice, so it is the lightest on quota (~20–35 GPU-seconds per 2–3 s clip).
   - **LTX-Video** (`Lightricks/ltx-video-distilled`) — secondary engine. 30 fps, 768 px fixed side, emitted at 768×448 / 448×768 / 640×640. It runs on `xlarge` (weighted 2× on quota), so pick it when you want smoother 30 fps and have GPU time to spare.
   - **Camera-move steering** — Every clip prompt is built from the scene's camera move (Dolly in, Dolly out, Orbit left/right, Pan left/right, Tilt up, Crane up, Handheld, FPV drone, Crash zoom, Bullet time, Locked off), the visual style and a hint from your scene. The whole prompt is editable per scene.
   - If a clip cannot be generated (quota spent, Space busy or offline, AI video toggled off), that scene automatically falls back to a **cinematic camera-motion still** (3D Ken Burns camera moves with grain, grade and light sweeps), so a video **always** finishes.
4. **Voiceover** — **Kokoro-82M** narrates locally in your browser (WebGPU/WASM via `kokoro-js`). The ~86 MB model downloads once on first use and is cached by the browser. No audio ever leaves your device.
5. **Captions** — Word-timed bold or clean captions drawn straight onto the video, synced to the narration.
6. **Music** — A brand-new, royalty-free score composed locally by FreeReel's Web Audio synthesizer (cinematic, lo-fi, synthwave or ambient mood).
7. **Render** — Preview plays in real time and **Render video** records the frame-perfect canvas with Web Audio mixed in, producing an HD MP4 (or WebM where MP4 recording is not supported): 1280×720 landscape, 720×1280 vertical or 1024×1024 square.

Projects autosave in your browser (IndexedDB), so you can close the tab and pick up where you left off.

---

## The honest fine print

FreeReel is genuinely free because it leans on free public services, open models and your own browser. Here is what that means in practice:

- **ZeroGPU quota is shared and limited.** Hugging Face gives every visitor a daily pool of GPU time shared across *all* ZeroGPU Spaces: about **120 seconds per day anonymously**, about **300 seconds (5 minutes) per day with a free Hugging Face account**, and 40 minutes for PRO. It resets 24 hours after first GPU use. The quota is per account/IP, not per site, so other ZeroGPU apps use the same pool.
- **Optional Hugging Face token.** Paste a free read token in **Settings → AI video** to unlock the larger logged-in quota and identify yourself for higher queue priority. The token is kept in this browser's `localStorage` and sent only to the Hugging Face Spaces that make the clips. It is never sent anywhere else, and FreeReel has no server to send it to.
- **A clip is real AI video, not a stock effect.** Clips are 2–5 seconds long (pick 2, 3, 4 or 5 s in Settings). FreeReel stretches shorter clips with slow motion and seamlessly replays them with short crossfades across longer scenes.
- **Outages happen.** The video Spaces, Pollinations' free image tier and AI Horde are community/free services that can rate-limit, change or go offline without notice. FreeReel is built so every failure degrades gracefully into a camera-motion still, an on-device illustration or a locally crafted storyboard.
- **Image footer crop.** Pollinations' free image tier can stamp a small footer logo on generated art. When that art is used for a clip, FreeReel crops the strip off before sending the picture to the video model, so it never appears in your clip.
- **Audio and video codecs vary by browser.** Chrome/Edge record MP4 (`avc1` + AAC) directly. Browsers without MP4 recording fall back to WebM. Keep the tab visible while rendering — recording happens in real time.
- **Not affiliated with anyone.** FreeReel is an independent open-source project, not affiliated with Hugging Face, Pollinations, AI Horde, Lightricks, Wan-AI, or any other model author. Model names are trademarks of their respective owners and are listed for attribution.

---

## Tech stack

| Layer | What FreeReel uses |
| --- | --- |
| App | Vite 6, React 19, TypeScript 5.7, hand-written CSS |
| Icons / fonts | `lucide-react`, locally bundled Inter / Sora / JetBrains Mono (`@fontsource-variable`) |
| Script | Pollinations text API → AI Horde → offline storyboard engine |
| Scene art | Pollinations free Sana tier → optional AI Horde → procedural canvas painter |
| AI motion | Hugging Face ZeroGPU Gradio Spaces: Wan 2.2 Fast (primary), LTX-Video (secondary) |
| Narration | Kokoro-82M via `kokoro-js` (local WebGPU/WASM) |
| Music | Procedural Web Audio synthesizer |
| Preview / export | Canvas 2D timeline, `ClipDeck` video compositor, `MediaRecorder`, `fix-webm-duration` |
| Storage | IndexedDB (`freereel` → `projects` → `last-project`), `localStorage` for the optional HF token |

### How the clip compositor works

Clips are usually shorter than the scene they animate (scenes run at least ~3.7 s so narration fits; a clip can be 2–3 s). `src/lib/clipDeck.ts` keeps a small hidden pool of `<video>` elements for each scene:

- Short scenes play the clip in slow motion (`playbackRate` down to 0.5×).
- Long scenes replay the clip in passes with 0.65 s crossfades, using two off-screen players per scene so the loop is seamless.
- The renderer draws the live `<video>` frame first; if the player is missing or not ready (or AI video is off), it draws the still with the same camera preset instead.

This logic is shared by the live preview and the export recorder, so what you preview is what you download.

---

## Run locally

Requirements: **Node.js 20.19+ / 22.12+** (or 22 LTS) and npm.

```bash
npm install
npm run dev        # http://127.0.0.1:5173
```

Production build:

```bash
npm run build      # type-checks with tsc and outputs dist/
npm run preview    # serve the production build locally
```

The app uses a relative base (`base: './'` in `vite.config.ts`), so the same `dist/` works at a domain root or in any subfolder.

---

## Deploy to GitHub Pages

The repository ships with a GitHub Actions workflow at `.github/workflows/deploy.yml` that builds and publishes the site on every push to `main`.

1. Create a new repository on GitHub and push this folder to it:

   ```bash
   git init
   git add .
   git commit -m "FreeReel — free AI video studio"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<repo-name>.git
   git push -u origin main
   ```

2. In the repository, open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. Wait for the **Deploy FreeReel to GitHub Pages** workflow to finish. Your studio is live at `https://<your-username>.github.io/<repo-name>/`.

If you prefer not to use Actions, run `npm run build` and publish the contents of `dist/` with any static host (GitHub Pages branch, Netlify, Vercel, Cloudflare Pages, S3). No environment variables or server code are needed. `public/.nojekyll` is already included so GitHub Pages serves the built assets untouched.

After cloning, keep the number of parallel sessions in mind: every visitor shares the same free daily GPU quota per network/account.

---

## Using the studio

- **Composer (home)** — Describe your video (one sentence is enough), pick a visual style, format (16:9, 9:16, 1:1), length (20/30/45/60 s), narrator voice, and toggles for Captions, Music and **AI video**.
- **Pipeline strip** — Shows five live stages: Script → Scene art → AI motion → Voiceover → Score. Every stage can fail gracefully without blocking the render.
- **Storyboard cards** — Edit narration, image prompt, camera move, or upload your own picture. Each card shows whether it has an **AI clip** (engine, length, resolution, fps), a **camera-motion still**, its generation status, and a collapsible **steering prompt**. Use **Re-animate** (per scene) or **Animate all scenes with AI** (Settings) to regenerate clips, e.g. after changing camera move, style or clip length. Outdated clips are marked *out of date* until re-animated.
- **Settings → AI video** — Toggle AI motion, pick the engine (Auto / Wan 2.2 Fast / LTX-Video), clip length (2–5 s), global camera move (or Auto director), and store an optional Hugging Face token. Changing engine/clip length does not delete existing clips.
- **Render video** — Records the complete video in real time and offers an HD download. Nothing is uploaded anywhere.

---

## Project structure

```
freereel/
├─ .github/workflows/deploy.yml   # GitHub Pages build + deploy
├─ index.html
├─ public/                        # favicon, .nojekyll, showcase stills
├─ src/
│  ├─ App.tsx                     # state, autosave, pipeline orchestration (script → visuals → motion → voices → music)
│  ├─ components/
│  │  ├─ Home.tsx                 # landing page, models, FAQs
│  │  ├─ Composer.tsx             # idea form
│  │  ├─ Studio.tsx               # preview, transport, timeline, ClipDeck wiring
│  │  ├─ SceneCard.tsx            # per-scene editing + AI clip controls
│  │  ├─ SettingsPanel.tsx        # voice, captions, AI video, token, music, grade
│  │  ├─ PipelineStrip.tsx        # 5-stage progress strip
│  │  └─ ExportModal.tsx          # render + download dialog
│  ├─ data/presets.ts             # styles, voices, camera moves, engines, clip lengths, defaults
│  ├─ lib/
│  │  ├─ script.ts                # Pollinations → AI Horde → offline storyboard
│  │  ├─ images.ts                # Pollinations images → AI Horde → procedural fallback
│  │  ├─ video.ts                 # ZeroGPU Gradio client, Wan 2.2 Fast / LTX-Video payloads, quota errors
│  │  ├─ clipDeck.ts              # hidden video pool: slow-mo, crossfaded passes, fallback
│  │  ├─ renderer.ts              # canvas timeline: clips first, camera-move stills as fallback
│  │  ├─ exporter.ts              # real-time MediaRecorder export with mixed audio
│  │  ├─ tts.ts                   # Kokoro-82M narration (local)
│  │  ├─ music.ts                 # procedural score synthesizer
│  │  ├─ audio.ts, procedural.ts  # audio helpers, local illustration painter
│  │  ├─ storage.ts, utils.ts     # IndexedDB autosave, shared helpers
│  ├─ types.ts
│  ├─ styles.css                  # landing page theme
│  └─ studio.css                  # studio theme
├─ package.json
└─ vite.config.ts
```

---

## Privacy

- Your prompt, script, narration text, generated voices, scene art, clips and finished videos stay in your browser unless a step needs a remote model:
  - The idea/scene prompts go to Pollinations (and AI Horde if used) for script and image generation.
  - Scene images go to the Hugging Face video Spaces for AI motion.
  - The first narration downloads the Kokoro model once from Hugging Face.
- No analytics, no cookies, no accounts, no tracking.
- The optional Hugging Face token is stored only in `localStorage` under `freereel-hf-token` and sent only to the Hugging Face video Spaces as `X-HF-Authorization`.

---

## Credits

- [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) narration via [kokoro-js](https://www.npmjs.com/package/kokoro-js)
- [Wan 2.2](https://huggingface.co/Wan-AI/Wan2.2-I2V-A14B) Fast ZeroGPU Space by `zerogpu-aoti` / `linoyts`
- [LTX-Video](https://huggingface.co/Lightricks/LTX-Video) ZeroGPU Space by `Lightricks`
- [Pollinations](https://pollinations.ai) free text and image tiers, [AI Horde](https://aihorde.net) volunteer models
- [Hugging Face ZeroGPU](https://huggingface.co/docs/hub/spaces-zerogpu) for free public GPU time
- Icons by [lucide](https://lucide.dev), fonts Inter / Sora / JetBrains Mono via Fontsource

## License

[MIT](LICENSE) — use it, fork it, ship it, sell what you make with it.
