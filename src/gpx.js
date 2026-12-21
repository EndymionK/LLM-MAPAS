function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, (character) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    "'": "&apos;",
    '"': "&quot;",
  })[character]);
}

export function makeGpx(activity, points) {
  const trackPoints = points.map((point) => {
    const elevation = Number.isFinite(point.elevation)
      ? `<ele>${point.elevation.toFixed(1)}</ele>`
      : "";
    const pointDate = point.time ? new Date(point.time) : null;
    const time = pointDate && Number.isFinite(pointDate.getTime())
      ? `<time>${pointDate.toISOString()}</time>`
      : "";
    return `<trkpt lat="${point.latitude}" lon="${point.longitude}">${elevation}${time}</trkpt>`;
  }).join("");
  const startDate = activity.startTime ? new Date(activity.startTime) : null;
  const metadataTime = startDate && Number.isFinite(startDate.getTime())
    ? `<time>${startDate.toISOString()}</time>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Senderos Garmin" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${escapeXml(activity.name)}</name>${metadataTime}</metadata>
  <trk><name>${escapeXml(activity.name)}</name><trkseg>${trackPoints}</trkseg></trk>
</gpx>`;
}
