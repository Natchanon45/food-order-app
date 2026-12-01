/**
 * Choose the least rotation that prevents six timeline labels colliding.
 * Labels are anchored near each status dot and rise above the horizontal axis.
 * All values are CSS pixels; angle is degrees (clockwise-negative in CSS).
 */
export const TRACKING_LABEL_ANGLES = Object.freeze([0, 10, 20, 30, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90]);

export function chooseTrackingLabelAngle(centers, widths, heights, viewportWidth, gap = 3) {
  if (!centers?.length || centers.length !== widths?.length || centers.length !== heights?.length
      || !Number.isFinite(viewportWidth) || viewportWidth <= 0) return 90;
  for (const angle of TRACKING_LABEL_ANGLES) {
    const radians = angle * Math.PI / 180;
    const sine = Math.sin(radians);
    const cosine = Math.cos(radians);
    let previousRight = -Infinity;
    let fits = true;
    for (let i = 0; i < centers.length; i++) {
      // CSS transform-origin: 0 100%. Rotation tilts the text upward.
      // Its left edge extends a little left of the dot by the glyph height.
      const left = centers[i] + 2 - heights[i] * sine;
      const right = centers[i] + 2 + widths[i] * cosine;
      if (left < 2 || right > viewportWidth - 2 || left < previousRight + gap) {
        fits = false;
        break;
      }
      previousRight = right;
    }
    if (fits) return angle;
  }
  return 90;
}

export function trackingLabelDimensions(angle, widths, heights) {
  const radians = Math.max(0, Math.min(90, angle)) * Math.PI / 180;
  const sine = Math.sin(radians);
  const cosine = Math.cos(radians);
  // The dot must be below the highest rotated glyph and leave room for
  // an uninterrupted short leader between the text and the status dot.
  const ascent = widths.reduce((largest, width, i) =>
    Math.max(largest, width * sine + (heights[i] || 0) * cosine), 0);
  const dotTop = Math.ceil(Math.max(45, ascent + 29));
  return {dotTop, height: dotTop + 28};
}
