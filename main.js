const { app, BrowserWindow, dialog } = require('electron');
const { spawnSync } = require('child_process');
const fs = require('original-fs');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const path = require('path');
const unzipper = require('unzipper');
const lockfile = require('proper-lockfile');

const DEFAULT_CONFIG = {
    appName: 'Infinity Launcher',
    dataDir: 'C:\\ProgramData\\InfinityRP',
    targetExe: 'InfinityRP.exe',
    launchArg: 'infinitylauncher',
    manifestUrl: 'https://github.com/YOUR_USER/infinity-launcher/releases/latest/download/files.json',
    devManifestUrl: 'https://github.com/YOUR_USER/infinity-launcher/releases/download/dev/files.json',
    filesBaseUrl: 'https://github.com/YOUR_USER/infinity-launcher/releases/latest/download',
    devFilesBaseUrl: 'https://github.com/YOUR_USER/infinity-launcher/releases/download/dev'
};

let config = { ...DEFAULT_CONFIG };
try {
    const rawConfig = fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8');
    config = { ...DEFAULT_CONFIG, ...JSON.parse(rawConfig) };
} catch (err) {
    config = { ...DEFAULT_CONFIG };
}

const DATA_DIR = config.dataDir;
const UI_DIR = path.join(DATA_DIR, 'ui');
const INSTALL_DIR = path.join(DATA_DIR, 'install');
const LOGS_DIR = path.join(DATA_DIR, 'logs');
const TMP_DIR = path.join(DATA_DIR, 'tmp');
const TARGET_EXE_PATH = path.join(UI_DIR, config.targetExe);
const LOG_FILE_PATH = path.join(LOGS_DIR, 'launcher.txt');

function safeSend(win, channel, ...args) {
    if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) {
        return false;
    }
    win.webContents.send(channel, ...args);
    return true;
}

function ensureDirectories() {
    const dirs = [DATA_DIR, UI_DIR, INSTALL_DIR, LOGS_DIR, TMP_DIR];
    for (const dir of dirs) {
        try {
            fs.mkdirSync(dir, { recursive: true });
        } catch (err) {
            if (!err || err.code !== 'EEXIST') {
                dialog.showErrorBox('Hiba a mappa létrehozásakor', String(err));
                app.quit();
                return false;
            }
        }
    }
    return true;
}

if (!ensureDirectories()) {
    process.exit(1);
}

let logFile = null;
let logRelease = null;

try {
    logFile = fs.openSync(LOG_FILE_PATH, 'w');
    logRelease = lockfile.lockSync(LOG_FILE_PATH);
} catch (err) {
    if (err && err.code === 'EPERM') {
        dialog.showErrorBox('Hiba', 'Kérlek indítsd el az Infinity Launchert rendszergazdaként!');
    } else if (err && (err.code === 'EBUSY' || err.code === 'ELOCKED')) {
        dialog.showErrorBox('Hiba', 'Az Infinity Launcher már fut! Kérlek zárd be!');
    } else {
        dialog.showErrorBox('Hiba', 'Ismeretlen hiba történt: ' + String(err));
    }
    app.quit();
    process.exit(1);
}

function closeLogFileSync() {
    if (logFile !== null) {
        try {
            launcherLog('Log file closed.');
            fs.closeSync(logFile);
        } catch {}
        logFile = null;
        if (typeof logRelease === 'function') {
            try {
                logRelease();
            } catch {}
            logRelease = null;
        }
    }
}

app.on('before-quit', () => closeLogFileSync());
process.on('exit', () => closeLogFileSync());
process.on('SIGINT', () => {
    closeLogFileSync();
    process.exit(0);
});

function launcherLog(text) {
    if (logFile === null) return;
    try {
        console.log(text);
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
        fs.writeSync(logFile, `[${ts}] ${text}\n`);
        fs.fsyncSync(logFile);
    } catch (err) {
        if (err && err.code === 'EPERM') {
            dialog.showErrorBox('Hiba', 'Kérlek indítsd el az Infinity Launchert rendszergazdaként!');
            app.quit();
        } else if (err && err.code === 'EBUSY') {
            dialog.showErrorBox('Hiba', 'Az Infinity RP kliens már fut! Kérlek zárd be!');
            app.quit();
        }
    }
}

launcherLog('-----------');
launcherLog('Infinity Launcher started');
launcherLog('Version: ' + app.getVersion());

let devCode = false;
let activeManifestUrl = config.manifestUrl;
let activeFilesBaseUrl = config.filesBaseUrl;
let mainWindow = null;
let verifyAttempt = 0;
const MAX_VERIFY_ATTEMPTS = 3;

function buildAuthHeaders() {
    const headers = {
        'User-Agent': 'InfinityLauncher/' + app.getVersion()
    };
    if (devCode) {
        headers['Authorization'] = 'Basic ' + Buffer.from('dev:' + devCode).toString('base64');
    }
    return headers;
}

function setDevCode(code) {
    launcherLog('dev code: ' + (code ? 'enabled' : 'disabled'));
    safeSend(mainWindow, 'devCode', code);
    devCode = code || false;
    activeManifestUrl = devCode ? config.devManifestUrl : config.manifestUrl;
    activeFilesBaseUrl = (devCode ? config.devFilesBaseUrl : config.filesBaseUrl).replace(/\/+$/, '');
    launcherLog('manifestUrl: ' + activeManifestUrl);
}

function fetchJson(url, maxRedirects = 5) {
    return new Promise((resolve, reject) => {
        const client = url.startsWith('https://') ? https : http;
        const req = client.get(url, { headers: buildAuthHeaders() }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && maxRedirects > 0) {
                const nextUrl = new URL(res.headers.location, url).toString();
                res.resume();
                return resolve(fetchJson(nextUrl, maxRedirects - 1));
            }
            if (res.statusCode !== 200) {
                res.resume();
                return reject(new Error('HTTP ' + res.statusCode + ' (' + url + ')'));
            }
            let raw = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => { raw += chunk; });
            res.on('end', () => {
                try {
                    resolve(JSON.parse(raw));
                } catch (err) {
                    reject(err);
                }
            });
        });
        req.setTimeout(15000, () => {
            req.destroy(new Error('Request timeout'));
        });
        req.on('error', reject);
    });
}

function formatSpeed(bytesPerSec) {
    if (!bytesPerSec || bytesPerSec <= 0) return '';
    if (bytesPerSec >= 1024 * 1024) {
        return (bytesPerSec / (1024 * 1024)).toFixed(1) + ' MB/s';
    }
    return Math.round(bytesPerSec / 1024) + ' KB/s';
}

function downloadFile(fileUrl, destPath, onProgress, maxRedirects = 5) {
    return new Promise((resolve, reject) => {
        if (fs.existsSync(destPath)) {
            try {
                fs.rmSync(destPath, { force: true, recursive: true });
            } catch (err) {
                return reject(err);
            }
        }

        try {
            fs.mkdirSync(path.dirname(destPath), { recursive: true });
        } catch {}

        launcherLog('Downloading: ' + fileUrl);
        const client = fileUrl.startsWith('https://') ? https : http;
        const req = client.get(fileUrl, { headers: buildAuthHeaders() }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && maxRedirects > 0) {
                const nextUrl = new URL(res.headers.location, fileUrl).toString();
                res.resume();
                return resolve(downloadFile(nextUrl, destPath, onProgress, maxRedirects - 1));
            }

            if (res.statusCode !== 200) {
                res.resume();
                return reject(new Error('HTTP ' + res.statusCode + ' (' + fileUrl + ')'));
            }

            const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
            let receivedBytes = 0;
            const startTime = Date.now();
            const out = fs.createWriteStream(destPath);

            res.on('data', (chunk) => {
                receivedBytes += chunk.length;
                const elapsed = Math.max(0.1, (Date.now() - startTime) / 1000);
                const percent = totalBytes > 0 ? Math.min(100, (receivedBytes / totalBytes) * 100) : 0;
                onProgress({
                    receivedBytes,
                    totalBytes,
                    percent,
                    speed: formatSpeed(receivedBytes / elapsed)
                });
            });

            res.on('error', (err) => {
                out.destroy();
                reject(err);
            });

            out.on('error', (err) => {
                res.destroy();
                reject(err);
            });

            out.on('finish', () => {
                out.close(() => resolve());
            });

            res.pipe(out);
        });

        req.setTimeout(30000, () => {
            req.destroy(new Error('Download timeout'));
        });
        req.on('error', reject);
    });
}

function generateChecksum(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
}

function showRunningError() {
    dialog.showErrorBox('Hiba', 'Az Infinity RP kliens már fut! Kérlek zárd be!');
    launcherLog('InfinityRP already running');
    app.quit();
}

function showAdminError() {
    dialog.showErrorBox('Hiba', 'Kérlek indítsd el az Infinity Launchert rendszergazdaként!');
    launcherLog('Admin permission required');
    app.quit();
}

function checkIsRunning(callback, tries = 0) {
    launcherLog('checkIsRunning attempt: ' + tries);
    fs.open(TARGET_EXE_PATH, 'r+', (err, fd) => {
        if (err && err.code === 'EPERM') {
            return showAdminError();
        }
        if (err && err.code === 'EBUSY') {
            if (tries > 5) {
                return showRunningError();
            }
            safeSend(mainWindow, 'progress', 100, 'Az Infinity RP még fut. Várakozás a bezárására...');
            return setTimeout(() => checkIsRunning(callback, tries + 1), 1000);
        }
        if (fd) {
            fs.close(fd, () => callback());
        } else {
            callback();
        }
    });
}

async function extractZipSafe(zipFile, targetDir) {
    const resolvedTarget = path.resolve(targetDir);
    const directory = await unzipper.Open.file(zipFile);

    for (const entry of directory.files) {
        const outputPath = path.resolve(resolvedTarget, entry.path);
        if (!outputPath.startsWith(resolvedTarget + path.sep) && outputPath !== resolvedTarget) {
            throw new Error('Unsafe zip entry path: ' + entry.path);
        }

        if (entry.type === 'Directory') {
            await fs.promises.mkdir(outputPath, { recursive: true });
            continue;
        }

        await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
        await new Promise((resolve, reject) => {
            const readStream = entry.stream();
            const writeStream = fs.createWriteStream(outputPath);
            readStream.on('error', reject);
            writeStream.on('error', reject);
            writeStream.on('close', resolve);
            readStream.pipe(writeStream);
        });
    }
}

function normalizeManifest(body) {
    if (!body) return null;

    if (body.status === 'ok' && Array.isArray(body.files)) {
        return body.files.map((item) => ({
            relPath: item.path,
            sha256: String(item.sha256 || '').trim().toLowerCase(),
            id: item.id,
            url: item.url || (activeFilesBaseUrl + '/' + item.id + '.zip')
        }));
    }

    if (Array.isArray(body) && body[0] === 'ok' && Array.isArray(body[1])) {
        return body[1].map((entry) => ({
            relPath: entry[0],
            sha256: String(entry[1] || '').trim().toLowerCase(),
            id: entry[2],
            url: activeFilesBaseUrl + '/' + entry[2] + '.zip'
        }));
    }

    return null;
}

function launchTargetClient() {
    const lastLaunchFile = path.join(DATA_DIR, 'LastLaunch.inf');
    try {
        fs.rmSync(lastLaunchFile, { force: true });
    } catch {}

    const execPath = process.env.PORTABLE_EXECUTABLE_FILE;
    if (execPath) {
        try {
            fs.writeFileSync(lastLaunchFile, String(execPath));
        } catch (err) {
            launcherLog('LastLaunch write error: ' + String(err));
        }
    }

    if (!fs.existsSync(TARGET_EXE_PATH)) {
        launcherLog('Target exe missing: ' + TARGET_EXE_PATH);
        dialog.showErrorBox('Hiba', 'A kliens indítófájl nem található:\n' + TARGET_EXE_PATH);
        app.quit();
        return;
    }

    launcherLog('Launching client: ' + TARGET_EXE_PATH);
    safeSend(mainWindow, 'progress', 100, 'Infinity Roleplay indítása...');

    const escapedExe = TARGET_EXE_PATH.replace(/'/g, "''");
    const escapedArg = String(config.launchArg || 'infinitylauncher').replace(/'/g, "''");
    spawnSync('powershell.exe', [
        '-NoProfile',
        '-Command',
        `Start-Process -FilePath '${escapedExe}' -ArgumentList '${escapedArg}' -Verb runAs`
    ]);

    launcherLog('Client launched, exiting launcher.');
    app.quit();
}

async function downloadAndApplyUpdates(badFiles) {
    for (let i = 0; i < badFiles.length; i++) {
        const item = badFiles[i];
        const tmpZip = path.join(TMP_DIR, (item.id || ('pkg_' + i)) + '.zip');
        const targetFile = path.join(UI_DIR, item.relPath);

        safeSend(mainWindow, 'progress', 0, `Letöltés (${i + 1}/${badFiles.length}): ${item.relPath}`);

        await downloadFile(item.url, tmpZip, (prog) => {
            const speedSuffix = prog.speed ? ` • ${prog.speed}` : '';
            safeSend(mainWindow, 'progress', prog.percent, `Letöltés (${i + 1}/${badFiles.length}): ${item.relPath}${speedSuffix}`);
        });

        safeSend(mainWindow, 'progress', 100, `Kibontás: ${item.relPath}`);
        try {
            fs.rmSync(targetFile, { recursive: true, force: true });
        } catch (err) {
            throw new Error('Nem sikerült törölni a régi fájlt: ' + item.relPath + ' (' + err.message + ')');
        }

        await extractZipSafe(tmpZip, path.dirname(targetFile));

        try {
            fs.rmSync(tmpZip, { recursive: true, force: true });
        } catch {}
    }

    await verifyAndUpdateFiles();
}

async function verifyAndUpdateFiles() {
    verifyAttempt++;
    if (verifyAttempt > MAX_VERIFY_ATTEMPTS) {
        launcherLog('Max verify attempts exceeded.');
        dialog.showErrorBox('Hiba', 'A fájlok ellenőrzése többszöri próbálkozás után is sikertelen volt!');
        app.quit();
        return;
    }

    launcherLog('Checking manifest (attempt ' + verifyAttempt + ')');
    safeSend(mainWindow, 'progress', 0, 'Fájlok ellenőrzése...');

    try {
        const body = await fetchJson(activeManifestUrl);
        const manifestFiles = normalizeManifest(body);

        if (!manifestFiles) {
            throw new Error('Érvénytelen manifest formátum (files.json)');
        }

        const badFiles = [];
        for (let i = 0; i < manifestFiles.length; i++) {
            const entry = manifestFiles[i];
            if (!entry.relPath) continue;

            const pct = ((i + 1) / Math.max(1, manifestFiles.length)) * 100;
            safeSend(mainWindow, 'progress', pct, `Ellenőrzés: ${entry.relPath}`);

            const localPath = path.join(UI_DIR, entry.relPath);
            try {
                const fileBuffer = fs.readFileSync(localPath);
                const localHash = generateChecksum(fileBuffer).trim().toLowerCase();
                if (localHash !== entry.sha256) {
                    launcherLog(`Hash mismatch: ${entry.relPath} (got ${localHash}, need ${entry.sha256})`);
                    badFiles.push(entry);
                }
            } catch (err) {
                if (err && err.code === 'EBUSY') {
                    return showRunningError();
                }
                if (err && err.code === 'EPERM') {
                    return showAdminError();
                }
                launcherLog(`Missing/unreadable file: ${entry.relPath}`);
                badFiles.push(entry);
            }
        }

        if (badFiles.length > 0) {
            await downloadAndApplyUpdates(badFiles);
        } else {
            launchTargetClient();
        }
    } catch (err) {
        launcherLog('Update error: ' + String(err));
        dialog.showErrorBox('Frissítési hiba', 'Nem sikerült ellenőrizni vagy letölteni a fájlokat!\n\n' + String(err.message || err));
        app.quit();
    }
}

function checkDevCodeAndStart() {
    const devFile = path.join(DATA_DIR, 'dev.inf');
    try {
        const raw = fs.readFileSync(devFile, 'utf8').replace(/\r|\n/g, '').trim();
        setDevCode(raw.length > 0 ? raw : false);
    } catch {
        setDevCode(false);
    }

    checkIsRunning(() => {
        setTimeout(() => {
            verifyAndUpdateFiles();
        }, 600);
    }, 0);
}

function createWindow() {
    launcherLog('Creating launcher window');
    mainWindow = new BrowserWindow({
        width: 520,
        height: 310,
        resizable: false,
        frame: false,
        transparent: false,
        backgroundColor: '#12171E',
        icon: path.join(__dirname, 'icon.ico'),
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
            devTools: false
        }
    });

    mainWindow.loadFile(path.join(__dirname, 'app.html')).then(() => {
        safeSend(mainWindow, 'appMeta', {
            version: app.getVersion(),
            brandTitle: config.brandTitle || 'Infinity',
            brandHighlight: config.brandHighlight || 'Roleplay'
        });
        checkDevCodeAndStart();
    });
}

app.whenReady().then(() => {
    launcherLog('App ready');
    if (app.isPackaged) {
        const exePath = process.env.PORTABLE_EXECUTABLE_FILE;
        if (!exePath || typeof exePath !== 'string' || !exePath.trim()) {
            launcherLog('PORTABLE_EXECUTABLE_FILE missing');
            dialog.showErrorBox('Hiba', 'Az Infinity Launcher futtatható fájl nem található!');
            app.quit();
            return;
        }

        try {
            fs.writeFileSync(path.join(DATA_DIR, 'launcher.inf'), exePath);
            createWindow();
        } catch (err) {
            if (err && err.code === 'EPERM') {
                showAdminError();
            } else if (err && err.code === 'EBUSY') {
                showRunningError();
            } else {
                dialog.showErrorBox('Hiba', String(err));
                app.quit();
            }
        }
    } else {
        createWindow();
    }
});

process.on('uncaughtException', (err) => {
    launcherLog('Uncaught exception: ' + (err && err.code) + ', ' + String(err));
    if (err && err.code === 'EPERM') {
        showAdminError();
    } else if (err && err.code === 'EBUSY') {
        showRunningError();
    } else {
        dialog.showErrorBox('Hiba', String(err));
    }
});

process.on('unhandledRejection', (err) => {
    launcherLog('Unhandled rejection: ' + (err && err.code) + ', ' + String(err));
    if (err && err.code === 'EPERM') {
        showAdminError();
    } else if (err && err.code === 'EBUSY') {
        showRunningError();
    } else {
        dialog.showErrorBox('Hiba', String(err));
    }
});
