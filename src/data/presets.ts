import type {
  AspectPreset,
  AspectRatio,
  CameraMoveId,
  CameraPreset,
  CameraPresetId,
  MusicMood,
  MusicPreset,
  Scene,
  StyleId,
  StylePreset,
  VideoEngineSetting,
  VoicePreset,
} from '../types';

export const STYLES: StylePreset[] = [
  {
    id: 'cinematic',
    name: 'Cinematic',
    blurb: 'Moody film stills, anamorphic glow',
    promptSuffix:
      'cinematic film still, anamorphic lens, dramatic volumetric lighting, rich teal and orange color grade, shallow depth of field, 35mm, epic composition, ultra detailed, no text, no watermark',
    palette: ['#07131f', '#12324a', '#ff9d5c', '#ffd9a0', '#2b6b84'],
    filter: 'contrast(1.08) saturate(1.1)',
    wash: 'linear-gradient(135deg, rgba(8, 34, 58, 0.50) 0%, rgba(255, 140, 70, 0.26) 100%)',
    washMode: 'soft-light',
    vignette: 0.62,
    grain: 0.055,
    image: 'showcase/cinematic.jpg',
  },
  {
    id: 'documentary',
    name: 'Documentary',
    blurb: 'Natural light, real-world texture',
    promptSuffix:
      'national geographic documentary photograph, natural light, 85mm lens, crisp detail, authentic textures, rich true-to-life colors, wide environmental composition, ultra detailed, no text, no watermark',
    palette: ['#061821', '#0d3b4a', '#39b8a5', '#e8d7a7', '#1f6f8b'],
    filter: 'contrast(1.04) saturate(1.04)',
    wash: 'linear-gradient(160deg, rgba(4, 32, 42, 0.35) 0%, rgba(50, 180, 155, 0.18) 100%)',
    washMode: 'soft-light',
    vignette: 0.46,
    grain: 0.04,
    image: 'showcase/documentary.jpg',
  },
  {
    id: 'anime',
    name: 'Anime',
    blurb: 'Hand-drawn skies, bold color',
    promptSuffix:
      'vibrant anime illustration, hand-drawn background art, expressive lighting, bold saturated colors, detailed painted sky, cinematic composition, studio quality animation still, no text, no watermark',
    palette: ['#1a1446', '#6a3fd1', '#ff8a5b', '#ffe28a', '#3fc7f0'],
    filter: 'saturate(1.22) contrast(1.04)',
    wash: 'linear-gradient(140deg, rgba(92, 62, 220, 0.38) 0%, rgba(255, 150, 110, 0.22) 100%)',
    washMode: 'soft-light',
    vignette: 0.38,
    grain: 0.03,
    image: 'showcase/anime.jpg',
  },
  {
    id: 'cyberpunk',
    name: 'Cyberpunk',
    blurb: 'Neon rain, electric night cities',
    promptSuffix:
      'neon-drenched cyberpunk concept art, rain-slick reflective surfaces, holographic glow, teal and magenta palette, moody night atmosphere, cinematic blade-runner inspired composition, ultra detailed, no text, no watermark',
    palette: ['#090318', '#22104f', '#ff2fa0', '#39e6ff', '#8d5bff'],
    filter: 'contrast(1.1) saturate(1.24)',
    wash: 'linear-gradient(140deg, rgba(40, 16, 110, 0.5) 0%, rgba(255, 40, 170, 0.26) 55%, rgba(40, 220, 255, 0.2) 100%)',
    washMode: 'overlay',
    vignette: 0.64,
    grain: 0.06,
    image: 'showcase/cyberpunk.jpg',
  },
  {
    id: 'watercolor',
    name: 'Watercolor',
    blurb: 'Soft washes, storybook warmth',
    promptSuffix:
      'delicate watercolor storybook illustration, soft layered washes, visible paper texture, gentle edges, warm harmonious palette, whimsical painted atmosphere, finely detailed, no text, no watermark',
    palette: ['#f3e9da', '#e9b98c', '#d96b4c', '#3f8d8a', '#f6d8a8'],
    filter: 'saturate(1.02) contrast(0.98)',
    wash: 'linear-gradient(150deg, rgba(255, 220, 170, 0.28) 0%, rgba(70, 140, 135, 0.16) 100%)',
    washMode: 'soft-light',
    vignette: 0.3,
    grain: 0.05,
    image: 'showcase/watercolor.jpg',
  },
  {
    id: 'clay',
    name: 'Claymation',
    blurb: 'Tactile miniature worlds, soft light',
    promptSuffix:
      'charming claymation stop-motion still, handcrafted clay texture, miniature set design, soft studio lighting, pastel and candy colors, tilt-shift depth of field, cinematic composition, ultra detailed, no text, no watermark',
    palette: ['#2b2148', '#7156c9', '#ff9e7a', '#ffe08a', '#7fe0c0'],
    filter: 'saturate(1.1) contrast(1.03)',
    wash: 'linear-gradient(150deg, rgba(255, 200, 140, 0.22) 0%, rgba(125, 95, 220, 0.24) 100%)',
    washMode: 'soft-light',
    vignette: 0.4,
    grain: 0.035,
    image: 'showcase/clay.jpg',
  },
];

export const STYLE_MAP: Record<StyleId, StylePreset> = Object.fromEntries(
  STYLES.map((s) => [s.id, s]),
) as Record<StyleId, StylePreset>;

export const ASPECTS: AspectPreset[] = [
  { id: '16:9', label: 'Landscape', hint: 'YouTube', width: 1280, height: 720 },
  { id: '9:16', label: 'Portrait', hint: 'Reels · Shorts · TikTok', width: 720, height: 1280 },
  { id: '1:1', label: 'Square', hint: 'Feed posts', width: 1024, height: 1024 },
];

export const ASPECT_MAP: Record<AspectRatio, AspectPreset> = Object.fromEntries(
  ASPECTS.map((a) => [a.id, a]),
) as Record<AspectRatio, AspectPreset>;

export const VOICES: VoicePreset[] = [
  { id: 'af_heart', name: 'Heart', desc: 'Warm, confident storyteller', lang: 'English · US', flag: '🇺🇸', gender: 'F' },
  { id: 'af_bella', name: 'Bella', desc: 'Expressive, bright narrator', lang: 'English · US', flag: '🇺🇸', gender: 'F' },
  { id: 'af_nicole', name: 'Nicole', desc: 'Soft, intimate and calm', lang: 'English · US', flag: '🇺🇸', gender: 'F' },
  { id: 'am_michael', name: 'Michael', desc: 'Deep, cinematic baritone', lang: 'English · US', flag: '🇺🇸', gender: 'M' },
  { id: 'am_fenrir', name: 'Fenrir', desc: 'Bold, energetic trailer voice', lang: 'English · US', flag: '🇺🇸', gender: 'M' },
  { id: 'am_onyx', name: 'Onyx', desc: 'Measured late-night radio', lang: 'English · US', flag: '🇺🇸', gender: 'M' },
  { id: 'bf_emma', name: 'Emma', desc: 'Elegant British storyteller', lang: 'English · UK', flag: '🇬🇧', gender: 'F' },
  { id: 'bm_george', name: 'George', desc: 'Classic British documentary', lang: 'English · UK', flag: '🇬🇧', gender: 'M' },
];

export const VOICE_MAP: Record<string, VoicePreset> = Object.fromEntries(
  VOICES.map((v) => [v.id, v]),
);

export const MUSIC_MOODS: MusicPreset[] = [
  { id: 'cinematic', name: 'Cinematic', blurb: 'Warm pads, piano sparks, slow pulse' },
  { id: 'lofi', name: 'Lo-fi', blurb: 'Dusty keys and a laid-back beat' },
  { id: 'synthwave', name: 'Synthwave', blurb: 'Neon arpeggios and analog drive' },
  { id: 'ambient', name: 'Ambient', blurb: 'Weightless drones and glassy bells' },
];

export const MUSIC_MAP: Record<MusicMood, MusicPreset> = Object.fromEntries(
  MUSIC_MOODS.map((m) => [m.id, m]),
) as Record<MusicMood, MusicPreset>;

export const ACCENTS = [
  { name: 'Ember', value: '#FF7A4D' },
  { name: 'Gold', value: '#FFC857' },
  { name: 'Iris', value: '#8B8CFF' },
  { name: 'Mint', value: '#57E6B4' },
  { name: 'Rose', value: '#FF6FAE' },
];

/* ------------------------------ camera moves ------------------------------ */

export const CAMERA_MOVES: CameraPreset[] = [
  {
    id: 'auto',
    name: 'Auto director',
    blurb: 'Picks a cinematic move for every scene',
    prompt: '',
    zoomFrom: 1.04,
    zoomTo: 1.16,
    panXFrom: 0,
    panXTo: 0,
    panYFrom: 0,
    panYTo: 0,
  },
  {
    id: 'push-in',
    name: 'Dolly in',
    blurb: 'Slow push toward the subject',
    prompt: 'cinematic dolly push-in toward the subject, smooth stabilized forward camera movement, gentle parallax, steady focus',
    zoomFrom: 1.04,
    zoomTo: 1.16,
    panXFrom: 0,
    panXTo: 0,
    panYFrom: 0.004,
    panYTo: -0.004,
  },
  {
    id: 'pull-out',
    name: 'Dolly out',
    blurb: 'Pull back to reveal the whole scene',
    prompt: 'cinematic dolly pull-out moving backward to reveal the wider scene and environment, smooth stabilized camera movement, gentle parallax',
    zoomFrom: 1.16,
    zoomTo: 1.04,
    panXFrom: 0,
    panXTo: 0,
    panYFrom: -0.004,
    panYTo: 0.004,
  },
  {
    id: 'orbit-left',
    name: 'Orbit left',
    blurb: 'Arc around the subject, to the left',
    prompt: 'cinematic orbit shot circling around the subject to the left, smooth arcing camera move, strong foreground parallax, subject stays centered',
    zoomFrom: 1.1,
    zoomTo: 1.14,
    panXFrom: 0.03,
    panXTo: -0.03,
    panYFrom: 0.006,
    panYTo: -0.006,
  },
  {
    id: 'orbit-right',
    name: 'Orbit right',
    blurb: 'Arc around the subject, to the right',
    prompt: 'cinematic orbit shot circling around the subject to the right, smooth arcing camera move, strong foreground parallax, subject stays centered',
    zoomFrom: 1.1,
    zoomTo: 1.14,
    panXFrom: -0.03,
    panXTo: 0.03,
    panYFrom: -0.006,
    panYTo: 0.006,
  },
  {
    id: 'pan-left',
    name: 'Pan left',
    blurb: 'Smooth cinematic pan to the left',
    prompt: 'smooth cinematic camera pan to the left, slow lateral trucking motion, gentle foreground parallax, steady stabilized horizon',
    zoomFrom: 1.11,
    zoomTo: 1.11,
    panXFrom: 0.028,
    panXTo: -0.028,
    panYFrom: 0,
    panYTo: 0,
  },
  {
    id: 'pan-right',
    name: 'Pan right',
    blurb: 'Smooth cinematic pan to the right',
    prompt: 'smooth cinematic camera pan to the right, slow lateral trucking motion, gentle foreground parallax, steady stabilized horizon',
    zoomFrom: 1.11,
    zoomTo: 1.11,
    panXFrom: -0.028,
    panXTo: 0.028,
    panYFrom: 0,
    panYTo: 0,
  },
  {
    id: 'tilt-up',
    name: 'Tilt up',
    blurb: 'Rise to reveal height and scale',
    prompt: 'slow cinematic tilt up, camera smoothly rising to reveal the sky and the scale of the scene, steady stabilized movement',
    zoomFrom: 1.12,
    zoomTo: 1.12,
    panXFrom: 0,
    panXTo: 0,
    panYFrom: -0.028,
    panYTo: 0.028,
  },
  {
    id: 'crane-up',
    name: 'Crane up',
    blurb: 'Lift up and back like a crane shot',
    prompt: 'cinematic crane shot rising upward and slightly back, smooth vertical lift revealing the full environment, sweeping stabilized movement',
    zoomFrom: 1.14,
    zoomTo: 1.1,
    panXFrom: 0,
    panXTo: 0,
    panYFrom: -0.015,
    panYTo: 0.028,
  },
  {
    id: 'handheld',
    name: 'Handheld',
    blurb: 'Organic documentary camera breathing',
    prompt: 'handheld documentary camera with subtle organic shake and breathing motion, natural micro-movements, realistic live-action camera feel',
    zoomFrom: 1.09,
    zoomTo: 1.11,
    panXFrom: -0.006,
    panXTo: 0.006,
    panYFrom: 0.005,
    panYTo: -0.005,
    shake: 0.0045,
  },
  {
    id: 'fpv',
    name: 'FPV drone',
    blurb: 'Sweep through the scene like a drone',
    prompt: 'FPV drone shot flying smoothly forward through the scene, dynamic sweeping aerial camera movement, gentle banking, fast yet controlled',
    zoomFrom: 1.05,
    zoomTo: 1.2,
    panXFrom: -0.015,
    panXTo: 0.02,
    panYFrom: 0.015,
    panYTo: -0.02,
    ease: 'in-out',
  },
  {
    id: 'crash-zoom',
    name: 'Crash zoom',
    blurb: 'Snappy punch-in with attitude',
    prompt: 'dramatic crash zoom pushing quickly toward the center of the frame, fast punch-in with slight motion blur, then holding steady on the subject',
    zoomFrom: 1.03,
    zoomTo: 1.24,
    panXFrom: 0,
    panXTo: 0,
    panYFrom: 0,
    panYTo: 0,
    ease: 'out',
  },
  {
    id: 'bullet-time',
    name: 'Bullet time',
    blurb: 'Time slows down while the camera orbits',
    prompt: 'bullet-time effect, time slows down while the camera orbits smoothly around the frozen moment, matrix-style arc shot, crisp details',
    zoomFrom: 1.15,
    zoomTo: 1.12,
    panXFrom: 0.03,
    panXTo: -0.03,
    panYFrom: 0,
    panYTo: 0,
    ease: 'in-out',
  },
  {
    id: 'static',
    name: 'Locked off',
    blurb: 'Tripod still — only the scene moves',
    prompt: 'locked-off tripod camera, static framing, no camera movement, only natural ambient motion inside the scene such as wind, water, light and clouds',
    zoomFrom: 1.05,
    zoomTo: 1.05,
    panXFrom: 0,
    panXTo: 0,
    panYFrom: 0,
    panYTo: 0,
  },
];

export const CAMERA_MAP: Record<CameraMoveId, CameraPreset> = Object.fromEntries(
  CAMERA_MOVES.map((c) => [c.id, c]),
) as Record<CameraMoveId, CameraPreset>;

const AUTO_CAMERA_CYCLE: CameraPresetId[] = [
  'push-in',
  'orbit-right',
  'crane-up',
  'pull-out',
  'pan-left',
  'fpv',
  'tilt-up',
  'orbit-left',
];

/** Stable per-scene pick for "Auto director". */
export function pickAutoCamera(sceneId: string, index: number): CameraPresetId {
  let h = 0;
  for (let i = 0; i < sceneId.length; i++) h = (h * 31 + sceneId.charCodeAt(i)) >>> 0;
  return AUTO_CAMERA_CYCLE[(index + h) % AUTO_CAMERA_CYCLE.length];
}

/** Resolves the camera move actually used for a scene. */
export function resolveCameraMove(
  scene: Pick<Scene, 'id' | 'camera'>,
  index: number,
  projectSetting: CameraMoveId,
): CameraPresetId {
  const wanted = scene.camera && scene.camera !== 'auto' ? scene.camera : projectSetting;
  if (wanted && wanted !== 'auto') return wanted;
  return pickAutoCamera(scene.id, index);
}

export const VIDEO_ENGINES: Array<{
  id: VideoEngineSetting;
  name: string;
  hint: string;
}> = [
  { id: 'auto', name: 'Auto — Wan 2.2, then LTX-Video', hint: 'Best balance: Wan 2.2 Fast first, LTX-Video as backup' },
  { id: 'wan', name: 'Wan 2.2 Fast — 480p, 16 fps', hint: 'Strong, lively motion and the lightest GPU quota per shot' },
  { id: 'ltx', name: 'LTX-Video — 30 fps, 768px', hint: 'Silky 30 fps slow-motion; each shot reserves more GPU quota' },
];

export const CLIP_LENGTHS = [
  { value: 2, label: '2 seconds · lightest quota' },
  { value: 3, label: '3 seconds · balanced' },
  { value: 4, label: '4 seconds · smoothest slow-mo' },
];

export function engineLabel(setting: VideoEngineSetting): string {
  return setting === 'wan' ? 'Wan 2.2 Fast' : setting === 'ltx' ? 'LTX-Video' : 'Auto (Wan 2.2 → LTX)';
}

export const SCENE_COUNT_BY_DURATION: Record<number, number> = {
  20: 3,
  30: 4,
  45: 5,
  60: 6,
};

export const EXAMPLES = [
  {
    chip: 'The deep ocean',
    prompt: 'A cinematic journey into the secret life of the deep ocean and the glowing creatures that live where sunlight never reaches.',
    style: 'documentary' as StyleId,
    aspect: '16:9' as AspectRatio,
  },
  {
    chip: 'A message from Mars',
    prompt: 'An astronaut on Mars discovers a glowing garden inside a crystal cave and has to decide whether to tell Earth.',
    style: 'cinematic' as StyleId,
    aspect: '16:9' as AspectRatio,
  },
  {
    chip: 'Why we dream',
    prompt: 'A fascinating 30-second explainer about why humans dream and what our brains are doing at night.',
    style: 'anime' as StyleId,
    aspect: '9:16' as AspectRatio,
  },
  {
    chip: 'The last video store',
    prompt: 'A nostalgic mini-documentary about the last video rental store in a small town and the people keeping it alive.',
    style: 'watercolor' as StyleId,
    aspect: '16:9' as AspectRatio,
  },
  {
    chip: 'How coffee took over',
    prompt: 'The surprising history of coffee: from ancient Ethiopian forests to the busiest cafés on every corner of the planet.',
    style: 'cyberpunk' as StyleId,
    aspect: '9:16' as AspectRatio,
  },
  {
    chip: 'A robot gardener',
    prompt: 'A tiny robot gardener travels across a floating island to save the last glowing flower before the first frost.',
    style: 'clay' as StyleId,
    aspect: '16:9' as AspectRatio,
  },
];

export const SHOWCASE_ITEMS = [
  {
    image: 'showcase/documentary.jpg',
    style: 'Documentary',
    duration: '0:30',
    caption: 'What if the ocean has been hiding a whole other world?',
    prompt: EXAMPLES[0].prompt,
    styleId: EXAMPLES[0].style,
    aspect: EXAMPLES[0].aspect,
  },
  {
    image: 'showcase/cinematic.jpg',
    style: 'Cinematic',
    duration: '0:30',
    caption: 'On Mars, something impossible is growing.',
    prompt: EXAMPLES[1].prompt,
    styleId: EXAMPLES[1].style,
    aspect: EXAMPLES[1].aspect,
  },
  {
    image: 'showcase/anime.jpg',
    style: 'Anime',
    duration: '0:20',
    caption: 'Every night, your brain builds a world.',
    prompt: EXAMPLES[2].prompt,
    styleId: EXAMPLES[2].style,
    aspect: EXAMPLES[2].aspect,
  },
];

export const DEFAULT_SETTINGS = {
  prompt: '',
  aspect: '16:9' as AspectRatio,
  targetDuration: 30 as const,
  style: 'cinematic' as StyleId,
  voice: 'af_heart',
  captions: true,
  captionStyle: 'bold' as const,
  music: true,
  musicMood: 'cinematic' as MusicMood,
  musicVolume: 0.34,
  voiceVolume: 1,
  motion: 0.55,
  accent: ACCENTS[0].value,
  aiVideo: true,
  videoEngine: 'auto' as VideoEngineSetting,
  cameraMove: 'auto' as CameraMoveId,
  clipSeconds: 3,
};
