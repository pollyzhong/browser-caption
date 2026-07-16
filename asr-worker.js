import createModule from './vendor/shout.wasm.js';
import { FileTranscriber } from './vendor/transcribe/FileTranscriber.js';

const MODEL_CACHE = 'browser-caption-whisper-models-v2';
const MODELS = {
  q8: {
    filename: 'ggml-small.bin',
    url: 'https://www.modelscope.cn/models/cjc1887415157/whisper.cpp/resolve/master/ggml-small.bin',
  },
  q4: {
    filename: 'ggml-small-q5_1.bin',
    url: 'https://www.modelscope.cn/models/cjc1887415157/whisper.cpp/resolve/master/ggml-small-q5_1.bin',
  },
};
const languageCode = { chinese: 'zh', english: 'en', japanese: 'ja' };

const postStatus = (message, progress) => self.postMessage({ type: 'status', message, progress });

const downloadModel = async (precision, allowDownload) => {
  const model = MODELS[precision];
  if (!model) throw new Error('Unknown model');
  const cache = await caches.open(MODEL_CACHE);
  const cached = await cache.match(model.url);
  if (cached) return cached.blob();
  if (!allowDownload) throw new Error('Model is not downloaded. Please download it from the model library first.');

  const response = await fetch(model.url);
  if (!response.ok || !response.body) throw new Error(`Model download failed: ${response.status}`);
  const total = Number(response.headers.get('content-length')) || 0;
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    const percent = total ? Math.round(received / total * 100) : 0;
    postStatus(`Downloading local model: ${percent}%`, 5 + percent * .6);
  }
  const blob = new Blob(chunks, { type: 'application/octet-stream' });
  await cache.put(model.url, new Response(blob, { headers: { 'content-type': 'application/octet-stream' } }));
  return blob;
};

const captionsFromSegments = result => result.transcription
  .map(segment => ({
    start: Number(segment.offsets?.from) / 1000,
    end: Number(segment.offsets?.to) / 1000,
    text: segment.text?.trim(),
  }))
  .filter(segment => segment.text && Number.isFinite(segment.start) && Number.isFinite(segment.end) && segment.end > segment.start);

const transcribe = async ({ audio, precision, language }) => {
  if (!self.crossOriginIsolated) {
    throw new Error('This browser needs cross-origin isolation. Please open the site through its web address, not as a local file.');
  }
  const model = MODELS[precision];
  const blob = await downloadModel(precision, false);
  const file = new File([blob], model.filename, { type: 'application/octet-stream' });
  const transcriber = new FileTranscriber({
    createModule,
    model: file,
    dtwType: 'small',
    onProgress: progress => postStatus('Aligning spoken words to the video timeline', 76 + Number(progress || 0) * .18),
  });
  transcriber._loadAudio = async () => audio;

  try {
    postStatus('Loading local alignment model', 72);
    await transcriber.init();
    postStatus('Recognizing and aligning speech', 76);
    const result = await transcriber.transcribe(null, {
      lang: languageCode[language] || 'zh',
      max_len: 0,
      split_on_word: false,
      suppress_non_speech: true,
      token_timestamps: true,
    });
    // Chinese tokens can split one UTF-8 character across several BPE tokens.
    // The upstream wrapper exposes those partial bytes as replacement characters,
    // while each Whisper segment has intact text and the original speech timing.
    return captionsFromSegments(result);
  } finally {
    transcriber.destroy();
  }
};

self.onmessage = async event => {
  const { type, precision } = event.data;
  try {
    if (type === 'download-model') {
      await downloadModel(precision, true);
      self.postMessage({ type: 'model-ready', precision });
      return;
    }
    if (type === 'clear-model') {
      const cache = await caches.open(MODEL_CACHE);
      await cache.delete(MODELS[precision]?.url);
      self.postMessage({ type: 'model-removed', precision });
      return;
    }
    if (type === 'clear-cache') {
      await caches.delete(MODEL_CACHE);
      self.postMessage({ type: 'cache-cleared' });
      return;
    }
    if (type !== 'transcribe') return;
    const segments = await transcribe(event.data);
    self.postMessage({ type: 'done', segments });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message || 'Local transcription failed.' });
  }
};
