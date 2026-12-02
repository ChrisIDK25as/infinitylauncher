const fs = require('fs');
const path = require('path');

exports.default = async function(context) {
    const appPath = context.appOutDir;

    // Remove locales folder
    fs.rmSync(path.join(appPath, 'locales'), { recursive: true, force: true });

    // Remove swiftshader, etc.
    const filesToRemove = [
        //'resources.pak',
        
        //'natives_blob.bin',
        //'snapshot_blob.bin',
        //'v8_context_snapshot.bin',
        
        //'chrome_elf.dll',

        //'d3dcompiler_47.dll',
        
        //'libEGL.dll',
        //'libGLESv2.dll',

        'LICENSES.chromium.html',
        'LICENSE.electron.txt',
    ];

    for (const file of filesToRemove) {
        try {
            fs.rmSync(path.join(appPath, file));
        } catch {}
    }
};