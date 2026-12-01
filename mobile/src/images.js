'use strict';
const cache = new Map();
exports.loadBase64 = (id, ext) => cache.get(id + '.' + ext) || null;
exports.prepare = async (native, messages) => {
  cache.clear();
  for (const msg of messages || []) {
    for (const image of msg.images || []) {
      if (!image || !image.id) continue;
      try { cache.set(image.id + '.' + image.ext, await native.readImage({ id: image.id, ext: image.ext })); }
      catch (err) { /* Missing images use the shared provider's text fallback. */ }
    }
  }
};
