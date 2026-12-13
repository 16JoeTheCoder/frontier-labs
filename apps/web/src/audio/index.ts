// Public audio surface for main.ts. Importing this creates nothing and fetches nothing.
export { AudioEngine, createAudioEngine, UNLOCK_TIMEOUT_MS } from './AudioEngine.js';
export { AUDIO_KEYS, CHATTER_SPRITE, SFX_SPRITE, detectCodec, resolveAudioUrl } from './codecAndManifest.js';
export * from './types.js';
