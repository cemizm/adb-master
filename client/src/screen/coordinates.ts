/** scrcpy rotates and scales its video; ADB input still expects full device coordinates. */
export function toDeviceCoordinates(
  point: { x: number; y: number },
  rect: { left: number; top: number; width: number; height: number },
  video: { width: number; height: number },
  source: { width: number; height: number },
) {
  const longer = Math.max(source.width, source.height);
  const shorter = Math.min(source.width, source.height);
  const width = video.width > video.height ? longer : shorter;
  const height = video.width > video.height ? shorter : longer;
  return {
    x: Math.max(0, Math.min(width - 1, Math.round(((point.x - rect.left) * width) / rect.width))),
    y: Math.max(0, Math.min(height - 1, Math.round(((point.y - rect.top) * height) / rect.height))),
  };
}
