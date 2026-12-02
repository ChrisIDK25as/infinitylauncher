const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));

const inputDir = path.join(__dirname, 'release-ui');
const outputDir = path.join(__dirname, 'release-output');
const baseUrl = (process.argv[2] || config.filesBaseUrl || '').replace(/\/+$/, '');

if (!fs.existsSync(inputDir)) {
    fs.mkdirSync(inputDir, { recursive: true });
    console.log('Created release-ui folder. Put your InfinityRP.exe and UI files inside release-ui/ and run: node generate-manifest.js');
    process.exit(0);
}

fs.mkdirSync(outputDir, { recursive: true });

function walk(dir, rootDir) {
    let results = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            results = results.concat(walk(full, rootDir));
        } else if (entry.isFile()) {
            results.push(path.relative(rootDir, full).replace(/\\/g, '/'));
        }
    }
    return results;
}

const files = walk(inputDir, inputDir);
const manifestFiles = [];

for (const relPath of files) {
    const absPath = path.join(inputDir, relPath);
    const data = fs.readFileSync(absPath);
    const sha256 = crypto.createHash('sha256').update(data).digest('hex');
    const id = relPath.replace(/[^a-zA-Z0-9._-]/g, '_').toLowerCase();
    const zipName = id + '.zip';
    const zipPath = path.join(outputDir, zipName);

    if (fs.existsSync(zipPath)) {
        fs.rmSync(zipPath, { force: true });
    }

    execFileSync('powershell.exe', [
        '-NoProfile',
        '-Command',
        `Compress-Archive -LiteralPath '${absPath.replace(/'/g, "''")}' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`
    ]);

    manifestFiles.push({
        path: relPath,
        sha256: sha256,
        id: id,
        size: data.length,
        url: baseUrl ? `${baseUrl}/${zipName}` : zipName
    });

    console.log(`Packed ${relPath} -> ${zipName} (${sha256.slice(0, 12)}...)`);
}

const manifest = {
    status: 'ok',
    version: pkg.version || '1.0.0',
    generatedAt: new Date().toISOString(),
    files: manifestFiles
};

fs.writeFileSync(path.join(outputDir, 'files.json'), JSON.stringify(manifest, null, 2), 'utf8');
console.log(`\nDone! Generated release-output/files.json with ${manifestFiles.length} file(s).`);
console.log('Upload all files from release-output/ to your GitHub Release.');
