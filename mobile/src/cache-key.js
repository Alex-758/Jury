'use strict';
// search.js hashes credentials only to namespace its cache. Android receives opaque
// credential references, never secrets; a lossless encoding avoids cache collisions.
exports.createHash = () => {
  let input = '';
  return { update(value) { input += String(value); return this; }, digest() {
    return Array.from(new TextEncoder().encode(input), b => b.toString(16).padStart(2, '0')).join('');
  } };
};
