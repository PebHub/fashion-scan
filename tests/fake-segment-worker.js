// Stands in for js/segment-worker.js in tests of the screens, which would wait long for the real
// model. Everything that isn't the colour of the first pixel is garment; a mark adds or removes a
// disc. Pictures without a garment have only one colour.

let image = null;

self.onmessage = ({ data }) => {
  if (data.load) return self.postMessage({ id: data.id });
  image = data.image ?? image;
  const { width, height, data: pixels } = image;
  const alpha = new Uint8ClampedArray(width * height);
  const differs = (i) => Math.abs(pixels[i] - pixels[0]) + Math.abs(pixels[i + 1] - pixels[1]) + Math.abs(pixels[i + 2] - pixels[2]) > 60;
  for (let i = 0; i < alpha.length; i++) alpha[i] = differs(i * 4) ? 255 : 0;
  for (const { keep, points } of data.strokes.slice(1)) {
    const at = points[3];
    for (let i = 0; i < alpha.length; i++) {
      if (Math.hypot((i % width) - at.x * width, Math.floor(i / width) - at.y * height) < width * 0.1) alpha[i] = keep ? 255 : 0;
    }
  }
  self.postMessage({ id: data.id, alpha, width, height }, [alpha.buffer]);
};
