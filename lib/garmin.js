import { Decoder, Stream } from "@garmin/fitsdk";
import { unzipSync } from "fflate";

const GARMIN_API = "https://personal.connectapi.garmin.com";
const MAX_ACTIVITY_FILE_SIZE = 30 * 1024 * 1024;
let cachedToken = "";
let cachedTokenExpiry = 0;

function respondError(response, status, error) {
  response.setHeader("Cache-Control", "private, no-store");
  return response.status(status).json({ error });
}

async function getAccessToken(forceRefresh = false) {
  if (!forceRefresh && cachedToken && cachedTokenExpiry > Date.now() + 60_000) {
    return cachedToken;
  }
  const apiKey = process.env.GARMIN_PERSONAL_API_KEY;
  if (!apiKey) throw new Error("Falta configurar GARMIN_PERSONAL_API_KEY en el servidor.");

  const response = await fetch(`${GARMIN_API}/personalapitoken-service/personal-api/personal-api-key/token`, {
    method: "POST",
    headers: { Authorization: `ApiKey ${apiKey}` },
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error("Garmin rechazó la clave personal. Comprueba que sea válida y no haya expirado.");
    }
    throw new Error(`Garmin no pudo emitir un token (HTTP ${response.status}).`);
  }

  const tokenResponse = (await response.text()).trim();
  let tokenData;
  if (tokenResponse.startsWith("{")) {
    try {
      tokenData = JSON.parse(tokenResponse);
    } catch {
      throw new Error("Garmin devolvió una respuesta de autenticación no válida.");
    }
  } else {
    tokenData = { access_token: tokenResponse };
  }
  if (!tokenData || typeof tokenData.access_token !== "string" || !tokenData.access_token) {
    throw new Error("Garmin devolvió una respuesta de autenticación no válida.");
  }
  cachedToken = tokenData.access_token;
  const expiresIn = Number(tokenData.expires_in);
  cachedTokenExpiry = Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 5 * 60_000);
  return cachedToken;
}

export async function garminGet(path, retry = true) {
  const token = await getAccessToken();
  const response = await fetch(`${GARMIN_API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 401 && retry) {
    cachedToken = "";
    cachedTokenExpiry = 0;
    await getAccessToken(true);
    return garminGet(path, false);
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error("Garmin no autorizó la consulta. Revisa los permisos de la clave personal.");
    }
    throw new Error(`La consulta a Garmin falló (HTTP ${response.status}).`);
  }
  return response;
}

function activityListFrom(payload) {
  if (Array.isArray(payload)) return payload;
  for (const key of ["activityList", "activities", "data"]) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  throw new Error("Garmin devolvió una lista de actividades con un formato inesperado.");
}

function activityTypeValues(activity) {
  const values = [
    activity.activityType,
    activity.activityType?.typeKey,
    activity.activityType?.typeName,
    activity.activityType?.name,
    activity.activityTypeKey,
    activity.activityTypeDTO?.typeKey,
    activity.activityTypeDTO?.typeName,
    activity.activitySubType,
    activity.activitySubType?.typeKey,
    activity.activitySubTypeDTO?.typeKey,
  ];
  return values.filter((value) => typeof value === "string").map((value) => value.toLowerCase());
}

function isHikingActivity(activity) {
  return activityTypeValues(activity).some((value) => value.includes("hik"));
}

function numberOrNull(...values) {
  for (const value of values) {
    const number = Number(value);
    if (value !== null && value !== undefined && Number.isFinite(number)) return number;
  }
  return null;
}

export async function getHikingActivities(start, limit) {
  const params = new URLSearchParams({
    start: String(start),
    limit: String(limit),
    activityType: "hiking",
  });
  const response = await garminGet(`/activitylist-service/activities/search/activities?${params}`);
  const list = activityListFrom(await response.json());
  const activities = list.filter(isHikingActivity).map((activity) => {
    const id = activity.activityId ?? activity.id;
    if (id === undefined || id === null) return null;
    return {
      id: String(id),
      name: activity.activityName || activity.name || "Caminata",
      startTime: activity.startTimeLocal || activity.startTimeGMT || activity.startTime || null,
      location: activity.locationName || activity.location || "",
      distanceMeters: numberOrNull(activity.distance, activity.distanceInMeters),
      durationSeconds: numberOrNull(activity.duration, activity.elapsedDuration),
      elevationGain: numberOrNull(activity.elevationGain, activity.elevationGainInMeters),
      averageHeartRate: numberOrNull(activity.averageHR, activity.averageHeartRate),
      activityType: activityTypeValues(activity).join(" / "),
    };
  }).filter(Boolean);
  return { activities, fetched: list.length };
}

function semicirclesToDegrees(value) {
  return value * (180 / 2 ** 31);
}

function timestampValue(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
  if (typeof value === "string" && Number.isFinite(new Date(value).getTime())) return new Date(value).toISOString();
  return null;
}

function fitFileFromDownload(bytes) {
  if (bytes.length > MAX_ACTIVITY_FILE_SIZE) {
    throw new Error("El archivo de actividad supera el tamaño máximo admitido.");
  }
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) return bytes;
  let files;
  let oversizedFitFound = false;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        const isFit = file.name.toLowerCase().endsWith(".fit");
        if (isFit && file.originalSize > MAX_ACTIVITY_FILE_SIZE) oversizedFitFound = true;
        return isFit && file.originalSize <= MAX_ACTIVITY_FILE_SIZE;
      },
    });
  } catch {
    throw new Error("No se pudo abrir el archivo de actividad de Garmin.");
  }
  if (oversizedFitFound) throw new Error("El archivo FIT supera el tamaño máximo admitido.");
  const entry = Object.entries(files)
    .filter(([name, content]) => name.toLowerCase().endsWith(".fit") && content.length > 0)
    .sort((left, right) => right[1].length - left[1].length)[0];
  if (!entry) throw new Error("El archivo de Garmin no contiene un recorrido FIT.");
  return entry[1];
}

export async function getActivityTrack(activityId) {
  const response = await garminGet(`/download-service/files/activity/${encodeURIComponent(activityId)}`);
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_ACTIVITY_FILE_SIZE) {
    throw new Error("El archivo de actividad supera el tamaño máximo admitido.");
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) throw new Error("Garmin no devolvió datos para esta actividad.");
  const fitBytes = fitFileFromDownload(bytes);
  const stream = Stream.fromBuffer(fitBytes);
  if (!Decoder.isFIT(stream)) throw new Error("El archivo de la actividad no tiene un formato FIT válido.");
  stream.reset();
  const { messages } = new Decoder(stream).read();
  const records = messages.recordMesgs || [];
  const points = records.map((record) => {
    if (record.positionLat === null || record.positionLat === undefined || record.positionLong === null || record.positionLong === undefined) return null;
    const rawLatitude = Number(record.positionLat);
    const rawLongitude = Number(record.positionLong);
    if (!Number.isFinite(rawLatitude) || !Number.isFinite(rawLongitude)) return null;
    const latitude = semicirclesToDegrees(rawLatitude);
    const longitude = semicirclesToDegrees(rawLongitude);
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
    return {
      latitude,
      longitude,
      elevation: numberOrNull(record.altitude),
      time: timestampValue(record.timestamp),
    };
  }).filter(Boolean);
  if (points.length < 2) throw new Error("Esta actividad no contiene suficientes puntos GPS para dibujar una ruta.");
  return { points };
}

export function sendApiError(response, error) {
  const message = error instanceof Error ? error.message : "Error inesperado al consultar Garmin.";
  const status = message.startsWith("Falta configurar ") ? 503 : 502;
  return respondError(response, status, message);
}

export function sendApiSuccess(response, payload) {
  response.setHeader("Cache-Control", "private, no-store");
  return response.status(200).json(payload);
}
