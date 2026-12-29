// Finds a garment in a photo with MediaPipe's Interactive Segmenter (MagicTouch).
// {id, load} loads the model. {id, image, strokes, clean} answers {id, alpha, width, height};
// without an image the last one is used again. A stroke is {keep, points: [{x, y}]}, from 0 to 1.

import './local-only.js';
import { FilesetResolver, InteractiveSegmenter } from '../vendor/magictouch/vision_bundle.mjs';
import { softEdge, tidy } from './mask.js';

const FILES = new URL('../vendor/magictouch/', import.meta.url).href;

let segmenter = null;

async function load() {
  const fileset = await FilesetResolver.forVisionTasks(`${FILES}wasm`, true);
  const create = (delegate) => InteractiveSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${FILES}interactive_segmentation.task`, delegate },
  });
  try {
    segmenter = await create('GPU');
  } catch (e) {
    console.warn('No graphics chip, using the processor', e);
    segmenter = await create('CPU');
  }
}

function segment({ image, strokes, clean }) {
  if (image) segmenter.setImage(image);
  const result = segmenter.segment(strokes.map((s) => ({ brushMode: s.keep ? 1 : 2, point: s.points, isCompleted: true })));
  const { width, height } = result;
  const alpha = softEdge(result.getAsFloat32Array());
  result.close();
  if (clean) tidy(alpha, width, height);
  return { alpha, width, height };
}

self.onmessage = async ({ data }) => {
  try {
    if (data.load) {
      await load();
      self.postMessage({ id: data.id });
      return;
    }
    const result = segment(data);
    self.postMessage({ id: data.id, ...result }, [result.alpha.buffer]);
  } catch (e) {
    self.postMessage({ id: data.id, error: String(e?.message || e) });
  }
};
