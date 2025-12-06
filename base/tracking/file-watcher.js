/**
 * CodeAssess File Watcher
 * Server-side file system monitoring using chokidar
 */
const chokidar = require('chokidar');
const fs = require('fs');
const path = require('path');

const CONFIG = {
  sessionId: process.env.SESSION_ID || 'unknown',
  watchPath: process.env.WORKSPACE_PATH || '/workspace',
  outputDir: '/var/log/activity/file-events',
  flushInterval: 3000,
  ignoredPatterns: [
    '**/node_modules/**',
    '**/.git/**',
    '**/dist/**',
    '**/build/**',
    '**/.next/**',
    '**/__pycache__/**',
    '**/venv/**',
    '**/.venv/**',
    '**/coverage/**',
    '**/target/**',
    '**/.cache/**',
    '**/.turbo/**',
    '**/*.log',
    '**/.DS_Store',
    '**/package-lock.json',
    '**/yarn.lock',
    '**/pnpm-lock.yaml',
    '**/*.swp',
    '**/*.swo',
    '**/*~'
  ]
};

// Ensure output directory exists
function ensureOutputDir() {
  if (!fs.existsSync(CONFIG.outputDir)) {
    fs.mkdirSync(CONFIG.outputDir, { recursive: true });
    console.log(`[FileWatcher] Created directory: ${CONFIG.outputDir}`);
  }
}

ensureOutputDir();

// Event buffer
let eventBuffer = [];

// Get output file path for today
function getOutputFilePath() {
  const date = new Date().toISOString().split('T')[0];
  return path.join(CONFIG.outputDir, `${CONFIG.sessionId}_${date}.jsonl`);
}

// Create event object
function createEvent(eventType, filePath, stats = null) {
  const event = {
    t: eventType,
    ts: Date.now(),
    sid: CONFIG.sessionId,
    path: path.relative(CONFIG.watchPath, filePath),
    abs: filePath
  };

  // Add file size for relevant events
  if (stats) {
    event.size = stats.size;
    event.isDir = stats.isDirectory();
  } else if (eventType === 'modify' || eventType === 'create') {
    try {
      const fileStats = fs.statSync(filePath);
      event.size = fileStats.size;
    } catch (e) {
      // File might have been deleted already
    }
  }

  return event;
}

// Buffer event
function bufferEvent(event) {
  eventBuffer.push(event);
  console.log(`[FileWatcher] ${event.t}: ${event.path}`);
}

// Flush buffer to file
function flushBuffer() {
  if (eventBuffer.length === 0) return;

  const events = [...eventBuffer];
  eventBuffer = [];

  const lines = events.map(e => JSON.stringify(e)).join('\n') + '\n';

  try {
    fs.appendFileSync(getOutputFilePath(), lines);
    console.log(`[FileWatcher] Flushed ${events.length} events`);
  } catch (error) {
    console.error('[FileWatcher] Failed to write:', error.message);
    // Re-add events on failure
    eventBuffer = [...events, ...eventBuffer];
  }
}

// Check if watch path exists
if (!fs.existsSync(CONFIG.watchPath)) {
  console.log(`[FileWatcher] Watch path doesn't exist yet: ${CONFIG.watchPath}`);
  console.log('[FileWatcher] Will start watching when it becomes available');
}

console.log('==========================================');
console.log('[FileWatcher] Starting File Watcher');
console.log(`[FileWatcher] Session: ${CONFIG.sessionId}`);
console.log(`[FileWatcher] Watching: ${CONFIG.watchPath}`);
console.log(`[FileWatcher] Output: ${CONFIG.outputDir}`);
console.log('==========================================');

// Initialize watcher
const watcher = chokidar.watch(CONFIG.watchPath, {
  ignored: CONFIG.ignoredPatterns,
  persistent: true,
  ignoreInitial: true,
  followSymlinks: false,
  awaitWriteFinish: {
    stabilityThreshold: 500,
    pollInterval: 100
  },
  // Use polling if specified (useful for Docker volumes on macOS)
  usePolling: process.env.USE_POLLING === 'true',
  interval: 500,
  // Ignore permission errors
  ignorePermissionErrors: true
});

// Event handlers
watcher
  .on('add', (filePath, stats) => {
    bufferEvent(createEvent('create', filePath, stats));
  })
  .on('change', (filePath, stats) => {
    bufferEvent(createEvent('modify', filePath, stats));
  })
  .on('unlink', (filePath) => {
    bufferEvent(createEvent('delete', filePath));
  })
  .on('addDir', (dirPath, stats) => {
    bufferEvent(createEvent('mkdir', dirPath, stats));
  })
  .on('unlinkDir', (dirPath) => {
    bufferEvent(createEvent('rmdir', dirPath));
  })
  .on('error', (error) => {
    console.error('[FileWatcher] Error:', error.message);
  })
  .on('ready', () => {
    console.log('[FileWatcher] Initial scan complete. Ready for changes.');

    // Log an init event
    bufferEvent(createEvent('init', CONFIG.watchPath));
    flushBuffer();
  });

// Periodic flush
setInterval(flushBuffer, CONFIG.flushInterval);

// Graceful shutdown
function shutdown() {
  console.log('[FileWatcher] Shutting down...');
  flushBuffer();
  watcher.close().then(() => {
    console.log('[FileWatcher] Watcher closed');
    process.exit(0);
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
