const fileInput = document.querySelector('#fileInput');
const chooseFile = document.querySelector('#chooseFile');
const dropzone = document.querySelector('#dropzone');
const fileInfo = document.querySelector('#fileInfo');
const captionList = document.querySelector('#captionList');
const emptyState = document.querySelector('#emptyState');
const progressText = document.querySelector('#progressText');
const progressBar = document.querySelector('#progressBar');
const count = document.querySelector('#count');
const downloadSrt = document.querySelector('#downloadSrt');
const clearButton = document.querySelector('#clear');
const toast = document.querySelector('#toast');
const language = document.querySelector('#language');
const options = [...document.querySelectorAll('.model-option')];
const modelButtons = [...document.querySelectorAll('[data-download]')];
const removeModels = document.querySelector('#removeModels');
const worker = new Worker('asr-worker.js', { type: 'module' });
let captions = [];
const modelStorageKey = precision => `caption-whisper-model-${precision}`;
const modelLabel = precision => precision === 'q8' ? '高精度 F16' : '快速 Q5';
const modelState = { q8: localStorage.getItem(modelStorageKey('q8')) === 'ready', q4: localStorage.getItem(modelStorageKey('q4')) === 'ready' };

const clock = seconds => new Date(Math.max(0, seconds) * 1000).toISOString().slice(14, 19);
const srtClock = seconds => {
  const totalMilliseconds = Math.max(0, Math.round(Number(seconds) * 1000));
  const hours = Math.floor(totalMilliseconds / 3600000);
  const minutes = Math.floor(totalMilliseconds % 3600000 / 60000);
  const wholeSeconds = Math.floor(totalMilliseconds % 60000 / 1000);
  const milliseconds = totalMilliseconds % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(wholeSeconds).padStart(2, '0')},${String(milliseconds).padStart(3, '0')}`;
};

function showToast(message) { toast.textContent = message; toast.classList.add('show'); setTimeout(() => toast.classList.remove('show'), 3000); }
function setProgress(label, value = null) { progressText.textContent = label; if (value !== null) progressBar.style.width = `${Math.min(100, Math.max(0, value))}%`; }
function selectedPrecision() { return document.querySelector('input[name="precision"]:checked').value; }
function updateModelUi() {
  ['q8', 'q4'].forEach(precision => {
    const status = document.querySelector(`#${precision}Status`);
    const button = document.querySelector(`[data-download="${precision}"]`);
    const installed = modelState[precision];
    status.textContent = installed ? '已下载到本机浏览器' : '未下载';
    status.classList.toggle('ready', installed);
    button.textContent = installed ? `删除 ${modelLabel(precision)}` : `下载 ${precision === 'q8' ? 'F16' : 'Q5'}`;
    button.disabled = false;
  });
  const usable = modelState[selectedPrecision()];
  chooseFile.disabled = !usable;
  chooseFile.textContent = usable ? '选择文件' : '请先下载模型';
}

function render() {
  captionList.innerHTML = '';
  captions.forEach((caption, index) => {
    const row = document.createElement('article');
    row.className = 'caption';
    row.innerHTML = `<time>${clock(caption.start)}</time><p contenteditable="true" data-index="${index}" spellcheck="false"></p>`;
    row.querySelector('p').textContent = caption.text;
    captionList.append(row);
  });
  emptyState.hidden = captions.length > 0;
  count.textContent = `${captions.length} 段`;
  downloadSrt.disabled = !captions.length;
  clearButton.disabled = !captions.length;
}

async function decodeAudio(file) {
  setProgress('正在从媒体文件读取音轨…', 5);
  const context = new AudioContext({ sampleRate: 16000 });
  try {
    const decoded = await context.decodeAudioData(await file.arrayBuffer());
    const targetLength = Math.ceil(decoded.duration * 16000);
    const output = new Float32Array(targetLength);
    const ratio = decoded.sampleRate / 16000;
    for (let index = 0; index < targetLength; index += 1) {
      const sourceIndex = Math.min(Math.floor(index * ratio), decoded.length - 1);
      let sample = 0;
      for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) sample += decoded.getChannelData(channel)[sourceIndex];
      output[index] = sample / decoded.numberOfChannels;
    }
    return output;
  } finally { await context.close(); }
}

async function transcribe(file) {
  if (!file) return;
  if (!modelState[selectedPrecision()]) { showToast('请先在模型库下载当前选择的模型。'); updateModelUi(); return; }
  if (file.size > 750 * 1024 * 1024) { showToast('浏览器本地识别建议单个文件不超过 750MB。'); return; }
  captions = []; render();
  fileInfo.hidden = false;
  fileInfo.textContent = `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB`;
  chooseFile.disabled = true;
  try {
    const audio = await decodeAudio(file);
    setProgress('正在准备本地识别模型…', 12);
    worker.postMessage({ type: 'transcribe', audio, precision: selectedPrecision(), language: language.value }, [audio.buffer]);
  } catch (error) {
    setProgress('无法读取该媒体文件', 0);
    showToast('浏览器无法解码此文件。请优先使用 MP4、MP3、WAV 或 M4A。');
    chooseFile.disabled = false;
  }
}

worker.onmessage = event => {
  const { type, message, progress, segments, precision } = event.data;
  if (type === 'status') setProgress(message, progress);
  if (type === 'model-ready') {
    modelState[precision] = true;
    localStorage.setItem(modelStorageKey(precision), 'ready');
    updateModelUi();
    setProgress(`${modelLabel(precision)} 模型已下载，可以开始识别。`, 100);
    showToast(`${modelLabel(precision)} 模型已保存到浏览器。`);
  }
  if (type === 'cache-cleared') {
    modelState.q8 = false; modelState.q4 = false;
    localStorage.removeItem(modelStorageKey('q8')); localStorage.removeItem(modelStorageKey('q4'));
    updateModelUi(); setProgress('本地模型已清除', 0);
  }
  if (type === 'model-removed') {
    modelState[precision] = false;
    localStorage.removeItem(modelStorageKey(precision));
    updateModelUi();
    setProgress(`${modelLabel(precision)} 模型已清除`, 0);
  }
  if (type === 'done') {
    captions = segments;
    render();
    setProgress(`识别完成，共 ${captions.length} 段字幕。`, 100);
    chooseFile.disabled = false;
  }
  if (type === 'error') { setProgress('操作未完成', 0); showToast(message); updateModelUi(); }
};

options.forEach(option => option.addEventListener('change', () => { options.forEach(item => item.classList.toggle('selected', item.querySelector('input').checked)); updateModelUi(); }));
modelButtons.forEach(button => button.addEventListener('click', () => {
  const precision = button.dataset.download;
  if (modelState[precision]) {
    worker.postMessage({ type: 'clear-model', precision });
    setProgress(`正在清除 ${modelLabel(precision)} 本地模型…`, 0);
    return;
  }
  modelButtons.forEach(item => item.disabled = true);
  setProgress(`正在准备下载 ${modelLabel(precision)} 模型…`, 5);
  worker.postMessage({ type: 'download-model', precision });
}));
removeModels.addEventListener('click', () => {
  if (!modelState.q8 && !modelState.q4) return;
  worker.postMessage({ type: 'clear-cache' });
  setProgress('正在清除浏览器本地模型…', 0);
});
chooseFile.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => transcribe(fileInput.files[0]));
['dragenter', 'dragover'].forEach(type => dropzone.addEventListener(type, event => { event.preventDefault(); dropzone.classList.add('dragover'); }));
['dragleave', 'drop'].forEach(type => dropzone.addEventListener(type, event => { event.preventDefault(); dropzone.classList.remove('dragover'); }));
dropzone.addEventListener('drop', event => transcribe(event.dataTransfer.files[0]));
captionList.addEventListener('input', event => { if (event.target.matches('[contenteditable]')) captions[Number(event.target.dataset.index)].text = event.target.textContent.trim(); });
clearButton.addEventListener('click', () => { captions = []; render(); setProgress('等待导入素材', 0); });
downloadSrt.addEventListener('click', () => {
  const content = captions.map((caption, index) => `${index + 1}\n${srtClock(caption.start)} --> ${srtClock(caption.end || caption.start + 4)}\n${caption.text}`).join('\n\n');
  const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([content], { type: 'application/x-subrip;charset=utf-8' })); link.download = '字幕文件.srt'; link.click(); URL.revokeObjectURL(link.href);
});
updateModelUi();
render();
