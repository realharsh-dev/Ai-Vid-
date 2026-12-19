import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clapperboard,
  Feather,
  Image as ImageIcon,
  Loader2,
  Mic2,
  Music2,
  Square,
  Clock,
} from 'lucide-react';
import type { PipelineState } from '../types';
import { cn } from '../lib/utils';

interface PipelineStripProps {
  pipeline: PipelineState;
  onCancel: () => void;
}

type StageState = 'pending' | 'working' | 'done' | 'error';

interface StepView {
  key: string;
  label: string;
  icon: typeof Feather;
  state: StageState;
  note: string;
  progress?: number;
  counter?: string;
}

function StateIcon({ state, Icon }: { state: StageState; Icon: typeof Feather }) {
  if (state === 'working') return <Loader2 size={15} className="spin" />;
  if (state === 'done') return <Check size={15} />;
  if (state === 'error') return <AlertCircle size={15} />;
  return <Icon size={15} />;
}

export function PipelineStrip({ pipeline, onCancel }: PipelineStripProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);

  const waitSeconds =
    pipeline.visualWaitUntil && pipeline.visualWaitUntil > now
      ? Math.ceil((pipeline.visualWaitUntil - now) / 1000)
      : 0;

  let visualNote = pipeline.visualNote || 'Scene art appears here first';
  if (pipeline.visuals === 'working' && waitSeconds > 0) {
    visualNote = `Next free image slot in ${waitSeconds}s · ${pipeline.visualNote || 'queued'}`;
  }
  if (pipeline.visuals === 'done' && pipeline.visualWaitUntil) {
    visualNote = pipeline.visualNote || visualNote;
  }

  let voiceNote = pipeline.voiceNote || 'Kokoro-82M runs on your device';
  if (pipeline.voices === 'working' && typeof pipeline.modelProgress === 'number' && pipeline.modelProgress < 100) {
    voiceNote = `${pipeline.voiceNote || 'Loading voice model'} (${pipeline.modelProgress}%)`;
  }

  const steps: StepView[] = [
    {
      key: 'script',
      label: 'Script',
      icon: Feather,
      state: pipeline.script,
      note: pipeline.scriptNote || (pipeline.script === 'pending' ? 'Storyboard writer' : ''),
    },
    {
      key: 'visuals',
      label: 'Scene art',
      icon: ImageIcon,
      state: pipeline.visuals,
      note: visualNote,
      progress: pipeline.visualTotal > 0 ? pipeline.visualDone / pipeline.visualTotal : undefined,
      counter: pipeline.visualTotal > 0 ? `${pipeline.visualDone}/${pipeline.visualTotal}` : undefined,
    },
    {
      key: 'motion',
      label: 'AI motion',
      icon: Clapperboard,
      state: pipeline.motion,
      note: pipeline.motionNote || 'Real image-to-video clips on free GPUs',
      progress: pipeline.motionTotal > 0 ? pipeline.motionDone / pipeline.motionTotal : undefined,
      counter: pipeline.motionTotal > 0 ? `${pipeline.motionDone}/${pipeline.motionTotal}` : undefined,
    },
    {
      key: 'voices',
      label: 'Voiceover',
      icon: Mic2,
      state: pipeline.voices,
      note: voiceNote,
      progress: pipeline.voiceTotal > 0 ? pipeline.voiceDone / pipeline.voiceTotal : undefined,
      counter: pipeline.voiceTotal > 0 ? `${pipeline.voiceDone}/${pipeline.voiceTotal}` : undefined,
    },
    {
      key: 'music',
      label: 'Score',
      icon: Music2,
      state: pipeline.music,
      note: pipeline.musicNote || 'Original music composed locally',
    },
  ];

  const allDone =
    !pipeline.active &&
    pipeline.script === 'done' &&
    pipeline.visuals === 'done' &&
    pipeline.motion === 'done' &&
    pipeline.voices === 'done' &&
    pipeline.music === 'done' &&
    !pipeline.error;

  return (
    <div className={cn('pipeline-strip', allDone && 'is-complete')} role="status" aria-live="polite">
      <div className="pipeline-inner">
        <div className="pipeline-steps">
          {steps.map((step) => {
            const pct =
              step.progress !== undefined && step.state !== 'pending'
                ? Math.round(Math.min(1, Math.max(0, step.progress)) * 100)
                : step.state === 'done'
                  ? 100
                  : 0;
            return (
              <div key={step.key} className="pipe-step" data-state={step.state}>
                <span className="pipe-icon">
                  <StateIcon state={step.state} Icon={step.icon} />
                </span>
                <div className="pipe-body">
                  <div className="pipe-top">
                    <strong>{step.label}</strong>
                    {step.counter && step.state !== 'pending' && <span className="pipe-count">{step.counter}</span>}
                  </div>
                  <span className="pipe-note" title={step.note}>
                    {step.state === 'pending' && step.key === 'script' ? 'Waiting' : step.note}
                  </span>
                  {step.key !== 'script' && step.key !== 'music' && step.state !== 'pending' && (
                    <span className="pipe-bar" aria-hidden="true">
                      <span style={{ width: `${pct}%` }} />
                    </span>
                  )}
                </div>
                {step.state === 'working' && step.key === 'visuals' && waitSeconds > 0 && (
                  <span className="pipe-wait">
                    <Clock size={11} /> {waitSeconds}s
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {pipeline.active ? (
          <button type="button" className="pipe-stop" onClick={onCancel} title="Stop generating and keep what's ready">
            <Square size={12} fill="currentColor" /> Stop
          </button>
        ) : pipeline.error ? (
          <span className="pipe-error">{pipeline.error}</span>
        ) : (
          <span className="pipe-ready">
            <Check size={13} /> Ready to render
          </span>
        )}
      </div>
    </div>
  );
}
