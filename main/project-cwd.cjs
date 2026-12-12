const fs = require('node:fs');

function folderFingerprint(stats) {
  // Birth time protects against reuse of a file ID.
  if (stats.isDirectory() && stats.dev > 0n && stats.ino > 0n && stats.birthtimeNs > 0n) {
    return `${stats.dev}:${stats.ino}:${stats.birthtimeNs}`;
  }
}

// Preloaded in Pi's Node process, before it reads any project files or old chats.
// Compare the actual working directory that spawn entered, not just its path in Electron.
const expected = process.env.PI_DESKTOP_EXPECTED_FOLDER_ID;
if (expected && !process.versions.electron) {
  delete process.env.PI_DESKTOP_EXPECTED_FOLDER_ID;
  let actual;
  try { actual = folderFingerprint(fs.statSync('.', { bigint: true })); } catch { /* Treat an unreadable directory as a mismatch. */ }
  if (actual !== expected) {
    console.error('Der Projektordner hat sich beim Start geändert. Pi wurde nicht geöffnet.');
    process.exit(1);
  }
}

module.exports = { folderFingerprint };
