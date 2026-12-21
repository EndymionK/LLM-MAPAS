import assert from "node:assert/strict";
import { test } from "node:test";
import { Encoder, Profile } from "@garmin/fitsdk";
import { zipSync } from "fflate";
import activitiesHandler from "../api/garmin/activities.js";
import trackHandler from "../api/garmin/track.js";
import { getActivityTrack } from "../lib/garmin.js";
import { makeGpx } from "../src/gpx.js";

function responseStub() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test("activities endpoint validates pagination before contacting Garmin", async () => {
  const response = responseStub();
  await activitiesHandler(
    { method: "GET", query: { start: "-1", limit: "100" }, headers: {} },
    response,
  );
  assert.equal(response.statusCode, 400);
});

test("activities endpoint returns only hiking records using server credentials", async (context) => {
  process.env.GARMIN_PERSONAL_API_KEY = "server-only-key";
  const originalFetch = globalThis.fetch;
  context.after(() => { globalThis.fetch = originalFetch; });
  let fetchCount = 0;
  globalThis.fetch = async (url, options) => {
    fetchCount += 1;
    if (fetchCount === 1) {
      assert.match(String(url), /personalapitoken-service/);
      assert.equal(options.headers.Authorization, "ApiKey server-only-key");
      return {
        ok: true,
        text: async () => "eyJhbGciOi.test-token",
      };
    }
    assert.match(String(url), /activityType=hiking/);
    assert.equal(options.headers.Authorization, "Bearer eyJhbGciOi.test-token");
    return {
      ok: true,
      json: async () => [
        {
          activityId: 123,
          activityName: "Sendero",
          activityType: { typeKey: "hiking" },
          distance: 5200,
          duration: 3600,
        },
        { activityId: 456, activityName: "Carrera", activityType: { typeKey: "running" } },
      ],
    };
  };

  const response = responseStub();
  await activitiesHandler(
    { method: "GET", query: { start: "0", limit: "100" }, headers: {} },
    response,
  );
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.activities.length, 1);
  assert.equal(response.body.activities[0].id, "123");
  assert.equal(response.body.activities[0].distanceMeters, 5200);
  assert.equal(JSON.stringify(response.body).includes("server-only-key"), false);
});

test("track endpoint rejects malformed activity IDs", async () => {
  const response = responseStub();
  await trackHandler(
    { method: "GET", query: { id: "not-an-id" }, headers: {} },
    response,
  );
  assert.equal(response.statusCode, 400);
});

test("FIT activity archives decode GPS records into map coordinates", async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => { globalThis.fetch = originalFetch; });
  const encoder = new Encoder();
  const coordinates = [
    [4.57, -74.29],
    [4.58, -74.28],
  ];
  for (const [latitude, longitude] of coordinates) {
    encoder.writeMesg({
      mesgNum: Profile.MesgNum.RECORD,
      positionLat: Math.round(latitude * (2 ** 31 / 180)),
      positionLong: Math.round(longitude * (2 ** 31 / 180)),
      altitude: 2500,
    });
  }
  const archive = zipSync({ "activity.fit": encoder.close() });
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => String(archive.length) },
    arrayBuffer: async () => archive.buffer.slice(
      archive.byteOffset,
      archive.byteOffset + archive.byteLength,
    ),
  });

  const result = await getActivityTrack("12345");
  assert.equal(result.points.length, 2);
  assert.ok(Math.abs(result.points[0].latitude - coordinates[0][0]) < 0.00001);
  assert.ok(Math.abs(result.points[0].longitude - coordinates[0][1]) < 0.00001);
});

test("GPX export escapes activity names and includes track coordinates", () => {
  const gpx = makeGpx(
    { name: "Río & montaña <sur>", startTime: "2026-12-20T10:00:00Z" },
    [{ latitude: 4.57, longitude: -74.29, elevation: 2500, time: "2026-12-20T10:00:00Z" }],
  );
  assert.match(gpx, /<name>Río &amp; montaña &lt;sur&gt;<\/name>/);
  assert.match(gpx, /<trkpt lat="4\.57" lon="-74\.29"><ele>2500\.0<\/ele>/);
  assert.match(gpx, /<time>2026-12-20T10:00:00\.000Z<\/time>/);
});
