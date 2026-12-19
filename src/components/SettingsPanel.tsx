import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Captions,
  Check,
  Clapperboard,
  Info,
  KeyRound,
  Loader2,
  Mic2,
  Music2,
  Palette,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Square,
  Video,
  Volume2,
} from 'lucide-react';
import {
  ACCENTS,
  ASPECT_MAP,
  CAMERA_MAP,
  CAMERA_MOVES,
  CLIP_LENGTHS,
  MUSIC_MOODS,
  STYLES,
  STYLE_MAP,
  VIDEO_ENGINES,
  VOICE_MAP,
  VOICES,
  engineLabel,
} from '../data/presets';
import type { Project, ProjectSettings } from '../types';
import { createLiveAudioContext } from '../lib/audio';
import { renderMusic } from '../lib/music';
import { clearQuotaBlock, getQuotaBlock, loadHfToken, saveHfToken } from '../lib/video';
import { cn, formatTime, totalDuration } from '../lib/utils';
import { assetUrl } from './Composer';

interface SettingsPanelProps {
  project: Project;
  voiceBusy: string | null;
  staleCount: number;
  clipsBusy: boolean;
  onUpdateSettings: (patch: Partial<ProjectSettings>) => void;
  onRegenerateVoice: (target: string | 'all') => void;
  onRegenerateAllClips: () => void;
  onToast: (text: string, kind?: 'success' | 'info' | 'error') => void;
}

function Switch({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={cn('switch', on && 'on')}
      onClick={onClick}
    >
      <span className="switch-dot" />
    </button>
  );
}

export function SettingsPanel({
  project,
  voiceBusy,
  staleCount,
  clipsBusy,
  onUpdateSettings,
  onRegenerateVoice,
  onRegenerateAllClips,
  onToast,
}: SettingsPanelProps) {
  const { settings } = project;
  const voice = VOICE_MAP[settings.voice] ?? VOICES[0];
  const aspect = ASPECT_MAP[settings.aspect];
  const [previewing, setPreviewing] = useState(false);
  const previewRef = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode } | null>(null);
  const previewTokenRef = useRef(0);
  const [tokenDraft, setTokenDraft] = useState('');
  const [hasToken, setHasToken] = useState(() => Boolean(loadHfToken()));
  const quotaBlock = getQuotaBlock();
  const clipCount = project.scenes.filter((scene) => scene.clip).length;
  const staleClips = project.scenes.filter((scene) => scene.clip && scene.videoStale).length;
  const withArt = project.scenes.filter((scene) => scene.image).length;
  const camera = CAMERA_MAP[settings.cameraMove] ?? CAMERA_MAP.auto;

  const saveToken = () => {
    const token = tokenDraft.trim();
    if (!token) return;
    saveHfToken(token);
    setHasToken(true);
    setTokenDraft('');
    clearQuotaBlock();
    onToast('Hugging Face token saved in this browser — 5 minutes of free GPU quota a day unlocked.', 'success');
  };

  const removeToken = () => {
    saveHfToken('');
    setHasToken(false);
    setTokenDraft('');
    onToast('Hugging Face token removed from this browser.', 'info');
  };

  const stopPreview = useCallback(() => {
    previewTokenRef.current++;
    const current = previewRef.current;
    if (current) {
      previewRef.current = null;
      try {
        current.src.onended = null;
        current.src.stop();
      } catch {
        // already stopped
      }
      if (current.ctx.state !== 'closed') current.ctx.close().catch(() => undefined);
    }
    setPreviewing(false);
  }, []);

  // Stop any running preview when leaving the panel or changing the mood.
  useEffect(() => stopPreview, [stopPreview]);
  useEffect(() => {
    stopPreview();
  }, [settings.musicMood, settings.music, stopPreview]);

  const toggleMusicPreview = async () => {
    if (previewing) {
      stopPreview();
      return;
    }
    const token = ++previewTokenRef.current;
    setPreviewing(true);
    try {
      const buffer = await renderMusic(settings.musicMood, 7.5, 48_000, 4242);
      if (token !== previewTokenRef.current) return;
      if (!buffer) throw new Error('Audio rendering is unavailable');
      const ctx = createLiveAudioContext();
      await ctx.resume();
      if (token !== previewTokenRef.current) {
        ctx.close().catch(() => undefined);
        return;
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = Math.max(0.05, Math.min(1, settings.musicVolume * 1.6));
      src.connect(gain);
      gain.connect(ctx.destination);
      src.onended = () => {
        if (previewRef.current?.src === src) {
          previewRef.current = null;
          if (ctx.state !== 'closed') ctx.close().catch(() => undefined);
          setPreviewing(false);
        }
      };
      previewRef.current = { ctx, src };
      src.start();
    } catch {
      if (token === previewTokenRef.current) {
        previewTokenRef.current++;
        setPreviewing(false);
        onToast('Could not preview the music in this browser.', 'error');
      }
    }
  };

  const total = totalDuration(project.scenes);
  const sourceLabel =
    project.scriptSource === 'pollinations'
      ? 'Free AI writer'
      : project.scriptSource === 'horde'
        ? 'Volunteer open model'
        : project.scriptSource === 'offline'
          ? 'Offline story engine'
          : '—';

  return (
    <div className="settings-body">
      {/* ------------------------------ Voice ------------------------------ */}
      <section className="set-section">
        <div className="set-head">
          <h3><Mic2 size={15} /> Voiceover</h3>
          <span className="set-chip">{voice.flag} {voice.name}</span>
        </div>
        <div className="select-wrap">
          <select
            className="set-select"
            value={settings.voice}
            onChange={(event) => onUpdateSettings({ voice: event.target.value })}
            aria-label="Narrator voice"
          >
            {VOICES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.flag} {item.name} — {item.desc}
              </option>
            ))}
          </select>
          <svg className="select-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </div>
        <p className="set-hint">{voice.desc} · {voice.lang}</p>

        <div className="range-row">
          <label htmlFor="voice-volume"><Volume2 size={13} /> Voice volume</label>
          <span>{Math.round(settings.voiceVolume * 100)}%</span>
        </div>
        <input
          id="voice-volume"
          className="range"
          type="range"
          min={0}
          max={1}
          step={0.02}
          value={settings.voiceVolume}
          onChange={(event) => onUpdateSettings({ voiceVolume: Number(event.target.value) })}
        />

        <button
          type="button"
          className="btn btn-ghost btn-block"
          onClick={() => onRegenerateVoice('all')}
          disabled={voiceBusy !== null}
        >
          {voiceBusy === 'all' ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
          {voiceBusy === 'all'
            ? 'Recording voiceover…'
            : staleCount > 0
              ? `Update ${staleCount} voiceover${staleCount > 1 ? 's' : ''}`
              : 'Regenerate all voiceovers'}
        </button>
        <p className="set-note">
          Kokoro-82M narrates right in your browser. The first run downloads the ~86 MB open model once, then your
          browser caches it.
        </p>
      </section>

      {/* ----------------------------- Captions ---------------------------- */}
      <section className="set-section">
        <div className="set-head">
          <h3><Captions size={15} /> Captions</h3>
          <Switch on={settings.captions} onClick={() => onUpdateSettings({ captions: !settings.captions })} label="Toggle captions" />
        </div>
        <div className={cn('segmented', !settings.captions && 'is-disabled')} role="radiogroup" aria-label="Caption style">
          <button
            type="button"
            role="radio"
            aria-checked={settings.captionStyle === 'bold'}
            className={cn('seg-btn', settings.captionStyle === 'bold' && 'active')}
            disabled={!settings.captions}
            onClick={() => onUpdateSettings({ captionStyle: 'bold' })}
          >
            Bold
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={settings.captionStyle === 'clean'}
            className={cn('seg-btn', settings.captionStyle === 'clean' && 'active')}
            disabled={!settings.captions}
            onClick={() => onUpdateSettings({ captionStyle: 'clean' })}
          >
            Clean
          </button>
        </div>
        <p className="set-hint">
          {settings.captionStyle === 'bold'
            ? 'Punchy uppercase chunks with a backdrop pill and accent-highlighted active word — built for sound-off feeds.'
            : 'Elegant lower-third subtitles with soft shadows and an accent-highlighted active word.'}
        </p>
      </section>

      {/* ----------------------------- AI video ---------------------------- */}
      <section className="set-section">
        <div className="set-head">
          <h3><Clapperboard size={15} /> AI video</h3>
          <Switch
            on={settings.aiVideo}
            onClick={() => onUpdateSettings({ aiVideo: !settings.aiVideo })}
            label="Toggle AI image-to-video clips"
          />
        </div>
        <p className="set-hint">
          Real image-to-video clips generated by open models on free public Hugging Face GPUs — genuine camera moves and
          living motion, not a pan-and-zoom. {clipCount > 0 ? `${clipCount} of ${project.scenes.length} scenes have a clip.` : 'No clips yet.'}
        </p>

        <div className={cn('set-video-opts', !settings.aiVideo && 'is-disabled')}>
          <div className="range-row" style={{ marginTop: 12 }}>
            <label htmlFor="video-engine">Engine</label>
            <span>{engineLabel(settings.videoEngine)}</span>
          </div>
          <div className="select-wrap">
            <select
              id="video-engine"
              className="set-select"
              value={settings.videoEngine}
              disabled={!settings.aiVideo}
              onChange={(event) =>
                onUpdateSettings({ videoEngine: event.target.value as ProjectSettings['videoEngine'] })
              }
            >
              {VIDEO_ENGINES.map((engine) => (
                <option key={engine.id} value={engine.id}>
                  {engine.name}
                </option>
              ))}
            </select>
            <svg className="select-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </div>

          <div className="range-row" style={{ marginTop: 12 }}>
            <label htmlFor="clip-length">Clip length</label>
            <span>{settings.clipSeconds}s</span>
          </div>
          <div className="select-wrap">
            <select
              id="clip-length"
              className="set-select"
              value={settings.clipSeconds}
              disabled={!settings.aiVideo}
              onChange={(event) => onUpdateSettings({ clipSeconds: Number(event.target.value) })}
            >
              {CLIP_LENGTHS.map((length) => (
                <option key={length.value} value={length.value}>
                  {length.label}
                </option>
              ))}
            </select>
            <svg className="select-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </div>
        </div>

        <div className="range-row" style={{ marginTop: 14 }}>
          <label htmlFor="camera-move"><Video size={13} /> Camera move</label>
          <span>{camera.name}</span>
        </div>
        <div className="select-wrap">
          <select
            id="camera-move"
            className="set-select"
            value={settings.cameraMove}
            onChange={(event) =>
              onUpdateSettings({ cameraMove: event.target.value as ProjectSettings['cameraMove'] })
            }
          >
            {CAMERA_MOVES.map((move) => (
              <option key={move.id} value={move.id}>
                {move.name} — {move.blurb}
              </option>
            ))}
          </select>
          <svg className="select-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </div>
        <p className="set-hint">{camera.blurb}. Every scene can override this in the storyboard.</p>

        <button
          type="button"
          className="btn btn-ghost btn-block"
          onClick={onRegenerateAllClips}
          disabled={clipsBusy || withArt === 0}
          title={
            withArt === 0
              ? 'Generate or upload scene art first'
              : staleClips > 0
                ? `Re-animate the ${staleClips} outdated clip${staleClips > 1 ? 's' : ''} on free public GPUs`
                : 'Animate every scene on free public GPUs'
          }
        >
          {clipsBusy ? <Loader2 size={15} className="spin" /> : <Clapperboard size={15} />}
          {clipsBusy
            ? 'Animating scenes…'
            : staleClips > 0
              ? `Re-animate ${staleClips} outdated clip${staleClips > 1 ? 's' : ''}`
              : clipCount > 0
                ? 'Re-animate all scenes with AI'
                : 'Animate all scenes with AI'}
        </button>

        {quotaBlock && (
          <p className="set-note warn">
            The shared daily free GPU quota is used up for now. It resets 24 hours after the first GPU run — a free
            Hugging Face token below adds ~5 minutes a day, or scenes keep cinematic camera motion.
          </p>
        )}

        <div className="set-token">
          <label htmlFor="hf-token">
            <KeyRound size={13} /> Hugging Face token <em>optional</em>
          </label>
          <div className="token-row">
            <input
              id="hf-token"
              type="password"
              value={tokenDraft}
              placeholder={hasToken ? 'Token saved in this browser' : 'hf_…'}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setTokenDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') saveToken();
              }}
            />
            <button type="button" className="btn-mini" onClick={saveToken} disabled={!tokenDraft.trim()}>
              {hasToken ? 'Update' : 'Save'}
            </button>
            {hasToken && (
              <button type="button" className="btn-mini" onClick={removeToken} title="Remove the saved token">
                Remove
              </button>
            )}
          </div>
          <p className="set-note">
            Anonymous free quota is ~2 minutes of GPU a day; a free Hugging Face account raises it to ~5 minutes. The
            token is stored only in this browser and sent straight to the public video Spaces — never to FreeReel.
          </p>
        </div>
      </section>

      {/* ------------------------------ Music ------------------------------ */}
      <section className="set-section">
        <div className="set-head">
          <h3><Music2 size={15} /> Music</h3>
          <Switch on={settings.music} onClick={() => onUpdateSettings({ music: !settings.music })} label="Toggle background music" />
        </div>
        <div className={cn('mood-grid', !settings.music && 'is-disabled')}>
          {MUSIC_MOODS.map((mood) => {
            const active = settings.musicMood === mood.id;
            return (
              <button
                key={mood.id}
                type="button"
                className={cn('mood-card', active && 'active')}
                disabled={!settings.music}
                onClick={() => onUpdateSettings({ musicMood: mood.id })}
                title={mood.blurb}
              >
                <span className="mood-eq" aria-hidden="true">
                  {[0, 1, 2, 3].map((bar) => (
                    <i key={bar} style={{ height: `${[45, 85, 60, 100][(bar + mood.id.length) % 4]}%` }} />
                  ))}
                </span>
                <span className="mood-text">
                  <strong>{mood.name}</strong>
                  <em>{mood.blurb}</em>
                </span>
                {active && <Check size={13} className="mood-check" />}
              </button>
            );
          })}
        </div>

        <div className="range-row">
          <label htmlFor="music-volume"><Volume2 size={13} /> Music volume</label>
          <span>{Math.round(settings.musicVolume * 100)}%</span>
        </div>
        <input
          id="music-volume"
          className="range"
          type="range"
          min={0}
          max={0.8}
          step={0.02}
          value={settings.musicVolume}
          disabled={!settings.music}
          onChange={(event) => onUpdateSettings({ musicVolume: Number(event.target.value) })}
        />

        <button
          type="button"
          className="btn btn-ghost btn-block"
          onClick={toggleMusicPreview}
          disabled={!settings.music}
        >
          {previewing ? <Square size={13} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
          {previewing ? 'Stop preview' : 'Preview this mood'}
        </button>
        <p className="set-note">
          Every score is composed fresh by FreeReel&apos;s synthesizer for this project — no stock loops, no royalties.
        </p>
      </section>

      {/* --------------------------- Motion & look ------------------------- */}
      <section className="set-section">
        <div className="set-head">
          <h3><SlidersHorizontal size={15} /> Motion &amp; look</h3>
        </div>

        <div className="range-row">
          <label htmlFor="motion-range">Camera motion</label>
          <span>{settings.motion < 0.34 ? 'Calm' : settings.motion < 0.68 ? 'Balanced' : 'Dynamic'}</span>
        </div>
        <input
          id="motion-range"
          className="range"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={settings.motion}
          onChange={(event) => onUpdateSettings({ motion: Number(event.target.value) })}
        />

        <div className="range-row" style={{ marginTop: 14 }}>
          <label><Palette size={13} /> Visual style grade</label>
          <span>{STYLE_MAP[settings.style].name}</span>
        </div>
        <div className="set-styles" role="radiogroup" aria-label="Visual style">
          {STYLES.map((style) => {
            const active = settings.style === style.id;
            return (
              <button
                key={style.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={cn('set-style', active && 'active')}
                onClick={() => onUpdateSettings({ style: style.id })}
                title={style.blurb}
              >
                <img src={assetUrl(style.image)} alt="" loading="lazy" draggable={false} />
                <span>{style.name}</span>
              </button>
            );
          })}
        </div>
        <p className="set-hint">Grade, grain and colour wash change instantly. Repaint scenes to re-imagine their art in a new style.</p>

        <div className="range-row" style={{ marginTop: 14 }}>
          <label>Accent colour</label>
          <span>{ACCENTS.find((item) => item.value === settings.accent)?.name ?? 'Custom'}</span>
        </div>
        <div className="accent-row" role="radiogroup" aria-label="Accent colour">
          {ACCENTS.map((accent) => {
            const active = settings.accent === accent.value;
            return (
              <button
                key={accent.value}
                type="button"
                role="radio"
                aria-checked={active}
                className={cn('accent-dot', active && 'active')}
                style={{ background: accent.value }}
                onClick={() => onUpdateSettings({ accent: accent.value })}
                title={accent.name}
                aria-label={`${accent.name} accent`}
              >
                {active && <Check size={13} />}
              </button>
            );
          })}
        </div>
      </section>

      {/* ----------------------------- Project ----------------------------- */}
      <section className="set-section set-about">
        <div className="set-head">
          <h3><Info size={15} /> This project</h3>
        </div>
        <dl className="about-grid">
          <div><dt>Format</dt><dd>{aspect?.label} · {aspect?.width}×{aspect?.height}</dd></div>
          <div><dt>Runtime</dt><dd>{formatTime(total)} ({total.toFixed(1)}s)</dd></div>
          <div><dt>Scenes</dt><dd>{project.scenes.length}</dd></div>
          <div><dt>AI clips</dt><dd>{clipCount} of {project.scenes.length}{staleClips > 0 ? ` · ${staleClips} outdated` : ''}</dd></div>
          <div><dt>Script</dt><dd>{sourceLabel}</dd></div>
        </dl>
        <p className="set-note">
          Autosaved in this browser&apos;s private storage. Only your scene image is sent to the public video Spaces when
          you animate a scene — never your narration or the finished video.
        </p>
      </section>
    </div>
  );
}
