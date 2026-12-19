import { useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Image as ImageIcon,
  Loader2,
  Mic2,
  RefreshCw,
  Trash2,
  Upload,
  Video,
  Volume2,
  Wand2,
} from 'lucide-react';
import { CAMERA_MAP, CAMERA_MOVES, VOICE_MAP, resolveCameraMove } from '../data/presets';
import type { CameraMoveId, Scene } from '../types';
import { blobToDataUrl, cn, countWords, formatDurationPrecise } from '../lib/utils';

interface SceneCardProps {
  scene: Scene;
  index: number;
  total: number;
  voice: string;
  voiceBusy: boolean;
  /** Project-wide default camera move (used when the scene is on Auto). */
  cameraMove: CameraMoveId;
  /** True while AI clips are being generated in a pipeline or batch. */
  clipsBusy: boolean;
  /** Project setting: real AI image-to-video clips on/off. */
  aiVideoOn: boolean;
  onNarration: (text: string) => void;
  onImagePrompt: (text: string) => void;
  onRegenerateVisual: () => void;
  onUpload: (dataUrl: string) => void;
  onRegenerateClip: () => void;
  onCamera: (camera: CameraMoveId) => void;
  onRegenerateVoice: () => void;
  onDelete: () => void;
  onMove: (dir: -1 | 1) => void;
  onError: (message: string) => void;
}

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

function sourceLabel(scene: Scene): string {
  if (scene.imageStatus === 'generating') return 'Painting…';
  if (!scene.image) return 'No art yet';
  if (scene.imageSource === 'upload') return 'Your upload';
  if (scene.imageSource === 'fallback') return 'On-device art';
  if (scene.imageSource === 'ai') {
    if (scene.imageModel && /dream/i.test(scene.imageModel)) return 'AI Horde';
    return 'Free AI art';
  }
  return 'Ready';
}

export function SceneCard({
  scene,
  index,
  total,
  voice,
  voiceBusy,
  cameraMove,
  clipsBusy,
  aiVideoOn,
  onNarration,
  onImagePrompt,
  onRegenerateVisual,
  onUpload,
  onRegenerateClip,
  onCamera,
  onRegenerateVoice,
  onDelete,
  onMove,
  onError,
}: SceneCardProps) {
  const [promptOpen, setPromptOpen] = useState(false);
  const [steerOpen, setSteerOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const hasAudio = Boolean(scene.audio);
  const generatingImage = scene.imageStatus === 'generating';
  const activeVoice = scene.audioVoice || voice;
  const voiceName = VOICE_MAP[activeVoice]?.name ?? 'Narrator';
  const stale = hasAudio && (Boolean(scene.audioStale) || scene.audioVoice !== voice);
  const voiceState: 'idle' | 'generating' | 'error' | 'stale' | 'done' =
    scene.audioStatus === 'generating'
      ? 'generating'
      : scene.audioStatus === 'error'
        ? 'error'
        : hasAudio
          ? stale
            ? 'stale'
            : 'done'
          : 'idle';
  const words = countWords(scene.narration);
  const canVoice = scene.narration.trim().length > 0 && !voiceBusy;
  const showImageNote =
    !generatingImage &&
    Boolean(scene.imageNote) &&
    (scene.imageStatus === 'error' || scene.imageSource === 'fallback');

  /* ----------------------------- AI clip state ----------------------------- */

  const resolvedCamera = resolveCameraMove(scene, index, cameraMove);
  const cameraPreset = CAMERA_MAP[resolvedCamera];
  const clipInfo = scene.clip;
  const hasClip = Boolean(clipInfo?.video);
  const generatingClip = scene.videoStatus === 'generating';
  const clipStale = hasClip && Boolean(scene.videoStale);
  const clipActive = hasClip && aiVideoOn;
  const clipBadgeSeconds = clipInfo ? `${clipInfo.duration.toFixed(1)}s` : '';
  const canAnimate = Boolean(scene.image) && !generatingImage && !generatingClip && !clipsBusy;
  const animateLabel = hasClip ? 'Re-animate' : 'Animate';
  const animateTitle = !scene.image
    ? 'Generate or upload scene art first — AI video animates your image'
    : generatingImage
      ? 'Wait for the scene art to finish painting'
      : clipsBusy
        ? 'AI clips are already rendering — hang tight'
        : hasClip
          ? 'Animate this scene again on a free GPU'
          : `Animate this scene with the “${cameraPreset.name}” camera move on a free GPU`;

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onError('Please choose an image file (JPG, PNG or WebP).');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      onError('That image is larger than 12 MB. Pick a smaller one.');
      return;
    }
    try {
      const dataUrl = await blobToDataUrl(file);
      onUpload(dataUrl);
    } catch {
      onError('Could not read that image file.');
    }
  };

  const voiceLabel =
    voiceState === 'idle' ? 'Voice it' : voiceState === 'done' ? 'Redo' : voiceState === 'stale' ? 'Update' : 'Retry';

  return (
    <article className={cn('scene-card', (generatingImage || generatingClip) && 'is-generating')}>
      <header className="scene-head">
        <span className="scene-num">{String(index + 1).padStart(2, '0')}</span>
        <span className={cn('scene-tag', `tag-${scene.imageSource ?? 'none'}`)}>
          {generatingImage && <Loader2 size={11} className="spin" />}
          {sourceLabel(scene)}
        </span>
        <div className="scene-tools">
          <button type="button" onClick={() => onMove(-1)} disabled={index === 0} title="Move scene up" aria-label="Move scene up">
            <ChevronUp size={15} />
          </button>
          <button
            type="button"
            onClick={() => onMove(1)}
            disabled={index === total - 1}
            title="Move scene down"
            aria-label="Move scene down"
          >
            <ChevronDown size={15} />
          </button>
          <button type="button" onClick={onDelete} title="Delete scene" aria-label="Delete scene" className="danger">
            <Trash2 size={14} />
          </button>
        </div>
      </header>

      <div className="scene-visual">
        {scene.image ? (
          <img src={scene.image} alt={`Scene ${index + 1} visual`} draggable={false} />
        ) : (
          <div className="scene-visual-empty">
            <ImageIcon size={22} />
            <span>{generatingImage ? 'Queued for painting' : 'No art yet — generate or upload one'}</span>
          </div>
        )}
        {generatingImage && (
          <div className="scene-visual-overlay">
            <Loader2 size={20} className="spin" />
            <span>{scene.imageNote || 'Painting your scene…'}</span>
          </div>
        )}
        {!generatingImage && generatingClip && (
          <span className="scene-clip-badge is-live">
            <Loader2 size={11} className="spin" /> Animating with AI…
          </span>
        )}
        {!generatingImage && !generatingClip && clipActive && (
          <span className={cn('scene-clip-badge', clipStale && 'is-stale')}>
            <Clapperboard size={11} /> AI clip{clipBadgeSeconds ? ` · ${clipBadgeSeconds}` : ''}
          </span>
        )}
        <div className="scene-visual-actions">
          <button
            type="button"
            className="chip-btn"
            onClick={onRegenerateVisual}
            disabled={generatingImage || !(scene.imagePrompt.trim() || scene.narration.trim())}
            title="Paint this scene again with the free AI image tier"
          >
            {generatingImage ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            {scene.image ? 'Repaint' : 'Generate'}
          </button>
          <button type="button" className="chip-btn" onClick={() => fileRef.current?.click()} title="Use your own image">
            <Upload size={13} /> Upload
          </button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={handleFile} />
        </div>
      </div>
      {showImageNote && (
        <p className={cn('scene-note', scene.imageStatus === 'error' && 'error')}>{scene.imageNote}</p>
      )}

      {/* ---------------------------- AI motion row ---------------------------- */}
      <div
        className={cn(
          'scene-motion',
          generatingClip && 'is-generating',
          clipActive && !clipStale && 'has-clip',
          clipStale && 'is-stale',
        )}
      >
        <div className="scene-motion-head">
          <label htmlFor={`camera-${scene.id}`}>
            <Video size={13} /> {clipActive ? (clipStale ? 'Clip out of date' : 'AI video clip') : 'Camera motion'}
          </label>
          <div className="scene-camera-wrap">
            <select
              id={`camera-${scene.id}`}
              className="scene-camera"
              value={scene.camera ?? 'auto'}
              onChange={(event) => onCamera(event.target.value as CameraMoveId)}
              title={`Camera move for this scene — steers the AI prompt and the still camera. ${cameraPreset.blurb}`}
            >
              {CAMERA_MOVES.map((move) => (
                <option key={move.id} value={move.id}>
                  {move.id === 'auto' ? `Auto · ${cameraPreset.name}` : move.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="scene-motion-row">
          <span className="scene-motion-icon">
            {generatingClip ? (
              <Loader2 size={14} className="spin" />
            ) : clipActive && !clipStale ? (
              <Clapperboard size={14} />
            ) : clipStale ? (
              <AlertCircle size={14} />
            ) : (
              <Video size={14} />
            )}
          </span>
          <div className="scene-motion-text">
            {generatingClip ? (
              <>
                <strong>Animating on the free GPU…</strong>
                <span>{scene.videoNote || 'Waiting for a free video Space'}</span>
              </>
            ) : clipActive && clipInfo ? (
              <>
                <strong>
                  {clipInfo.model} · {clipInfo.duration.toFixed(1)}s
                  {clipStale ? ' · out of date' : ''}
                </strong>
                <span>
                  {CAMERA_MAP[clipInfo.camera].name} · {clipInfo.width}×{clipInfo.height} · {clipInfo.fps} fps
                  {clipStale ? ' — re-animate to match the new look' : ' — real AI motion'}
                </span>
              </>
            ) : (
              <>
                <strong>
                  {cameraPreset.name} · camera-motion still
                  {hasClip && !aiVideoOn ? ' (AI clip saved, currently off)' : ''}
                </strong>
                <span>
                  {scene.videoNote ||
                    (hasClip
                      ? 'Turn AI video back on to use the saved clip'
                      : aiVideoOn
                        ? 'No AI clip yet — press Animate for real GPU motion'
                        : 'AI video is off, so scenes animate with camera motion')}
                </span>
              </>
            )}
          </div>
          {!generatingClip && (
            <button
              type="button"
              className={cn('btn-mini', hasClip && !clipStale && 'btn-mini-soft')}
              disabled={!canAnimate}
              onClick={onRegenerateClip}
              title={animateTitle}
            >
              {generatingClip ? (
                <Loader2 size={12} className="spin" />
              ) : hasClip ? (
                <RefreshCw size={12} />
              ) : (
                <Clapperboard size={12} />
              )}
              {animateLabel}
            </button>
          )}
        </div>

        {clipActive && clipInfo && scene.videoNote && !generatingClip && (
          <p className="scene-motion-note">{scene.videoNote}</p>
        )}
        {!clipActive && scene.videoNote && !generatingClip && !hasClip && (
          <p className="scene-motion-note">{scene.videoNote}</p>
        )}
        {clipActive && clipInfo && clipInfo.prompt && (
          <div className="scene-steer">
            <button
              type="button"
              className="scene-steer-toggle"
              onClick={() => setSteerOpen((value) => !value)}
              aria-expanded={steerOpen}
            >
              <Wand2 size={12} /> Steering prompt
              <ChevronDown size={13} className={cn('prompt-chev', steerOpen && 'open')} />
            </button>
            {steerOpen && (
              <div className="scene-steer-body">
                <p>{clipInfo.prompt}</p>
                <span>
                  {clipInfo.model} · image-to-video · {clipInfo.width}×{clipInfo.height} · {clipInfo.duration.toFixed(2)}s
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="scene-field">
        <div className="scene-field-head">
          <label htmlFor={`narr-${scene.id}`}>
            <Mic2 size={13} /> Narration
          </label>
          <span className="scene-words">{words} {words === 1 ? 'word' : 'words'}</span>
        </div>
        <textarea
          id={`narr-${scene.id}`}
          className="scene-textarea"
          value={scene.narration}
          rows={3}
          maxLength={480}
          placeholder="What should the narrator say in this scene?"
          onChange={(event) => onNarration(event.target.value)}
        />
      </div>

      <div className={cn('scene-voice', `voice-${voiceState}`)}>
        <span className="voice-icon">
          {voiceState === 'generating' ? (
            <Loader2 size={15} className="spin" />
          ) : voiceState === 'error' || voiceState === 'stale' ? (
            <AlertCircle size={15} />
          ) : hasAudio ? (
            <Volume2 size={15} />
          ) : (
            <Mic2 size={15} />
          )}
        </span>
        <div className="voice-text">
          {voiceState === 'generating' && (
            <>
              <strong>Recording…</strong>
              <span>{scene.audioError || 'The local neural voice is warming up'}</span>
            </>
          )}
          {voiceState === 'error' && (
            <>
              <strong>Voiceover failed</strong>
              <span>{scene.audioError || 'Try again in a moment.'}</span>
            </>
          )}
          {voiceState === 'stale' && (
            <>
              <strong>Voice is out of date</strong>
              <span>
                {scene.audioVoice !== voice ? `Voice changed to ${VOICE_MAP[voice]?.name ?? voice}` : 'Narration was edited'}
                {scene.audioDuration ? ` · old clip ${formatDurationPrecise(scene.audioDuration)}` : ''}
              </span>
            </>
          )}
          {voiceState === 'done' && (
            <>
              <strong>{voiceName}</strong>
              <span>{scene.audioDuration ? `${scene.audioDuration.toFixed(1)}s` : 'Ready'} · neural narration</span>
            </>
          )}
          {voiceState === 'idle' && (
            <>
              <strong>No voiceover yet</strong>
              <span>Narrate this scene with the local voice model</span>
            </>
          )}
        </div>
        {voiceState !== 'generating' && (
          <button
            type="button"
            className="btn-mini"
            disabled={!canVoice}
            onClick={onRegenerateVoice}
            title={canVoice ? 'Generate narration for this scene on-device' : 'Add some narration text first'}
          >
            {voiceBusy ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            {voiceLabel}
          </button>
        )}
      </div>

      <div className="scene-prompt">
        <button
          type="button"
          className="scene-prompt-toggle"
          onClick={() => setPromptOpen((value) => !value)}
          aria-expanded={promptOpen}
        >
          <Wand2 size={13} /> Image prompt
          <ChevronDown size={14} className={cn('prompt-chev', promptOpen && 'open')} />
        </button>
        {promptOpen && (
          <div className="scene-prompt-body">
            <textarea
              value={scene.imagePrompt}
              rows={3}
              maxLength={600}
              placeholder="Describe the picture for this scene — subject, setting, lighting, mood…"
              onChange={(event) => onImagePrompt(event.target.value)}
            />
            <div className="scene-prompt-foot">
              <span>Style and framing are added automatically.</span>
              <button
                type="button"
                className="btn-mini"
                onClick={onRegenerateVisual}
                disabled={generatingImage || !scene.imagePrompt.trim()}
              >
                {generatingImage ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
                Repaint with prompt
              </button>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
