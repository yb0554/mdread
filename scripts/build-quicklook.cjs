#!/usr/bin/env node
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

if (process.platform !== 'darwin') {
  console.log('quicklook: skipped (macOS only)');
  process.exit(0);
}

const root = path.resolve(__dirname, '..');
const tauriDir = path.join(root, 'src-tauri');
const sourceDir = path.join(tauriDir, 'quicklook');
const buildDir = path.join(sourceDir, '.build');
const appex = path.join(sourceDir, 'mdread-quicklook.appex');
const contentsDir = path.join(appex, 'Contents');
const executable = path.join(contentsDir, 'MacOS', 'mdread-quicklook');
const infoPlist = path.join(contentsDir, 'Info.plist');
const bridgeSource = path.join(sourceDir, 'mdread-ql-bridge.m');
const bridgeHeader = path.join(sourceDir, 'mdread-ql-bridge.h');
const bridgeObject = path.join(buildDir, 'mdread-ql-bridge.o');
const swiftSource = path.join(sourceDir, 'mdread-quicklook.swift');
const entitlements = path.join(sourceDir, 'mdread-quicklook.entitlements');
const cargoManifest = path.join(tauriDir, 'Cargo.toml');
const version = JSON.parse(
  fs.readFileSync(path.join(root, 'package.json'), 'utf8'),
).version;

const archMap = {
  arm64: 'arm64',
  x64: 'x86_64',
};
const hostArch = archMap[process.arch];
if (!hostArch) {
  throw new Error(`quicklook: unsupported host architecture ${process.arch}`);
}

const explicitTriple =
  process.env.TAURI_ENV_TARGET_TRIPLE || process.env.CARGO_BUILD_TARGET || '';
const triple =
  explicitTriple ||
  (hostArch === 'arm64'
    ? 'aarch64-apple-darwin'
    : 'x86_64-apple-darwin');
const architecture = triple.startsWith('aarch64-')
  ? 'arm64'
  : triple.startsWith('x86_64-')
    ? 'x86_64'
    : null;
if (!architecture) {
  throw new Error(`quicklook: unsupported Rust target ${triple}`);
}
const swiftTarget = `${architecture}-apple-macos12.0`;
const cargoTargetArgs = explicitTriple ? ['--target', explicitTriple] : [];
const libraryDir = explicitTriple
  ? path.join(tauriDir, 'target', explicitTriple, 'release')
  : path.join(tauriDir, 'target', 'release');

fs.rmSync(appex, { recursive: true, force: true });
fs.mkdirSync(path.join(contentsDir, 'MacOS'), { recursive: true });
fs.mkdirSync(buildDir, { recursive: true });

execFileSync(
  'cargo',
  [
    'build',
    '--manifest-path',
    cargoManifest,
    '-p',
    'mdread-quicklook-core',
    '--release',
    ...cargoTargetArgs,
    '--quiet',
  ],
  { cwd: root, stdio: 'inherit' },
);

execFileSync(
  'xcrun',
  [
    'clang',
    '-fobjc-arc',
    '-target',
    swiftTarget,
    '-c',
    bridgeSource,
    '-o',
    bridgeObject,
  ],
  { cwd: root, stdio: 'inherit' },
);

const sdk = execFileSync('xcrun', ['--show-sdk-path'], {
  encoding: 'utf8',
}).trim();

execFileSync(
  'swiftc',
  [
    '-O',
    '-parse-as-library',
    '-application-extension',
    '-target',
    swiftTarget,
    '-sdk',
    sdk,
    '-module-name',
    'MdreadQuickLook',
    '-import-objc-header',
    bridgeHeader,
    '-L',
    libraryDir,
    '-lmdread_quicklook_core',
    '-framework',
    'Foundation',
    '-framework',
    'CoreFoundation',
    '-framework',
    'CoreGraphics',
    '-framework',
    'Cocoa',
    '-framework',
    'QuickLook',
    '-framework',
    'QuickLookUI',
    '-framework',
    'Quartz',
    '-framework',
    'UniformTypeIdentifiers',
    '-framework',
    'ExtensionKit',
    '-Xlinker',
    '-e',
    '-Xlinker',
    '_NSExtensionMain',
    '-Xlinker',
    '-dead_strip',
    '-o',
    executable,
    swiftSource,
    bridgeObject,
  ],
  { cwd: root, stdio: 'inherit' },
);

fs.copyFileSync(path.join(sourceDir, 'Info.plist'), infoPlist);
execFileSync(
  'plutil',
  [
    '-replace',
    'CFBundleShortVersionString',
    '-string',
    version,
    infoPlist,
  ],
  { cwd: root, stdio: 'inherit' },
);
execFileSync('plutil', ['-replace', 'CFBundleVersion', '-string', version, infoPlist], {
  cwd: root,
  stdio: 'inherit',
});
fs.chmodSync(executable, 0o755);
execFileSync(
  'codesign',
  [
    '--force',
    '--sign',
    '-',
    '--timestamp=none',
    '--entitlements',
    entitlements,
    appex,
  ],
  { cwd: root, stdio: 'inherit' },
);

console.log(
  `quicklook: built ${path.relative(root, appex)} (${architecture}, macOS 12+)`,
);
