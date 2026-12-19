const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const scriptPath = path.join(__dirname, 'generate-checksums.cjs');

test('hashes only final release artifacts with flat filenames', () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mdread-checksums-'));
  const releaseRoot = path.join(temporaryRoot, 'release-assets');

  try {
    const files = {
      'mdread-2.1.0.cdx.json': '{"bomFormat":"CycloneDX"}',
      'bundles/appimage/mdread.AppDir/AppRun': 'internal AppImage file',
      'bundles/appimage/mdread.AppDir/resources/app.asar': 'internal resource',
      'bundles/appimage/mdread_2.1.0_amd64.AppImage': 'app image',
      'bundles/deb/mdread_2.1.0_amd64.deb': 'deb package',
      'bundles/dmg/mdread_2.1.0_aarch64.dmg': 'dmg image',
      'bundles/macos/mdread.app/Contents/MacOS/mdread': 'internal app binary',
      'bundles/macos/mdread_aarch64.app.tar.gz': 'mac updater archive',
      'bundles/msi/mdread_2.1.0_x64_en-US.msi': 'msi package',
      'bundles/nsis/mdread_2.1.0_x64-setup.exe': 'nsis installer',
      'bundles/rpm/mdread-2.1.0-1.x86_64.rpm': 'rpm package',
      'portable/mdread_v2.1.0_x64-portable.exe': 'portable executable',
    };

    for (const [relativePath, contents] of Object.entries(files)) {
      const filePath = path.join(releaseRoot, relativePath);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, contents);
    }

    execFileSync(process.execPath, [scriptPath, releaseRoot]);

    const manifest = fs.readFileSync(path.join(releaseRoot, 'SHA256SUMS.txt'), 'utf8');
    const lines = manifest.trim().split('\n');
    const names = lines.map((line) => line.split('  ')[1]);

    assert.deepEqual(names, [
      'mdread-2.1.0-1.x86_64.rpm',
      'mdread-2.1.0.cdx.json',
      'mdread_2.1.0_aarch64.dmg',
      'mdread_2.1.0_amd64.AppImage',
      'mdread_2.1.0_amd64.deb',
      'mdread_2.1.0_x64-setup.exe',
      'mdread_2.1.0_x64_en-US.msi',
      'mdread_aarch64.app.tar.gz',
      'mdread_v2.1.0_x64-portable.exe',
    ]);
    for (const line of lines) {
      assert.match(line, /^[0-9a-f]{64}  [^/\\]+$/);
    }
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test('fails when no release artifacts are present', () => {
  const releaseRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mdread-checksums-empty-'));

  try {
    assert.throws(
      () => execFileSync(process.execPath, [scriptPath, releaseRoot], { stdio: 'pipe' }),
      /No release artifacts found/,
    );
  } finally {
    fs.rmSync(releaseRoot, { recursive: true, force: true });
  }
});
