// Listens for frogs on the phone itself: the microphone feeds a sound model
// (vendor/frog-sound) in a background worker. It holds only the last few
// seconds, in memory, and sends nothing. The model downloads once, the first time it is switched on, into its
// own cache, so it works later with no signal.
//
// Android gives the microphone to one app at a time, so it lets go whenever
// the page is hidden (Lucas records in FrogID) and starts again on return. It
// never asks for echo cancelling: that can silence the other app
// (developer.android.com/media/platform/sharing-audio-input).

export const CACHE = 'hf-frog-sound-v1';
const HERE = new URL('../', import.meta.url);
/** Path and exact size in bytes: a cut-off download is never kept. tests/unit/frog-sound.test.js checks both. */
export const FILES = {
  model: ['vendor/frog-sound/frogs.onnx', 42415747],
  labels: ['vendor/frog-sound/labels.json', 3622],
  ort: ['vendor/ort/ort.wasm.bundle.min.mjs', 76976],
  wasm: ['vendor/ort/ort-wasm-simd-threaded.wasm', 14848852]
};
export const TOTAL = Object.values(FILES).reduce((n, [, size]) => n + size, 0);
export const RATE = 32000; // what the model was trained on
const WINDOW = 3 * RATE;
const STEP = 1.5 * RATE;
const KEEP = 10 * RATE; // long enough to hear a call by, for a frog he adds
const SILENT_MS = 4000;

const supported = () => Boolean(globalThis.navigator?.mediaDevices?.getUserMedia && globalThis.AudioWorkletNode && globalThis.Worker);

/** Runs inside the worker, so it can use nothing from this file. */
function workerMain() {
  let session = null;
  let ort = null;
  self.onmessage = async ({ data }) => {
    try {
      if (data.model) {
        ort = await import(data.ort);
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.wasmBinary = data.wasm;
        session = await ort.InferenceSession.create(new Uint8Array(data.model), { executionProviders: ['wasm'] });
        self.postMessage({ ready: true });
        return;
      }
      const out = await session.run({ input: new ort.Tensor('float32', data.audio, [1, data.audio.length]) });
      self.postMessage({ scores: Array.from(out.predictions.data) });
    } catch (err) {
      self.postMessage({ error: String(err?.message || err) });
    }
  };
}
const WORKLET = `registerProcessor('hf-mic', class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(3200); this.n = 0; }
  process(inputs) {
    const ch = inputs[0][0];
    if (ch) for (const v of ch) {
      this.buf[this.n++] = v;
      if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice()); this.n = 0; }
    }
    return true;
  }
});`;
const blobUrl = (parts) => URL.createObjectURL(new Blob(parts, { type: 'text/javascript' }));

/** Same loudness for every window, so a quiet microphone scores like a loud one. */
export function level(window) {
  let peak = 0;
  for (const v of window) peak = Math.max(peak, Math.abs(v));
  const k = 0.5 / Math.max(peak, 1e-4);
  return window.map((v) => v * k);
}

async function openCache() {
  try { return await caches.open(CACHE); } catch { return null; } // private mode
}

/** Is the sound model already on this phone? */
export async function isSaved() {
  const cache = await openCache();
  if (!cache) return false;
  for (const [path] of Object.values(FILES)) if (!await cache.match(new URL(path, HERE).href)) return false;
  return true;
}

async function getFiles(onProgress, signal) {
  const cache = await openCache();
  const out = {};
  let done = 0;
  for (const [key, [path, size]] of Object.entries(FILES)) {
    const url = new URL(path, HERE).href;
    const hit = await cache?.match(url);
    let bytes = hit ? new Uint8Array(await hit.arrayBuffer()) : null;
    if (bytes?.length !== size) {
      const res = await fetch(url, { signal });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      bytes = new Uint8Array(size);
      let at = 0;
      for (const reader = res.body.getReader(); ;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        if (at + value.length > size) throw new Error(`${path} is the wrong size`);
        bytes.set(value, at);
        at += value.length;
        onProgress((done + at) / TOTAL);
      }
      if (at !== size) throw new Error(`${path} was cut off`);
      await cache?.put(url, new Response(bytes)).catch(() => {}); // phone full: it still works this time
    }
    done += size;
    onProgress(done / TOTAL);
    out[key] = bytes;
  }
  return out;
}

/**
 * @param {object} o { onLabels(labels), onScores(scores, at, clip), onChange() }; clip() copies the last seconds heard
 * state(): { on, phase: off | download | start | listen | away | error, done: 0 to 1, loud: number[], silent, error }
 */
export function createListener({ onLabels = () => {}, onScores = () => {}, onChange = () => {} } = {}) {
  let on = false;
  let phase = 'off';
  let done = 0;
  let error = '';
  let run = 0; // goes up on every start and stop, so a late answer from an old one is dropped
  let worker = null;
  let mic = null; // { stream, ctx, node }
  let lock = null;
  let loading = null;
  let quietSince = null;
  let silent = false;
  const loud = [];

  const set = (p, message = '') => { phase = p; error = message; onChange(); };

  function closeMic() {
    if (!mic) return;
    for (const t of mic.stream.getTracks()) { t.onended = null; t.stop(); }
    mic.ctx?.close().catch(() => {});
    mic = null;
    lock?.release().catch(() => {});
    lock = null;
    silent = false;
    quietSince = null;
    loud.length = 0;
  }

  async function openWorker(token) {
    if (worker) return;
    loading = new AbortController();
    const files = await getFiles((share) => { done = share; if (token === run && share < 1) set('download'); }, loading.signal);
    if (token !== run) return;
    set('start');
    onLabels(JSON.parse(new TextDecoder().decode(files.labels)));
    const code = blobUrl([`(${workerMain})()`]);
    const ort = blobUrl([files.ort]);
    const w = new Worker(code);
    try {
      await new Promise((resolve, reject) => {
        w.onmessage = ({ data }) => (data.ready ? resolve() : reject(new Error(data.error)));
        w.onerror = (e) => reject(new Error(e.message || 'the sound model did not start'));
        w.postMessage({ ort, wasm: files.wasm.buffer, model: files.model.buffer }, [files.wasm.buffer, files.model.buffer]);
      });
    } catch (err) { w.terminate(); throw err; } finally { URL.revokeObjectURL(code); URL.revokeObjectURL(ort); }
    if (token !== run) { w.terminate(); return; }
    worker = w;
  }

  async function openMic(token) {
    if (mic) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const own = { stream, ctx: null };
    if (token !== run) { for (const t of stream.getTracks()) t.stop(); return; }
    mic = own;
    own.ctx = new AudioContext({ sampleRate: RATE });
    const url = blobUrl([WORKLET]);
    try { await own.ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
    if (token !== run || mic !== own) return;
    const node = new AudioWorkletNode(own.ctx, 'hf-mic', { numberOfOutputs: 0 });
    own.ctx.createMediaStreamSource(stream).connect(node);
    const ring = new Float32Array(KEEP);
    let have = 0;
    let fresh = 0;
    let busy = false;
    worker.onmessage = ({ data }) => {
      busy = false;
      if (token !== run) return;
      if (data.error) { fail(new Error(data.error)); return; }
      onScores(data.scores, Date.now(), () => ring.slice(Math.max(0, KEEP - have)));
      onChange();
    };
    node.port.onmessage = ({ data }) => {
      if (token !== run) return;
      ring.copyWithin(0, data.length);
      ring.set(data, KEEP - data.length);
      have += data.length;
      fresh += data.length;
      let sum = 0;
      for (const v of data) sum += v * v;
      loud.push(Math.sqrt(sum / data.length));
      if (loud.length > 32) loud.shift();
      // Exact zeros mean Android has given the microphone to another app.
      const now = Date.now();
      if (sum > 0) { quietSince = null; if (silent) { silent = false; onChange(); } }
      else { quietSince ??= now; if (!silent && now - quietSince > SILENT_MS) { silent = true; onChange(); } }
      // A slow phone skips ahead to the newest 3 seconds instead of falling behind.
      if (!busy && !silent && have >= WINDOW && fresh >= STEP) {
        busy = true;
        fresh = 0;
        const audio = level(ring.subarray(KEEP - WINDOW));
        worker.postMessage({ audio }, [audio.buffer]);
      }
    };
    // Unplugged, or taken by the phone: say so and wait for a tap.
    stream.getAudioTracks()[0].onended = () => { if (token === run) fail(new Error('ended')); };
    if (own.ctx.state !== 'running') await Promise.race([own.ctx.resume(), new Promise((r) => setTimeout(r, 1500))]);
    if (token === run && own.ctx.state !== 'running') throw new Error('ended');
    navigator.wakeLock?.request('screen').then((l) => { if (mic === own) lock = l; else l.release().catch(() => {}); }).catch(() => {});
  }

  function fail(err) {
    closeMic();
    run += 1;
    on = false;
    if (err.name === 'AbortError') { set('off'); return; }
    const text = err.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it for this site in your browser settings.'
      : err.name === 'NotFoundError' ? 'No microphone found.'
        : err.name === 'NotReadableError' || err.message === 'ended' ? 'The microphone stopped. Switch it on again.'
          : done < 1 ? `Could not download it. It needs signal once (${Math.round(TOTAL / 1e6)} MB), then works without.`
            : 'It could not start on this phone.';
    console.info('[habitat-finder] frog listening:', err.name, err.message);
    set('error', text);
  }

  async function begin() {
    const token = ++run;
    try {
      set('start');
      await openWorker(token);
      if (token !== run) return;
      if (document.visibilityState === 'hidden') { set('away'); return; }
      await openMic(token);
      if (token === run) set('listen');
    } catch (err) { if (token === run) fail(err); }
  }

  function seen() {
    if (!on) return;
    if (document.visibilityState === 'hidden') {
      if (phase === 'download') return; // let it finish
      run += 1;
      closeMic();
      set('away');
    } else if (phase === 'away') begin();
  }

  return {
    supported,
    start() {
      if (on) return;
      if (!supported()) { set('error', 'This browser cannot listen. Try Chrome.'); return; }
      on = true;
      done = 0;
      document.addEventListener('visibilitychange', seen);
      begin();
    },
    stop() {
      document.removeEventListener('visibilitychange', seen);
      loading?.abort();
      run += 1;
      on = false;
      closeMic();
      worker?.terminate();
      worker = null;
      set('off');
    },
    state: () => ({ on, phase, done, loud, silent, error })
  };
}
