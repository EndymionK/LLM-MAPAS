import {
  getHikingActivities,
  sendApiError,
  sendApiSuccess,
} from "../../lib/garmin.js";

export default async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Método no permitido." });
  }
  const start = Number(request.query?.start ?? 0);
  const limit = Number(request.query?.limit ?? 100);
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    return response.status(400).json({ error: "Los parámetros start y limit no son válidos." });
  }

  try {
    return sendApiSuccess(response, await getHikingActivities(start, limit));
  } catch (error) {
    return sendApiError(response, error);
  }
}
