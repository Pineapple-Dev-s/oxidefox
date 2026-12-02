/**
 * m07 — WebGL Shader Radar.
 *
 * WebGL2 / WebGPU / Three.js / GSAP 120 Hz frame profiler, multi-RAF
 * detector, and live shader dumper.
 */

/**
 * Build a profiler snapshot. In a live page this would read from a RAF
 * telemetry ring; the sample returns a deterministic baseline.
 * @param {{ fps?: number }} [params]
 * @returns {object}
 */
function profile(params = {}) {
  const fps = params.fps ?? 120;
  return {
    fps,
    multiRaf: false,
    shaders: 2,
    gpu: "WebGL2",
    frameBudgetMs: 16,
    overbudget: fps < 100,
  };
}

export default {
  id: "m07",
  name: "WebGL Shader Radar",
  summary: "Profile 120Hz frame timing, detect multi-RAF loops, and dump live shaders.",
  keyboardShortcut: "Alt+G",
  targetFiles: [
    "browser-ui/src/capabilities/m07-webgl-shader-radar/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m07_webgl_shader_radar.rs",
    "docs/specs/m07.md",
  ],

  ping() {
    return { id: this.id, name: this.name, ok: true };
  },

  describe() {
    return {
      id: this.id,
      name: this.name,
      summary: this.summary,
      keyboardShortcut: this.keyboardShortcut,
      targetFiles: this.targetFiles,
    };
  },

  executeSample(params = {}) {
    return profile(params);
  },
};
