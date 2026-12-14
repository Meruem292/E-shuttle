export interface RouteStep {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
  type: string;
  modifier?: string;
  streetName?: string;
  location: [number, number]; // [lat, lng]
  coordIndex?: number; // Monotonic index along RouteResult.coordinates
}

export interface RouteResult {
  coordinates: [number, number][]; // [lat, lng] for Leaflet
  distanceKm: number;
  durationMinutes: number;
  steps: RouteStep[];
  fetchedAt?: number;
}

export interface NavigationProgress {
  snappedPoint: [number, number];
  distanceToRouteMeters: number;
  isOffRoute: boolean;
  traveledCoords: [number, number][];
  remainingCoords: [number, number][];
  currentStepIndex: number;
  nextStep: RouteStep | null;
  upcomingStep: RouteStep | null;
  distanceToNextStepMeters: number;
  remainingDistanceMeters: number;
  remainingDistanceKm: number;
  remainingDurationMinutes: number;
  routeHeadingDegrees: number | null;
}

const EARTH_RADIUS_METERS = 6371000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Great-circle distance in meters between two lat/lng coordinates.
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * DEG_TO_RAD) *
      Math.cos(lat2 * DEG_TO_RAD) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

/**
 * Compass bearing in degrees [0, 360) from point 1 to point 2 (0 = North, 90 = East).
 */
export function calculateBearingDegrees(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const deltaLambda = (lng2 - lng1) * DEG_TO_RAD;

  const y = Math.sin(deltaLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);

  const theta = Math.atan2(y, x);
  return ((theta * RAD_TO_DEG) + 360) % 360;
}

/**
 * Shortest-arc smoothing between two compass angles (0..360) so arrows never spin across 0/360.
 */
export function smoothHeadingDegrees(
  prevDeg: number | null | undefined,
  nextDeg: number,
  alpha: number = 0.4
): number {
  if (prevDeg === null || prevDeg === undefined || Number.isNaN(prevDeg)) {
    return ((nextDeg % 360) + 360) % 360;
  }
  let delta = ((nextDeg - prevDeg + 540) % 360) - 180;
  return ((prevDeg + delta * alpha) % 360 + 360) % 360;
}

/**
 * Format meters cleanly for turn-by-turn navigation banners (e.g. "45 m", "350 m", "1.4 km").
 */
export function formatNavDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return 'Now';
  if (meters < 20) return 'Now';
  if (meters < 100) return `${Math.round(meters / 5) * 5} m`;
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/**
 * Project point P onto segment A->B using local metric approximation.
 */
function projectOntoSegment(
  pLat: number,
  pLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): { lat: number; lng: number; t: number; distMeters: number } {
  const cosLat = Math.cos(pLat * DEG_TO_RAD);
  const ax = (aLng - pLng) * cosLat;
  const ay = aLat - pLat;
  const bx = (bLng - pLng) * cosLat;
  const by = bLat - pLat;

  const abx = bx - ax;
  const aby = by - ay;
  const abLenSq = abx * abx + aby * aby;

  let t = 0;
  if (abLenSq > 1e-16) {
    t = Math.max(0, Math.min(1, -(ax * abx + ay * aby) / abLenSq));
  }

  const projLat = aLat + (bLat - aLat) * t;
  const projLng = aLng + (bLng - aLng) * t;
  const distMeters = haversineDistanceMeters(pLat, pLng, projLat, projLng);

  return { lat: projLat, lng: projLng, t, distMeters };
}

/**
 * Attach monotonic coordinate indices to each maneuver step so turn advancement handles loops accurately.
 */
function indexStepsAlongCoordinates(
  coordinates: [number, number][],
  steps: RouteStep[]
): RouteStep[] {
  if (coordinates.length === 0 || steps.length === 0) return steps;

  let searchStart = 0;
  return steps.map((step, idx) => {
    if (idx === 0) {
      return { ...step, coordIndex: 0 };
    }
    if (idx === steps.length - 1) {
      return { ...step, coordIndex: coordinates.length - 1 };
    }

    let bestIdx = searchStart;
    let bestDist = Infinity;

    for (let i = searchStart; i < coordinates.length; i++) {
      const d = haversineDistanceMeters(
        step.location[0],
        step.location[1],
        coordinates[i][0],
        coordinates[i][1]
      );
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
      // Once we've found a very close match (< 12m) and start moving away, stop scanning
      if (bestDist < 12 && d > bestDist + 25) {
        break;
      }
    }

    searchStart = bestIdx;
    return { ...step, coordIndex: bestIdx };
  });
}

/**
 * Compute real-time Google Maps-style navigation progress along an active road route:
 * - Snaps the driver to the nearest road segment
 * - Splits route into traveled vs. remaining geometry
 * - Auto-advances turn-by-turn steps and computes live distance to next turn + ETA
 * - Detects off-route deviation (> threshold meters) to trigger automatic rerouting
 */
export function computeNavigationProgress(
  driverLat: number,
  driverLng: number,
  route: RouteResult,
  speedKmh?: number | null,
  offRouteThresholdMeters: number = 45
): NavigationProgress {
  const coords = route.coordinates;
  if (!coords || coords.length === 0) {
    return {
      snappedPoint: [driverLat, driverLng],
      distanceToRouteMeters: 0,
      isOffRoute: false,
      traveledCoords: [],
      remainingCoords: [[driverLat, driverLng]],
      currentStepIndex: 0,
      nextStep: route.steps[0] || null,
      upcomingStep: route.steps[1] || null,
      distanceToNextStepMeters: 0,
      remainingDistanceMeters: 0,
      remainingDistanceKm: 0,
      remainingDurationMinutes: 0,
      routeHeadingDegrees: null,
    };
  }

  if (coords.length === 1) {
    const dist = haversineDistanceMeters(driverLat, driverLng, coords[0][0], coords[0][1]);
    return {
      snappedPoint: coords[0],
      distanceToRouteMeters: dist,
      isOffRoute: dist > offRouteThresholdMeters,
      traveledCoords: [coords[0]],
      remainingCoords: [coords[0]],
      currentStepIndex: Math.max(0, route.steps.length - 1),
      nextStep: route.steps[route.steps.length - 1] || null,
      upcomingStep: null,
      distanceToNextStepMeters: Math.round(dist),
      remainingDistanceMeters: Math.round(dist),
      remainingDistanceKm: parseFloat((dist / 1000).toFixed(2)),
      remainingDurationMinutes: dist < 30 ? 0 : 1,
      routeHeadingDegrees: null,
    };
  }

  // 1. Find closest point along all road segments
  let bestSegmentIdx = 0;
  let bestDist = Infinity;
  let bestPoint: [number, number] = coords[0];
  let bestT = 0;

  for (let i = 0; i < coords.length - 1; i++) {
    const proj = projectOntoSegment(
      driverLat,
      driverLng,
      coords[i][0],
      coords[i][1],
      coords[i + 1][0],
      coords[i + 1][1]
    );
    if (proj.distMeters < bestDist) {
      bestDist = proj.distMeters;
      bestSegmentIdx = i;
      bestPoint = [proj.lat, proj.lng];
      bestT = proj.t;
    }
  }

  const isOffRoute = bestDist > offRouteThresholdMeters;

  // 2. Build trimmed traveled & remaining polylines
  const traveledCoords: [number, number][] = [
    ...coords.slice(0, bestSegmentIdx + 1),
    bestPoint,
  ];
  const remainingCoords: [number, number][] = [
    bestPoint,
    ...coords.slice(bestSegmentIdx + 1),
  ];

  // 3. Calculate road heading along current segment (useful fallback when stopped)
  const segStart = coords[bestSegmentIdx];
  const segEnd = coords[Math.min(bestSegmentIdx + 1, coords.length - 1)];
  const routeHeadingDegrees =
    haversineDistanceMeters(segStart[0], segStart[1], segEnd[0], segEnd[1]) > 0.5
      ? calculateBearingDegrees(segStart[0], segStart[1], segEnd[0], segEnd[1])
      : null;

  // 4. Precompute cumulative distances along remainingCoords for exact step distances
  let remainingDistanceMeters = 0;
  const remainingCumDist: number[] = [0]; // index 0 = bestPoint, index k (k>=1) = coords[bestSegmentIdx + k]
  for (let i = 1; i < remainingCoords.length; i++) {
    remainingDistanceMeters += haversineDistanceMeters(
      remainingCoords[i - 1][0],
      remainingCoords[i - 1][1],
      remainingCoords[i][0],
      remainingCoords[i][1]
    );
    remainingCumDist.push(remainingDistanceMeters);
  }

  // 5. Auto-advance maneuver step based on monotonic coordinate progress
  const currentProgressPos = bestSegmentIdx + bestT;
  const steps = route.steps || [];
  let activeStepIdx = 0;

  if (steps.length > 1) {
    // Pick the first upcoming maneuver ahead of the driver's snapped position
    activeStepIdx = steps.length - 1;
    for (let i = 1; i < steps.length; i++) {
      const stepCoordIdx = steps[i].coordIndex ?? i;
      // Compute distance from driver to this maneuver along the polyline
      const offsetInRemaining = stepCoordIdx - bestSegmentIdx;
      if (offsetInRemaining > 0) {
        const distToStep =
          remainingCumDist[Math.min(offsetInRemaining, remainingCumDist.length - 1)] ?? 0;
        // Advance past a maneuver once within 12m (except final arrival step)
        if (distToStep > 12 || i === steps.length - 1) {
          activeStepIdx = i;
          break;
        }
      } else if (i === steps.length - 1 && currentProgressPos < coords.length - 1) {
        activeStepIdx = i;
        break;
      }
    }
  }

  const nextStep = steps[activeStepIdx] || null;
  const upcomingStep = steps[activeStepIdx + 1] || null;

  let distanceToNextStepMeters = Math.round(remainingDistanceMeters);
  if (nextStep && typeof nextStep.coordIndex === 'number') {
    const offsetInRemaining = nextStep.coordIndex - bestSegmentIdx;
    if (offsetInRemaining <= 0) {
      distanceToNextStepMeters = Math.round(
        haversineDistanceMeters(driverLat, driverLng, nextStep.location[0], nextStep.location[1])
      );
    } else {
      distanceToNextStepMeters = Math.round(
        remainingCumDist[Math.min(offsetInRemaining, remainingCumDist.length - 1)] ??
          remainingDistanceMeters
      );
    }
  }

  // 6. Live ETA calculation blending OSRM road speed with current speed when moving
  const baseSpeedKmh =
    route.distanceKm > 0 && route.durationMinutes > 0
      ? Math.max(12, Math.min(45, (route.distanceKm / route.durationMinutes) * 60))
      : 22;
  const effectiveSpeedKmh =
    typeof speedKmh === 'number' && speedKmh >= 6 && speedKmh <= 65
      ? baseSpeedKmh * 0.65 + speedKmh * 0.35
      : baseSpeedKmh;

  const remainingDistanceKm = parseFloat((remainingDistanceMeters / 1000).toFixed(2));
  const remainingDurationMinutes =
    remainingDistanceMeters < 25
      ? 0
      : Math.max(1, Math.round(((remainingDistanceMeters / 1000) / effectiveSpeedKmh) * 60));

  return {
    snappedPoint: bestPoint,
    distanceToRouteMeters: Math.round(bestDist),
    isOffRoute,
    traveledCoords,
    remainingCoords,
    currentStepIndex: activeStepIdx,
    nextStep,
    upcomingStep,
    distanceToNextStepMeters,
    remainingDistanceMeters: Math.round(remainingDistanceMeters),
    remainingDistanceKm,
    remainingDurationMinutes,
    routeHeadingDegrees,
  };
}

// In-memory LRU-bounded cache for fast repeated route lookups
const routeCache = new Map<string, RouteResult>();
const MAX_CACHE_ENTRIES = 80;

export const fetchRoadRoute = async (
  startLat: number,
  startLng: number,
  endLat: number,
  endLng: number,
  options?: { bypassCache?: boolean }
): Promise<RouteResult> => {
  const cacheKey = `${startLat.toFixed(4)},${startLng.toFixed(4)}_${endLat.toFixed(4)},${endLng.toFixed(4)}`;
  if (!options?.bypassCache && routeCache.has(cacheKey)) {
    return routeCache.get(cacheKey)!;
  }

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${startLng},${startLat};${endLng},${endLat}?overview=full&geometries=geojson&steps=true`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`OSRM HTTP error ${response.status}`);
    }

    const data = await response.json();
    if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
      const route = data.routes[0];
      const rawCoords: [number, number][] = route.geometry.coordinates; // [lng, lat]
      const coordinates: [number, number][] = rawCoords.map(([lng, lat]) => [lat, lng]);

      const rawSteps: RouteStep[] = [];
      if (route.legs && route.legs.length > 0 && route.legs[0].steps) {
        route.legs[0].steps.forEach((st: any) => {
          const type = st.maneuver?.type || 'straight';
          const modifier = st.maneuver?.modifier || '';
          const street = st.name ? st.name : 'the road';
          let instruction = 'Continue straight';

          if (type === 'depart') {
            instruction = `Head ${modifier ? modifier : 'forward'} on ${street}`;
          } else if (type === 'arrive') {
            instruction =
              street && street !== 'the road'
                ? `Arrive at destination on ${street}`
                : 'Arrive at destination';
          } else if (type === 'turn' || type === 'end of road' || type === 'fork') {
            instruction = `Turn ${modifier ? modifier : ''} onto ${street}`.replace(/\s+/g, ' ');
          } else if (type === 'roundabout' || type === 'rotary') {
            const exit = st.maneuver?.exit ? `exit ${st.maneuver.exit}` : 'the exit';
            instruction = `At roundabout, take ${exit} onto ${street}`;
          } else if (type === 'merge') {
            instruction = `Merge ${modifier ? modifier : ''} onto ${street}`.replace(/\s+/g, ' ');
          } else if (street && street !== 'the road') {
            instruction = `Continue on ${street}`;
          }

          const loc: [number, number] = st.maneuver?.location
            ? [st.maneuver.location[1], st.maneuver.location[0]]
            : [startLat, startLng];

          rawSteps.push({
            instruction: instruction.trim(),
            distanceMeters: Math.round(st.distance || 0),
            durationSeconds: Math.round(st.duration || 0),
            type,
            modifier,
            streetName: st.name,
            location: loc,
          });
        });
      }

      const steps = indexStepsAlongCoordinates(coordinates, rawSteps);

      const result: RouteResult = {
        coordinates,
        distanceKm: parseFloat((route.distance / 1000).toFixed(2)),
        durationMinutes: Math.max(1, Math.round(route.duration / 60)),
        steps,
        fetchedAt: Date.now(),
      };

      if (routeCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = routeCache.keys().next().value;
        if (oldestKey) routeCache.delete(oldestKey);
      }
      routeCache.set(cacheKey, result);
      return result;
    }
  } catch (error) {
    console.warn('OSRM routing API error, falling back to interpolated path:', error);
  }

  // Fallback: Generate an interpolated multi-point road-like curve path if API is unreachable
  return generateFallbackRoadPath(startLat, startLng, endLat, endLng);
};

// Fallback path generator creates realistic intermediate waypoints along city grid
function generateFallbackRoadPath(
  startLat: number,
  startLng: number,
  endLat: number,
  endLng: number
): RouteResult {
  const stepsCount = 12;
  const coordinates: [number, number][] = [];

  // Create L-shaped / Manhattan grid curve to simulate city streets instead of straight line
  const midLat = endLat;
  const midLng = startLng;

  // Leg 1: Vertical
  for (let i = 0; i <= stepsCount / 2; i++) {
    const t = i / (stepsCount / 2);
    const lat = startLat + (midLat - startLat) * t;
    const lng = startLng;
    coordinates.push([lat, lng]);
  }

  // Leg 2: Horizontal
  for (let i = 1; i <= stepsCount / 2; i++) {
    const t = i / (stepsCount / 2);
    const lat = endLat;
    const lng = midLng + (endLng - midLng) * t;
    coordinates.push([lat, lng]);
  }

  const distMeters = haversineDistanceMeters(startLat, startLng, endLat, endLng) * 1.3;
  const distKm = parseFloat((distMeters / 1000).toFixed(2));

  const rawSteps: RouteStep[] = [
    {
      instruction: 'Head towards destination',
      distanceMeters: Math.round(distMeters / 2),
      durationSeconds: 120,
      type: 'depart',
      location: [startLat, startLng],
    },
    {
      instruction: 'Turn onto main road',
      distanceMeters: Math.round(distMeters / 2),
      durationSeconds: 120,
      type: 'turn',
      modifier: 'right',
      location: [midLat, midLng],
    },
    {
      instruction: 'Arrive at destination',
      distanceMeters: 0,
      durationSeconds: 0,
      type: 'arrive',
      location: [endLat, endLng],
    },
  ];

  const steps = indexStepsAlongCoordinates(coordinates, rawSteps);

  return {
    coordinates,
    distanceKm: distKm,
    durationMinutes: Math.max(1, Math.round((distKm / 20) * 60)), // ~20 km/h e-shuttle speed
    steps,
    fetchedAt: Date.now(),
  };
}
