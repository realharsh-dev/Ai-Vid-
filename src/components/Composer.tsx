import { useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  Clock,
  Image as ImageIcon,
  Mic2,
  Monitor,
  Smartphone,
  Sparkles,
  Square,
  Wand2,
} from 'lucide-react';
import { ASPECTS, EXAMPLES, SCENE_COUNT_BY_DURATION, STYLES, VOICES } from '../data/presets';
import type { AspectRatio, ProjectSettings } from '../types';
import { cn } from '../lib/utils';

interface ComposerProps {
  settings: ProjectSettings;
  onPatch: (patch: Partial<ProjectSettings>) => void;
  onSubmit: () => void;
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
}

const ASPECT_ICONS: Record<AspectRatio, typeof Monitor> = {
  '16:9': Monitor,
  '9:16': Smartphone,
  '1:1': Square,
};

export function assetUrl(relative: string): string {
  return `${import.meta.env.BASE_URL}${relative.replace(/^\//, '')}`;
}

export function Composer({ settings, onPatch, onSubmit, textareaRef }: ComposerProps) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const ref = textareaRef ?? localRef;
  const [error, setError] = useState('');
  const sceneCount = SCENE_COUNT_BY_DURATION[settings.targetDuration] ?? 4;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (settings.prompt.trim().length < 8) {
      setError('Tell FreeReel a little more — even one full sentence is enough.');
      ref.current?.focus();
      return;
    }
    setError('');
    onSubmit();
  };

  const applyExample = (ex: (typeof EXAMPLES)[number]) => {
    onPatch({ prompt: ex.prompt, style: ex.style, aspect: ex.aspect });
    setError('');
    ref.current?.focus();
  };

  return (
    <form className="composer" onSubmit={handleSubmit} id="composer">
      <div className="composer-glow" aria-hidden="true" />
      <div className="composer-head">
        <div className="composer-label">
          <Wand2 size={15} />
          <span>Describe your video</span>
        </div>
        <span className="composer-free">Free forever</span>
      </div>

      <div className={cn('prompt-box', error && 'has-error')}>
        <textarea
          ref={ref}
          value={settings.prompt}
          onChange={(e) => {
            onPatch({ prompt: e.target.value });
            if (error) setError('');
          }}
          rows={4}
          maxLength={600}
          placeholder="A cinematic journey into the secret life of the deep ocean and the glowing creatures that live where sunlight never reaches…"
          aria-label="Describe your video idea"
          spellCheck
        />
        <div className="prompt-foot">
          <span className="prompt-hint">
            {error ? (
              <span className="prompt-error">{error}</span>
            ) : (
              <>
                <Sparkles size={13} /> One sentence is all it takes
              </>
            )}
          </span>
          <span className="prompt-count">{settings.prompt.length}/600</span>
        </div>
      </div>

      <div className="example-row">
        <span className="example-label">Try</span>
        <div className="example-chips">
          {EXAMPLES.map((ex) => (
            <button
              key={ex.chip}
              type="button"
              className="example-chip"
              onClick={() => applyExample(ex)}
              title={ex.prompt}
            >
              {ex.chip}
            </button>
          ))}
        </div>
      </div>

      <div className="field-block">
        <div className="field-label">
          <ImageIcon size={14} />
          <span>Visual style</span>
        </div>
        <div className="style-strip" role="radiogroup" aria-label="Visual style">
          {STYLES.map((style) => {
            const active = settings.style === style.id;
            return (
              <button
                key={style.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={cn('style-tile', active && 'active')}
                onClick={() => onPatch({ style: style.id })}
                title={style.blurb}
              >
                <span className="style-tile-img">
                  <img src={assetUrl(style.image)} alt="" loading="lazy" draggable={false} />
                  <span className="style-tile-shade" />
                </span>
                <span className="style-tile-name">{style.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="field-grid">
        <div className="field-block">
          <div className="field-label">
            <Monitor size={14} />
            <span>Format</span>
          </div>
          <div className="segmented aspect-seg" role="radiogroup" aria-label="Aspect ratio">
            {ASPECTS.map((aspect) => {
              const Icon = ASPECT_ICONS[aspect.id];
              const active = settings.aspect === aspect.id;
              return (
                <button
                  key={aspect.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={cn('seg-btn', active && 'active')}
                  onClick={() => onPatch({ aspect: aspect.id })}
                  title={aspect.hint}
                >
                  <Icon size={15} />
                  <span>{aspect.id}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="field-block">
          <div className="field-label">
            <Clock size={14} />
            <span>Length</span>
          </div>
          <div className="select-wrap">
            <select
              value={settings.targetDuration}
              onChange={(e) => onPatch({ targetDuration: Number(e.target.value) as ProjectSettings['targetDuration'] })}
              aria-label="Target video length"
            >
              <option value={20}>20 seconds · 3 scenes</option>
              <option value={30}>30 seconds · 4 scenes</option>
              <option value={45}>45 seconds · 5 scenes</option>
              <option value={60}>60 seconds · 6 scenes</option>
            </select>
            <ChevronDown size={15} />
          </div>
        </div>
      </div>

      <div className="field-grid">
        <div className="field-block">
          <div className="field-label">
            <Mic2 size={14} />
            <span>Voiceover</span>
          </div>
          <div className="select-wrap">
            <select
              value={settings.voice}
              onChange={(e) => onPatch({ voice: e.target.value })}
              aria-label="Narrator voice"
            >
              {VOICES.map((voice) => (
                <option key={voice.id} value={voice.id}>
                  {voice.flag} {voice.name} — {voice.desc.split(',')[0]}
                </option>
              ))}
            </select>
            <ChevronDown size={15} />
          </div>
        </div>

        <div className="field-block">
          <div className="field-label">
            <Sparkles size={14} />
            <span>Included</span>
          </div>
          <div className="toggle-row">
            <button
              type="button"
              role="switch"
              aria-checked={settings.captions}
              className={cn('toggle-pill', settings.captions && 'on')}
              onClick={() => onPatch({ captions: !settings.captions })}
            >
              <span className="toggle-dot" />
              Captions
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={settings.music}
              className={cn('toggle-pill', settings.music && 'on')}
              onClick={() => onPatch({ music: !settings.music })}
            >
              <span className="toggle-dot" />
              Music
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={settings.aiVideo}
              className={cn('toggle-pill', settings.aiVideo && 'on')}
              onClick={() => onPatch({ aiVideo: !settings.aiVideo })}
              title="Animate scene art into real AI image-to-video clips on free public GPUs. When the free quota runs out, scenes fall back to cinematic camera motion."
            >
              <span className="toggle-dot" />
              AI video
            </button>
          </div>
        </div>
      </div>

      <button type="submit" className="btn btn-primary generate-btn">
        <span className="generate-btn-glow" aria-hidden="true" />
        <Sparkles size={18} />
        <span>Generate my video</span>
        <ArrowRight size={18} className="generate-arrow" />
      </button>
      <p className="composer-footnote">
        {settings.targetDuration}s · {sceneCount} AI scenes · {settings.aiVideo ? 'real AI motion clips' : 'camera motion'} ·
        720p · No sign-up · No FreeReel watermark
      </p>
    </form>
  );
}
