const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(process.argv[2] || 'release-assets');
const outputPath = path.join(root, 'SHA256SUMS.txt');
const releaseArtifactPattern = /\.(?:app\.tar\.gz|AppImage|dmg|deb|rpm|msi|exe|cdx\.json)$/i;

function collectFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filePath = path.join(directory, entry.name);
    if (filePath === outputPath) return [];
    if (entry.isDirectory()) return collectFiles(filePath);
    return entry.isFile() && releaseArtifactPattern.test(entry.name) ? [filePath] : [];
  });
}

if (!fs.existsSync(root)) {
  throw new Error(`Checksum directory does not exist: ${root}`);
}

const artifacts = new Map();
for (const filePath of collectFiles(root)) {
  const fileName = path.basename(filePath);
  if (artifacts.has(fileName)) {
    throw new Error(`Duplicate release artifact name: ${fileName}`);
  }
  artifacts.set(fileName, filePath);
}

const lines = [...artifacts.entries()]
  .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  .map(([fileName, filePath]) => {
    const digest = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
    return `${digest}  ${fileName}`;
  });

if (lines.length === 0) {
  throw new Error(`No release artifacts found in: ${root}`);
}

fs.writeFileSync(outputPath, `${lines.join('\n')}\n`);
console.log(`Generated ${outputPath} for ${lines.length} files.`);
