import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  ArrowLeft,
  Check,
  Clapperboard,
  Download,
  Feather,
  Image as ImageIcon,
  Loader2,
  Mic2,
  Music2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  Sparkles,
} from 'lucide-react';
import { ASPECT_MAP, SCENE_COUNT_BY_DURATION, STYLE_MAP, VOICE_MAP } from '../data/presets';
import type { CameraMoveId, PipelineState, Project, ProjectSettings } from '../types';
import { createLiveAudioContext, createMixChain, decodeDataUrl, type MixChain } from '../lib/audio';
import { ClipDeck } from '../lib/clipDeck';
import { renderMusic } from '../lib/music';
import { drawFrame, frameDimensions } from '../lib/renderer';
import { buildTimeline, clamp, cn, formatTime, hashString, loadImage } from '../lib/utils';
import { assetUrl } from './Composer';
import { ExportModal } from './ExportModal';
import { Logo, LogoMark } from './Logo';
import { PipelineStrip } from './PipelineStrip';
import { SceneCard } from './SceneCard';
import { SettingsPanel } from './SettingsPanel';

export interface StudioProps {
  project: Project | null;
  pipeline: PipelineState;
  generationInput: ProjectSettings | null;
  savedAt: number | null;
  saving: boolean;
  voiceBusy: string | null;
  /** True while the AI motion stage (pipeline or batch) is animating clips. */
  clipsBusy: boolean;
  onBack: () => void;
  onTitle: (title: string) => void;
  onUpdateSettings: (patch: Partial<ProjectSettings>) => void;
  onEditNarration: (sceneId: string, text: string) => void;
  onEditImagePrompt: (sceneId: string, prompt: string) => void;
  onRegenerateVisual: (sceneId: string) => void;
  onUploadVisual: (sceneId: string, dataUrl: string) => void;
  onRegenerateClip: (sceneId: string) => void;
  onSetSceneCamera: (sceneId: string, camera: CameraMoveId) => void;
  onRegenerateAllClips: () => void;
  onDeleteScene: (sceneId: string) => void;
  onMoveScene: (sceneId: string, dir: -1 | 1) => void;
  onAddScene: () => void;
  onRegenerateVoice: (target: string | 'all') => void;
  onCancelPipeline: () => void;
  onToast: (text: string, kind?: 'success' | 'info' | 'error') => void;
}

function aspectVars(aspect: Project['settings']['aspect']): CSSProperties {
  const ratio = aspect === '16:9' ? 16 / 9 : aspect === '9:16' ? 9 / 16 : 1;
  const css = aspect === '16:9' ? '16 / 9' : aspect === '9:16' ? '9 / 16' : '1 / 1';
  return { '--ar': css, '--ar-num': String(ratio) } as CSSProperties;
}

/* --------------------------- writing splash --------------------------- */

function GenerationSplash({ pipeline, input, onCancel }: { pipeline: PipelineState; input: ProjectSettings | null; onCancel: () => void }) {
  const style = STYLE_MAP[input?.style ?? 'cinematic'];
  const sceneCount = SCENE_COUNT_BY_DURATION[input?.targetDuration ?? 30] ?? 4;
  const vars = aspectVars(input?.aspect ?? '16:9');
  const aiVideo = input?.aiVideo ?? true;
  const steps = [
    { label: 'Writing the script', icon: Feather, active: true },
    { label: `Painting ${sceneCount} scenes + narrating`, icon: ImageIcon, active: false },
    { label: aiVideo ? 'Animating real AI clips' : 'Cinematic camera motion', icon: Clapperboard, active: false },
    { label: 'Original score', icon: Music2, active: false },
  ];
  return (
    <div className="studio studio-splash">
      <header className="studio-top">
        <div className="studio-top-left">
          <button type="button" className="icon-btn" onClick={onCancel} title="Cancel and go back" aria-label="Cancel and go back">
            <ArrowLeft size={18} />
          </button>
          <Logo size={28} />
        </div>
      </header>
      <div className="splash-wrap">
        <div className="splash-card">
          <div
            className="splash-frame"
            style={{ ...vars, backgroundImage: `url("${assetUrl(style.image)}")` }}
            aria-hidden="true"
          >
            <div className="splash-frame-shade" />
            <div className="splash-frame-content">
              <span className="splash-kicker">
                <Loader2 size={14} className="spin" /> Directing your story…
              </span>
              <h1>{input?.prompt || 'Your video'}</h1>
              <div className="splash-meta">
                <span>{style.name}</span>
                <span>{input?.aspect ?? '16:9'}</span>
                <span>{input?.targetDuration ?? 30}s</span>
                <span>{VOICE_MAP[input?.voice ?? 'af_heart']?.name ?? 'Heart'}</span>
                {aiVideo && <span>AI video</span>}
              </div>
            </div>
          </div>
          <div className="splash-side">
            <span className="splash-label">Step 1 of 4</span>
            <h2>Writing your storyboard</h2>
            <p className="splash-note">{pipeline.scriptNote || 'Warming up the free AI writers…'}</p>
            <ol className="splash-steps">
              {steps.map((step, index) => {
                const Icon = step.icon;
                return (
                  <li key={step.label} className={cn(step.active && 'active')}>
                    <span className="splash-step-icon">
                      {step.active ? <Loader2 size={14} className="spin" /> : <Icon size={14} />}
                    </span>
                    <span>
                      <em>0{index + 1}</em> {step.label}
                    </span>
                  </li>
                );
              })}
            </ol>
            <p className="splash-fine">
              A free AI writer drafts the scenes first. Free AI image models then paint every scene, open video models
              on public GPUs animate them, Kokoro narrates and FreeReel composes the score. If a free service is busy,
              built-in fallbacks take over automatically — you never get stuck here.
            </p>
            <button type="button" className="btn btn-ghost" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ wrapper ------------------------------ */

export function Studio(props: StudioProps) {
  if (!props.project) {
    return <GenerationSplash pipeline={props.pipeline} input={props.generationInput} onCancel={props.onCancelPipeline} />;
  }
  return <StudioEditor key={props.project.id} {...props} project={props.project} />;
}

/* ------------------------------- editor ------------------------------- */

type EditorProps = StudioProps & { project: Project };

function StudioEditor({
  project,
  pipeline,
  savedAt,
  saving,
  voiceBusy,
  clipsBusy,
  onBack,
  onTitle,
  onUpdateSettings,
  onEditNarration,
  onEditImagePrompt,
  onRegenerateVisual,
  onUploadVisual,
  onRegenerateClip,
  onSetSceneCamera,
  onRegenerateAllClips,
  onDeleteScene,
  onMoveScene,
  onAddScene,
  onRegenerateVoice,
  onCancelPipeline,
  onToast,
}: EditorProps) {
  const { settings } = project;
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [images, setImages] = useState<Record<string, HTMLImageElement | undefined>>({});
  const [exportOpen, setExportOpen] = useState(false);
  const [stripHidden, setStripHidden] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timeRef = useRef(0);
  const playingRef = useRef(false);
  const preparingRef = useRef(false);
  const rafRef = useRef(0);
  const playTokenRef = useRef(0);
  const lastUiTickRef = useRef(-1);
  const anchorRef = useRef({ ctxTime: 0, timelineTime: 0 });
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const mixRef = useRef<MixChain | null>(null);
  const voiceCacheRef = useRef<Map<string, AudioBuffer>>(new Map());
  const imagesRef = useRef<Record<string, HTMLImageElement>>({});
  const scenesRef = useRef(project.scenes);
  scenesRef.current = project.scenes;

  // Off-screen <video> players for the real AI clips (one deck per studio session).
  const clipUpdateRef = useRef<() => void>(() => undefined);
  const [clips] = useState(() => new ClipDeck(() => clipUpdateRef.current()));

  const timeline = useMemo(() => buildTimeline(project.scenes), [project.scenes]);
  const total = timeline.total;
  const totalRef = useRef(total);
  totalRef.current = total;
  const { width: canvasW, height: canvasH } = frameDimensions(project);
  const ar = aspectVars(settings.aspect);

  const timelineSig = useMemo(
    () => timeline.scenes.map((item) => `${item.scene.id}:${item.duration.toFixed(2)}:${item.scene.audio?.length ?? 0}`).join('|'),
    [timeline],
  );
  const timelineSigRef = useRef(timelineSig);

  /* ---------------------------- images ---------------------------- */

  const imageKey = project.scenes
    .map((scene) => `${scene.id}:${scene.image ? `${scene.image.length}:${scene.image.slice(-28)}` : ''}`)
    .join('|');

  useEffect(() => {
    let cancelled = false;
    const scenes = scenesRef.current;
    const next: Record<string, HTMLImageElement | undefined> = {};
    const tasks: Promise<void>[] = [];
    const validIds = new Set(scenes.map((scene) => scene.id));
    for (const id of Object.keys(imagesRef.current)) {
      if (!validIds.has(id)) delete imagesRef.current[id];
    }
    for (const scene of scenes) {
      if (!scene.image) continue;
      const existing = imagesRef.current[scene.id];
      if (existing && existing.dataset.src === scene.image) {
        next[scene.id] = existing;
        continue;
      }
      if (existing) next[scene.id] = existing;
      const src = scene.image;
      tasks.push(
        loadImage(src)
          .then((img) => {
            if (cancelled) return;
            img.dataset.src = src;
            imagesRef.current[scene.id] = img;
            next[scene.id] = img;
          })
          .catch(() => undefined),
      );
    }
    setImages(next);
    if (tasks.length) {
      void Promise.all(tasks).then(() => {
        if (!cancelled) setImages({ ...next });
      });
    }
    return () => {
      cancelled = true;
    };
  }, [imageKey]);

  /* ------------------------------ AI clips ------------------------------ */

  const clipSig =
    project.scenes
      .map((scene) =>
        scene.clip
          ? `${scene.id}:${scene.clip.createdAt}:${scene.clip.video.length}:${scene.clip.video.slice(-24)}:${scene.clip.duration}`
          : `${scene.id}:`,
      )
      .join('|') + `|${settings.aiVideo ? 'on' : 'off'}`;

  useEffect(() => {
    clips.sync(project);
    clips.setPlaying(playingRef.current);
    // Repaint the parked frame once the new clip players exist (or are gone).
    const timer = window.setTimeout(() => {
      if (!playingRef.current) drawRef.current(timeRef.current);
    }, 30);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipSig, clips]);

  useEffect(() => {
    return () => {
      clips.destroy();
    };
  }, [clips]);

  /* ----------------------------- drawing ----------------------------- */

  const drawAt = useCallback(
    (t: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const { width, height } = frameDimensions(project);
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      drawFrame(ctx, width, height, project, clamp(t, 0, total), {
        images,
        timeline,
        clips,
        preview: true,
      });
    },
    [project, images, timeline, total, clips],
  );
  const drawRef = useRef(drawAt);
  useEffect(() => {
    drawRef.current = drawAt;
  }, [drawAt]);

  // A clip player became ready / seeked / errored — repaint the current frame.
  clipUpdateRef.current = () => {
    if (!playingRef.current && !preparingRef.current) drawRef.current(timeRef.current);
  };

  useEffect(() => {
    if (!playingRef.current) drawAt(timeRef.current);
  }, [drawAt, time]);

  /* ----------------------------- audio ----------------------------- */

  const stopSources = useCallback(() => {
    for (const src of sourcesRef.current) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    sourcesRef.current = [];
    mixRef.current = null;
  }, []);

  const pausePlayback = useCallback(() => {
    playTokenRef.current++;
    cancelAnimationFrame(rafRef.current);
    playingRef.current = false;
    preparingRef.current = false;
    setPlaying(false);
    setPreparing(false);
    clips.setPlaying(false);
    stopSources();
    setTime(timeRef.current);
  }, [stopSources, clips]);

  const beginPlayback = useCallback(
    async (startAtTime?: number) => {
      if (timeline.scenes.length === 0) return;
      const token = ++playTokenRef.current;
      preparingRef.current = true;
      setPreparing(true);
      try {
        const ctx = audioCtxRef.current ?? (audioCtxRef.current = createLiveAudioContext());
        if (ctx.state === 'suspended') await ctx.resume();
        if (token !== playTokenRef.current) return;

        const startFrom = clamp(
          startAtTime ?? (timeRef.current >= total - 0.06 ? 0 : timeRef.current),
          0,
          Math.max(0, total - 0.01),
        );

        // Decode narration clips (cached per audio payload).
        const voiceBuffers = new Map<string, AudioBuffer>();
        for (const item of timeline.scenes) {
          const audio = item.scene.audio;
          if (!audio) continue;
          const key = `${audio.length}|${audio.slice(-40)}`;
          let buffer = voiceCacheRef.current.get(key);
          if (!buffer) {
            try {
              buffer = await decodeDataUrl(ctx, audio);
              voiceCacheRef.current.set(key, buffer);
              if (voiceCacheRef.current.size > 24) {
                const oldest = voiceCacheRef.current.keys().next().value;
                if (oldest) voiceCacheRef.current.delete(oldest);
              }
            } catch {
              buffer = undefined;
            }
          }
          if (buffer) voiceBuffers.set(item.scene.id, buffer);
          if (token !== playTokenRef.current) return;
        }

        // Render (or reuse) the original score.
        let musicBuffer: AudioBuffer | null = null;
        if (project.settings.music) {
          try {
            musicBuffer = await renderMusic(
              project.settings.musicMood,
              total + 0.15,
              ctx.sampleRate,
              hashString(project.title + project.settings.musicMood + project.id),
            );
          } catch {
            musicBuffer = null;
          }
        }
        if (token !== playTokenRef.current) return;

        // Make sure every AI clip has a decoded frame before the clock starts.
        if (clips.size > 0) {
          if (preparingRef.current) setPreparing(true);
          await clips.prepare(undefined, 8_000);
          if (token !== playTokenRef.current) return;
        }

        stopSources();
        const mix = createMixChain(ctx, ctx.destination, {
          voiceVolume: project.settings.voiceVolume,
          musicVolume: project.settings.music ? project.settings.musicVolume : 0,
        });
        mixRef.current = mix;
        const when = ctx.currentTime + 0.09;

        for (const item of timeline.scenes) {
          const buffer = voiceBuffers.get(item.scene.id);
          if (!buffer) continue;
          const speechAbs = item.start + item.speechStart;
          const speechEnd = speechAbs + buffer.duration;
          if (speechEnd <= startFrom + 0.02) continue;
          const src = ctx.createBufferSource();
          src.buffer = buffer;
          src.connect(mix.voiceInput);
          if (speechAbs >= startFrom) {
            src.start(when + (speechAbs - startFrom));
          } else {
            src.start(when, Math.min(buffer.duration - 0.02, startFrom - speechAbs));
          }
          sourcesRef.current.push(src);
        }
        if (musicBuffer) {
          const src = ctx.createBufferSource();
          src.buffer = musicBuffer;
          src.connect(mix.musicInput);
          src.start(when, clamp(startFrom, 0, Math.max(0, musicBuffer.duration - 0.05)));
          sourcesRef.current.push(src);
        }

        anchorRef.current = { ctxTime: when, timelineTime: startFrom };
        timeRef.current = startFrom;
        lastUiTickRef.current = -1;
        setTime(startFrom);
        playingRef.current = true;
        preparingRef.current = false;
        setPlaying(true);
        setPreparing(false);
        clips.setPlaying(true);

        const loop = () => {
          if (!playingRef.current || token !== playTokenRef.current) return;
          const liveCtx = audioCtxRef.current;
          if (!liveCtx) return;
          const endTotal = totalRef.current;
          const t = anchorRef.current.timelineTime + Math.max(0, liveCtx.currentTime - anchorRef.current.ctxTime);
          if (t >= endTotal) {
            timeRef.current = endTotal;
            drawRef.current(endTotal);
            setTime(endTotal);
            playingRef.current = false;
            setPlaying(false);
            clips.setPlaying(false);
            stopSources();
            return;
          }
          timeRef.current = t;
          drawRef.current(t);
          const tick = Math.floor(t * 10);
          if (tick !== lastUiTickRef.current) {
            lastUiTickRef.current = tick;
            setTime(t);
          }
          rafRef.current = requestAnimationFrame(loop);
        };
        rafRef.current = requestAnimationFrame(loop);
      } catch {
        if (token === playTokenRef.current) {
          playTokenRef.current++;
          preparingRef.current = false;
          playingRef.current = false;
          setPreparing(false);
          setPlaying(false);
          clips.setPlaying(false);
          stopSources();
          onToast('Preview audio could not start — tap play once more.', 'info');
        }
      }
    },
    [project, timeline, total, onToast, stopSources, clips],
  );

  const togglePlay = useCallback(() => {
    if (playingRef.current || preparingRef.current) {
      pausePlayback();
      return;
    }
    if (timeRef.current >= totalRef.current - 0.06) {
      timeRef.current = 0;
      setTime(0);
    }
    void beginPlayback(timeRef.current);
  }, [beginPlayback, pausePlayback]);

  const seekTo = useCallback(
    (t: number) => {
      const clamped = clamp(t, 0, totalRef.current);
      const wasPlaying = playingRef.current;
      timeRef.current = clamped;
      setTime(clamped);
      if (wasPlaying) {
        pausePlayback();
        void beginPlayback(clamped);
      }
    },
    [beginPlayback, pausePlayback],
  );

  const restartPlayback = useCallback(() => {
    pausePlayback();
    timeRef.current = 0;
    setTime(0);
  }, [pausePlayback]);

  // Pause when the edit changes the timeline while playing.
  useEffect(() => {
    if (timelineSigRef.current === timelineSig) return;
    timelineSigRef.current = timelineSig;
    if (playingRef.current || preparingRef.current) {
      pausePlayback();
      onToast('Timeline updated — playback paused.', 'info');
    }
    if (timeRef.current > totalRef.current) {
      timeRef.current = totalRef.current;
      setTime(totalRef.current);
    }
  }, [timelineSig, pausePlayback, onToast]);

  // Live-update volume while playing.
  useEffect(() => {
    const mix = mixRef.current;
    if (!mix) return;
    mix.voiceInput.gain.value = 0.96 * settings.voiceVolume;
    mix.musicInput.gain.value = settings.music ? 1.15 * settings.musicVolume : 0;
  }, [settings.voiceVolume, settings.musicVolume, settings.music]);

  // Release audio resources when leaving the studio or switching projects.
  useEffect(() => {
    return () => {
      playTokenRef.current++;
      cancelAnimationFrame(rafRef.current);
      playingRef.current = false;
      for (const src of sourcesRef.current) {
        try {
          src.stop();
        } catch {
          // ignore
        }
      }
      sourcesRef.current = [];
      clips.setPlaying(false);
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      if (ctx && ctx.state !== 'closed') ctx.close().catch(() => undefined);
    };
  }, [clips]);

  /* ---------------------------- timeline drag ---------------------------- */

  const timelineRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ wasPlaying: boolean } | null>(null);

  const timeFromPointer = (clientX: number): number => {
    const el = timelineRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const fraction = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    return fraction * totalRef.current;
  };

  const onTimelineDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    const wasPlaying = playingRef.current;
    dragRef.current = { wasPlaying };
    if (playingRef.current || preparingRef.current) {
      playTokenRef.current++;
      cancelAnimationFrame(rafRef.current);
      playingRef.current = false;
      preparingRef.current = false;
      setPlaying(false);
      setPreparing(false);
      clips.setPlaying(false);
      stopSources();
    }
    const t = timeFromPointer(event.clientX);
    timeRef.current = t;
    setTime(t);
  };

  const onTimelineMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const t = timeFromPointer(event.clientX);
    timeRef.current = t;
    setTime(t);
  };

  const onTimelineUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    if (drag.wasPlaying && timeRef.current < totalRef.current - 0.06) {
      void beginPlayback(timeRef.current);
    }
  };

  const onTimelineKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      seekTo(timeRef.current - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      seekTo(timeRef.current + 1);
    } else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      togglePlay();
    }
  };

  /* ------------------------------ derived ------------------------------ */

  const activeIndex = useMemo(() => {
    const idx = timeline.scenes.findIndex((item) => time >= item.start && time < item.end);
    return idx === -1 ? Math.max(0, timeline.scenes.length - 1) : idx;
  }, [timeline, time]);

  const staleCount = project.scenes.filter(
    (scene) => scene.narration.trim() && (!scene.audio || scene.audioStale || scene.audioVoice !== settings.voice),
  ).length;
  const clipCount = project.scenes.filter((scene) => scene.clip).length;
  const staleClipCount = project.scenes.filter((scene) => scene.clip && scene.videoStale).length;

  const allGood =
    !pipeline.active &&
    pipeline.script === 'done' &&
    pipeline.visuals === 'done' &&
    pipeline.motion === 'done' &&
    pipeline.voices === 'done' &&
    pipeline.music === 'done' &&
    !pipeline.error;
  const showStrip = !stripHidden && (pipeline.active || pipeline.script !== 'pending' || Boolean(pipeline.error));

  useEffect(() => {
    setStripHidden(false);
    if (!allGood) return;
    const timer = window.setTimeout(() => setStripHidden(true), 6000);
    return () => window.clearTimeout(timer);
  }, [allGood, pipeline.active, pipeline.script, pipeline.visuals, pipeline.motion, pipeline.voices, pipeline.music]);

  const canExport = project.scenes.length > 0 && !pipeline.active;

  const openExport = () => {
    pausePlayback();
    setExportOpen(true);
  };

  const aspect = ASPECT_MAP[settings.aspect];
  const styleName = STYLE_MAP[settings.style]?.name ?? settings.style;
  const pipelineVoicing = pipeline.active && (pipeline.voices === 'working' || pipeline.voices === 'pending');
  const effectiveVoiceBusy = voiceBusy ?? (pipelineVoicing ? 'all' : null);

  return (
    <div className="studio">
      <header className="studio-top">
        <div className="studio-top-left">
          <button type="button" className="icon-btn" onClick={onBack} title="Back to home (project is saved)" aria-label="Back to home">
            <ArrowLeft size={18} />
          </button>
          <div className="studio-brand">
            <LogoMark size={26} />
            <span>Studio</span>
          </div>
          <span className="top-divider" aria-hidden="true" />
          <input
            className="title-input"
            value={project.title}
            onChange={(event) => onTitle(event.target.value.slice(0, 72))}
            aria-label="Video title"
            placeholder="Untitled video"
            spellCheck={false}
          />
          <span
            className={cn('save-pill', saving ? 'saving' : 'saved')}
            title={savedAt ? `Saved in this browser at ${new Date(savedAt).toLocaleTimeString()}` : 'Projects autosave in this browser'}
          >
            {saving ? <Loader2 size={12} className="spin" /> : <Check size={12} />}
            {saving ? 'Saving…' : 'Saved'}
          </span>
        </div>
        <div className="studio-top-right">
          <div className="top-meta">
            <span className="meta-pill">{settings.aspect} · {aspect.width}×{aspect.height}</span>
            <span className="meta-pill">{formatTime(total)}</span>
            <span className="meta-pill hide-sm">{project.scenes.length} scenes</span>
            {clipCount > 0 && (
              <span className={cn('meta-pill meta-clips', staleClipCount > 0 && 'is-stale')} title="Real AI image-to-video clips in this cut">
                <Clapperboard size={12} /> {clipCount} AI clip{clipCount > 1 ? 's' : ''}
                {staleClipCount > 0 ? ` · ${staleClipCount} stale` : ''}
              </span>
            )}
          </div>
          <button
            type="button"
            className="btn btn-primary render-btn"
            disabled={!canExport}
            onClick={openExport}
            title={
              !canExport
                ? 'Wait for generation to finish (or press Stop) before rendering'
                : 'Render your video in real time and download it'
            }
          >
            {pipeline.active ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
            Render video
          </button>
        </div>
      </header>

      {showStrip && <PipelineStrip pipeline={pipeline} onCancel={onCancelPipeline} />}

      <div className="studio-grid">
        {/* ---------------------------- Storyboard ---------------------------- */}
        <aside className="panel storyboard-panel">
          <div className="panel-head">
            <div>
              <h2>Storyboard</h2>
              <p>Edit any line or image prompt — the preview updates as you type.</p>
            </div>
            <span className="count-badge">{project.scenes.length}</span>
          </div>
          <div className="scene-list">
            {project.scenes.map((scene, index) => (
              <SceneCard
                key={scene.id}
                scene={scene}
                index={index}
                total={project.scenes.length}
                voice={settings.voice}
                voiceBusy={effectiveVoiceBusy !== null}
                cameraMove={settings.cameraMove}
                clipsBusy={clipsBusy}
                aiVideoOn={settings.aiVideo}
                onNarration={(text) => onEditNarration(scene.id, text)}
                onImagePrompt={(text) => onEditImagePrompt(scene.id, text)}
                onRegenerateVisual={() => onRegenerateVisual(scene.id)}
                onUpload={(dataUrl) => onUploadVisual(scene.id, dataUrl)}
                onRegenerateClip={() => onRegenerateClip(scene.id)}
                onCamera={(camera) => onSetSceneCamera(scene.id, camera)}
                onRegenerateVoice={() => onRegenerateVoice(scene.id)}
                onDelete={() => onDeleteScene(scene.id)}
                onMove={(dir) => onMoveScene(scene.id, dir)}
                onError={(message) => onToast(message, 'error')}
              />
            ))}
            <button type="button" className="add-scene" onClick={onAddScene}>
              <Plus size={16} /> Add scene
            </button>
          </div>
        </aside>

        {/* ------------------------------ Preview ------------------------------ */}
        <main className="preview-col">
          <div className="preview-panel">
            <div className="preview-wrap">
              <div className="preview-frame" style={ar}>
                <canvas
                  ref={canvasRef}
                  className="preview-canvas"
                  width={canvasW}
                  height={canvasH}
                  onClick={togglePlay}
                  role="img"
                  aria-label="Video preview"
                />
                {!playing && !preparing && time === 0 && (
                  <button type="button" className="preview-bigplay" onClick={togglePlay} aria-label="Play preview">
                    <Play size={26} fill="currentColor" />
                  </button>
                )}
                {preparing && (
                  <div className="preview-preparing">
                    <Loader2 size={17} className="spin" /> Mixing audio…
                  </div>
                )}
                {pipeline.active && (
                  <span className="preview-live-pill">
                    <i /> Generating · preview updates live
                  </span>
                )}
              </div>
            </div>

            <div className="transport">
              <button
                type="button"
                className="transport-play"
                onClick={togglePlay}
                aria-label={playing ? 'Pause' : 'Play'}
                title={playing ? 'Pause' : 'Play preview'}
              >
                {preparing ? <Loader2 size={19} className="spin" /> : playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
              </button>
              <button type="button" className="transport-icon" onClick={restartPlayback} title="Back to start" aria-label="Back to start">
                <RotateCcw size={16} />
              </button>
              <div className="transport-time">
                <strong>{formatTime(time)}</strong>
                <span>/ {formatTime(total)}</span>
              </div>
              <div className="transport-info">
                Scene {activeIndex + 1} of {project.scenes.length} · {playing ? 'Playing' : 'Paused'}
              </div>
            </div>

            <div
              className="timeline"
              ref={timelineRef}
              role="slider"
              tabIndex={0}
              aria-label="Timeline — drag to scrub"
              aria-valuemin={0}
              aria-valuemax={Math.round(total)}
              aria-valuenow={Math.round(time)}
              onPointerDown={onTimelineDown}
              onPointerMove={onTimelineMove}
              onPointerUp={onTimelineUp}
              onPointerCancel={onTimelineUp}
              onKeyDown={onTimelineKey}
            >
              <div className="timeline-segs">
                {timeline.scenes.map((item) => {
                  const active = item.index === activeIndex;
                  return (
                    <div
                      key={item.scene.id}
                      className={cn('tl-seg', active && 'active', time >= item.end && 'past')}
                      style={{
                        flexGrow: item.duration,
                        backgroundImage: item.scene.image ? `url("${item.scene.image}")` : undefined,
                      }}
                    >
                      <span className="tl-shade" />
                      <span className="tl-num">{String(item.index + 1).padStart(2, '0')}</span>
                      {item.scene.clip && settings.aiVideo && (
                        <span className="tl-ai" title="Real AI video clip">
                          <Clapperboard size={9} /> AI
                        </span>
                      )}
                      <span className="tl-dur">{item.duration.toFixed(1)}s</span>
                    </div>
                  );
                })}
              </div>
              <div className="timeline-playhead" style={{ left: `${total ? (time / total) * 100 : 0}%` }}>
                <span />
              </div>
            </div>

            <p className="preview-hint">
              <Sparkles size={13} />
              <span>
                {settings.aiVideo && clipCount > 0
                  ? `${clipCount} of ${project.scenes.length} scenes animated with real AI video${
                      clipCount < project.scenes.length ? ', the rest with cinematic camera motion' : ''
                    }`
                  : settings.aiVideo
                    ? 'Cinematic camera motion on every scene — press Animate on a scene to add real AI video'
                    : 'Cinematic camera motion on every scene — AI video is switched off in Settings'}
                {' · '}
                {styleName} grade · rendered in real time at {aspect.width}×{aspect.height}. Keep this tab visible while
                rendering{settings.music ? '; the score is synthesized fresh for this cut' : ''}.
              </span>
            </p>
          </div>
        </main>

        {/* ------------------------------ Settings ------------------------------ */}
        <aside className="panel settings-panel">
          <div className="panel-head">
            <div>
              <h2>Settings</h2>
              <p>Voice, captions, music and visual grade.</p>
            </div>
            <Settings2 size={18} />
          </div>
          <SettingsPanel
            project={project}
            voiceBusy={effectiveVoiceBusy}
            staleCount={staleCount}
            clipsBusy={clipsBusy}
            onUpdateSettings={onUpdateSettings}
            onRegenerateVoice={onRegenerateVoice}
            onRegenerateAllClips={onRegenerateAllClips}
            onToast={onToast}
          />
        </aside>
      </div>

      {exportOpen && (
        <ExportModal project={project} images={images} onClose={() => setExportOpen(false)} onToast={onToast} />
      )}
    </div>
  );
}
