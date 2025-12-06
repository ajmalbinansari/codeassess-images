/**
 * CodeAssess Activity Tracking - Browser Event Capture
 * Captures all user interactions in code-server for assessment integrity
 */
(function() {
  'use strict';

  // Configuration
  const CONFIG = {
    sessionId: window.__TRACKING_SESSION_ID__ || 'unknown',
    flushInterval: 2500,
    heartbeatInterval: 7000,
    receiverUrl: window.__TRACKING_RECEIVER_URL__ || 'http://localhost:3456',
    maxBufferSize: 100,
    previewLength: 100,
    debounceMs: 300
  };

  // Event buffer
  let eventBuffer = [];
  let lastSelectionTime = 0;
  let lastScrollTime = 0;

  // Create standardized event object
  function createEvent(type, data) {
    return {
      t: type,
      ts: Date.now(),
      sid: CONFIG.sessionId,
      ...data
    };
  }

  // Buffer event and auto-flush when full
  function bufferEvent(event) {
    eventBuffer.push(event);
    if (eventBuffer.length >= CONFIG.maxBufferSize) {
      flushBuffer();
    }
  }

  // Flush buffer to server
  async function flushBuffer() {
    if (eventBuffer.length === 0) return;

    const eventsToSend = [...eventBuffer];
    eventBuffer = [];

    try {
      const response = await fetch(CONFIG.receiverUrl + '/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: eventsToSend })
      });

      if (!response.ok) {
        throw new Error('Server responded with ' + response.status);
      }
    } catch (error) {
      // Re-add events on failure (with limit to prevent memory issues)
      eventBuffer = [...eventsToSend.slice(-50), ...eventBuffer].slice(-CONFIG.maxBufferSize);
      console.warn('[Tracking] Flush failed:', error.message);
    }
  }

  // Get safe target info
  function getTargetInfo(target) {
    if (!target) return {};
    return {
      tag: target.tagName || '',
      cls: (target.className && typeof target.className === 'string')
        ? target.className.substring(0, 100)
        : '',
      id: target.id || ''
    };
  }

  // ==================== KEYSTROKE TRACKING ====================
  document.addEventListener('keydown', function(e) {
    bufferEvent(createEvent('kd', {
      key: e.key,
      code: e.code,
      ctrl: e.ctrlKey,
      alt: e.altKey,
      shift: e.shiftKey,
      meta: e.metaKey,
      repeat: e.repeat,
      tgt: getTargetInfo(e.target)
    }));
  }, true); // CAPTURING PHASE

  document.addEventListener('keyup', function(e) {
    bufferEvent(createEvent('ku', {
      key: e.key,
      code: e.code
    }));
  }, true);

  // ==================== CLIPBOARD TRACKING ====================
  document.addEventListener('copy', function(e) {
    const selection = window.getSelection();
    const text = selection ? selection.toString() : '';
    bufferEvent(createEvent('copy', {
      len: text.length,
      preview: text.substring(0, CONFIG.previewLength)
    }));
  }, true);

  document.addEventListener('cut', function(e) {
    const selection = window.getSelection();
    const text = selection ? selection.toString() : '';
    bufferEvent(createEvent('cut', {
      len: text.length,
      preview: text.substring(0, CONFIG.previewLength)
    }));
  }, true);

  document.addEventListener('paste', function(e) {
    let text = '';
    try {
      if (e.clipboardData) {
        text = e.clipboardData.getData('text/plain') || '';
      }
    } catch (err) {
      // Clipboard access might be restricted
    }
    bufferEvent(createEvent('paste', {
      len: text.length,
      preview: text.substring(0, CONFIG.previewLength),
      lines: text.split('\n').length
    }));
  }, true);

  // ==================== MOUSE TRACKING ====================
  document.addEventListener('click', function(e) {
    bufferEvent(createEvent('click', {
      x: e.clientX,
      y: e.clientY,
      btn: e.button,
      tgt: getTargetInfo(e.target)
    }));
  }, true);

  document.addEventListener('contextmenu', function(e) {
    bufferEvent(createEvent('ctx', {
      x: e.clientX,
      y: e.clientY,
      tgt: getTargetInfo(e.target)
    }));
  }, true);

  // ==================== SELECTION TRACKING (debounced) ====================
  document.addEventListener('selectionchange', function() {
    const now = Date.now();
    if (now - lastSelectionTime < CONFIG.debounceMs) return;
    lastSelectionTime = now;

    const selection = window.getSelection();
    if (selection && selection.toString().length > 0) {
      const text = selection.toString();
      bufferEvent(createEvent('sel', {
        len: text.length,
        preview: text.substring(0, CONFIG.previewLength)
      }));
    }
  });

  // ==================== SCROLL TRACKING (debounced) ====================
  document.addEventListener('scroll', function(e) {
    const now = Date.now();
    if (now - lastScrollTime < CONFIG.debounceMs * 2) return;
    lastScrollTime = now;

    bufferEvent(createEvent('scroll', {
      tgt: getTargetInfo(e.target)
    }));
  }, true);

  // ==================== FILE/TAB SWITCH TRACKING ====================
  let currentActiveFile = null;

  function getCurrentFile() {
    // Try to get from active tab
    const activeTab = document.querySelector('.tab.active .label-name');
    if (activeTab && activeTab.textContent) {
      return activeTab.textContent.trim();
    }

    // Fallback: try document title
    const titleMatch = document.title.match(/^([^—–-]+)/);
    if (titleMatch) {
      return titleMatch[1].trim();
    }

    return null;
  }

  function checkFileChange() {
    const newFile = getCurrentFile();
    if (newFile && newFile !== currentActiveFile) {
      const previousFile = currentActiveFile;
      currentActiveFile = newFile;
      bufferEvent(createEvent('file', {
        from: previousFile,
        to: currentActiveFile
      }));
    }
  }

  // MutationObserver for tab changes
  const tabObserver = new MutationObserver(function(mutations) {
    checkFileChange();
  });

  function startTabObserver() {
    // VS Code workbench container
    const workbench = document.querySelector('.monaco-workbench');
    if (workbench) {
      tabObserver.observe(workbench, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'aria-selected']
      });
      // Initial file check
      checkFileChange();
      console.log('[Tracking] Tab observer started');
    } else {
      // Retry if workbench not loaded yet
      setTimeout(startTabObserver, 1000);
    }
  }

  // Also watch title changes
  const titleObserver = new MutationObserver(function() {
    checkFileChange();
  });

  function startTitleObserver() {
    const titleElement = document.querySelector('title');
    if (titleElement) {
      titleObserver.observe(titleElement, {
        childList: true,
        characterData: true,
        subtree: true
      });
    }
  }

  // ==================== TERMINAL INPUT TRACKING ====================
  function attachTerminalTracking() {
    const terminals = document.querySelectorAll('.xterm-helper-textarea');
    terminals.forEach(function(textarea) {
      if (!textarea.__trackingAttached) {
        textarea.__trackingAttached = true;

        textarea.addEventListener('keydown', function(e) {
          bufferEvent(createEvent('term_kd', {
            key: e.key,
            code: e.code,
            ctrl: e.ctrlKey,
            alt: e.altKey,
            shift: e.shiftKey,
            meta: e.metaKey
          }));
        }, true);

        textarea.addEventListener('paste', function(e) {
          let text = '';
          try {
            if (e.clipboardData) {
              text = e.clipboardData.getData('text/plain') || '';
            }
          } catch (err) {}
          bufferEvent(createEvent('term_paste', {
            len: text.length,
            preview: text.substring(0, CONFIG.previewLength)
          }));
        }, true);

        console.log('[Tracking] Terminal tracking attached');
      }
    });
  }

  // Periodically check for new terminals
  setInterval(attachTerminalTracking, 2000);

  // ==================== WINDOW FOCUS TRACKING ====================
  window.addEventListener('focus', function() {
    bufferEvent(createEvent('focus', { visible: true }));
  });

  window.addEventListener('blur', function() {
    bufferEvent(createEvent('blur', { visible: false }));
    // Flush on blur in case user is leaving
    flushBuffer();
  });

  // Visibility change (tab switch in browser)
  document.addEventListener('visibilitychange', function() {
    bufferEvent(createEvent('visibility', {
      hidden: document.hidden,
      state: document.visibilityState
    }));
    if (document.hidden) {
      flushBuffer();
    }
  });

  // ==================== HEARTBEAT ====================
  setInterval(function() {
    bufferEvent(createEvent('hb', {
      visible: !document.hidden,
      focused: document.hasFocus(),
      file: currentActiveFile,
      buf: eventBuffer.length
    }));
  }, CONFIG.heartbeatInterval);

  // ==================== PERIODIC FLUSH ====================
  setInterval(flushBuffer, CONFIG.flushInterval);

  // ==================== FLUSH ON PAGE UNLOAD ====================
  window.addEventListener('beforeunload', function() {
    flushBuffer();
  });

  // Use sendBeacon for more reliable delivery on unload
  window.addEventListener('unload', function() {
    if (eventBuffer.length > 0) {
      navigator.sendBeacon(
        CONFIG.receiverUrl + '/events',
        JSON.stringify({ events: eventBuffer })
      );
    }
  });

  // ==================== INITIALIZATION ====================
  function init() {
    startTabObserver();
    startTitleObserver();
    attachTerminalTracking();

    console.log('[Tracking] Activity tracking initialized');
    console.log('[Tracking] Session:', CONFIG.sessionId);
    console.log('[Tracking] Receiver:', CONFIG.receiverUrl);

    // Send init event
    bufferEvent(createEvent('init', {
      url: window.location.href,
      ua: navigator.userAgent
    }));
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
