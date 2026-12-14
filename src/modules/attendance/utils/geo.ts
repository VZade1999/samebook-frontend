import type { GeoFix } from "../services/hrService";

export interface LocationResult {
  fix: GeoFix | null;
  /** Why there's no fix, in plain words. */
  error: string | null;
}

/**
 * Ask the browser where we are. Never rejects: no permission, no GPS or a
 * timeout all come back as `fix: null` with a reason. Phones answer in a few
 * metres; laptops guess from Wi-Fi and can be hundreds of metres off.
 */
export function getLocation(timeoutMs = 12_000): Promise<LocationResult> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve({ fix: null, error: "This browser can't share its location" });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          fix: {
            lat: Number(pos.coords.latitude.toFixed(7)),
            lng: Number(pos.coords.longitude.toFixed(7)),
            accuracy_m: Math.round(pos.coords.accuracy || 0),
          },
          error: null,
        }),
      (err) =>
        resolve({
          fix: null,
          error:
            err.code === err.PERMISSION_DENIED
              ? "Location is blocked for SameBook — allow it in the browser's site settings"
              : err.code === err.TIMEOUT
                ? "Finding your location took too long"
                : "Your device couldn't find its location",
        }),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}

export const formatDistance = (m?: number | null) =>
  m === null || m === undefined ? "" : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;

const valid = (lat: number, lng: number) =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

/**
 * Coordinates from what an Admin pastes: a Google Maps link (…/@18.53,73.84,17z,
 * ?q=18.53,73.84, !3d18.53!4d73.84, ll=) or plain "18.5308, 73.8475".
 */
export function parseMapLink(text: string): { lat: number; lng: number } | null {
  const t = decodeURIComponent(String(text || "").trim());
  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|query|ll|center|destination)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/,
  ];
  for (const re of patterns) {
    const m = re.exec(t);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (valid(lat, lng)) return { lat, lng };
    }
  }
  return null;
}

/** A small OpenStreetMap preview around a pin (free, no key). */
export const osmEmbedUrl = (lat: number, lng: number, radiusM = 300) => {
  const d = Math.max(0.003, (radiusM * 3) / 111_000);
  const dl = d / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  return `https://www.openstreetmap.org/export/embed.html?bbox=${lng - dl},${lat - d},${lng + dl},${lat + d}&layer=mapnik&marker=${lat},${lng}`;
};

export const mapsLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;
