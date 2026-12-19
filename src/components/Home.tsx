import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  Captions,
  Check,
  ChevronDown,
  Clapperboard,
  Download,
  Film,
  Github,
  Image as ImageIcon,
  Layers,
  Mic2,
  Music2,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Type,
  Wand2,
  Zap,
} from 'lucide-react';
import { EXAMPLES, SHOWCASE_ITEMS, VOICE_MAP } from '../data/presets';
import type { Project, ProjectSettings } from '../types';
import { formatTime, totalDuration } from '../lib/utils';
import { Composer, assetUrl } from './Composer';
import { Logo } from './Logo';

interface HomeProps {
  settings: ProjectSettings;
  onPatch: (patch: Partial<ProjectSettings>) => void;
  onGenerate: () => void;
  recent: Project | null;
  onResume: () => void;
  githubUrl: string;
}

const FAQS = [
  {
    q: 'Is FreeReel really free?',
    a: 'Yes. Every feature works without a subscription, trial or card. FreeReel combines free public AI tiers — free image models and open video models on public Hugging Face GPUs with a shared free daily quota — with open-source models that run right in your browser. When a free service is busy or its quota runs out, built-in fallbacks keep your video moving so you can always finish.',
  },
  {
    q: 'Do I need an API key or an account?',
    a: 'No. Open the page, type an idea and press Generate. There is nothing to install, no sign-up and no key to paste. Your prompt, narration, voice files and finished videos stay on your device. Completely optional: a free Hugging Face token can be pasted in Settings to raise the free daily GPU quota for AI motion clips (from about 2 to about 5 minutes a day). Without it, everything still works.',
  },
  {
    q: 'How is the video actually made?',
    a: "A free AI writer turns your idea into a scene-by-scene storyboard. Free AI image models paint each scene, then open image-to-video models (Wan 2.2 Fast, with LTX-Video as backup) animate each picture into a real short clip on public Hugging Face ZeroGPU Spaces — actual living motion and camera moves, not just a zoom. Kokoro-82M narrates with a neural voice running locally, FreeReel's synthesizer composes an original score, captions sync to the speech, and the whole thing is drawn to canvas and recorded as a real video file in your browser.",
  },
  {
    q: 'What happens when the free GPU quota runs out?',
    a: 'ZeroGPU gives every visitor a free shared daily pool — roughly 2 minutes of GPU time anonymously, or about 5 minutes a day with a free Hugging Face account, resetting 24 hours after first use. A 2–3 second AI clip uses a small slice of that, and each scene is saved the moment it is made. When the quota is spent or a Space is busy, that scene automatically becomes a cinematic camera-motion shot instead (dolly, orbit, FPV drone, crash zoom, handheld and more), so your video always completes and never gets stuck.',
  },
  {
    q: 'How long does a video take?',
    a: 'Plan on roughly 3–6 minutes for a 30-second video with AI motion. The free image tier spaces requests about 45 seconds apart, so visuals queue politely while narration and music are prepared in parallel. Each AI clip then takes roughly 10–45 seconds on the free public GPU. If the image service or video Spaces stay busy, FreeReel paints an on-device illustration or falls back to camera motion so the video still finishes. Rendering itself runs in real time — a 30-second video takes about 30 seconds to record.',
  },
  {
    q: 'Will my video have a watermark?',
    a: "FreeReel never adds its own watermark. Scene visuals come from the free tier of Pollinations' image API, which stamps a tiny logo in the bottom corner of its images — so FreeReel crops that strip out before framing or animating a shot. The open image-to-video models (Wan 2.2 Fast, LTX-Video) run on community-hosted public Spaces that may change or go offline at any time, and they don't stamp the clips. If a volunteer AI Horde model or the on-device painter steps in, there is no stamp at all. The finished file is yours to post and edit anywhere.",
  },
  {
    q: 'What can I export?',
    a: 'An HD 720p video in 16:9, 9:16 or 1:1 — MP4 or WebM, whichever your browser records best. That covers YouTube, Reels, Shorts, TikTok and square feed posts. Everything is assembled and recorded locally, so downloads are instant and private.',
  },
  {
    q: 'Does it work on phones and older laptops?',
    a: 'The studio is responsive and runs in current Chrome, Edge, Firefox and Safari. AI clips are generated on remote free GPUs, so even a phone can animate scenes; the first narration downloads an ~86 MB open voice model (then it is cached), and the real-time renderer prefers a visible tab. Phones work, but expect a slower first run.',
  },
];

const FEATURES = [
  {
    icon: Wand2,
    title: 'A script with a hook',
    copy: 'A free AI writer drafts a tight hook → build-up → payoff storyboard, one scene at a time. Not feeling a line? Every word and image prompt is editable.',
    art: 'script',
    tag: 'AI writer',
  },
  {
    icon: Film,
    title: 'Scenes that actually move',
    copy: 'Open image-to-video models animate your scene art into real AI clips with living motion and camera moves. Quota used up or a Space busy? Cinematic camera-motion shots take over automatically.',
    art: 'motion',
    tag: 'AI motion engine',
  },
  {
    icon: Mic2,
    title: 'Voices with range',
    copy: 'Eight neural narrators from Kokoro-82M, running locally in your browser. Warm, bright, deep, British or late-night radio — pick your vibe.',
    art: 'voice',
    tag: 'On-device voice',
  },
  {
    icon: Music2,
    title: 'An original soundtrack',
    copy: 'Cinematic, lo-fi, synthwave or ambient. FreeReel composes a brand-new, royalty-free score for every project — no stock loops, no licences.',
    art: 'music',
    tag: 'Built-in composer',
  },
  {
    icon: Captions,
    title: 'Captions that keep up',
    copy: 'Word-synced bold or clean captions are timed to the narration automatically. Made for sound-off scrolling, with your accent colour.',
    art: 'captions',
    tag: 'Auto-synced',
  },
  {
    icon: ShieldCheck,
    title: 'Yours, with zero strings',
    copy: 'HD download, no FreeReel watermark, no account, no API keys and no expiry. Your ideas, narration and final cut stay in your browser — only a scene image is sent out to animate it.',
    art: 'free',
    tag: 'Always free',
  },
] as const;

const STEPS = [
  {
    n: '01',
    icon: Wand2,
    title: 'Describe it',
    copy: 'Type one sentence — a story, an explainer, a what-if. Pick a look, format, length and narrator.',
  },
  {
    n: '02',
    icon: Clapperboard,
    title: 'AI builds the storyboard',
    copy: 'Script, scene art, real AI motion clips, narration, score and captions appear together. Tweak any line, swap any visual, re-animate any scene.',
  },
  {
    n: '03',
    icon: Download,
    title: 'Render & download',
    copy: 'Preview the finished film, hit render, and keep your HD video. No watermark, no checkout, no catch.',
  },
];

const CAPABILITIES = [
  'AI script',
  'Scene art',
  'Real AI video clips',
  'Camera moves',
  'Neural voiceover',
  'Original score',
  'Word-synced captions',
  'HD download',
];

export function Home({ settings, onPatch, onGenerate, recent, onResume, githubUrl }: HomeProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const focusComposer = () => {
    document.getElementById('composer')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => textareaRef.current?.focus({ preventScroll: true }), 450);
  };

  const useIdea = (prompt: string, styleId: (typeof SHOWCASE_ITEMS)[number]['styleId'], aspect: (typeof SHOWCASE_ITEMS)[number]['aspect']) => {
    onPatch({ prompt, style: styleId, aspect });
    focusComposer();
  };

  const recentVoice = recent ? VOICE_MAP[recent.settings.voice] : null;

  return (
    <div className="home">
      <div className="home-bg" aria-hidden="true">
        <div className="bg-grid" />
        <div className="bg-glow bg-glow-a" />
        <div className="bg-glow bg-glow-b" />
        <div className="bg-glow bg-glow-c" />
      </div>

      <header className="site-nav">
        <div className="container nav-inner">
          <a href="#top" className="nav-logo" aria-label="FreeReel home">
            <Logo />
          </a>
          <nav className="nav-links" aria-label="Primary">
            <a href="#showcase">Showcase</a>
            <a href="#how">How it works</a>
            <a href="#features">Features</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className="nav-actions">
            <a className="nav-ghost" href={githubUrl} target="_blank" rel="noreferrer">
              <Github size={17} />
              <span>Open source</span>
            </a>
            <button type="button" className="btn btn-nav" onClick={focusComposer}>
              Start creating
              <ArrowRight size={15} />
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="hero">
          <div className="container hero-grid">
            <div className="hero-copy">
              <div className="hero-badge">
                <span className="badge-pulse" />
                100% free <span className="badge-sep">·</span> open source <span className="badge-sep">·</span> no sign-up
              </div>
              <h1>
                Type an idea.
                <br />
                Get a finished <span className="grad-text">video.</span>
              </h1>
              <p className="hero-lead">
                FreeReel writes the script, paints every scene, animates them into real AI video clips, narrates with a
                neural voice, adds an original soundtrack and synced captions — then renders a ready-to-post video{' '}
                <strong>right in your browser</strong>. No keys. No credits. No FreeReel watermark.
              </p>
              <ul className="hero-checks">
                <li><Check size={15} /> No sign-up</li>
                <li><Check size={15} /> No API keys</li>
                <li><Check size={15} /> Real AI motion clips</li>
                <li><Check size={15} /> No FreeReel watermark</li>
                <li><Check size={15} /> Private &amp; on-device voice</li>
              </ul>

              {recent && recent.scenes.length > 0 && (
                <button type="button" className="resume-card" onClick={onResume}>
                  <span className="resume-thumb">
                    {recent.scenes[0]?.image ? (
                      <img src={recent.scenes[0].image} alt="" />
                    ) : (
                      <Clapperboard size={20} />
                    )}
                  </span>
                  <span className="resume-text">
                    <span className="resume-eyebrow">Continue where you left off</span>
                    <span className="resume-title">{recent.title}</span>
                    <span className="resume-meta">
                      {recent.scenes.length} scenes · {formatTime(totalDuration(recent.scenes))}
                      {recentVoice ? ` · ${recentVoice.name}` : ''}
                    </span>
                  </span>
                  <span className="resume-go">
                    Resume <ArrowRight size={15} />
                  </span>
                </button>
              )}

              <a href="#how" className="hero-scroll">
                See how it works <ArrowDown size={15} />
              </a>
            </div>

            <div className="hero-composer">
              <Composer
                settings={settings}
                onPatch={onPatch}
                onSubmit={onGenerate}
                textareaRef={textareaRef}
              />
            </div>
          </div>

          <div className="container">
            <div className="capability-strip" aria-label="What every FreeReel video includes">
              {CAPABILITIES.map((item, i) => (
                <span key={item} className="capability">
                  {i > 0 && <span className="cap-dot" aria-hidden="true" />}
                  {item}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section className="section showcase" id="showcase">
          <div className="container">
            <div className="section-head">
              <span className="section-kicker"><Star size={13} /> Made with FreeReel</span>
              <h2>One sentence in.<br />A finished short out.</h2>
              <p>
                These frames were painted by the same free AI image models FreeReel uses every day. Pick one to try
                it yourself — edit the prompt and make it yours.
              </p>
            </div>
            <div className="showcase-grid">
              {SHOWCASE_ITEMS.map((item) => (
                <article key={item.image} className="showcase-card">
                  <div className="showcase-thumb">
                    <img src={assetUrl(item.image)} alt={item.caption} loading="lazy" draggable={false} />
                    <div className="showcase-shade" />
                    <div className="showcase-top">
                      <span className="pill pill-dark">{item.style}</span>
                      <span className="pill pill-dark">{item.duration}</span>
                    </div>
                    <div className="showcase-play" aria-hidden="true">
                      <Play size={20} fill="currentColor" />
                    </div>
                    <div className="showcase-caption">{item.caption}</div>
                    <div className="showcase-progress" aria-hidden="true">
                      <span />
                    </div>
                  </div>
                  <div className="showcase-foot">
                    <div>
                      <strong>{item.style} short</strong>
                      <span>AI script · AI art · AI motion · neural voice · score</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-small btn-ghost"
                      onClick={() => useIdea(item.prompt, item.styleId, item.aspect)}
                    >
                      Try this idea <ArrowUpRight size={14} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="section how" id="how">
          <div className="container">
            <div className="section-head">
              <span className="section-kicker"><Layers size={13} /> How it works</span>
              <h2>From blank page to final cut in three steps.</h2>
              <p>No timelines to learn, no plugins to install. Just one idea and a couple of minutes.</p>
            </div>
            <div className="steps-grid">
              {STEPS.map((step) => {
                const Icon = step.icon;
                return (
                  <article key={step.n} className="step-card">
                    <div className="step-top">
                      <span className="step-num">{step.n}</span>
                      <span className="step-icon"><Icon size={20} /></span>
                    </div>
                    <h3>{step.title}</h3>
                    <p>{step.copy}</p>
                    {step.n === '01' && (
                      <div className="step-art step-art-prompt">
                        <span className="art-caret" />
                        <span>A tiny robot gardner saves the last glowing flower…</span>
                      </div>
                    )}
                    {step.n === '02' && (
                      <div className="step-art step-art-board">
                        {[0, 1, 2].map((i) => (
                          <div key={i} className="art-frame">
                            <img src={assetUrl(['showcase/cinematic.jpg', 'showcase/clay.jpg', 'showcase/anime.jpg'][i])} alt="" loading="lazy" />
                            <span className="art-frame-bar" style={{ width: `${58 + i * 12}%` }} />
                            <span className="art-frame-bar short" style={{ width: `${34 + i * 8}%` }} />
                          </div>
                        ))}
                      </div>
                    )}
                    {step.n === '03' && (
                      <div className="step-art step-art-render">
                        <div className="art-render-frame">
                          <img src={assetUrl('showcase/documentary.jpg')} alt="" loading="lazy" />
                          <span className="art-render-badge"><Play size={10} fill="currentColor" /> HD</span>
                        </div>
                        <div className="art-render-bar"><span /></div>
                        <div className="art-render-file">
                          <Download size={13} /> my-video.mp4 <span>2.4 MB</span>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section className="section features" id="features">
          <div className="container">
            <div className="section-head">
              <span className="section-kicker"><Zap size={13} /> Everything included</span>
              <h2>Everything a video needs.<br />Nothing to pay for.</h2>
              <p>
                FreeReel is a complete mini-studio, not a one-trick demo. Each part is designed to work for free,
                without accounts or watermarks.
              </p>
            </div>
            <div className="features-grid">
              {FEATURES.map((feature) => {
                const Icon = feature.icon;
                return (
                  <article key={feature.title} className="feature-card">
                    <div className="feature-head">
                      <span className="feature-icon"><Icon size={20} /></span>
                      <span className="feature-tag">{feature.tag}</span>
                    </div>
                    <h3>{feature.title}</h3>
                    <p>{feature.copy}</p>
                    <div className={`feature-art feature-art-${feature.art}`} aria-hidden="true">
                      {feature.art === 'script' && (
                        <>
                          <div className="fake-line"><span className="fake-chip">HOOK</span><span className="skeleton" style={{ width: '72%' }} /></div>
                          <div className="fake-line"><span className="fake-chip alt">BUILD</span><span className="skeleton" style={{ width: '58%' }} /></div>
                          <div className="fake-line"><span className="fake-chip alt2">PAYOFF</span><span className="skeleton" style={{ width: '64%' }} /></div>
                        </>
                      )}
                      {feature.art === 'motion' && (
                        <div className="motion-frames">
                          <div className="motion-frame a"><img src={assetUrl('showcase/cinematic.jpg')} alt="" loading="lazy" /></div>
                          <div className="motion-frame b"><img src={assetUrl('showcase/cinematic.jpg')} alt="" loading="lazy" /></div>
                          <div className="motion-frame c"><img src={assetUrl('showcase/cinematic.jpg')} alt="" loading="lazy" /></div>
                        </div>
                      )}
                      {feature.art === 'voice' && (
                        <div className="waveform">
                          {Array.from({ length: 34 }).map((_, i) => (
                            <span key={i} style={{ height: `${18 + Math.abs(Math.sin(i * 0.9)) * 72}%`, animationDelay: `${i * 0.06}s` }} />
                          ))}
                        </div>
                      )}
                      {feature.art === 'music' && (
                        <div className="eq-row">
                          {['Cinematic', 'Lo-fi', 'Synthwave', 'Ambient'].map((mood, idx) => (
                            <div key={mood} className={`eq-card ${idx === 0 ? 'active' : ''}`}>
                              <div className="eq-bars">
                                {[0, 1, 2, 3].map((b) => (
                                  <span key={b} style={{ height: `${30 + ((b * 37 + idx * 19) % 60)}%` }} />
                                ))}
                              </div>
                              {mood}
                            </div>
                          ))}
                        </div>
                      )}
                      {feature.art === 'captions' && (
                        <div className="caption-demo">
                          <span className="cap-word">Every</span>
                          <span className="cap-word active">great</span>
                          <span className="cap-word">story</span>
                          <span className="cap-word">starts</span>
                          <span className="cap-word">with</span>
                          <span className="cap-word">a</span>
                          <span className="cap-word accent">spark.</span>
                        </div>
                      )}
                      {feature.art === 'free' && (
                        <div className="free-badges">
                          <span><Check size={13} /> 720p HD</span>
                          <span><Check size={13} /> No watermark</span>
                          <span><Check size={13} /> No account</span>
                          <span><Check size={13} /> MP4 / WebM</span>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section className="section models">
          <div className="container">
            <div className="models-card">
              <div className="models-intro">
                <span className="section-kicker"><AudioLines size={13} /> Built on open models</span>
                <h2>Free because it&apos;s built on things that are free.</h2>
                <p>
                  No hidden trial, no bait-and-switch. FreeReel stacks open-source models and genuinely free public
                  tiers — and adds local / camera-motion fallbacks for the moments they&apos;re busy or out of free quota.
                </p>
              </div>
              <div className="models-list">
                <div className="model-row">
                  <span className="model-badge image"><ImageIcon size={16} /></span>
                  <div><strong>Sana · Pollinations</strong><span>Scene art · free public image tier</span></div>
                  <span className="model-pill">No key</span>
                </div>
                <div className="model-row">
                  <span className="model-badge video"><Clapperboard size={16} /></span>
                  <div><strong>Wan 2.2 Fast · LTX-Video</strong><span>Real image-to-video · community ZeroGPU Spaces on Hugging Face</span></div>
                  <span className="model-pill">Free daily quota</span>
                </div>
                <div className="model-row">
                  <span className="model-badge voice"><Mic2 size={16} /></span>
                  <div><strong>Kokoro-82M</strong><span>Neural voice · runs locally in your browser</span></div>
                  <span className="model-pill">On-device</span>
                </div>
                <div className="model-row">
                  <span className="model-badge writer"><Type size={16} /></span>
                  <div><strong>Free AI writers</strong><span>Script · open writer with volunteer fallback</span></div>
                  <span className="model-pill">No key</span>
                </div>
                <div className="model-row">
                  <span className="model-badge synth"><Music2 size={16} /></span>
                  <div><strong>Web Audio + Canvas</strong><span>Original score, camera-motion fallback &amp; 720p recording</span></div>
                  <span className="model-pill">On-device</span>
                </div>
              </div>
            </div>
            <p className="models-note">
              <RefreshCw size={13} />
              Free tiers can have queues. FreeReel spaces requests politely, retries automatically, and switches to a
              volunteer model, on-device art or cinematic camera motion if a service or GPU quota is unavailable — so
              a video always comes out. Third-party Spaces are community-hosted and not affiliated with FreeReel.
            </p>
          </div>
        </section>

        <section className="section faq" id="faq">
          <div className="container faq-grid">
            <div className="faq-intro">
              <span className="section-kicker">Questions</span>
              <h2>Good to know before you hit generate.</h2>
              <p>Everything you might be wondering about the free part, the AI part, and the no-catch part.</p>
              <a href="#composer" className="btn btn-ghost" onClick={(e) => { e.preventDefault(); focusComposer(); }}>
                <Sparkles size={15} /> Start your first video
              </a>
            </div>
            <div className="faq-list">
              {FAQS.map((item, i) => {
                const open = openFaq === i;
                return (
                  <div key={item.q} className={`faq-item ${open ? 'open' : ''}`}>
                    <button
                      type="button"
                      className="faq-q"
                      aria-expanded={open}
                      onClick={() => setOpenFaq(open ? null : i)}
                    >
                      <span>{item.q}</span>
                      <ChevronDown size={18} className="faq-chev" />
                    </button>
                    <div className="faq-a-wrap" hidden={!open}>
                      <p className="faq-a">{item.a}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="section cta-section">
          <div className="container">
            <div className="cta-card">
              <div className="cta-glow" aria-hidden="true" />
              <span className="section-kicker"><Sparkles size={13} /> Your turn</span>
              <h2>Your next video is one sentence away.</h2>
              <p>Free forever. No account, no card, no watermark. Just type and go.</p>
              <button type="button" className="btn btn-primary btn-large" onClick={focusComposer}>
                Open the studio <ArrowRight size={17} />
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div className="footer-brand">
            <Logo size={28} />
            <p>The free, open-source AI video studio that lives in your browser.</p>
          </div>
          <div className="footer-links">
            <a href="#showcase">Showcase</a>
            <a href="#how">How it works</a>
            <a href="#features">Features</a>
            <a href="#faq">FAQ</a>
            <a href={githubUrl} target="_blank" rel="noreferrer"><Github size={15} /> GitHub</a>
          </div>
          <div className="footer-bottom">
            <span>© {new Date().getFullYear()} FreeReel · Open source under the MIT licence</span>
            <span className="footer-models">
              Voice: Kokoro-82M · Art: Sana / Pollinations free tier · Motion: Wan 2.2 Fast / LTX-Video on Hugging Face
              ZeroGPU · Made for creators
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
