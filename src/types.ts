export type AspectRatio = '16:9' | '9:16' | '1:1';
export type StyleId = 'cinematic' | 'documentary' | 'anime' | 'cyberpunk' | 'watercolor' | 'clay';
export type CaptionStyle = 'bold' | 'clean';
export type MusicMood = 'cinematic' | 'lofi' | 'synthwave' | 'ambient';
export type ScriptSource = 'pollinations' | 'horde' | 'offline';
export type ImageStatus = 'idle' | 'generating' | 'done' | 'error';
export type AudioStatus = 'idle' | 'generating' | 'done' | 'error';
export type VideoStatus = 'idle' | 'generating' | 'done' | 'error';

/** Camera moves that can be requested for a scene (includes Auto). */
export type CameraMoveId =
  | 'auto'
  | 'push-in'
  | 'pull-out'
  | 'orbit-left'
  | 'orbit-right'
  | 'pan-left'
  | 'pan-right'
  | 'tilt-up'
  | 'crane-up'
  | 'handheld'
  | 'fpv'
  | 'crash-zoom'
  | 'bullet-time'
  | 'static';

/** A concrete camera move (never Auto). */
export type CameraPresetId = Exclude<CameraMoveId, 'auto'>;

export type ClipEngine = 'wan' | 'ltx';
export type VideoEngineSetting = 'auto' | ClipEngine;

export interface SceneClip {
  /** Data URL of the MP4 returned by the free image-to-video Space. */
  video: string;
  engine: ClipEngine;
  /** Human-readable model name, e.g. "Wan 2.2 Fast". */
  model: string;
  /** The steering prompt that was sent with the source image. */
  prompt: string;
  /** The camera preset that was actually used. */
  camera: CameraPresetId;
  /** Real clip duration in seconds (from the file metadata). */
  duration: number;
  width: number;
  height: number;
  fps: number;
  createdAt: number;
  /** Style grade and aspect the clip was generated for (to detect staleness). */
  style?: StyleId;
  aspect?: AspectRatio;
}

export interface Scene {
  id: string;
  narration: string;
  imagePrompt: string;
  /** Data URL of the finished scene visual. */
  image?: string;
  imageSource?: 'ai' | 'fallback' | 'upload';
  imageModel?: string;
  imageStatus: ImageStatus;
  imageNote?: string;
  /** Real AI video clip for this scene (image-to-video on free public GPUs). */
  clip?: SceneClip;
  videoStatus: VideoStatus;
  videoNote?: string;
  /** True when the camera move changed after this clip was generated. */
  videoStale?: boolean;
  /** Per-scene camera override. Missing or "auto" uses the project setting. */
  camera?: CameraMoveId;
  /** Data URL of the narration WAV (24 kHz mono). */
  audio?: string;
  audioDuration?: number;
  audioStatus: AudioStatus;
  audioError?: string;
  /** Voice id used for the current audio. */
  audioVoice?: string;
  /** True when narration changed after the audio was generated. */
  audioStale?: boolean;
}

export interface ProjectSettings {
  prompt: string;
  aspect: AspectRatio;
  targetDuration: 20 | 30 | 45 | 60;
  style: StyleId;
  voice: string;
  captions: boolean;
  captionStyle: CaptionStyle;
  music: boolean;
  musicMood: MusicMood;
  /** 0..1 */
  musicVolume: number;
  /** 0..1 */
  voiceVolume: number;
  /** 0..1 */
  motion: number;
  accent: string;
  /** Generate real AI image-to-video clips for scenes. */
  aiVideo: boolean;
  /** Which free image-to-video engine(s) to try. */
  videoEngine: VideoEngineSetting;
  /** Default camera move for AI prompts and still camera motion. */
  cameraMove: CameraMoveId;
  /** Requested AI clip length in seconds (2, 3 or 4). */
  clipSeconds: number;
}

export interface Project {
  id: string;
  title: string;
  settings: ProjectSettings;
  scenes: Scene[];
  createdAt: number;
  updatedAt: number;
  scriptSource?: ScriptSource;
}

export interface PipelineState {
  /** True from the moment a new project starts generating until all stages settle. */
  active: boolean;
  script: 'pending' | 'working' | 'done' | 'error';
  scriptNote: string;
  visuals: 'pending' | 'working' | 'done' | 'error';
  visualDone: number;
  visualTotal: number;
  visualNote: string;
  /** Epoch ms when the next free image request is allowed (rate limit gate). */
  visualWaitUntil?: number;
  motion: 'pending' | 'working' | 'done' | 'error';
  motionDone: number;
  motionTotal: number;
  motionNote: string;
  voices: 'pending' | 'working' | 'done' | 'error';
  voiceDone: number;
  voiceTotal: number;
  voiceNote: string;
  /** 0..1 while the local TTS model downloads */
  modelProgress?: number | null;
  music: 'pending' | 'working' | 'done' | 'error';
  musicNote: string;
  error?: string;
}

export interface TimelineScene {
  scene: Scene;
  index: number;
  start: number;
  end: number;
  duration: number;
  speechStart: number;
  speechDuration: number;
}

export interface Timeline {
  scenes: TimelineScene[];
  total: number;
}

export interface ExportResult {
  blob: Blob;
  url: string;
  mime: string;
  extension: 'webm' | 'mp4';
  duration: number;
  width: number;
  height: number;
  size: number;
}

export interface StylePreset {
  id: StyleId;
  name: string;
  blurb: string;
  promptSuffix: string;
  /** For procedural fallback art and UI chips. */
  palette: [string, string, string, string, string];
  /** CSS canvas filter applied to the scene visual. */
  filter: string;
  /** Colour wash composited over the scene visual. */
  wash: string;
  washMode: GlobalCompositeOperation;
  vignette: number;
  grain: number;
  image: string;
}

export interface CameraPreset {
  id: CameraMoveId;
  name: string;
  blurb: string;
  /** Motion instruction sent to the image-to-video model. */
  prompt: string;
  /** Ken Burns fallback (also used before/without an AI clip). */
  zoomFrom: number;
  zoomTo: number;
  panXFrom: number;
  panXTo: number;
  panYFrom: number;
  panYTo: number;
  ease?: 'soft' | 'in-out' | 'out';
  /** Organic handheld wobble (fraction of frame). */
  shake?: number;
}

export interface VoicePreset {
  id: string;
  name: string;
  desc: string;
  lang: string;
  flag: string;
  gender: 'F' | 'M';
}

export interface AspectPreset {
  id: AspectRatio;
  label: string;
  hint: string;
  width: number;
  height: number;
}

export interface MusicPreset {
  id: MusicMood;
  name: string;
  blurb: string;
}
