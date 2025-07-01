// =============================================================================
// Author: Vladyslav Zaiets | https://sarmkadan.com
// CTO & Software Architect
// =============================================================================

'use strict';

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function safeParseJSON(str) {
  try {
    return { data: JSON.parse(str), error: null };
  } catch (err) {
    return { data: null, error: err };
  }
}

function base64Encode(buffer) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(buffer).toString('base64');
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

// Identify image format from magic bytes
function detectMimeType(buffer) {
  const b = new Uint8Array(buffer.slice ? buffer.slice(0, 12) : buffer.buffer.slice(0, 12));

  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';

  return 'application/octet-stream';
}

// Exponential backoff with jitter
function calculateBackoff(attempt, baseDelay = 1000, maxDelay = 32000) {
  const exponential = Math.min(baseDelay * Math.pow(2, attempt), maxDelay);
  return exponential * (0.75 + Math.random() * 0.5);
}

function isRetryableStatus(status) {
  return [408, 429, 500, 502, 503, 504, 529].includes(status);
}

function truncate(str, maxLength = 100) {
  if (!str || str.length <= maxLength) return str;
  return str.slice(0, maxLength - 3) + '...';
}

function omit(obj, keys) {
  const result = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!keys.includes(k)) result[k] = v;
  }
  return result;
}

function pick(obj, keys) {
  const result = {};
  for (const k of keys) {
    if (k in obj) result[k] = obj[k];
  }
  return result;
}

function mergeDeep(...objects) {
  const result = {};
  for (const obj of objects) {
    if (!obj || typeof obj !== 'object') continue;
    for (const [key, value] of Object.entries(obj)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        result[key] = mergeDeep(result[key] || {}, value);
      } else {
        result[key] = value;
      }
    }
  }
  return result;
}

function isPlainObject(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val) &&
    Object.getPrototypeOf(val) === Object.prototype;
}

module.exports = {
  sleep,
  safeParseJSON,
  base64Encode,
  detectMimeType,
  calculateBackoff,
  isRetryableStatus,
  truncate,
  omit,
  pick,
  mergeDeep,
  isPlainObject,
};
