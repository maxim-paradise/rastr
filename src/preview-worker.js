import { PreviewEngine } from './preview-engine.js';

let engine;
onmessage = ({ data }) => {
  if (data.canvas) { engine = new PreviewEngine(data.canvas, data.thumbs); return; }
  try { postMessage(engine.draw(data)); } catch (e) { postMessage({ error: String(e.message || e) }); }
};
