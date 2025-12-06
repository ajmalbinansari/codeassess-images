/**
 * CodeAssess Activity Receiver
 * Express server that receives browser events and serves tracking.js
 */
const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();

const CONFIG = {
  port: process.env.RECEIVER_PORT || 3456,
  sessionId: process.env.SESSION_ID || 'unknown',
  outputDir: '/var/log/activity/browser-events',
  heartbeatDir: '/var/log/activity/heartbeats',
  trackingJsPath: path.join(__dirname, 'tracking.js')
};

// Ensure output directories exist
function ensureDirectories() {
  const dirs = [CONFIG.outputDir, CONFIG.heartbeatDir];
  dirs.forEach(dir => {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      console.log(`[Receiver] Created directory: ${dir}`);
    }
  });
}

ensureDirectories();

// Middleware
app.use(express.json({ limit: '5mb' }));

// CORS for cross-origin requests from code-server
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Request logging
app.use((req, res, next) => {
  if (req.path !== '/health') {
    console.log(`[Receiver] ${req.method} ${req.path}`);
  }
  next();
});

// Serve tracking.js with dynamic configuration
app.get('/tracking.js', (req, res) => {
  try {
    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    let trackingJs = fs.readFileSync(CONFIG.trackingJsPath, 'utf8');

    // Update the receiver URL to match our configuration
    trackingJs = trackingJs.replace(
      /receiverUrl:\s*['"][^'"]*['"]/,
      `receiverUrl: 'http://localhost:${CONFIG.port}'`
    );

    res.send(trackingJs);
  } catch (error) {
    console.error('[Receiver] Failed to serve tracking.js:', error);
    res.status(500).send('// Error loading tracking script');
  }
});

// Get output file path for today
function getOutputFilePath(subdir) {
  const date = new Date().toISOString().split('T')[0];
  const dir = subdir === 'heartbeats' ? CONFIG.heartbeatDir : CONFIG.outputDir;
  return path.join(dir, `${CONFIG.sessionId}_${date}.jsonl`);
}

// Receive events from browser
app.post('/events', (req, res) => {
  const { events } = req.body;

  if (!events || !Array.isArray(events)) {
    return res.status(400).json({ error: 'Invalid events payload' });
  }

  if (events.length === 0) {
    return res.json({ success: true, count: 0 });
  }

  // Separate heartbeats from other events
  const heartbeats = events.filter(e => e.t === 'hb');
  const otherEvents = events.filter(e => e.t !== 'hb');

  const receivedAt = Date.now();

  try {
    // Write regular events
    if (otherEvents.length > 0) {
      const outputPath = getOutputFilePath('events');
      const lines = otherEvents.map(e =>
        JSON.stringify({ ...e, rx: receivedAt })
      ).join('\n') + '\n';
      fs.appendFileSync(outputPath, lines);
    }

    // Write heartbeats separately (to avoid cluttering main log)
    if (heartbeats.length > 0) {
      const heartbeatPath = getOutputFilePath('heartbeats');
      const heartbeatLines = heartbeats.map(e =>
        JSON.stringify({ ...e, rx: receivedAt })
      ).join('\n') + '\n';
      fs.appendFileSync(heartbeatPath, heartbeatLines);
    }

    // Log summary
    const eventTypes = {};
    events.forEach(e => {
      eventTypes[e.t] = (eventTypes[e.t] || 0) + 1;
    });
    console.log(`[Receiver] Stored ${events.length} events:`, eventTypes);

    res.json({ success: true, count: events.length });
  } catch (error) {
    console.error('[Receiver] Failed to store events:', error);
    res.status(500).json({ error: 'Storage failed' });
  }
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    sessionId: CONFIG.sessionId,
    uptime: process.uptime()
  });
});

// Stats endpoint - view logged event counts
app.get('/stats', (req, res) => {
  try {
    const stats = {
      sessionId: CONFIG.sessionId,
      browserEvents: [],
      heartbeats: [],
      totalEvents: 0,
      totalHeartbeats: 0
    };

    // Count browser events
    if (fs.existsSync(CONFIG.outputDir)) {
      const files = fs.readdirSync(CONFIG.outputDir);
      files.forEach(file => {
        const filePath = path.join(CONFIG.outputDir, file);
        const stat = fs.statSync(filePath);
        const content = fs.readFileSync(filePath, 'utf8');
        const lineCount = content.split('\n').filter(l => l.trim()).length;
        stats.browserEvents.push({
          file,
          size: stat.size,
          events: lineCount
        });
        stats.totalEvents += lineCount;
      });
    }

    // Count heartbeats
    if (fs.existsSync(CONFIG.heartbeatDir)) {
      const files = fs.readdirSync(CONFIG.heartbeatDir);
      files.forEach(file => {
        const filePath = path.join(CONFIG.heartbeatDir, file);
        const stat = fs.statSync(filePath);
        const content = fs.readFileSync(filePath, 'utf8');
        const lineCount = content.split('\n').filter(l => l.trim()).length;
        stats.heartbeats.push({
          file,
          size: stat.size,
          count: lineCount
        });
        stats.totalHeartbeats += lineCount;
      });
    }

    res.json(stats);
  } catch (error) {
    console.error('[Receiver] Stats error:', error);
    res.status(500).json({ error: error.message });
  }
});

// View recent events (for debugging)
app.get('/recent', (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 50;
    const outputPath = getOutputFilePath('events');

    if (!fs.existsSync(outputPath)) {
      return res.json({ events: [], message: 'No events file yet' });
    }

    const content = fs.readFileSync(outputPath, 'utf8');
    const lines = content.split('\n').filter(l => l.trim());
    const recentLines = lines.slice(-limit);
    const events = recentLines.map(line => {
      try {
        return JSON.parse(line);
      } catch {
        return { raw: line };
      }
    });

    res.json({ events, total: lines.length, showing: events.length });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Start server
app.listen(CONFIG.port, '0.0.0.0', () => {
  console.log('==========================================');
  console.log('[Receiver] Activity Receiver Started');
  console.log(`[Receiver] Port: ${CONFIG.port}`);
  console.log(`[Receiver] Session: ${CONFIG.sessionId}`);
  console.log(`[Receiver] Events: ${CONFIG.outputDir}`);
  console.log(`[Receiver] Heartbeats: ${CONFIG.heartbeatDir}`);
  console.log('==========================================');
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('[Receiver] Shutting down...');
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('[Receiver] Interrupted...');
  process.exit(0);
});
