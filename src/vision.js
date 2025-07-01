// =============================================================================
// Author: Vladyslav Zaiets | https://sarmkadan.com
// CTO & Software Architect
// =============================================================================

'use strict';

const fs = require('fs');
const https = require('https');
const http = require('http');
const path = require('path');
const { base64Encode, detectMimeType } = require('./utils');

const SUPPORTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

const EXT_MAP = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

function assertSupportedType(mediaType) {
  if (!SUPPORTED_TYPES.has(mediaType)) {
    throw new TypeError(
      `Unsupported image type: "${mediaType}". Allowed: ${[...SUPPORTED_TYPES].join(', ')}`
    );
  }
}

// Wrap already-encoded base64 data as a Claude image block
function imageFromBase64(data, mediaType = 'image/jpeg') {
  assertSupportedType(mediaType);
  // Strip data-URI prefix if present
  const base64 = data.replace(/^data:[^;]+;base64,/, '');
  return {
    type: 'image',
    source: { type: 'base64', media_type: mediaType, data: base64 },
  };
}

// Read a file from disk and return an image block
function imageFromFile(filePath) {
  const resolved = path.resolve(filePath);
  const buffer = fs.readFileSync(resolved);

  if (buffer.length > MAX_BYTES) {
    throw new RangeError(`Image file too large (${buffer.length} bytes). Limit is ${MAX_BYTES} bytes.`);
  }

  const ext = path.extname(resolved).toLowerCase();
  const mediaType = EXT_MAP[ext] || detectMimeType(buffer);
  assertSupportedType(mediaType);

  return {
    type: 'image',
    source: { type: 'base64', media_type: mediaType, data: base64Encode(buffer) },
  };
}

// Convert a Node.js Buffer or Uint8Array to an image block
function imageFromBuffer(buffer, mediaType) {
  const resolved = mediaType || detectMimeType(buffer);
  assertSupportedType(resolved);

  if (buffer.length > MAX_BYTES) {
    throw new RangeError(`Buffer too large (${buffer.length} bytes). Limit is ${MAX_BYTES} bytes.`);
  }

  return {
    type: 'image',
    source: { type: 'base64', media_type: resolved, data: base64Encode(buffer) },
  };
}

// Reference a public URL — no download, no encoding
function imageFromUrl(url) {
  return {
    type: 'image',
    source: { type: 'url', url },
  };
}

// Fetch a remote image and embed it as base64 (handles redirects)
function fetchAndEncodeImage(url) {
  return new Promise((resolve, reject) => {
    const transport = url.startsWith('https://') ? https : http;

    transport.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchAndEncodeImage(res.headers.location).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`Failed to fetch image: HTTP ${res.statusCode} from ${url}`));
      }

      const contentType = (res.headers['content-type'] || '').split(';')[0].trim();
      const chunks = [];

      res.on('data', (chunk) => {
        chunks.push(chunk);
        const total = chunks.reduce((s, c) => s + c.length, 0);
        if (total > MAX_BYTES) {
          res.destroy();
          reject(new RangeError(`Remote image exceeds ${MAX_BYTES} byte limit`));
        }
      });

      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        try {
          resolve(imageFromBuffer(buf, contentType || undefined));
        } catch (err) {
          reject(err);
        }
      });

      res.on('error', reject);
    }).on('error', reject);
  });
}

// Convenience: build multi-part content from an image (file path, URL, or block) + optional text
function buildImageContent(image, text) {
  const parts = [];

  if (typeof image === 'string') {
    if (/^https?:\/\//i.test(image)) {
      parts.push(imageFromUrl(image));
    } else if (image.startsWith('data:')) {
      const comma = image.indexOf(',');
      const header = image.slice(0, comma);
      const mediaType = (header.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
      const b64 = image.slice(comma + 1);
      parts.push(imageFromBase64(b64, mediaType));
    } else {
      parts.push(imageFromFile(image));
    }
  } else {
    parts.push(image);
  }

  if (text) parts.push({ type: 'text', text });
  return parts;
}

module.exports = {
  imageFromBase64,
  imageFromFile,
  imageFromBuffer,
  imageFromUrl,
  fetchAndEncodeImage,
  buildImageContent,
  SUPPORTED_TYPES,
  MAX_BYTES,
};
