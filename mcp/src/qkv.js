'use strict';

// Offline checkpoint from experiments/docs-qkv/export.py. No Python runtime.
const fs = require('node:fs');
const crypto = require('node:crypto');
const bytes = fs.readFileSync(require.resolve('./qkv-model.json'));
const revision = crypto.createHash('sha256').update(bytes).digest('hex');
if (revision !== 'aa3f9cc4ea89743ed433c463bdcda240a64247cbbc7fc2c938b2a95716653a82') {
  throw new Error('Unexpected ranking model');
}
const model = JSON.parse(bytes);
const buffer = Buffer.from(model.projection, 'base64');
const projection = new Float32Array(1024 * 24);
for (let i = 0; i < projection.length; i++) projection[i] = buffer.readFloatLE(i * 4);

function dot(x, y) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * y[i];
  return s;
}

function unit(x) {
  const norm = Math.sqrt(dot(x, x));
  if (!Number.isFinite(norm) || norm < 1e-12) throw new Error('Invalid embedding');
  return x.map(v => v / norm);
}

function vector(x) {
  if (!Array.isArray(x) || x.length !== 1024 || !x.every(Number.isFinite)) {
    throw new Error('Expected a finite 1024-dimensional vector');
  }
  return unit(x);
}

function compress(x) {
  const y = Array(24).fill(0);
  for (let i = 0; i < x.length; i++) {
    for (let j = 0; j < y.length; j++) y[j] += x[i] * projection[i * 24 + j];
  }
  return unit(y);
}

function linear(name, x) {
  const bias = model.weights[name + '.bias'];
  return model.weights[name + '.weight'].map((row, i) => dot(row, x) + bias[i]);
}

function words(text) {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}_]{3,}/gu) || []);
}

function overlap(query, text) {
  let count = 0;
  for (const w of words(text)) if (query.has(w)) count++;
  return count / Math.max(query.size, 1);
}

function sourceName(source) {
  return source.replace(/\\/g, '/').replace(/^.*\/muonroi-docs\/docs\//i, '')
    .replace(/^.*\/(muonroi-cli|muonroi-building-block)\//i, '$1/')
    .replace(/\.md$/i, '').replace(/-/g, ' ');
}

function predict(query, embedding, points) {
  if (!points.length || points.length > 20) throw new Error('Invalid candidate count');
  const q = vector(embedding);
  const docs = points.map(p => vector(p.vector));
  const cos = docs.map(d => dot(d, q));
  const tokens = words(query);
  const projected = linear('wq', compress(q));
  const scores = [], affinity = [], values = [];
  points.forEach(({payload}, i) => {
    const text = payload.text;
    const mean = docs.reduce((a, d, j) => i === j ? a : a + dot(docs[i], d), 0)
      / Math.max(1, docs.length - 1);
    const features = [cos[i], cos[i] - cos[0], mean, overlap(tokens, text),
      overlap(tokens, sourceName(payload.source)), Math.min(1, Array.from(text).length / 800)];
    const x = compress(docs[i]).concat(features);
    scores.push(linear('base', features)[0]);
    affinity.push(dot(projected, linear('wk', x)) / Math.sqrt(8));
    values.push(linear('wv', x));
  });
  const max = Math.max(...affinity);
  const weights = affinity.map(a => Math.exp(a - max));
  const total = weights.reduce((a, b) => a + b, 0);
  const context = Array(8).fill(0);
  values.forEach((v, i) => v.forEach((x, j) => { context[j] += weights[i] / total * x; }));
  const logits = scores.map((s, i) => s + affinity[i] + dot(values[i], context) / Math.sqrt(8));
  logits.push(linear('no_hint', context)[0]);
  if (!logits.every(Number.isFinite)) throw new Error('Nonfinite ranking');
  return logits;
}

function rerank(query, embedding, points) {
  const logits = predict(query, embedding, points);
  const abstain = logits.pop();
  // Explicit searches always return results. Use the null logit as reference
  // for a bounded ranking score, never as an automatic suppression threshold.
  return points.map((p, i) => ({ ...p, score: 1 / (1 + Math.exp(abstain - logits[i])) }))
    .sort((a, b) => b.score - a.score);
}

module.exports = { predict, rerank, revision, encoder: model.encoder };
