import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Film,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import type { CSSProperties } from 'react';
import type { ExportResult, Project } from '../types';
import { exportProject, type ExportProgress } from '../lib/exporter';
import { buildTimeline, downloadUrl, formatBytes, formatTime, slugify } from '../lib/utils';

interface ExportModalProps {
  project: Project;
  images: Record<string, HTMLImageElement | undefined>;
  onClose: () => void;
  onToast: (text: string, kind?: 'success' | 'info' | 'error') => void;
}

type ExportStatus = 'rendering' | 'done' | 'error';

function aspectVars(aspect: Project['settings']['aspect']): CSSProperties {
  const ratio = aspect === '16:9' ? 16 / 9 : aspect === '9:16' ? 9 / 16 : 1;
  const css = aspect === '16:9' ? '16 / 9' : aspect === '9:16' ? '9 / 16' : '1 / 1';
  return { '--ar': css, '--ar-num': String(ratio) } as CSSProperties;
}

export function ExportModal({ project, images, onClose, onToast }: ExportModalProps) {
  const [runId, setRunId] = useState(0);
  const [status, setStatus] = useState<ExportStatus>('rendering');
  const [progress, setProgress] = useState<ExportProgress>(() => {
    const total = buildTimeline(project.scenes).total;
    return { elapsed: 0, total, fraction: 0, phase: 'Preparing your render…' };
  });
  const [result, setResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const resultRef = useRef<ExportResult | null>(null);

  // Run the real-time render whenever the canvas is mounted for a run.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const controller = new AbortController();
    let active = true;
    const total = buildTimeline(project.scenes).total;
    setStatus('rendering');
    setError('');
    setProgress({ elapsed: 0, total, fraction: 0, phase: 'Preparing your render…' });

    exportProject({
      project,
      canvas,
      images,
      signal: controller.signal,
      onProgress: (update) => {
        if (active) setProgress(update);
      },
    })
      .then((res) => {
        if (!active) return;
        resultRef.current = res;
        setResult(res);
        setStatus('done');
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        setError((err as Error)?.message || 'Something went wrong while rendering.');
        setStatus('error');
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [runId, project, images]);

  // Warn before accidentally closing the tab mid-render, and free the blob URL.
  useEffect(() => {
    if (status !== 'rendering') return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [status]);

  useEffect(() => {
    return () => {
      if (resultRef.current) URL.revokeObjectURL(resultRef.current.url);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && status !== 'rendering') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [status, onClose]);

  const retry = () => {
    setRunId((value) => value + 1);
  };

  const handleDownload = () => {
    if (!result) return;
    downloadUrl(result.url, `${slugify(project.title)}.${result.extension}`);
    onToast('Download started — check your Downloads folder.', 'success');
  };

  const pct = Math.round(Math.min(1, Math.max(0, progress.fraction)) * 100);
  const vars = aspectVars(project.settings.aspect);

  return (
    <div className="modal-backdrop" role="presentation">
      <div className="modal-card export-modal" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <header className="modal-head">
          <div>
            <span className="modal-kicker">
              <Film size={13} /> Final render
            </span>
            <h2 id="export-title">
              {status === 'rendering'
                ? 'Rendering your video…'
                : status === 'done'
                  ? 'Your video is ready'
                  : 'Render failed'}
            </h2>
          </div>
          {status !== 'rendering' && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          )}
        </header>

        {status === 'rendering' && (
          <div className="export-body">
            <div className="export-stage">
              <div className="export-canvas-wrap" style={vars}>
                <canvas ref={canvasRef} className="export-canvas" />
              </div>
              <span className="export-live">
                <i /> REC
              </span>
            </div>

            <div className="export-progress">
              <div className="export-progress-top">
                <span>{progress.phase}</span>
                <strong>{pct}%</strong>
              </div>
              <div className="export-bar">
                <span style={{ width: `${Math.max(2, pct)}%` }} />
              </div>
              <div className="export-stats">
                <span>
                  {formatTime(progress.elapsed)} / {formatTime(progress.total)}
                </span>
                <span>Recorded in real time at 30 fps</span>
              </div>
            </div>

            <p className="export-tip">
              <Sparkles size={14} />
              <span>
                Keep this tab visible while it records — frames are captured live, so switching tabs pauses drawing.
                Rendering takes about as long as the video itself.
              </span>
            </p>

            <div className="export-actions">
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Cancel render
              </button>
            </div>
          </div>
        )}

        {status === 'done' && result && (
          <div className="export-body">
            <div className="export-result">
              <video className="export-video" src={result.url} controls playsInline preload="metadata" />
            </div>
            <div className="export-meta">
              <div className="meta-box">
                <CheckCircle2 size={16} />
                <div>
                  <strong>
                    {result.width}×{result.height}
                  </strong>
                  <span>HD video</span>
                </div>
              </div>
              <div className="meta-box">
                <Film size={16} />
                <div>
                  <strong>
                    {result.extension.toUpperCase()} · {formatBytes(result.size)}
                  </strong>
                  <span>{formatTime(result.duration)} runtime</span>
                </div>
              </div>
              <div className="meta-box">
                <Sparkles size={16} />
                <div>
                  <strong>No FreeReel watermark</strong>
                  <span>Yours to post anywhere</span>
                </div>
              </div>
            </div>
            <div className="export-actions">
              <button type="button" className="btn btn-primary btn-large" onClick={handleDownload}>
                <Download size={17} /> Download {result.extension.toUpperCase()}
              </button>
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                <ArrowLeft size={16} /> Back to editor
              </button>
            </div>
            <p className="export-tip centered">
              <span>
                {project.scenes.filter((scene) => scene.clip && project.settings.aiVideo).length > 0
                  ? `${project.scenes.filter((scene) => scene.clip && project.settings.aiVideo).length} scene${
                      project.scenes.filter((scene) => scene.clip && project.settings.aiVideo).length > 1 ? 's' : ''
                    } animated with real AI video. `
                  : ''}
                The download lives only in this tab until you save it — FreeReel never uploads your video anywhere.
              </span>
            </p>
          </div>
        )}

        {status === 'error' && (
          <div className="export-body">
            <div className="export-error">
              <AlertTriangle size={28} />
              <h3>We couldn&apos;t finish the recording</h3>
              <p>{error}</p>
              <p className="export-error-hint">
                Keep the tab visible and try again. If it keeps failing, use the latest Chrome, Edge, Firefox or
                Safari. Your project is safe — nothing was lost.
              </p>
            </div>
            <div className="export-actions">
              <button type="button" className="btn btn-primary" onClick={retry}>
                <RefreshCw size={16} /> Try again
              </button>
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                <ArrowLeft size={16} /> Back to editor
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
