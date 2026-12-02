const { ipcRenderer } = require('electron');

const progressBar = document.getElementById('progressBar');
const progressText = document.getElementById('progressText');
const progressPercent = document.getElementById('progressPercent');
const devCodeEl = document.getElementById('devCode');
const versionTag = document.getElementById('versionTag');
const brandTitle = document.getElementById('brandTitle');
const brandHighlight = document.getElementById('brandHighlight');

ipcRenderer.on('appMeta', (event, meta) => {
    if (!meta) return;
    if (meta.version) {
        versionTag.innerText = 'v' + meta.version;
    }
    if (meta.brandTitle) {
        brandTitle.innerText = meta.brandTitle;
    }
    if (meta.brandHighlight) {
        brandHighlight.innerText = meta.brandHighlight;
    }
});

ipcRenderer.on('progress', (event, percent, text) => {
    const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
    progressBar.style.width = clamped.toFixed(1) + '%';
    progressPercent.innerText = Math.round(clamped) + '%';
    if (typeof text === 'string') {
        progressText.innerText = text;
    }
});

ipcRenderer.on('devCode', (event, code) => {
    if (code) {
        devCodeEl.style.display = 'inline-block';
        devCodeEl.innerText = 'DEV';
    } else {
        devCodeEl.style.display = 'none';
        devCodeEl.innerText = '';
    }
});
