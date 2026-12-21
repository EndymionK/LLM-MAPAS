import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import L from "leaflet";
import { makeGpx } from "./gpx.js";
import annualPoster from "../resumen-rutas-2026.png";
import "leaflet/dist/leaflet.css";
import "./styles.css";

const INITIAL_VIEW = [4.5709, -74.2973];

function formatDistance(meters) {
  if (!Number.isFinite(meters)) return "—";
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return "—";
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours ? `${hours} h ${minutes} min` : `${minutes} min`;
}

function formatDate(value) {
  if (!value) return "Fecha no disponible";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Fecha no disponible"
    : new Intl.DateTimeFormat("es-CO", { dateStyle: "long" }).format(date);
}

async function apiRequest(path, options = {}) {
  const response = await fetch(path, options);
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("El servidor devolvió una respuesta no válida. Comprueba que el servidor local esté ejecutándose.");
  }
  if (!response.ok) throw new Error(payload.error || "No se pudo completar la solicitud.");
  return payload;
}

function App() {
  const mapElement = useRef(null);
  const mapInstance = useRef(null);
  const trackLayers = useRef(new Map());
  const routeMarkers = useRef(new Map());
  const selectedIds = useRef(new Set());
  const trackRequests = useRef(new Map());
  const routeColors = useRef(new Map());
  const nextRouteColor = useRef(0);
  const [activities, setActivities] = useState([]);
  const [selectedActivities, setSelectedActivities] = useState([]);
  const [tracksById, setTracksById] = useState({});
  const [loadingTrackIds, setLoadingTrackIds] = useState(new Set());
  const [trackErrors, setTrackErrors] = useState({});
  const [search, setSearch] = useState("");
  const [start, setStart] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingList, setLoadingList] = useState(false);
  const [error, setError] = useState("");
  const [activePage, setActivePage] = useState("home");

  function removeRouteMarkers(activityId) {
    routeMarkers.current.get(activityId)?.forEach((marker) => marker.remove());
    routeMarkers.current.delete(activityId);
  }

  function addRouteMarkers(map, activityId, points) {
    removeRouteMarkers(activityId);
    const endpoints = [
      { point: points[0], label: "I", title: "Inicio de la ruta", className: "route-start-marker" },
      { point: points[points.length - 1], label: "F", title: "Final de la ruta", className: "route-end-marker" },
    ];
    const markers = endpoints.map(({ point, label, title, className }) => L.marker(point, {
      icon: L.divIcon({
        className: `route-endpoint-icon ${className}`,
        html: label,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      }),
      title,
    }).bindTooltip(title).addTo(map));
    routeMarkers.current.set(activityId, markers);
  }

  useEffect(() => {
    if (activePage !== "maps" || !mapElement.current) return undefined;
    const map = L.map(mapElement.current, { zoomControl: false }).setView(INITIAL_VIEW, 5);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);
    mapInstance.current = map;
    selectedActivities.forEach((activity) => {
      const track = tracksById[activity.id];
      if (!track?.points?.length) return;
      const points = track.points.map((point) => [point.latitude, point.longitude]);
      const line = L.polyline(points, {
        color: getRouteColor(activity.id),
        weight: 5,
        opacity: 0.9,
      }).addTo(map);
      trackLayers.current.set(activity.id, line);
      addRouteMarkers(map, activity.id, points);
    });
    const layers = Array.from(trackLayers.current.values());
    if (layers.length > 0) {
      const bounds = L.featureGroup(layers).getBounds();
      if (bounds.isValid()) map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    }
    return () => {
      map.remove();
      mapInstance.current = null;
      trackLayers.current.clear();
      routeMarkers.current.clear();
    };
  }, [activePage]);

  async function loadActivities(nextStart = 0) {
    setLoadingList(true);
    setError("");
    try {
      const payload = await apiRequest(
        `/api/garmin/activities?start=${nextStart}&limit=100`,
      );
      if (!Array.isArray(payload.activities) || !Number.isSafeInteger(payload.fetched)) {
        throw new Error("Garmin devolvió una lista de actividades con un formato inesperado.");
      }
      setActivities((current) => nextStart === 0 ? payload.activities : [...current, ...payload.activities]);
      setStart(nextStart + payload.fetched);
      setHasMore(payload.fetched === 100);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoadingList(false);
    }
  }

  useEffect(() => { loadActivities(0); }, []);

  function getRouteColor(activityId) {
    if (!routeColors.current.has(activityId)) {
      const hue = (nextRouteColor.current * 137.508) % 360;
      routeColors.current.set(activityId, `hsl(${hue} 72% 48%)`);
      nextRouteColor.current += 1;
    }
    return routeColors.current.get(activityId);
  }

  function fitMapToTracks() {
    const map = mapInstance.current;
    if (!map) return;
    const layers = Array.from(trackLayers.current.values());
    if (layers.length === 0) {
      map.setView(INITIAL_VIEW, 5);
      return;
    }
    const bounds = L.featureGroup(layers).getBounds();
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
  }

  function setTrackLoading(activityId, loading) {
    setLoadingTrackIds((current) => {
      const next = new Set(current);
      if (loading) next.add(activityId);
      else next.delete(activityId);
      return next;
    });
  }

  async function loadActivityTrack(activity) {
    const requestId = Symbol(activity.id);
    trackRequests.current.set(activity.id, requestId);
    setTrackLoading(activity.id, true);
    try {
      const payload = await apiRequest(
        `/api/garmin/track?id=${encodeURIComponent(activity.id)}`,
      );
      if (!Array.isArray(payload.points) || payload.points.length < 2) {
        throw new Error("El servidor no devolvió suficientes puntos GPS para esta actividad.");
      }
      if (
        trackRequests.current.get(activity.id) !== requestId
        || !selectedIds.current.has(activity.id)
      ) return;
      setTracksById((current) => ({ ...current, [activity.id]: payload }));
      setTrackErrors((current) => {
        const next = { ...current };
        delete next[activity.id];
        return next;
      });
      if (mapInstance.current) {
        trackLayers.current.get(activity.id)?.remove();
        removeRouteMarkers(activity.id);
        const points = payload.points.map((point) => [point.latitude, point.longitude]);
        const line = L.polyline(points, {
          color: getRouteColor(activity.id),
          weight: 5,
          opacity: 0.9,
        }).addTo(mapInstance.current);
        trackLayers.current.set(activity.id, line);
        addRouteMarkers(mapInstance.current, activity.id, points);
        fitMapToTracks();
      }
    } catch (requestError) {
      if (
        trackRequests.current.get(activity.id) === requestId
        && selectedIds.current.has(activity.id)
      ) {
        setTrackErrors((current) => ({ ...current, [activity.id]: requestError.message }));
      }
    } finally {
      if (trackRequests.current.get(activity.id) === requestId) {
        trackRequests.current.delete(activity.id);
        setTrackLoading(activity.id, false);
      }
    }
  }

  function toggleActivity(activity) {
    if (selectedIds.current.has(activity.id)) {
      selectedIds.current.delete(activity.id);
      trackRequests.current.delete(activity.id);
      trackLayers.current.get(activity.id)?.remove();
      trackLayers.current.delete(activity.id);
      removeRouteMarkers(activity.id);
      setSelectedActivities((current) => current.filter((item) => item.id !== activity.id));
      setTracksById((current) => {
        const next = { ...current };
        delete next[activity.id];
        return next;
      });
      setTrackErrors((current) => {
        const next = { ...current };
        delete next[activity.id];
        return next;
      });
      setTrackLoading(activity.id, false);
      fitMapToTracks();
      return;
    }

    selectedIds.current.add(activity.id);
    setSelectedActivities((current) => [...current, activity]);
    setTrackErrors((current) => {
      const next = { ...current };
      delete next[activity.id];
      return next;
    });
    void loadActivityTrack(activity);
  }

  function clearSelection() {
    selectedIds.current.clear();
    trackRequests.current.clear();
    trackLayers.current.forEach((layer) => layer.remove());
    trackLayers.current.clear();
    routeMarkers.current.forEach((markers) => markers.forEach((marker) => marker.remove()));
    routeMarkers.current.clear();
    setSelectedActivities([]);
    setTracksById({});
    setLoadingTrackIds(new Set());
    setTrackErrors({});
    fitMapToTracks();
  }

  function downloadGpx(activity) {
    const track = tracksById[activity.id];
    if (!track?.points?.length) return;
    const blob = new Blob([makeGpx(activity, track.points)], { type: "application/gpx+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${activity.name.replace(/[<>:"/\\|?*]+/g, "-") || "senderismo"}.gpx`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const visibleActivities = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("es");
    if (!query) return activities;
    return activities.filter((activity) =>
      `${activity.name} ${activity.startTime} ${activity.location || ""}`.toLocaleLowerCase("es").includes(query),
    );
  }, [activities, search]);

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand">
        <img className="brand-logo" src="/logo-larga-marcha.png" alt="Logo de La Larga Marcha" />
        <div><p className="eyebrow">COLECTIVO DE SENDERISMO</p><h1>Senderos</h1></div>
      </div>
      <nav className="main-nav" aria-label="Navegación principal">
        <button
          type="button"
          className={`nav-tab${activePage === "home" ? " active" : ""}`}
          aria-current={activePage === "home" ? "page" : undefined}
          onClick={() => setActivePage("home")}
        >Inicio</button>
        <button
          type="button"
          className={`nav-tab${activePage === "maps" ? " active" : ""}`}
          aria-current={activePage === "maps" ? "page" : undefined}
          onClick={() => setActivePage("maps")}
        >Mapas</button>
        <button
          type="button"
          className={`nav-tab${activePage === "annual" ? " active" : ""}`}
          aria-current={activePage === "annual" ? "page" : undefined}
          onClick={() => setActivePage("annual")}
        >Rutas 2026</button>
      </nav>
    </header>
    {activePage === "home" ? <section className="home-page">
      <div className="home-content">
        <div className="home-copy">
          <p className="eyebrow">LA LARGA MARCHA · ANTIOQUIA</p>
          <h2>Somos un colectivo de senderismo con base en Medellín y sus alrededores</h2>
          <p>Explora nuestros recorridos y encuentra tu próximo camino.</p>
          <button className="home-cta" type="button" onClick={() => setActivePage("maps")}>
            Explorar mapas <span aria-hidden="true">→</span>
          </button>
        </div>
        <div className="home-logo-wrap">
          <img
            className="home-logo"
            src="/logo-larga-marcha.png"
            alt="Logo de La Larga Marcha: una ilustración topográfica en tonos oliva"
          />
        </div>
      </div>
      <span className="home-landscape" aria-hidden="true"></span>
    </section> : activePage === "annual" ? <section className="annual-page" aria-labelledby="annual-title">
      <div className="annual-heading">
        <p className="eyebrow">LA LARGA MARCHA · MEDELLÍN</p>
        <h2 id="annual-title">Rutas 2026</h2>
        <p>Un año de caminos compartidos, cumbres y senderos por descubrir.</p>
        <a className="annual-download" href={annualPoster} download="la-larga-marcha-rutas-2026.png">
          Descargar resumen <span aria-hidden="true">↓</span>
        </a>
      </div>
      <figure className="annual-poster">
        <img
          src={annualPoster}
          alt="Resumen visual de las 20 rutas de La Larga Marcha en 2026, con mapa, kilómetros, ascenso, horas y actividad mensual."
        />
        <figcaption>Resumen anual de caminatas · La Larga Marcha</figcaption>
      </figure>
    </section> : <section className="workspace">
      <aside className="activity-pane">
        <div className="pane-heading">
          <div><p className="eyebrow">GARMIN CONNECT</p><h2>Mis caminatas</h2></div>
          <span className="activity-count">{activities.length}</span>
        </div>
        <p className="pane-intro">Selecciona varias caminatas para ver sus recorridos juntos.</p>
        <div className="list-tools">
          <label className="search-box">
            <span aria-hidden="true">⌕</span>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por nombre o fecha" />
          </label>
          <button className="icon-button" type="button" onClick={() => loadActivities(0)} disabled={loadingList} aria-label="Actualizar actividades">
            {loadingList ? "…" : "↻"}
          </button>
        </div>
        {error && <p className="error-message inline-error" role="alert">{error}</p>}
        <div className="activity-list">
          {visibleActivities.map((activity) => {
            const isSelected = selectedIds.current.has(activity.id);
            return <button
              type="button"
              key={activity.id}
              className={`activity-card${isSelected ? " selected" : ""}`}
              style={isSelected ? { "--route-color": getRouteColor(activity.id) } : undefined}
              onClick={() => toggleActivity(activity)}
              aria-pressed={isSelected}
            >
              <span className="activity-icon" aria-hidden="true">{isSelected ? "✓" : "↟"}</span>
              <span className="activity-card-body">
                <strong>{activity.name}</strong>
                <span>{formatDate(activity.startTime)}</span>
                <span className="activity-metrics">{formatDistance(activity.distanceMeters)} <i /> {formatDuration(activity.durationSeconds)}</span>
              </span>
              <span className="chevron" aria-hidden="true">{isSelected ? "−" : "+"}</span>
            </button>;
          })}
          {!loadingList && visibleActivities.length === 0 && (
            <div className="empty-list">
              <span className="empty-icon" aria-hidden="true">⌁</span>
              <strong>{activities.length ? "No hay resultados" : "Aún no hay caminatas"}</strong>
              <span>{activities.length ? "Prueba con otro término." : "Actualiza la lista o comprueba que Garmin clasifique la actividad como senderismo."}</span>
            </div>
          )}
          {loadingList && <p className="loading-note">Consultando Garmin Connect…</p>}
        </div>
        {hasMore && activities.length > 0 && <button className="load-more" type="button" onClick={() => loadActivities(start)} disabled={loadingList}>Cargar actividades anteriores</button>}
      </aside>
      <section className="map-pane">
        <div ref={mapElement} className="map" aria-label="Mapa de caminatas"></div>
        {selectedActivities.length === 0 && <div className="map-empty">
          <span className="map-empty-mark" aria-hidden="true">⌁</span>
          <strong>Elige una o varias caminatas</strong>
          <span>Sus recorridos aparecerán en el mapa.</span>
        </div>}
        {selectedActivities.length > 0 && <div className="route-detail">
          <div className="route-detail-heading">
            <div>
              <p className="eyebrow">RECORRIDOS EN EL MAPA</p>
              <h2>{selectedActivities.length} {selectedActivities.length === 1 ? "ruta seleccionada" : "rutas seleccionadas"}</h2>
            </div>
            <button type="button" className="clear-selection" onClick={clearSelection}>Limpiar selección</button>
          </div>
          <div className="selected-routes">
            {selectedActivities.map((activity) => {
              const track = tracksById[activity.id];
              const isLoading = loadingTrackIds.has(activity.id);
              const routeError = trackErrors[activity.id];
              return <div className="selected-route" key={activity.id}>
                <span className="route-color" style={{ backgroundColor: getRouteColor(activity.id) }} aria-hidden="true"></span>
                <div className="selected-route-info">
                  <strong>{activity.name}</strong>
                  <span>{formatDate(activity.startTime)}</span>
                  <span className="selected-route-metrics">
                    {formatDistance(activity.distanceMeters)} · {formatDuration(activity.durationSeconds)}
                    {Number.isFinite(activity.elevationGain) && ` · ${Math.round(activity.elevationGain)} m+`}
                  </span>
                  <span className={routeError ? "route-status route-error" : "route-status"}>
                    {routeError || (isLoading
                      ? "Cargando recorrido…"
                      : track ? `${track.points.length.toLocaleString("es-CO")} puntos GPS` : "Trazado no disponible")}
                  </span>
                </div>
                <button
                  type="button"
                  className="route-download"
                  onClick={() => downloadGpx(activity)}
                  disabled={!track?.points?.length}
                  aria-label={`Descargar GPX de ${activity.name}`}
                >GPX</button>
                <button
                  type="button"
                  className="route-remove"
                  onClick={() => toggleActivity(activity)}
                  aria-label={`Quitar ${activity.name} del mapa`}
                >×</button>
              </div>;
            })}
          </div>
        </div>}
        {loadingTrackIds.size > 0 && <div className="map-loading"><span className="spinner"></span>Descargando {loadingTrackIds.size === 1 ? "recorrido" : `${loadingTrackIds.size} recorridos`}…</div>}
        <div className="map-attribution">© OpenStreetMap contributors</div>
      </section>
    </section>}
  </main>;
}

createRoot(document.getElementById("root")).render(<App />);
