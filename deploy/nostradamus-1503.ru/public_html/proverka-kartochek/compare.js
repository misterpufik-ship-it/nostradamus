/* Pure scoring functions; percentages describe a heuristic, not a calibrated probability. */
(function (root) {
  function signature(rgba, width, height) {
    const gray = [], colors = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = rgba[i + 3] / 255;
      const rgb = [0, 1, 2].map(c => rgba[i + c] * a + 255 * (1 - a));
      gray.push(rgb[0] * .299 + rgb[1] * .587 + rgb[2] * .114);
      colors.push(...rgb);
    }
    const hash = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width - 1; x++) hash.push(gray[y * width + x] > gray[y * width + x + 1]);
    const mean = gray.reduce((a, b) => a + b, 0) / gray.length;
    const variance = gray.reduce((a, b) => a + (b - mean) ** 2, 0) / gray.length;
    return { hash, colors, variance };
  }
  function similarity(a, b) {
    if (a.variance < 25 || b.variance < 25) return null;
    const hashScore = 1 - a.hash.reduce((sum, v, i) => sum + (v !== b.hash[i]), 0) / a.hash.length;
    const pixelScore = 1 - a.colors.reduce((sum, v, i) => sum + Math.abs(v - b.colors[i]), 0) / (255 * a.colors.length);
    return Math.round(100 * (.45 * hashScore + .55 * pixelScore));
  }
  root.CardCompare = { signature, similarity };
})(typeof window === 'undefined' ? globalThis : window);
