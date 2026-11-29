import type { QualityMode } from './types.ts';

export type { QualityMode };
export type QualityTier = 'high' | 'medium' | 'low';

/**
 * Best-effort GPU tier from the WebGL renderer string.
 * Used to pick the initial tier when mode is 'auto' (renderer AA is fixed at context creation).
 */
export function sniffGpuTier(): QualityTier {
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return 'low';
    let renderer = '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    const r = renderer.toLowerCase();
    if (
      r.includes('swiftshader') ||
      r.includes('llvmpipe') ||
      r.includes('software') ||
      r.includes('basic render')
    ) {
      return 'low';
    }
    if (r === '') return 'medium';
    // Older/entry Intel integrated GPUs (HD 4000~UHD 630 class)
    if (/intel/.test(r) && /(hd|uhd)\s*graphics\s*\d{3,4}/.test(r)) return 'medium';
    return 'high';
  } catch {
    return 'medium';
  }
}

export function resolveTier(mode: QualityMode): QualityTier {
  return mode === 'auto' ? sniffGpuTier() : mode;
}
