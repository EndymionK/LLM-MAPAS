import {
  getActivityTrack,
  sendApiError,
  sendApiSuccess,
} from "../../lib/garmin.js";

export default async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Método no permitido." });
  }
  const activityId = request.query?.id;
  if (typeof activityId !== "string" || !/^\d{1,20}$/.test(activityId)) {
    return response.status(400).json({ error: "El identificador de actividad no es válido." });
  }

  try {
    return sendApiSuccess(response, await getActivityTrack(activityId));
  } catch (error) {
    return sendApiError(response, error);
  }
}
