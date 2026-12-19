import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { Home } from './components/Home';
import { Studio, type StudioProps } from './components/Studio';
import { DEFAULT_SETTINGS, MUSIC_MAP, SCENE_COUNT_BY_DURATION, VOICE_MAP } from './data/presets';
import { generateSceneVisual, type GeneratedVisual } from './lib/images';
import { renderMusic } from './lib/music';
import { generateProceduralArt } from './lib/procedural';
import { generateScript, makeScriptRequest } from './lib/script';
import { loadLastProject, saveLastProject } from './lib/storage';
import { generateSpeech, isVoiceModelLoaded } from './lib/tts';
import {
  clearQuotaBlock,
  engineOrder,
  generateClip,
  getQuotaBlock,
  isClipStale,
  isQuotaError,
  loadHfToken,
  setQuotaBlock,
  type QuotaExceededError,
} from './lib/video';
import type {
  CameraMoveId,
  PipelineState,
  Project,
  ProjectSettings,
  Scene,
  SceneClip,
  VideoStatus,
} from './types';
import { buildTimeline, hashString, uid } from './lib/utils';

type ToastKind = 'success' | 'info' | 'error';
interface ToastMessage {
  id: number;
  text: string;
  kind: ToastKind;
}

const GITHUB_FALLBACK = 'https://github.com/your-username/freereel';

function resolveGithubUrl(): string {
  if (typeof window === 'undefined') return GITHUB_FALLBACK;
  const host = window.location.hostname;
  if (/\.github\.io$/i.test(host)) {
    const user = host.split('.')[0];
    const repo = window.location.pathname.split('/').filter(Boolean)[0];
    return `https://github.com/${user}/${repo || 'freereel'}`;
  }
  return GITHUB_FALLBACK;
}

function idlePipeline(): PipelineState {
  return {
    active: false,
    script: 'pending',
    scriptNote: '',
    visuals: 'pending',
    visualDone: 0,
    visualTotal: 0,
    visualNote: '',
    motion: 'pending',
    motionDone: 0,
    motionTotal: 0,
    motionNote: '',
    voices: 'pending',
    voiceDone: 0,
    voiceTotal: 0,
    voiceNote: '',
    modelProgress: null,
    music: 'pending',
    musicNote: '',
  };
}

interface MotionSummary {
  ok: number;
  failed: number;
  quota: boolean;
  note: string;
  quotaMessage?: string;
}

function scanSkipNote(scene: Scene): string {
  if (scene.imageStatus === 'generating') return 'waiting for this scene’s art…';
  return 'no scene art yet — using a placeholder';
}

/** Cleans up a project loaded from IndexedDB (e.g. statuses frozen mid-generation). */
function sanitizeProject(raw: Project): Project {
  const settings: ProjectSettings = { ...DEFAULT_SETTINGS, ...raw.settings };
  const scenes: Scene[] = (raw.scenes ?? []).map((scene) => {
    const imageStatus = scene.image
      ? scene.imageStatus === 'generating'
        ? 'done'
        : scene.imageStatus
      : scene.imageStatus === 'generating' || scene.imageStatus === 'error'
        ? 'idle'
        : scene.imageStatus;
    const audioStatus = scene.audio
      ? scene.audioStatus === 'generating'
        ? 'done'
        : scene.audioStatus
      : scene.audioStatus === 'generating' || scene.audioStatus === 'error'
        ? 'idle'
        : scene.audioStatus;
    const rawVideo = scene.videoStatus as VideoStatus | undefined;
    const videoStatus: VideoStatus = scene.clip
      ? rawVideo === 'generating' || !rawVideo
        ? 'done'
        : rawVideo === 'error'
          ? 'done'
          : rawVideo
      : rawVideo === 'generating' || rawVideo === 'error'
        ? 'idle'
        : rawVideo ?? 'idle';
    return {
      ...scene,
      id: scene.id || uid('sc_'),
      narration: scene.narration ?? '',
      imagePrompt: scene.imagePrompt ?? '',
      imageStatus,
      imageNote: scene.imageStatus === 'generating' ? undefined : scene.imageNote,
      videoStatus,
      videoNote: rawVideo === 'generating' ? undefined : scene.videoNote,
      videoStale: false,
      audioStatus,
      audioError: scene.audioStatus === 'generating' ? undefined : scene.audioError,
      audioStale: scene.audio ? Boolean(scene.audioStale || scene.audioVoice !== settings.voice) : false,
    };
  });
  // Clip staleness is always derived from the current settings, never trusted
  // from storage (so reverting a camera change clears the badge again).
  const checkedScenes = scenes.map((scene, index) =>
    scene.clip ? { ...scene, videoStale: isClipStale(scene, index, settings) } : scene,
  );
  return {
    ...raw,
    id: raw.id || uid('prj_'),
    title: raw.title || 'Untitled video',
    settings,
    scenes: checkedScenes,
  };
}

interface VoiceSummary {
  ok: number;
  failed: number;
  modelFailed: boolean;
}

export default function App() {
  const [page, setPage] = useState<'home' | 'studio'>('home');
  const [settings, setSettings] = useState<ProjectSettings>(DEFAULT_SETTINGS);
  const [recent, setRecent] = useState<Project | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const projectRef = useRef<Project | null>(null);
  const [pipeline, setPipeline] = useState<PipelineState>(idlePipeline);
  const pipelineRef = useRef<PipelineState>(pipeline);
  const [genInput, setGenInput] = useState<ProjectSettings | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState<string | null>(null);
  const voiceBusyRef = useRef(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const genAbortRef = useRef<AbortController | null>(null);
  const manualAbortRef = useRef<AbortController>(new AbortController());
  const manualTokenRef = useRef(0);
  const regenControllersRef = useRef<Set<AbortController>>(new Set());
  const clipsAbortRef = useRef<AbortController>(new AbortController());
  const clipsTokenRef = useRef(0);
  const clipsBusyRef = useRef(false);
  const toastTimerRef = useRef(0);

  /* ------------------------------ helpers ------------------------------ */

  const showToast = useCallback((text: string, kind: ToastKind = 'success') => {
    setToast({ id: Date.now(), text, kind });
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3800);
  }, []);

  const patchPipeline = useCallback(
    (patch: Partial<PipelineState> | ((prev: PipelineState) => Partial<PipelineState>)) => {
      const prev = pipelineRef.current;
      const next: PipelineState = {
        ...prev,
        ...(typeof patch === 'function' ? patch(prev) : patch),
      };
      pipelineRef.current = next;
      setPipeline(next);
    },
    [],
  );

  const applyProject = useCallback((updater: (prev: Project) => Project) => {
    const prev = projectRef.current;
    if (!prev) return;
    const next = { ...updater(prev), updatedAt: Date.now() };
    projectRef.current = next;
    setProject(next);
  }, []);

  const patchScene = useCallback(
    (sceneId: string, patch: Partial<Scene> | ((scene: Scene) => Partial<Scene>)) => {
      applyProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((scene) =>
          scene.id === sceneId ? { ...scene, ...(typeof patch === 'function' ? patch(scene) : patch) } : scene,
        ),
      }));
    },
    [applyProject],
  );

  /* ---------------------------- initial load ---------------------------- */

  useEffect(() => {
    let cancelled = false;
    loadLastProject()
      .then((saved) => {
        if (cancelled || !saved || !Array.isArray(saved.scenes) || saved.scenes.length === 0) return;
        if (projectRef.current) return; // don't clobber a project the user already started
        setRecent(sanitizeProject(saved));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      genAbortRef.current?.abort();
      manualAbortRef.current.abort();
      clipsAbortRef.current.abort();
      clipsTokenRef.current++;
      for (const controller of regenControllersRef.current) controller.abort();
      regenControllersRef.current.clear();
      window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  /* ------------------------------ autosave ------------------------------ */

  useEffect(() => {
    if (!project) {
      setSaving(false);
      return;
    }
    setSaving(true);
    const timer = window.setTimeout(() => {
      saveLastProject(project)
        .then((ok) => {
          setSaving(false);
          if (ok) setSavedAt(Date.now());
        })
        .catch(() => setSaving(false));
    }, 900);
    return () => window.clearTimeout(timer);
  }, [project]);

  /* --------------------------- visual pipeline --------------------------- */

  const runVisuals = useCallback(
    async (snapshot: Project, signal: AbortSignal, isCurrent: () => boolean): Promise<void> => {
      const scenes = snapshot.scenes;
      if (!scenes.length) {
        patchPipeline({ visuals: 'done', visualNote: 'No scenes to paint', visualWaitUntil: undefined });
        return;
      }
      patchPipeline({ visuals: 'working', visualNote: 'Queuing the first scene…', visualWaitUntil: undefined });
      let done = 0;
      let aiCount = 0;
      let fallbackCount = 0;

      for (let i = 0; i < scenes.length; i++) {
        if (!isCurrent() || signal.aborted) return;
        const seed = scenes[i];
        const live = projectRef.current?.scenes.find((scene) => scene.id === seed.id);
        if (!live) {
          done++;
          patchPipeline({ visualDone: done });
          continue;
        }
        if (live.image && live.imageSource === 'upload') {
          done++;
          patchPipeline({ visualDone: done });
          continue;
        }
        const promptText = live.imagePrompt.trim() || live.narration.trim() || snapshot.title;
        patchScene(live.id, { imageStatus: 'generating', imageNote: 'Queued for the free image window…' });

        let visual: GeneratedVisual;
        try {
          visual = await generateSceneVisual({
            prompt: promptText,
            aspect: snapshot.settings.aspect,
            style: snapshot.settings.style,
            seed: hashString(`${snapshot.id}|${live.id}|${i}`) % 2_000_000_000,
            signal,
            onProgress: (progress) => {
              if (!isCurrent()) return;
              patchScene(live.id, { imageNote: progress.note ?? 'Painting your scene…' });
              patchPipeline({
                visualNote: progress.note ?? 'Painting your scene…',
                visualWaitUntil: progress.waitUntil && progress.waitUntil > Date.now() ? progress.waitUntil : undefined,
              });
            },
          });
        } catch (error) {
          if ((error as Error)?.name === 'AbortError' || !isCurrent()) return;
          visual = {
            dataUrl: generateProceduralArt(
              promptText,
              snapshot.settings.style,
              snapshot.settings.aspect,
              hashString(`${live.id}|${i}|fallback`),
            ),
            source: 'fallback',
            model: 'FreeReel procedural',
            note: 'Painted on-device.',
          };
        }
        if (!isCurrent()) return;
        if (!visual.dataUrl) {
          patchScene(live.id, { imageStatus: 'error', imageNote: 'Could not paint this scene — try repainting it.' });
        } else {
          patchScene(live.id, {
            image: visual.dataUrl,
            imageSource: visual.source,
            imageModel: visual.model,
            imageNote: visual.note,
            imageStatus: 'done',
          });
          if (visual.source === 'ai') aiCount++;
          else fallbackCount++;
        }
        done++;
        patchPipeline({ visualDone: done });
      }

      if (!isCurrent()) return;
      const note =
        aiCount === 0
          ? 'Scenes illustrated on-device'
          : fallbackCount > 0
            ? `${aiCount} AI-painted scenes · ${fallbackCount} illustrated on-device`
            : `All ${scenes.length} scenes painted by free AI`;
      patchPipeline({ visuals: 'done', visualWaitUntil: undefined, visualNote: note });
    },
    [patchPipeline, patchScene],
  );

  /* ---------------------------- voice pipeline ---------------------------- */

  const runVoices = useCallback(
    async (
      snapshot: Project,
      voice: string,
      signal: AbortSignal,
      isCurrent: () => boolean,
      pipelineMode: boolean,
      only?: string[],
    ): Promise<VoiceSummary> => {
      const onlySet = only ? new Set(only) : null;
      const targets = snapshot.scenes.filter((scene) => (onlySet ? onlySet.has(scene.id) : true));
      const total = snapshot.scenes.length;
      if (pipelineMode) patchPipeline({ voices: 'working', voiceNote: 'Preparing the local narrator…' });

      let succeeded = 0;
      let failed = 0;
      let processed = 0;
      let modelFailed = false;

      for (const seed of targets) {
        if (!isCurrent() || signal.aborted) break;
        const live = projectRef.current?.scenes.find((scene) => scene.id === seed.id);
        if (!live) {
          processed++;
          if (pipelineMode) patchPipeline({ voiceDone: Math.min(total, processed) });
          continue;
        }
        if (!live.narration.trim()) {
          if (!pipelineMode && (live.audio || live.audioStatus !== 'idle')) {
            patchScene(live.id, {
              audioStatus: 'idle',
              audio: undefined,
              audioDuration: undefined,
              audioVoice: undefined,
              audioStale: false,
              audioError: undefined,
            });
          }
          processed++;
          if (pipelineMode) patchPipeline({ voiceDone: Math.min(total, processed) });
          continue;
        }

        patchScene(live.id, { audioStatus: 'generating', audioError: 'Warming up the local narrator…' });
        let stopAfter = false;
        try {
          const speech = await generateSpeech(live.narration, voice, (progress) => {
            if (!isCurrent() || signal.aborted) return;
            patchScene(live.id, { audioError: progress.note });
            if (pipelineMode) patchPipeline({ modelProgress: progress.percent, voiceNote: progress.note });
          });
          if (!isCurrent() || signal.aborted) break;
          patchScene(live.id, {
            audio: speech.dataUrl,
            audioDuration: speech.duration,
            audioVoice: voice,
            audioStatus: 'done',
            audioStale: false,
            audioError: undefined,
          });
          succeeded++;
        } catch (error) {
          if ((error as Error)?.name === 'AbortError' || !isCurrent() || signal.aborted) break;
          failed++;
          if (!isVoiceModelLoaded()) {
            modelFailed = true;
            const latest = projectRef.current?.scenes.find((scene) => scene.id === seed.id);
            if (latest?.audio) {
              patchScene(live.id, {
                audioStatus: 'done',
                audioError: 'Narrator unavailable right now — keeping the previous clip.',
                audioStale: false,
              });
            } else {
              patchScene(live.id, {
                audioStatus: 'idle',
                audioError: 'Narrator unavailable right now — captions and music still work.',
              });
            }
            stopAfter = true;
          } else {
            patchScene(live.id, {
              audioStatus: 'error',
              audioError: 'Voiceover failed for this scene — try again in a moment.',
            });
          }
        }
        processed++;
        if (pipelineMode) patchPipeline({ voiceDone: Math.min(total, processed) });
        if (stopAfter) break;
      }

      if (pipelineMode && isCurrent() && !signal.aborted) {
        const withNarration = snapshot.scenes.filter((scene) => scene.narration.trim()).length;
        if (modelFailed) {
          patchPipeline({
            voices: 'error',
            voiceNote: 'Narrator could not load right now — captions and the score still work, or retry voiceover in the studio.',
            voiceDone: processed,
            modelProgress: null,
          });
        } else if (failed > 0) {
          patchPipeline({
            voices: 'error',
            voiceNote: `${failed} scene${failed > 1 ? 's' : ''} could not be voiced — retry from the scene card.`,
            voiceDone: total,
          });
        } else if (withNarration === 0) {
          patchPipeline({ voices: 'done', voiceNote: 'No narration to voice yet', modelProgress: null });
        } else {
          patchPipeline({
            voices: 'done',
            voiceNote: `Narration ready · ${VOICE_MAP[voice]?.name ?? voice}`,
            modelProgress: 100,
          });
        }
      }
      return { ok: succeeded, failed, modelFailed };
    },
    [patchPipeline, patchScene],
  );

  /* --------------------------- motion pipeline --------------------------- */

  /**
   * Turns scene art into real AI image-to-video clips on free public ZeroGPU
   * Spaces. Every scene that cannot get a clip (quota used up, Space busy,
   * AI video switched off) simply keeps its cinematic camera-motion still, so
   * this stage never blocks a finished video.
   */
  const runMotion = useCallback(
    async (
      snapshot: Project,
      signal: AbortSignal,
      isCurrent: () => boolean,
      opts: { mode: 'pipeline' | 'batch' | 'single'; only?: string[] },
    ): Promise<MotionSummary> => {
      const strip = opts.mode !== 'single';
      const onlySet = opts.only ? new Set(opts.only) : null;
      const targets = snapshot.scenes.filter((scene) => (onlySet ? onlySet.has(scene.id) : true));
      const total = onlySet ? targets.length : snapshot.scenes.length;
      const baseSettings = snapshot.settings;

      if (opts.mode === 'pipeline' && !baseSettings.aiVideo) {
        patchPipeline({
          motion: 'done',
          motionDone: total,
          motionTotal: total,
          motionNote: 'AI video is off — stills use cinematic camera motion',
        });
        return { ok: 0, failed: 0, quota: false, note: 'AI video is off' };
      }
      if (opts.mode === 'pipeline') {
        const block = getQuotaBlock();
        if (block) {
          patchPipeline({
            motion: 'done',
            motionDone: total,
            motionTotal: total,
            motionNote: 'Daily free GPU quota is used up — add a free Hugging Face token in Settings, or scenes use camera-motion stills',
          });
          return { ok: 0, failed: 0, quota: true, note: 'Daily free GPU quota is used up', quotaMessage: block.message };
        }
      }
      if (!targets.length) {
        if (strip) {
          patchPipeline({ motion: 'done', motionDone: total, motionTotal: total, motionNote: 'No scenes to animate' });
        }
        return { ok: 0, failed: 0, quota: false, note: 'No scenes to animate' };
      }
      // An explicit manual retry should always get a fresh chance (the quota may
      // have reset, or the user may have just added a Hugging Face token).
      if (opts.mode !== 'pipeline') clearQuotaBlock();

      if (strip) {
        patchPipeline({
          motion: 'working',
          motionDone: 0,
          motionTotal: total,
          motionNote: 'Preparing the free video GPU…',
        });
      }

      let ok = 0;
      let failed = 0;
      let quotaStopped = false;
      let quotaMessage = '';
      let processed = 0;

      for (let t = 0; t < targets.length; t++) {
        if (!isCurrent() || signal.aborted) break;
        const seed = targets[t];
        const cur = projectRef.current;
        if (!cur) break;
        const live = cur.scenes.find((scene) => scene.id === seed.id);
        if (!live) {
          processed++;
          if (strip) patchPipeline({ motionDone: Math.min(total, processed) });
          continue;
        }
        const liveIndex = cur.scenes.findIndex((scene) => scene.id === seed.id);
        const label = targets.length > 1 ? `Scene ${t + 1}/${targets.length} · ` : '';

        if (!live.image || live.imageStatus === 'generating') {
          processed++;
          patchScene(live.id, { videoStatus: 'idle', videoNote: undefined });
          if (strip) {
            patchPipeline({
              motionDone: Math.min(total, processed),
              motionNote: `${label}${scanSkipNote(live)}`,
            });
          }
          continue;
        }

        patchScene(live.id, { videoStatus: 'generating', videoNote: 'Framing your scene for the video model…' });
        if (strip) patchPipeline({ motionNote: `${label}framing your scene for the video model…` });

        const engines = engineOrder(cur.settings.videoEngine);
        let clip: SceneClip | null = null;
        let quotaHit: QuotaExceededError | null = null;
        let lastErr: unknown = null;

        for (const engine of engines) {
          if (!isCurrent() || signal.aborted) break;
          const latestProject = projectRef.current;
          const latest = latestProject?.scenes.find((scene) => scene.id === seed.id);
          if (!latestProject || !latest?.image) break;
          try {
            clip = await generateClip({
              scene: latest,
              index: liveIndex,
              settings: latestProject.settings,
              engine,
              signal,
              token: loadHfToken(),
              onProgress: (progress) => {
                if (!isCurrent() || signal.aborted) return;
                patchScene(seed.id, { videoNote: progress.note });
                if (strip) patchPipeline({ motionNote: `${label}${progress.note}` });
              },
            });
            break;
          } catch (error) {
            if ((error as Error)?.name === 'AbortError' || signal.aborted || !isCurrent()) break;
            if (isQuotaError(error)) {
              quotaHit = error;
              break;
            }
            lastErr = error;
          }
        }

        if (!isCurrent() || signal.aborted) break;

        if (clip) {
          patchScene(seed.id, { clip, videoStatus: 'done', videoNote: undefined, videoStale: false });
          ok++;
        } else if (quotaHit) {
          setQuotaBlock(quotaHit.message);
          quotaStopped = true;
          quotaMessage = quotaHit.message;
          const quotaNote = 'Daily free GPU quota reached — this scene uses cinematic camera motion instead.';
          // The quota is shared by every model, so the untried scenes after this
          // one are already out of luck — label them now instead of leaving a
          // misleading "press Animate" hint on their cards.
          const remaining = new Set(targets.slice(t + 1).map((scene) => scene.id));
          applyProject((prev) => ({
            ...prev,
            scenes: prev.scenes.map((scene) => {
              if (scene.id === seed.id) {
                return scene.clip
                  ? {
                      ...scene,
                      videoStatus: 'done',
                      videoNote: 'Kept the previous AI clip — the daily free GPU quota is used up.',
                    }
                  : { ...scene, videoStatus: 'idle', videoNote: quotaNote };
              }
              if (remaining.has(scene.id) && !scene.clip) {
                return { ...scene, videoStatus: 'idle', videoNote: quotaNote };
              }
              return scene;
            }),
          }));
        } else {
          failed++;
          const reason = (lastErr as Error)?.message || 'The free video Space is unavailable right now.';
          const latest = projectRef.current?.scenes.find((scene) => scene.id === seed.id);
          if (latest?.clip) {
            patchScene(seed.id, { videoStatus: 'done', videoNote: `Kept the previous AI clip — ${reason}` });
          } else {
            patchScene(seed.id, {
              videoStatus: 'error',
              videoNote: `AI clip unavailable — using a camera-motion still. ${reason}`,
            });
          }
        }

        processed++;
        if (strip) patchPipeline({ motionDone: Math.min(total, processed) });
        if (quotaStopped) break;
      }

      let note = '';
      if (quotaStopped) {
        note =
          ok > 0
            ? `Daily free GPU quota reached — ${ok} real AI clip${ok > 1 ? 's' : ''} made, the rest use camera-motion stills`
            : 'Daily free GPU quota reached — every scene uses cinematic camera-motion stills';
      } else if (failed > 0 && ok === 0) {
        note = 'The free video Spaces were busy — every scene uses cinematic camera-motion stills';
      } else if (ok > 0 && failed > 0) {
        note = `${ok} real AI clip${ok > 1 ? 's' : ''} animated · ${failed} scene${failed > 1 ? 's' : ''} on camera motion`;
      } else if (ok > 0) {
        note = `All ${ok} scene${ok > 1 ? 's' : ''} animated with real AI video`;
      } else {
        note = 'No scenes to animate — stills use cinematic camera motion';
      }

      if (strip && isCurrent() && !signal.aborted) {
        patchPipeline({
          motion: 'done',
          motionDone: total,
          motionTotal: total,
          motionNote: note,
        });
      }
      return {
        ok,
        failed,
        quota: quotaStopped,
        note,
        quotaMessage: quotaMessage || undefined,
      };
    },
    [applyProject, patchPipeline, patchScene],
  );

  /* --------------------------- start generation --------------------------- */

  const startGeneration = useCallback(
    async (input: ProjectSettings) => {
      const prompt = input.prompt.trim();
      if (prompt.length < 8) {
        showToast('Tell us a little more about your idea first.', 'error');
        return;
      }

      // Stop anything that was running before.
      genAbortRef.current?.abort();
      manualAbortRef.current.abort();
      manualAbortRef.current = new AbortController();
      manualTokenRef.current++;
      clipsAbortRef.current.abort();
      clipsAbortRef.current = new AbortController();
      clipsTokenRef.current++;
      clipsBusyRef.current = false;
      for (const controller of regenControllersRef.current) controller.abort();
      regenControllersRef.current.clear();
      voiceBusyRef.current = false;
      setVoiceBusy(null);

      const previous = projectRef.current;
      if (previous) {
        setRecent(previous);
        void saveLastProject(previous);
      }

      const controller = new AbortController();
      genAbortRef.current = controller;
      const signal = controller.signal;
      const isCurrent = () => genAbortRef.current === controller && !signal.aborted;

      const clean: ProjectSettings = { ...input, prompt };
      setSettings((prev) => ({ ...prev, prompt }));
      setGenInput(clean);
      setSavedAt(null);

      const planned = SCENE_COUNT_BY_DURATION[clean.targetDuration] ?? 4;
      const base: PipelineState = {
        active: true,
        script: 'working',
        scriptNote: 'Warming up the free AI writers…',
        visuals: 'pending',
        visualDone: 0,
        visualTotal: planned,
        visualNote: 'Waiting for the script…',
        motion: 'pending',
        motionDone: 0,
        motionTotal: planned,
        motionNote: clean.aiVideo ? 'Waiting for scene art…' : 'AI video is off — stills use camera motion',
        voices: 'pending',
        voiceDone: 0,
        voiceTotal: planned,
        voiceNote: 'Waiting for the script…',
        modelProgress: null,
        music: 'pending',
        musicNote: 'Waiting for the narration…',
      };
      pipelineRef.current = base;
      setPipeline(base);
      projectRef.current = null;
      setProject(null);
      setPage('studio');
      window.scrollTo(0, 0);

      try {
        const script = await generateScript(
          makeScriptRequest(prompt, clean.style, clean.aspect, clean.targetDuration),
          (note) => {
            if (isCurrent()) patchPipeline({ scriptNote: note });
          },
          signal,
        );
        if (!isCurrent()) return;

        const now = Date.now();
        const scenes: Scene[] = script.scenes.map((item, index) => ({
          id: uid(`sc_${index}_`),
          narration: item.narration,
          imagePrompt: item.imagePrompt,
          imageStatus: 'idle',
          videoStatus: 'idle',
          audioStatus: 'idle',
        }));
        const created: Project = {
          id: uid('prj_'),
          title: script.title || 'Untitled video',
          settings: clean,
          scenes,
          createdAt: now,
          updatedAt: now,
          scriptSource: script.source,
        };
        projectRef.current = created;
        setProject(created);

        const scriptDoneNote =
          script.source === 'pollinations'
            ? 'Script drafted by a free AI writer'
            : script.source === 'horde'
              ? 'Script drafted by an open volunteer model'
              : 'Storyboard crafted by the offline story engine';
        patchPipeline({
          script: 'done',
          scriptNote: scriptDoneNote,
          visualTotal: scenes.length,
          motionTotal: scenes.length,
          motionNote: clean.aiVideo ? 'Waiting for scene art…' : 'AI video is off — stills use camera motion',
          voiceTotal: scenes.length,
          visualNote: 'Queuing the first scene…',
          voiceNote: 'Preparing the local narrator…',
        });

        const [voiceRes] = await Promise.all([
          runVoices(created, clean.voice, signal, isCurrent, true),
          runVisuals(created, signal, isCurrent),
        ]);
        if (!isCurrent()) return;

        // Animate the finished scene art into real AI image-to-video clips.
        // Quota errors / busy Spaces fall back to camera-motion stills per scene.
        const motionRes = await runMotion(created, signal, isCurrent, { mode: 'pipeline' });
        if (!isCurrent()) return;

        // Compose (and cache) the original score now that the final runtime is known.
        if (clean.music) {
          patchPipeline({ music: 'working', musicNote: 'Composing an original score…' });
          try {
            const live = projectRef.current ?? created;
            const runtime = buildTimeline(live.scenes).total;
            await renderMusic(
              clean.musicMood,
              runtime + 0.15,
              48_000,
              hashString(live.title + clean.musicMood + live.id),
            );
            if (!isCurrent()) return;
            patchPipeline({
              music: 'done',
              musicNote: `${MUSIC_MAP[clean.musicMood].name} score composed locally · ready to mix`,
            });
          } catch {
            if (!isCurrent()) return;
            patchPipeline({ music: 'done', musicNote: 'Score will be synthesized when you play or render' });
          }
        } else {
          patchPipeline({ music: 'done', musicNote: 'Background music is off' });
        }
        if (!isCurrent()) return;

        patchPipeline({ active: false, visualWaitUntil: undefined });
        const live = projectRef.current;
        if (live) {
          const voiced = live.scenes.filter((scene) => scene.audio).length;
          const totalScenes = live.scenes.length;
          const clips = live.scenes.filter((scene) => scene.clip).length;
          if (motionRes.quota) {
            showToast(
              clips > 0
                ? `Your video is ready — ${clips} real AI clip${clips > 1 ? 's' : ''} made before the daily free GPU quota ran out; the rest use cinematic camera motion.`
                : 'Your video is ready — the daily free GPU quota is used up, so scenes use cinematic camera motion.',
              'info',
            );
          } else if (voiceRes.modelFailed) {
            showToast('Your video is ready — the narrator was busy, so captions carry the story.', 'info');
          } else if (voiced < totalScenes) {
            showToast('Your video is ready — you can re-voice any scene in the studio.', 'info');
          } else if (clips === totalScenes) {
            showToast('Your video is ready — real AI clips, neural narration and an original score.', 'success');
          } else if (clips > 0) {
            showToast(
              `Your video is ready — ${clips} scene${clips > 1 ? 's' : ''} animated with real AI video, the rest use cinematic camera motion.`,
              'success',
            );
          } else {
            showToast('Your video is ready to preview and render with cinematic camera motion.', 'success');
          }
        }
      } catch (error) {
        if ((error as Error)?.name === 'AbortError' || !isCurrent()) return;
        if (projectRef.current) {
          patchPipeline({
            active: false,
            script: 'done',
            visuals: 'done',
            motion: 'done',
            voices: 'done',
            music: 'done',
            visualWaitUntil: undefined,
            error: (error as Error)?.message || 'Something went wrong.',
          });
          showToast('Generation hit a snag — you can still edit and render what is ready.', 'error');
        } else {
          const reset = idlePipeline();
          pipelineRef.current = reset;
          setPipeline(reset);
          setPage('home');
          showToast('Could not write the script. Please try again.', 'error');
        }
      }
    },
    [patchPipeline, runMotion, runVisuals, runVoices, showToast],
  );

  /* ------------------------------ stop pipeline ------------------------------ */

  const stopPipeline = useCallback(() => {
    genAbortRef.current?.abort();
    clipsAbortRef.current.abort();
    clipsAbortRef.current = new AbortController();
    clipsTokenRef.current++;
    clipsBusyRef.current = false;
    if (!projectRef.current) {
      const reset = idlePipeline();
      pipelineRef.current = reset;
      setPipeline(reset);
      setPage('home');
      window.scrollTo(0, 0);
      return;
    }
    applyProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((scene) => ({
        ...scene,
        imageStatus:
          scene.imageStatus === 'generating' ? (scene.image ? 'done' : 'idle') : scene.imageStatus,
        imageNote: scene.imageStatus === 'generating' ? undefined : scene.imageNote,
        audioStatus:
          scene.audioStatus === 'generating' ? (scene.audio ? 'done' : 'idle') : scene.audioStatus,
        audioError: scene.audioStatus === 'generating' ? undefined : scene.audioError,
        videoStatus:
          scene.videoStatus === 'generating' ? (scene.clip ? 'done' : 'idle') : scene.videoStatus,
        videoNote: scene.videoStatus === 'generating' ? undefined : scene.videoNote,
      })),
    }));
    patchPipeline((prev) => ({
      active: false,
      visualWaitUntil: undefined,
      script: prev.script === 'working' ? 'done' : prev.script,
      visuals:
        prev.visuals === 'working' || prev.visuals === 'pending'
          ? 'done'
          : prev.visuals,
      visualNote: 'Stopped — finishing with what is ready',
      motion: prev.motion === 'working' || prev.motion === 'pending' ? 'done' : prev.motion,
      motionNote:
        prev.motion === 'working' || prev.motion === 'pending'
          ? 'Stopped — scenes keep camera-motion stills'
          : prev.motionNote,
      voices:
        prev.voices === 'working' || prev.voices === 'pending' ? 'done' : prev.voices,
      voiceNote: prev.voices === 'working' || prev.voices === 'pending' ? 'Stopped' : prev.voiceNote,
      music: prev.music === 'working' || prev.music === 'pending' ? 'done' : prev.music,
      musicNote: prev.music === 'working' || prev.music === 'pending' ? 'Skipped' : prev.musicNote,
    }));
    showToast('Generation stopped — edit or render whatever is ready.', 'info');
  }, [applyProject, patchPipeline, showToast]);

  /* ------------------------------ manual edits ------------------------------ */

  const updateSettings = useCallback(
    (patch: Partial<ProjectSettings>) => {
      applyProject((prev) => {
        const nextSettings = { ...prev.settings, ...patch };
        const scenes = prev.scenes.map((scene, index) => {
          if (!scene.clip) return scene;
          const stale = isClipStale(scene, index, nextSettings);
          return stale === Boolean(scene.videoStale) ? scene : { ...scene, videoStale: stale };
        });
        return { ...prev, settings: nextSettings, scenes };
      });
    },
    [applyProject],
  );

  const changeTitle = useCallback(
    (title: string) => {
      applyProject((prev) => ({ ...prev, title }));
    },
    [applyProject],
  );

  const editNarration = useCallback(
    (sceneId: string, text: string) => {
      patchScene(sceneId, (scene) => ({ narration: text, audioStale: Boolean(scene.audio) }));
    },
    [patchScene],
  );

  const editImagePrompt = useCallback(
    (sceneId: string, text: string) => {
      patchScene(sceneId, { imagePrompt: text });
    },
    [patchScene],
  );

  const regenerateVisual = useCallback(
    async (sceneId: string) => {
      const current = projectRef.current;
      const live = current?.scenes.find((scene) => scene.id === sceneId);
      if (!current || !live) return;
      const controller = new AbortController();
      regenControllersRef.current.add(controller);
      const promptText = live.imagePrompt.trim() || live.narration.trim() || current.title;
      const seed =
        (hashString(`${live.id}|${live.imagePrompt}|${Date.now()}|${Math.random()}`) % 2_000_000_000) || 1;
      patchScene(sceneId, { imageStatus: 'generating', imageNote: 'Queued for the free image window…' });
      try {
        const visual = await generateSceneVisual({
          prompt: promptText,
          aspect: current.settings.aspect,
          style: current.settings.style,
          seed,
          signal: controller.signal,
          onProgress: (progress) => {
            if (!controller.signal.aborted) {
              patchScene(sceneId, { imageNote: progress.note ?? 'Painting your scene…' });
            }
          },
        });
        if (controller.signal.aborted) return;
        patchScene(sceneId, {
          image: visual.dataUrl,
          imageSource: visual.source,
          imageModel: visual.model,
          imageNote: visual.note,
          imageStatus: 'done',
          // A new picture means any old AI clip no longer matches it.
          clip: undefined,
          videoStatus: 'idle',
          videoNote: undefined,
          videoStale: false,
        });
        if (visual.source === 'ai') showToast('New scene painted by free AI.', 'success');
        else showToast('Free AI was busy, so FreeReel painted a fresh on-device illustration.', 'info');
      } catch (error) {
        if ((error as Error)?.name === 'AbortError' || controller.signal.aborted) return;
        const latest = projectRef.current?.scenes.find((scene) => scene.id === sceneId);
        patchScene(sceneId, {
          imageStatus: latest?.image ? 'done' : 'idle',
          imageNote: latest?.image ? undefined : 'Could not paint this scene — try again.',
        });
        showToast('Could not repaint that scene. Please try again.', 'error');
        // (On success above, the old clip is cleared because the picture changed.)
      } finally {
        regenControllersRef.current.delete(controller);
      }
    },
    [patchScene, showToast],
  );

  const uploadVisual = useCallback(
    (sceneId: string, dataUrl: string) => {
      patchScene(sceneId, {
        image: dataUrl,
        imageSource: 'upload',
        imageModel: 'Your image',
        imageStatus: 'done',
        imageNote: undefined,
        // The old clip was made from a different picture.
        clip: undefined,
        videoStatus: 'idle',
        videoNote: undefined,
        videoStale: false,
      });
      showToast('Image added to the scene.', 'success');
    },
    [patchScene, showToast],
  );

  /* ---------------------------- AI clip actions ---------------------------- */

  const regenerateClip = useCallback(
    async (sceneId: string) => {
      const current = projectRef.current;
      const live = current?.scenes.find((scene) => scene.id === sceneId);
      if (!current || !live) return;
      if (!live.image) {
        showToast('Generate or upload a scene image first — AI video animates your scene art.', 'info');
        return;
      }
      if (live.videoStatus === 'generating' || clipsBusyRef.current || pipelineRef.current.active) {
        showToast('AI clips are already rendering — hang tight.', 'info');
        return;
      }
      if (live.imageStatus === 'generating') {
        showToast('Wait for this scene’s art to finish painting first.', 'info');
        return;
      }
      const controller = new AbortController();
      regenControllersRef.current.add(controller);
      clipsBusyRef.current = true;
      try {
        const res = await runMotion(current, controller.signal, () => !controller.signal.aborted, {
          mode: 'single',
          only: [sceneId],
        });
        if (controller.signal.aborted) return;
        const latest = projectRef.current?.scenes.find((scene) => scene.id === sceneId);
        if (res.ok > 0 && latest?.clip) {
          showToast(`Real AI clip ready — ${latest.clip.model} animated this scene.`, 'success');
        } else if (res.quota) {
          showToast(
            latest?.clip
              ? 'Kept the previous AI clip — the daily free GPU quota is used up.'
              : 'Daily free GPU quota reached — this scene keeps cinematic camera motion. Add a free Hugging Face token in Settings for more GPU minutes.',
            'info',
          );
        } else if (latest?.clip) {
          showToast('Kept the previous clip — the free GPU could not make a new one right now.', 'info');
        } else {
          showToast('The free GPU was busy — this scene uses a camera-motion still instead.', 'info');
        }
      } finally {
        regenControllersRef.current.delete(controller);
        clipsBusyRef.current = false;
      }
    },
    [runMotion, showToast],
  );

  const regenerateAllClips = useCallback(async () => {
    const current = projectRef.current;
    if (!current) return;
    if (pipelineRef.current.active || clipsBusyRef.current) {
      showToast('Generation is already running — hang tight or press Stop.', 'info');
      return;
    }
    const withArt = current.scenes.filter((scene) => scene.image).length;
    if (withArt === 0) {
      showToast('Generate or upload scene art first — AI video animates your scene images.', 'info');
      return;
    }
    // "Re-animate outdated clips" only spends GPU time on the stale ones;
    // with nothing stale it refreshes every scene.
    const staleIds = current.scenes
      .filter((scene, index) => scene.clip && isClipStale(scene, index, current.settings))
      .map((scene) => scene.id);
    const only = staleIds.length > 0 ? staleIds : undefined;
    // Explicit retry: forget any cached quota block and make sure AI video is on.
    clearQuotaBlock();
    if (!current.settings.aiVideo) {
      applyProject((prev) => ({ ...prev, settings: { ...prev.settings, aiVideo: true } }));
    }
    clipsAbortRef.current.abort();
    clipsAbortRef.current = new AbortController();
    const controller = clipsAbortRef.current;
    const signal = controller.signal;
    const token = ++clipsTokenRef.current;
    const isCurrent = () => token === clipsTokenRef.current && !signal.aborted;
    clipsBusyRef.current = true;
    const total = current.scenes.length;
    patchPipeline({
      active: true,
      motion: 'working',
      motionDone: 0,
      motionTotal: total,
      motionNote: 'Preparing real AI clips on free GPUs…',
      error: undefined,
    });
    try {
      const res = await runMotion(
        { ...current, settings: { ...current.settings, aiVideo: true } },
        signal,
        isCurrent,
        { mode: 'batch', only },
      );
      if (!isCurrent()) return;
      patchPipeline({ active: false });
      if (res.quota) {
        showToast(
          'Daily free GPU quota reached — add a free Hugging Face token in Settings for 5 minutes of GPU time a day.',
          'info',
        );
      } else if (res.ok > 0 && res.failed === 0) {
        showToast(
          only
            ? `${res.ok} outdated clip${res.ok > 1 ? 's' : ''} re-animated with real AI video.`
            : `All ${res.ok} scene${res.ok > 1 ? 's' : ''} animated with real AI video.`,
          'success',
        );
      } else if (res.ok > 0) {
        showToast(
          `${res.ok} real AI clip${res.ok > 1 ? 's' : ''} ready — the other scenes use cinematic camera motion.`,
          'success',
        );
      } else {
        showToast('The free video Spaces were busy — scenes keep cinematic camera motion.', 'info');
      }
    } finally {
      if (token === clipsTokenRef.current) {
        clipsBusyRef.current = false;
        // Make sure the strip/export state settles even if the loop exited oddly.
        if (pipelineRef.current.active) patchPipeline({ active: false });
      }
    }
  }, [applyProject, patchPipeline, runMotion, showToast]);

  const setSceneCamera = useCallback(
    (sceneId: string, camera: CameraMoveId) => {
      const index = projectRef.current?.scenes.findIndex((scene) => scene.id === sceneId) ?? -1;
      if (index === -1) return;
      applyProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((scene, i) => {
          if (scene.id !== sceneId) return scene;
          const next: Scene = { ...scene, camera };
          return { ...next, videoStale: scene.clip ? isClipStale(next, i, prev.settings) : false };
        }),
      }));
    },
    [applyProject],
  );

  const regenerateVoice = useCallback(
    async (target: string | 'all') => {
      const current = projectRef.current;
      if (!current) return;
      if (voiceBusyRef.current) {
        showToast('The narrator is already recording — hang tight.', 'info');
        return;
      }
      const pipe = pipelineRef.current;
      if (pipe.active && (pipe.voices === 'working' || pipe.voices === 'pending')) {
        showToast('Hang tight — the first voiceover pass is still running.', 'info');
        return;
      }
      const only = target === 'all' ? undefined : [target];
      const candidates = only ?? current.scenes.map((scene) => scene.id);
      const hasText = candidates.some((id) => current.scenes.find((scene) => scene.id === id)?.narration.trim());
      if (!hasText) {
        showToast('Add some narration text first.', 'info');
        return;
      }
      if (manualAbortRef.current.signal.aborted) manualAbortRef.current = new AbortController();
      const signal = manualAbortRef.current.signal;
      const token = ++manualTokenRef.current;
      voiceBusyRef.current = true;
      setVoiceBusy(target);
      const isCurrent = () => token === manualTokenRef.current && !signal.aborted;
      try {
        const res = await runVoices(current, current.settings.voice, signal, isCurrent, false, only);
        if (!isCurrent()) return;
        if (res.modelFailed) {
          showToast('The local narrator could not load. Check your connection and try again.', 'error');
        } else if (res.failed > 0) {
          showToast('Some scenes could not be voiced — try again.', 'error');
        } else if (res.ok === 0) {
          showToast('Nothing to voice in those scenes yet.', 'info');
        } else {
          showToast(
            target === 'all'
              ? `Voiceover updated for ${res.ok} scene${res.ok > 1 ? 's' : ''}.`
              : 'Voiceover updated.',
            'success',
          );
        }
      } finally {
        if (token === manualTokenRef.current) {
          voiceBusyRef.current = false;
          setVoiceBusy(null);
        }
      }
    },
    [runVoices, showToast],
  );

  const deleteScene = useCallback(
    (sceneId: string) => {
      const current = projectRef.current;
      if (!current) return;
      if (current.scenes.length <= 1) {
        showToast('A video needs at least one scene.', 'info');
        return;
      }
      const target = current.scenes.find((scene) => scene.id === sceneId);
      if (target && (target.image || target.audio || target.narration.trim())) {
        const ok = window.confirm('Delete this scene? Its narration, art and voiceover will be removed.');
        if (!ok) return;
      }
      applyProject((prev) => ({ ...prev, scenes: prev.scenes.filter((scene) => scene.id !== sceneId) }));
      showToast('Scene removed.', 'info');
    },
    [applyProject, showToast],
  );

  const moveScene = useCallback(
    (sceneId: string, dir: -1 | 1) => {
      const current = projectRef.current;
      if (!current) return;
      const index = current.scenes.findIndex((scene) => scene.id === sceneId);
      const swap = index + dir;
      if (index === -1 || swap < 0 || swap >= current.scenes.length) return;
      applyProject((prev) => {
        const scenes = prev.scenes.slice();
        const a = scenes.findIndex((scene) => scene.id === sceneId);
        const b = a + dir;
        if (a === -1 || b < 0 || b >= scenes.length) return prev;
        [scenes[a], scenes[b]] = [scenes[b], scenes[a]];
        return { ...prev, scenes };
      });
    },
    [applyProject],
  );

  const addScene = useCallback(() => {
    const current = projectRef.current;
    if (!current) return;
    const scene: Scene = {
      id: uid('sc_'),
      narration: '',
      imagePrompt: '',
      imageStatus: 'idle',
      videoStatus: 'idle',
      audioStatus: 'idle',
    };
    applyProject((prev) => ({ ...prev, scenes: [...prev.scenes, scene] }));
    showToast('Scene added — write its narration and generate its art.', 'info');
  }, [applyProject, showToast]);

  /* ------------------------------ navigation ------------------------------ */

  const goHome = useCallback(() => {
    const current = projectRef.current;
    if (current) {
      setRecent(current);
      void saveLastProject(current);
    }
    setPage('home');
    window.scrollTo(0, 0);
    if (pipelineRef.current.active) {
      showToast('Still generating in the background — resume from the home page anytime.', 'info');
    }
  }, [showToast]);

  const resumeRecent = useCallback(() => {
    if (pipelineRef.current.active || projectRef.current) {
      setPage('studio');
      window.scrollTo(0, 0);
      return;
    }
    if (!recent) return;
    const restored = sanitizeProject(recent);
    projectRef.current = restored;
    setProject(restored);
    const fresh = idlePipeline();
    pipelineRef.current = fresh;
    setPipeline(fresh);
    setPage('studio');
    window.scrollTo(0, 0);
  }, [recent]);

  /* -------------------------------- render -------------------------------- */

  const homeSettings = settings;
  const homeRecent = project ?? (pipeline.active ? null : recent);

  const clipsBusy = pipeline.active && (pipeline.motion === 'working' || pipeline.motion === 'pending');

  const studioProps: StudioProps = {
    project,
    pipeline,
    generationInput: genInput,
    savedAt,
    saving,
    voiceBusy,
    clipsBusy,
    onBack: goHome,
    onTitle: changeTitle,
    onUpdateSettings: updateSettings,
    onEditNarration: editNarration,
    onEditImagePrompt: editImagePrompt,
    onRegenerateVisual: regenerateVisual,
    onUploadVisual: uploadVisual,
    onRegenerateClip: regenerateClip,
    onSetSceneCamera: setSceneCamera,
    onRegenerateAllClips: regenerateAllClips,
    onDeleteScene: deleteScene,
    onMoveScene: moveScene,
    onAddScene: addScene,
    onRegenerateVoice: regenerateVoice,
    onCancelPipeline: stopPipeline,
    onToast: showToast,
  };

  return (
    <>
      {page === 'home' ? (
        <Home
          settings={homeSettings}
          onPatch={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
          onGenerate={() => {
            void startGeneration(homeSettings);
          }}
          recent={homeRecent}
          onResume={resumeRecent}
          githubUrl={resolveGithubUrl()}
        />
      ) : (
        <Studio {...studioProps} />
      )}

      {toast && (
        <div key={toast.id} className={`toast toast-${toast.kind}`} role="status" aria-live="polite">
          {toast.kind === 'error' ? (
            <AlertTriangle size={16} />
          ) : toast.kind === 'info' ? (
            <Info size={16} />
          ) : (
            <CheckCircle2 size={16} />
          )}
          <span>{toast.text}</span>
          <button type="button" className="toast-x" onClick={() => setToast(null)} aria-label="Dismiss notification">
            <X size={14} />
          </button>
        </div>
      )}
    </>
  );
}
