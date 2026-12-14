import React, { useEffect, useRef, useState, useCallback } from 'react';
import L from 'leaflet';
import { LocationPoint, DriverProfile, ShuttleStation } from '../types';
import {
  fetchRoadRoute,
  computeNavigationProgress,
  calculateBearingDegrees,
  smoothHeadingDegrees,
  haversineDistanceMeters,
  formatNavDistance,
  RouteResult,
  RouteStep,
  NavigationProgress,
} from '../services/routingService';
import {
  Navigation,
  Compass,
  ArrowUp,
  CornerUpRight,
  CornerUpLeft,
  CheckCircle2,
  RotateCcw,
  Route as RouteIcon,
  LocateFixed,
} from 'lucide-react';
import { sanitizeVehicleInfo } from '../utils/sanitizeVehicle';

export interface RouteProgressSnapshot {
  remainingDistanceKm: number;
  remainingDurationMinutes: number;
  isRerouting: boolean;
  distanceToNextStepMeters: number;
}

interface MapViewProps {
  pickup?: LocationPoint | null;
  destination?: LocationPoint | null;
  driverLocation?: LocationPoint | null;
  customerLiveLocation?: LocationPoint | null;
  nearbyDrivers?: DriverProfile[];
  stations?: ShuttleStation[];
  onStationTag?: (station: ShuttleStation, type: 'pickup' | 'destination') => void;
  isSelectingLocation?: 'pickup' | 'destination' | null;
  onLocationSelect?: (lat: number, lng: number) => void;
  className?: string;
  center?: [number, number];
  zoom?: number;
  rideStatus?: string;
  showNavigationBanner?: boolean;
  navigationMode?: boolean;
  onRouteProgress?: (progress: RouteProgressSnapshot) => void;
}

type CameraMode = 'follow' | 'free' | 'overview';

const OFF_ROUTE_THRESHOLD_METERS = 45;
const REROUTE_COOLDOWN_MS = 6000;

export const MapView: React.FC<MapViewProps> = ({
  pickup,
  destination,
  driverLocation,
  customerLiveLocation,
  nearbyDrivers = [],
  stations = [],
  onStationTag,
  isSelectingLocation = null,
  onLocationSelect,
  className = 'h-full w-full',
  center = [14.5547, 121.0244],
  zoom = 14,
  rideStatus,
  showNavigationBanner = true,
  navigationMode = false,
  onRouteProgress,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);

  // Separated persistent Leaflet layers so live GPS updates NEVER clear stations or flicker
  const stationsGroupRef = useRef<L.LayerGroup | null>(null);
  const staticMarkersGroupRef = useRef<L.LayerGroup | null>(null);
  const turnDotsGroupRef = useRef<L.LayerGroup | null>(null);

  // Persistent route polylines updated in-place via setLatLngs()
  const routeTraveledRef = useRef<L.Polyline | null>(null);
  const routeCasingRef = useRef<L.Polyline | null>(null);
  const routeRemainingRef = useRef<L.Polyline | null>(null);

  // Persistent live GPS markers updated smoothly via requestAnimationFrame
  const driverMarkerRef = useRef<L.Marker | null>(null);
  const driverAccuracyCircleRef = useRef<L.Circle | null>(null);
  const driverAnimStateRef = useRef<{
    lat: number;
    lng: number;
    heading: number;
    rafId: number | null;
  }>({ lat: 0, lng: 0, heading: 0, rafId: null });
  const prevDriverCoordRef = useRef<{ lat: number; lng: number } | null>(null);
  const smoothedHeadingRef = useRef<number>(0);

  const customerMarkerRef = useRef<L.Marker | null>(null);
  const customerAccuracyCircleRef = useRef<L.Circle | null>(null);

  // Callback & state refs to prevent stale closures in Leaflet event listeners
  const onLocationSelectRef = useRef(onLocationSelect);
  const onStationTagRef = useRef(onStationTag);
  const isSelectingLocationRef = useRef(isSelectingLocation);
  const onRouteProgressRef = useRef(onRouteProgress);
  const isProgrammaticMoveRef = useRef<boolean>(false);

  useEffect(() => {
    onLocationSelectRef.current = onLocationSelect;
  }, [onLocationSelect]);

  useEffect(() => {
    onStationTagRef.current = onStationTag;
  }, [onStationTag]);

  useEffect(() => {
    isSelectingLocationRef.current = isSelectingLocation;
  }, [isSelectingLocation]);

  useEffect(() => {
    onRouteProgressRef.current = onRouteProgress;
  }, [onRouteProgress]);

  // Active routing & real-time navigation state
  const [activeRouteInfo, setActiveRouteInfo] = useState<RouteResult | null>(null);
  const activeRouteRef = useRef<RouteResult | null>(null);
  const [navProgress, setNavProgress] = useState<NavigationProgress | null>(null);
  const [manualStepPreviewIndex, setManualStepPreviewIndex] = useState<number | null>(null);
  const [isRouteLoading, setIsRouteLoading] = useState<boolean>(false);
  const [isRerouting, setIsRerouting] = useState<boolean>(false);
  const [cameraMode, setCameraMode] = useState<CameraMode>(navigationMode ? 'follow' : 'overview');
  const cameraModeRef = useRef<CameraMode>(navigationMode ? 'follow' : 'overview');

  const lastTargetKeyRef = useRef<string>('');
  const lastRerouteAtRef = useRef<number>(0);
  const isReroutingRef = useRef<boolean>(false);
  const hasFittedInitialBoundsRef = useRef<boolean>(false);

  const updateCameraMode = useCallback((mode: CameraMode) => {
    cameraModeRef.current = mode;
    setCameraMode(mode);
  }, []);

  // Determine whether an active driver navigation leg is underway
  const isPickupLeg =
    (rideStatus === 'DRIVER_ASSIGNED' ||
      rideStatus === 'DRIVER_ARRIVING' ||
      rideStatus === 'DRIVER_ARRIVED') &&
    !!driverLocation &&
    !!pickup;
  const isDropoffLeg = rideStatus === 'RIDE_STARTED' && !!driverLocation && !!destination;
  const isLiveDriverLeg = isPickupLeg || isDropoffLeg;

  // Helper to build the rotating Google Maps-style directional navigation puck HTML
  const buildDriverChevronHtml = (headingDeg: number, isNav: boolean) => `
    <div class="relative flex items-center justify-center w-11 h-11">
      <div class="absolute inset-0 rounded-full ${isNav ? 'bg-[#2563EB]/20' : 'bg-[#0D47A1]/15'}"></div>
      <div
        data-nav-chevron="true"
        style="transform: rotate(${Math.round(headingDeg)}deg); transition: transform 180ms linear;"
        class="relative w-9 h-9 rounded-full bg-white border-[3px] border-[#1D4ED8] shadow-xl flex items-center justify-center"
      >
        <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M12 2.5L20 20.5L12 16.5L4 20.5L12 2.5Z" fill="#1D4ED8" stroke="#1D4ED8" stroke-width="1.2" stroke-linejoin="round"/>
        </svg>
      </div>
    </div>
  `;

  // Helper to update driver marker rotation directly on DOM for smooth 60fps rotation
  const applyDriverMarkerHeading = (headingDeg: number) => {
    const el = driverMarkerRef.current?.getElement();
    if (!el) return;
    const chevronEl = el.querySelector('[data-nav-chevron="true"]') as HTMLElement | null;
    if (chevronEl) {
      chevronEl.style.transform = `rotate(${Math.round(headingDeg)}deg)`;
    }
  };

  // Helper to render/update the 3 route polylines in-place without clearing stations
  const syncPolylinesOnMap = useCallback(
    (
      traveled: [number, number][],
      remaining: [number, number][],
      steps: RouteStep[],
      activeStepIdx: number
    ) => {
      const map = mapInstanceRef.current;
      const turnDots = turnDotsGroupRef.current;
      if (!map || !turnDots) return;

      // 1. Traveled faded trail behind the driver
      if (traveled.length >= 2) {
        if (!routeTraveledRef.current) {
          routeTraveledRef.current = L.polyline(traveled, {
            color: '#94A3B8',
            weight: 5,
            opacity: 0.65,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(map);
        } else {
          routeTraveledRef.current.setLatLngs(traveled);
        }
      } else if (routeTraveledRef.current) {
        routeTraveledRef.current.remove();
        routeTraveledRef.current = null;
      }

      // 2. Remaining active route (dark navy casing + vibrant Google Maps navigation blue)
      if (remaining.length >= 2) {
        if (!routeCasingRef.current) {
          routeCasingRef.current = L.polyline(remaining, {
            color: '#1E3A8A',
            weight: 9,
            opacity: 0.88,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(map);
        } else {
          routeCasingRef.current.setLatLngs(remaining);
        }

        if (!routeRemainingRef.current) {
          routeRemainingRef.current = L.polyline(remaining, {
            color: '#2563EB',
            weight: 5.5,
            opacity: 0.98,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(map);
        } else {
          routeRemainingRef.current.setLatLngs(remaining);
        }
      } else {
        if (routeCasingRef.current) {
          routeCasingRef.current.remove();
          routeCasingRef.current = null;
        }
        if (routeRemainingRef.current) {
          routeRemainingRef.current.remove();
          routeRemainingRef.current = null;
        }
      }

      // 3. Upcoming turn waypoint dots only
      turnDots.clearLayers();
      steps.forEach((step, idx) => {
        if (idx < activeStepIdx) return;
        if (step.type === 'turn' || step.type === 'roundabout' || step.type === 'rotary' || step.type === 'fork') {
          L.circleMarker(step.location, {
            radius: idx === activeStepIdx ? 5.5 : 4,
            color: '#1E3A8A',
            fillColor: '#FFFFFF',
            fillOpacity: 1,
            weight: 2.5,
          }).addTo(turnDots);
        }
      });
    },
    []
  );

  const clearRouteLayers = useCallback(() => {
    if (routeTraveledRef.current) {
      routeTraveledRef.current.remove();
      routeTraveledRef.current = null;
    }
    if (routeCasingRef.current) {
      routeCasingRef.current.remove();
      routeCasingRef.current = null;
    }
    if (routeRemainingRef.current) {
      routeRemainingRef.current.remove();
      routeRemainingRef.current = null;
    }
    turnDotsGroupRef.current?.clearLayers();
  }, []);

  // Safe programmatic camera move helper (prevents dragstart/movestart from cancelling follow mode)
  const moveMapProgrammatically = useCallback((fn: (map: L.Map) => void) => {
    const map = mapInstanceRef.current;
    if (!map) return;
    isProgrammaticMoveRef.current = true;
    fn(map);
    window.setTimeout(() => {
      isProgrammaticMoveRef.current = false;
    }, 350);
  }, []);

  // 1. Initialize Leaflet Map once
  useEffect(() => {
    if (!mapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      const map = L.map(mapContainerRef.current, {
        center: L.latLng(center[0], center[1]),
        zoom,
        zoomControl: false,
      });

      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
      }).addTo(map);

      map.on('click', (e: L.LeafletMouseEvent) => {
        if (onLocationSelectRef.current) {
          onLocationSelectRef.current(e.latlng.lat, e.latlng.lng);
        }
      });

      // Pause auto-follow immediately whenever the user drags the map by hand
      map.on('dragstart', () => {
        if (!isProgrammaticMoveRef.current && cameraModeRef.current === 'follow') {
          updateCameraMode('free');
        }
      });

      stationsGroupRef.current = L.layerGroup().addTo(map);
      staticMarkersGroupRef.current = L.layerGroup().addTo(map);
      turnDotsGroupRef.current = L.layerGroup().addTo(map);
      mapInstanceRef.current = map;

      setTimeout(() => {
        mapInstanceRef.current?.invalidateSize();
      }, 150);
    }

    const handleResize = () => {
      mapInstanceRef.current?.invalidateSize();
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      if (driverAnimStateRef.current.rafId !== null) {
        cancelAnimationFrame(driverAnimStateRef.current.rafId);
      }
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  // Expose global window helper for station popup buttons
  useEffect(() => {
    (window as any).__tagStationHelper = (stationId: string, type: 'pickup' | 'destination') => {
      const st = stations.find((s) => s.id === stationId);
      if (st && onStationTagRef.current) {
        onStationTagRef.current(st, type);
      }
    };
    return () => {
      delete (window as any).__tagStationHelper;
    };
  }, [stations]);

  // 2. Render Stations Layer (ONLY re-runs when stations or selected pickup/destination change)
  useEffect(() => {
    const stationsGroup = stationsGroupRef.current;
    const map = mapInstanceRef.current;
    if (!stationsGroup || !map) return;

    stationsGroup.clearLayers();
    const stationBounds: [number, number][] = [];

    if (stations && stations.length > 0) {
      stations.forEach((st) => {
        if (!st.latitude || !st.longitude || st.isActive === false) return;

        const isSelectedPickup =
          pickup &&
          Math.abs(pickup.latitude - st.latitude) < 0.0001 &&
          Math.abs(pickup.longitude - st.longitude) < 0.0001;
        const isSelectedDest =
          destination &&
          Math.abs(destination.latitude - st.latitude) < 0.0001 &&
          Math.abs(destination.longitude - st.longitude) < 0.0001;

        const pinBorder = isSelectedPickup
          ? 'border-emerald-400 ring-2 ring-emerald-500 bg-emerald-700'
          : isSelectedDest
          ? 'border-purple-400 ring-2 ring-purple-500 bg-purple-700'
          : 'border-white bg-[#0D47A1]';

        const allowsPickup = st.allowedType !== 'dropoff_only' && st.allowPickup !== false;
        const allowsDropoff = st.allowedType !== 'pickup_only' && st.allowDropoff !== false;

        const stationDivIcon = L.divIcon({
          className: 'custom-station-pin',
          html: `
            <div class="flex items-center gap-1.5 ${pinBorder} text-white font-black text-[9px] px-2.5 py-1 rounded-full border-2 shadow-lg uppercase tracking-wider whitespace-nowrap cursor-pointer hover:scale-105 transition-transform">
              <span class="w-1.5 h-1.5 ${allowsDropoff && !allowsPickup ? 'bg-amber-300' : 'bg-emerald-400'} rounded-full"></span>
              <span>${st.name}</span>
              ${allowsDropoff && !allowsPickup ? '<span class="text-[8px] bg-amber-400/30 px-1 rounded">Drop</span>' : ''}
            </div>
          `,
          iconSize: [120, 24],
          iconAnchor: [60, 24],
        });

        const stMarker = L.marker([st.latitude, st.longitude], { icon: stationDivIcon });

        stMarker.on('click', (e) => {
          if (isSelectingLocationRef.current === 'destination' && allowsDropoff) {
            L.DomEvent.stopPropagation(e);
            if (onStationTagRef.current) {
              onStationTagRef.current(st, 'destination');
            } else if (onLocationSelectRef.current) {
              onLocationSelectRef.current(st.latitude, st.longitude);
            }
            return;
          }
          if (isSelectingLocationRef.current === 'pickup' && allowsPickup) {
            L.DomEvent.stopPropagation(e);
            if (onStationTagRef.current) {
              onStationTagRef.current(st, 'pickup');
            } else if (onLocationSelectRef.current) {
              onLocationSelectRef.current(st.latitude, st.longitude);
            }
            return;
          }
        });

        const popupContent = `
          <div class="p-1.5 space-y-2 max-w-xs text-left">
            <div>
              <div class="flex items-center justify-between gap-1">
                <div class="flex items-center gap-1">
                  <span class="w-2 h-2 rounded-full ${st.isActive ? 'bg-emerald-500' : 'bg-slate-400'}"></span>
                  <b class="text-xs text-[#0D47A1] font-black">${st.name}</b>
                </div>
                <span class="text-[8px] font-black uppercase px-1.5 py-0.5 rounded bg-blue-100 text-[#0D47A1]">
                  ${!allowsPickup && allowsDropoff ? 'Drop-off Only' : allowsPickup && !allowsDropoff ? 'Pick-up Only' : 'Pick & Drop'}
                </span>
              </div>
              <p class="text-[10px] text-slate-600 mt-0.5">${st.address}</p>
              <div class="text-[9px] text-[#0D47A1] font-bold mt-1">Catchment Radius: ${st.radiusMeters || 200}m</div>
              ${st.description ? `<p class="text-[9px] text-slate-500 italic mt-0.5">${st.description}</p>` : ''}
            </div>
            <div class="flex items-center gap-1.5 pt-1 border-t border-slate-200">
              ${
                allowsPickup
                  ? `
                <button
                  onclick="window.__tagStationHelper && window.__tagStationHelper('${st.id}', 'pickup')"
                  class="flex-1 py-1.5 px-2 bg-[#2196F3] hover:bg-[#1E88E5] text-white rounded-lg text-[9px] font-black uppercase tracking-wider shadow-sm cursor-pointer text-center"
                >
                  Set Pick-up
                </button>
              `
                  : ''
              }
              ${
                allowsDropoff
                  ? `
                <button
                  onclick="window.__tagStationHelper && window.__tagStationHelper('${st.id}', 'destination')"
                  class="flex-1 py-1.5 px-2 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-lg text-[9px] font-black uppercase tracking-wider shadow-sm cursor-pointer text-center"
                >
                  Set Drop-off
                </button>
              `
                  : ''
              }
            </div>
          </div>
        `;

        stMarker.bindPopup(popupContent);
        stMarker.addTo(stationsGroup);

        L.circle([st.latitude, st.longitude], {
          radius: st.radiusMeters || 200,
          color: '#0D47A1',
          fillColor: allowsDropoff && !allowsPickup ? '#9C27B0' : '#2196F3',
          fillOpacity: 0.08,
          weight: 1,
          dashArray: '3, 3',
        }).addTo(stationsGroup);

        stationBounds.push([st.latitude, st.longitude]);
      });
    }

    if (
      !hasFittedInitialBoundsRef.current &&
      stationBounds.length > 0 &&
      !pickup &&
      !destination &&
      !driverLocation
    ) {
      hasFittedInitialBoundsRef.current = true;
      moveMapProgrammatically((m) => {
        m.fitBounds(stationBounds, { padding: [45, 45], maxZoom: 16 });
      });
    }
  }, [stations, pickup?.latitude, pickup?.longitude, destination?.latitude, destination?.longitude, moveMapProgrammatically]);

  // 3. Render Static Markers Layer (Pickup, Destination, Nearby Drivers)
  useEffect(() => {
    const markersGroup = staticMarkersGroupRef.current;
    if (!markersGroup) return;

    markersGroup.clearLayers();

    if (pickup) {
      const pickupIcon = L.divIcon({
        className: 'custom-map-icon',
        html: `
          <div class="flex items-center gap-1.5 bg-[#0F766E] text-white font-black text-[10px] px-2.5 py-1 rounded-full border-2 border-white shadow-xl uppercase tracking-wider whitespace-nowrap">
            <span class="w-2 h-2 bg-white rounded-full"></span>
            PICKUP
          </div>
        `,
        iconSize: [80, 26],
        iconAnchor: [40, 26],
      });
      L.marker([pickup.latitude, pickup.longitude], { icon: pickupIcon })
        .bindPopup(`<b>Pickup Point</b><br/>${pickup.address}`)
        .addTo(markersGroup);
    }

    if (destination) {
      const destinationIcon = L.divIcon({
        className: 'custom-map-icon',
        html: `
          <div class="flex items-center gap-1 bg-[#0D47A1] text-white font-black text-[10px] px-2.5 py-1 rounded-full border-2 border-white shadow-xl uppercase tracking-wider whitespace-nowrap">
            DROP-OFF
          </div>
        `,
        iconSize: [86, 26],
        iconAnchor: [43, 26],
      });
      L.marker([destination.latitude, destination.longitude], { icon: destinationIcon })
        .bindPopup(`<b>Destination</b><br/>${destination.address}`)
        .addTo(markersGroup);
    }

    if (nearbyDrivers && nearbyDrivers.length > 0) {
      nearbyDrivers.forEach((dr) => {
        if (dr.currentLocation) {
          const nearbyHeading =
            typeof dr.currentLocation.heading === 'number' ? dr.currentLocation.heading : 0;
          const nearbyIcon = L.divIcon({
            className: 'custom-map-icon',
            html: `
              <div class="relative flex items-center gap-1 bg-white border-2 border-[#2563EB] text-[#0D47A1] font-extrabold text-[9px] px-2.5 py-1 rounded-full shadow-lg whitespace-nowrap">
                <span style="display:inline-block;transform:rotate(${Math.round(nearbyHeading)}deg)" class="text-[#2563EB] text-[10px]">▲</span>
                <span>E-SHUTTLE</span>
              </div>
            `,
            iconSize: [88, 26],
            iconAnchor: [44, 13],
          });
          L.marker([dr.currentLocation.latitude, dr.currentLocation.longitude], {
            icon: nearbyIcon,
          })
            .bindPopup(`<b>${dr.fullName}</b><br/>${sanitizeVehicleInfo(dr.vehicleInfo)}`)
            .addTo(markersGroup);
        }
      });
    }
  }, [
    pickup?.latitude,
    pickup?.longitude,
    pickup?.address,
    destination?.latitude,
    destination?.longitude,
    destination?.address,
    nearbyDrivers,
  ]);

  // 4. Persistent Live Rider Phone GPS Dot (shows live moving rider phone pin on both Driver & Rider maps)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (!customerLiveLocation?.latitude || !customerLiveLocation?.longitude) {
      if (customerMarkerRef.current) {
        customerMarkerRef.current.remove();
        customerMarkerRef.current = null;
      }
      if (customerAccuracyCircleRef.current) {
        customerAccuracyCircleRef.current.remove();
        customerAccuracyCircleRef.current = null;
      }
      return;
    }

    const { latitude, longitude, accuracy } = customerLiveLocation;
    const clampedAccuracy =
      typeof accuracy === 'number' && accuracy > 5 ? Math.min(accuracy, 80) : 18;

    if (!customerAccuracyCircleRef.current) {
      customerAccuracyCircleRef.current = L.circle([latitude, longitude], {
        radius: clampedAccuracy,
        color: '#2563EB',
        fillColor: '#3B82F6',
        fillOpacity: 0.14,
        weight: 1,
        interactive: false,
      }).addTo(map);
    } else {
      customerAccuracyCircleRef.current.setLatLng([latitude, longitude]);
      customerAccuracyCircleRef.current.setRadius(clampedAccuracy);
    }

    if (!customerMarkerRef.current) {
      const riderDotIcon = L.divIcon({
        className: 'custom-rider-live-gps',
        html: `
          <div class="relative flex flex-col items-center">
            <div class="relative flex items-center justify-center w-6 h-6">
              <span class="absolute inset-0 rounded-full bg-[#2563EB]/35 animate-ping"></span>
              <span class="relative w-4 h-4 rounded-full bg-[#2563EB] border-[2.5px] border-white shadow-md"></span>
            </div>
            ${
              navigationMode
                ? '<span class="mt-0.5 bg-[#0D47A1] text-white text-[9px] font-extrabold px-1.5 py-0.5 rounded-md shadow-md whitespace-nowrap">RIDER GPS</span>'
                : ''
            }
          </div>
        `,
        iconSize: [74, navigationMode ? 42 : 24],
        iconAnchor: [37, 12],
      });

      customerMarkerRef.current = L.marker([latitude, longitude], {
        icon: riderDotIcon,
        zIndexOffset: 600,
      })
        .bindPopup(
          navigationMode
            ? '<b>Rider Live Phone GPS</b><br/>Real-time rider location'
            : '<b>Your Live Phone GPS</b>'
        )
        .addTo(map);
    } else {
      customerMarkerRef.current.setLatLng([latitude, longitude]);
    }
  }, [
    customerLiveLocation?.latitude,
    customerLiveLocation?.longitude,
    customerLiveLocation?.accuracy,
    navigationMode,
  ]);

  // 5. Fetch OSRM Road Route ONLY when the active navigation leg or endpoints change
  const loadActiveRoute = useCallback(
    async (
      startLat: number,
      startLng: number,
      endLat: number,
      endLng: number,
      options?: { isReroute?: boolean; fitCamera?: boolean }
    ) => {
      if (options?.isReroute) {
        isReroutingRef.current = true;
        setIsRerouting(true);
      } else {
        setIsRouteLoading(true);
      }

      try {
        const routeResult = await fetchRoadRoute(startLat, startLng, endLat, endLng, {
          bypassCache: options?.isReroute,
        });

        activeRouteRef.current = routeResult;
        setActiveRouteInfo(routeResult);
        setManualStepPreviewIndex(null);

        if (driverLocation && isLiveDriverLeg) {
          const progress = computeNavigationProgress(
            driverLocation.latitude,
            driverLocation.longitude,
            routeResult,
            driverLocation.speedKmh,
            OFF_ROUTE_THRESHOLD_METERS
          );
          setNavProgress(progress);
          syncPolylinesOnMap(
            progress.traveledCoords,
            progress.remainingCoords,
            routeResult.steps,
            progress.currentStepIndex
          );
          onRouteProgressRef.current?.({
            remainingDistanceKm: progress.remainingDistanceKm,
            remainingDurationMinutes: progress.remainingDurationMinutes,
            isRerouting: false,
            distanceToNextStepMeters: progress.distanceToNextStepMeters,
          });
        } else {
          setNavProgress(null);
          syncPolylinesOnMap([], routeResult.coordinates, routeResult.steps, 0);
        }

        // Camera framing on fresh route load
        if (options?.fitCamera && routeResult.coordinates.length > 0) {
          if (navigationMode && isLiveDriverLeg && driverLocation) {
            updateCameraMode('follow');
            moveMapProgrammatically((m) => {
              m.setView([driverLocation.latitude, driverLocation.longitude], 17, {
                animate: true,
                duration: 0.6,
              });
            });
          } else {
            const boundsPoints: [number, number][] = [...routeResult.coordinates];
            if (pickup) boundsPoints.push([pickup.latitude, pickup.longitude]);
            if (destination) boundsPoints.push([destination.latitude, destination.longitude]);
            if (driverLocation) boundsPoints.push([driverLocation.latitude, driverLocation.longitude]);
            moveMapProgrammatically((m) => {
              m.fitBounds(boundsPoints, { padding: [55, 55], maxZoom: 17 });
            });
          }
        }
      } catch (err) {
        console.error('Failed to load road route:', err);
      } finally {
        setIsRouteLoading(false);
        isReroutingRef.current = false;
        setIsRerouting(false);
      }
    },
    [
      driverLocation,
      isLiveDriverLeg,
      navigationMode,
      pickup,
      destination,
      syncPolylinesOnMap,
      updateCameraMode,
      moveMapProgrammatically,
    ]
  );

  // Trigger fresh route whenever the active leg (pickup vs dropoff vs preview) or endpoint changes
  useEffect(() => {
    let routeStart: LocationPoint | null = null;
    let routeEnd: LocationPoint | null = null;
    let targetKey = '';

    if (isPickupLeg && driverLocation && pickup) {
      routeStart = driverLocation;
      routeEnd = pickup;
      targetKey = `pickup:${pickup.latitude.toFixed(5)},${pickup.longitude.toFixed(5)}`;
    } else if (isDropoffLeg && driverLocation && destination) {
      routeStart = driverLocation;
      routeEnd = destination;
      targetKey = `dropoff:${destination.latitude.toFixed(5)},${destination.longitude.toFixed(5)}`;
    } else if (pickup && destination) {
      routeStart = pickup;
      routeEnd = destination;
      targetKey = `preview:${pickup.latitude.toFixed(5)},${pickup.longitude.toFixed(5)}->${destination.latitude.toFixed(5)},${destination.longitude.toFixed(5)}`;
    }

    if (!routeStart || !routeEnd) {
      lastTargetKeyRef.current = '';
      activeRouteRef.current = null;
      setActiveRouteInfo(null);
      setNavProgress(null);
      clearRouteLayers();
      return;
    }

    // Only fetch a fresh OSRM route when the leg or endpoint actually changed (or we have no route yet)
    if (targetKey !== lastTargetKeyRef.current || !activeRouteRef.current) {
      lastTargetKeyRef.current = targetKey;
      lastRerouteAtRef.current = Date.now();
      loadActiveRoute(
        routeStart.latitude,
        routeStart.longitude,
        routeEnd.latitude,
        routeEnd.longitude,
        { fitCamera: true }
      );
    }
  }, [
    isPickupLeg,
    isDropoffLeg,
    pickup?.latitude,
    pickup?.longitude,
    destination?.latitude,
    destination?.longitude,
    driverLocation !== null,
    loadActiveRoute,
    clearRouteLayers,
  ]);

  // 6. Real-Time Driver Phone GPS Update: Smooth Marker Glide + Heading Arrow + Polyline Trimming + Auto-Reroute + Auto-Follow Camera
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (!driverLocation?.latitude || !driverLocation?.longitude) {
      if (driverMarkerRef.current) {
        driverMarkerRef.current.remove();
        driverMarkerRef.current = null;
      }
      if (driverAccuracyCircleRef.current) {
        driverAccuracyCircleRef.current.remove();
        driverAccuracyCircleRef.current = null;
      }
      prevDriverCoordRef.current = null;
      return;
    }

    const targetLat = driverLocation.latitude;
    const targetLng = driverLocation.longitude;

    // 6a. Real-time navigation progress along active route (trim polyline, advance turns, detect off-route)
    let computedProgress: NavigationProgress | null = null;
    if (isLiveDriverLeg && activeRouteRef.current) {
      computedProgress = computeNavigationProgress(
        targetLat,
        targetLng,
        activeRouteRef.current,
        driverLocation.speedKmh,
        OFF_ROUTE_THRESHOLD_METERS
      );
      setNavProgress(computedProgress);
      syncPolylinesOnMap(
        computedProgress.traveledCoords,
        computedProgress.remainingCoords,
        activeRouteRef.current.steps,
        computedProgress.currentStepIndex
      );

      onRouteProgressRef.current?.({
        remainingDistanceKm: computedProgress.remainingDistanceKm,
        remainingDurationMinutes: computedProgress.remainingDurationMinutes,
        isRerouting: isReroutingRef.current,
        distanceToNextStepMeters: computedProgress.distanceToNextStepMeters,
      });

      // Automatic off-route rerouting (just like Google Maps when driver takes a detour)
      const activeTarget = isPickupLeg ? pickup : isDropoffLeg ? destination : null;
      const now = Date.now();
      if (
        computedProgress.isOffRoute &&
        activeTarget &&
        !isReroutingRef.current &&
        now - lastRerouteAtRef.current >= REROUTE_COOLDOWN_MS
      ) {
        lastRerouteAtRef.current = now;
        loadActiveRoute(
          targetLat,
          targetLng,
          activeTarget.latitude,
          activeTarget.longitude,
          { isReroute: true, fitCamera: false }
        );
      }
    }

    // 6b. Compute smooth heading (native phone GPS course -> movement bearing -> road tangent)
    let rawHeading: number | null = null;
    const hasNativeHeading =
      typeof driverLocation.heading === 'number' &&
      !Number.isNaN(driverLocation.heading) &&
      driverLocation.heading >= 0;
    const isMovingBySpeed =
      typeof driverLocation.speedKmh === 'number' && driverLocation.speedKmh >= 3;

    if (hasNativeHeading && isMovingBySpeed) {
      rawHeading = driverLocation.heading!;
    } else if (prevDriverCoordRef.current) {
      const movedMeters = haversineDistanceMeters(
        prevDriverCoordRef.current.lat,
        prevDriverCoordRef.current.lng,
        targetLat,
        targetLng
      );
      if (movedMeters >= 2.5) {
        rawHeading = calculateBearingDegrees(
          prevDriverCoordRef.current.lat,
          prevDriverCoordRef.current.lng,
          targetLat,
          targetLng
        );
      }
    }

    if (rawHeading === null && computedProgress?.routeHeadingDegrees !== null && computedProgress?.routeHeadingDegrees !== undefined) {
      rawHeading = computedProgress.routeHeadingDegrees;
    } else if (rawHeading === null && hasNativeHeading) {
      rawHeading = driverLocation.heading!;
    }

    const nextHeading =
      rawHeading !== null
        ? smoothHeadingDegrees(smoothedHeadingRef.current, rawHeading, 0.45)
        : smoothedHeadingRef.current;
    smoothedHeadingRef.current = nextHeading;
    prevDriverCoordRef.current = { lat: targetLat, lng: targetLng };

    // 6c. Snap visual position lightly to road when very close (< 12m) for Google Maps smoothness
    const displayLat =
      computedProgress && !computedProgress.isOffRoute && computedProgress.distanceToRouteMeters <= 12
        ? computedProgress.snappedPoint[0]
        : targetLat;
    const displayLng =
      computedProgress && !computedProgress.isOffRoute && computedProgress.distanceToRouteMeters <= 12
        ? computedProgress.snappedPoint[1]
        : targetLng;

    // 6d. Accuracy halo
    const clampedAcc =
      typeof driverLocation.accuracy === 'number' && driverLocation.accuracy > 5
        ? Math.min(driverLocation.accuracy, 70)
        : 16;

    if (!driverAccuracyCircleRef.current) {
      driverAccuracyCircleRef.current = L.circle([displayLat, displayLng], {
        radius: clampedAcc,
        color: '#2563EB',
        fillColor: '#3B82F6',
        fillOpacity: 0.12,
        weight: 1,
        interactive: false,
      }).addTo(map);
    } else {
      driverAccuracyCircleRef.current.setLatLng([displayLat, displayLng]);
      driverAccuracyCircleRef.current.setRadius(clampedAcc);
    }

    // 6e. Create or smoothly glide persistent directional navigation chevron
    if (!driverMarkerRef.current) {
      const chevronIcon = L.divIcon({
        className: 'custom-driver-nav-chevron',
        html: buildDriverChevronHtml(nextHeading, navigationMode),
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      });

      driverMarkerRef.current = L.marker([displayLat, displayLng], {
        icon: chevronIcon,
        zIndexOffset: 900,
      })
        .bindPopup('<b>Live E-Shuttle Phone GPS</b>')
        .addTo(map);

      driverAnimStateRef.current = {
        lat: displayLat,
        lng: displayLng,
        heading: nextHeading,
        rafId: null,
      };

      // Initial focus on driver when opening map in navigation mode
      if (navigationMode && cameraModeRef.current === 'follow') {
        moveMapProgrammatically((m) => {
          m.setView([displayLat, displayLng], Math.max(m.getZoom(), 17), {
            animate: true,
            duration: 0.5,
          });
        });
      }
    } else {
      const anim = driverAnimStateRef.current;
      if (anim.rafId !== null) {
        cancelAnimationFrame(anim.rafId);
        anim.rafId = null;
      }

      const startLat = anim.lat;
      const startLng = anim.lng;
      const startHeading = anim.heading;
      const headingDelta = ((nextHeading - startHeading + 540) % 360) - 180;
      const startTime = performance.now();
      const durationMs = 450;

      const stepAnimation = (nowTime: number) => {
        const rawT = Math.min(1, (nowTime - startTime) / durationMs);
        // Smooth ease-out cubic
        const t = 1 - Math.pow(1 - rawT, 3);
        const curLat = startLat + (displayLat - startLat) * t;
        const curLng = startLng + (displayLng - startLng) * t;
        const curHeading = ((startHeading + headingDelta * t) % 360 + 360) % 360;

        anim.lat = curLat;
        anim.lng = curLng;
        anim.heading = curHeading;

        driverMarkerRef.current?.setLatLng([curLat, curLng]);
        applyDriverMarkerHeading(curHeading);

        if (rawT < 1) {
          anim.rafId = requestAnimationFrame(stepAnimation);
        } else {
          anim.rafId = null;
        }
      };

      anim.rafId = requestAnimationFrame(stepAnimation);

      // 6f. Auto-Follow Camera Lock (keeps driver centered smoothly without resetting zoom)
      if (cameraModeRef.current === 'follow') {
        moveMapProgrammatically((m) => {
          const targetZoom = navigationMode ? Math.max(m.getZoom(), 17) : Math.max(m.getZoom(), 16);
          m.setView([displayLat, displayLng], targetZoom, {
            animate: true,
            duration: 0.45,
          });
        });
      }
    }
  }, [
    driverLocation?.latitude,
    driverLocation?.longitude,
    driverLocation?.heading,
    driverLocation?.speedKmh,
    driverLocation?.accuracy,
    isLiveDriverLeg,
    isPickupLeg,
    isDropoffLeg,
    pickup,
    destination,
    navigationMode,
    syncPolylinesOnMap,
    loadActiveRoute,
    moveMapProgrammatically,
  ]);

  // Camera action: Re-center & re-engage Google Maps Auto-Follow lock
  const handleRecenter = () => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (driverLocation) {
      updateCameraMode('follow');
      moveMapProgrammatically((m) => {
        m.setView([driverLocation.latitude, driverLocation.longitude], navigationMode ? 17 : 16, {
          animate: true,
          duration: 0.5,
        });
      });
    } else if (customerLiveLocation) {
      updateCameraMode('follow');
      moveMapProgrammatically((m) => {
        m.setView([customerLiveLocation.latitude, customerLiveLocation.longitude], 16, {
          animate: true,
          duration: 0.5,
        });
      });
    } else if (pickup) {
      moveMapProgrammatically((m) => {
        m.setView([pickup.latitude, pickup.longitude], 16, { animate: true, duration: 0.5 });
      });
    } else if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition((pos) => {
        moveMapProgrammatically((m) => {
          m.setView([pos.coords.latitude, pos.coords.longitude], 16, {
            animate: true,
            duration: 0.5,
          });
        });
      });
    } else {
      moveMapProgrammatically((m) => {
        m.setView(center, zoom, { animate: true });
      });
    }
  };

  // Camera action: Toggle full-route Overview vs Follow Navigation
  const handleToggleOverview = () => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (cameraMode === 'overview' && driverLocation) {
      handleRecenter();
      return;
    }

    const coordsToFit: [number, number][] =
      navProgress?.remainingCoords && navProgress.remainingCoords.length > 1
        ? [...navProgress.remainingCoords]
        : activeRouteInfo?.coordinates
        ? [...activeRouteInfo.coordinates]
        : [];

    if (driverLocation) coordsToFit.push([driverLocation.latitude, driverLocation.longitude]);
    if (pickup && !isDropoffLeg) coordsToFit.push([pickup.latitude, pickup.longitude]);
    if (destination && !isPickupLeg) coordsToFit.push([destination.latitude, destination.longitude]);
    if (customerLiveLocation) {
      coordsToFit.push([customerLiveLocation.latitude, customerLiveLocation.longitude]);
    }

    if (coordsToFit.length > 0) {
      updateCameraMode('overview');
      moveMapProgrammatically((m) => {
        m.fitBounds(coordsToFit, { padding: [60, 60], maxZoom: 17 });
      });
    }
  };

  // Helper to render turn maneuver icon
  const renderTurnIcon = (step?: RouteStep | null) => {
    if (isRerouting) return <RotateCcw className="w-6 h-6 text-white animate-spin" />;
    if (!step) return <Navigation className="w-6 h-6 text-white" />;
    const mod = (step.modifier || '').toLowerCase();
    const type = (step.type || '').toLowerCase();

    if (type.includes('arrive')) return <CheckCircle2 className="w-6 h-6 text-white" />;
    if (mod.includes('uturn')) return <RotateCcw className="w-6 h-6 text-white" />;
    if (mod.includes('left')) return <CornerUpLeft className="w-6 h-6 text-white" />;
    if (mod.includes('right')) return <CornerUpRight className="w-6 h-6 text-white" />;

    return <ArrowUp className="w-6 h-6 text-white" />;
  };

  // Resolve displayed maneuver step (live auto-advancing step, or manual preview if tapped)
  const liveStepIdx = navProgress ? navProgress.currentStepIndex : 0;
  const displayedStepIdx = manualStepPreviewIndex !== null ? manualStepPreviewIndex : liveStepIdx;
  const currentStep = activeRouteInfo?.steps[displayedStepIdx] || navProgress?.nextStep || null;
  const upcomingStep =
    manualStepPreviewIndex !== null
      ? activeRouteInfo?.steps[displayedStepIdx + 1] || null
      : navProgress?.upcomingStep || activeRouteInfo?.steps[liveStepIdx + 1] || null;

  const displayDistanceToTurn =
    manualStepPreviewIndex !== null
      ? currentStep
        ? formatNavDistance(currentStep.distanceMeters)
        : ''
      : navProgress
      ? formatNavDistance(navProgress.distanceToNextStepMeters)
      : currentStep
      ? formatNavDistance(currentStep.distanceMeters)
      : '';

  const displayRemainingKm = navProgress
    ? navProgress.remainingDistanceKm
    : activeRouteInfo?.distanceKm ?? 0;
  const displayRemainingMin = navProgress
    ? navProgress.remainingDurationMinutes
    : activeRouteInfo?.durationMinutes ?? 0;

  const legLabel = isPickupLeg
    ? 'To Pickup'
    : isDropoffLeg
    ? 'To Drop-off'
    : 'Route Preview';

  const bannerThemeClass =
    navigationMode && isLiveDriverLeg
      ? 'bg-[#0F766E] border-[#0D9488] text-white'
      : 'bg-[#0D47A1] border-[#1565C0] text-white';

  return (
    <div
      className={`map-card-wrapper relative overflow-hidden isolate ${className}`}
      style={{
        isolation: 'isolate',
        contain: 'paint',
        transform: 'translateZ(0)',
        WebkitTransform: 'translateZ(0)',
        WebkitMaskImage: '-webkit-radial-gradient(white, black)',
      }}
    >
      {/* Map Element */}
      <div ref={mapContainerRef} className="w-full h-full relative z-0 bg-[#E3F2FD] overflow-hidden" />

      {/* Interactive Selection Banner Overlay */}
      {isSelectingLocation && (
        <div className="absolute top-16 left-3 right-3 z-10 bg-white/95 backdrop-blur border-2 border-[#0D47A1] text-[#0D47A1] px-3 sm:px-4 py-2 sm:py-2.5 rounded-2xl shadow-xl flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2.5 h-2.5 bg-[#0D47A1] rounded-full shrink-0"></span>
            <span className="font-bold">
              Tap anywhere on map to select <b>{isSelectingLocation}</b>
            </span>
          </div>
        </div>
      )}

      {/* GOOGLE MAPS-STYLE LIVE TURN-BY-TURN NAVIGATION BANNER */}
      {showNavigationBanner && activeRouteInfo && !isSelectingLocation && (
        <div className="absolute top-16 left-3 right-3 z-10 max-w-md mx-auto">
          <div
            className={`${bannerThemeClass} border-2 rounded-2xl p-3 shadow-2xl transition-colors`}
          >
            <div className="flex items-center justify-between gap-3">
              {/* Maneuver Icon */}
              <div className="w-11 h-11 bg-white/15 rounded-xl flex items-center justify-center shrink-0">
                {renderTurnIcon(currentStep)}
              </div>

              {/* Primary Turn Instruction & Live Distance Countdown */}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 text-[11px] font-bold text-white/85 tabular-nums">
                  {isRerouting ? (
                    <span className="text-amber-200 font-extrabold">Rerouting...</span>
                  ) : isRouteLoading ? (
                    <span className="text-white/80">Finding route...</span>
                  ) : (
                    <>
                      {displayDistanceToTurn && (
                        <span className="text-sm font-black text-white leading-none">
                          {displayDistanceToTurn}
                        </span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{legLabel}</span>
                    </>
                  )}
                </div>

                <h4 className="text-sm font-extrabold text-white truncate leading-snug mt-0.5">
                  {isRerouting
                    ? 'Calculating new fastest road path'
                    : currentStep
                    ? currentStep.instruction
                    : 'Follow blue road path'}
                </h4>

                {/* Clean unboxed live ETA & remaining distance metadata */}
                <div className="flex items-center gap-1.5 text-[11px] text-white/85 font-semibold mt-0.5 tabular-nums">
                  <span>
                    {displayRemainingMin <= 0 ? 'Arriving' : `${displayRemainingMin} min`}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {displayRemainingKm < 1
                      ? `${Math.round(displayRemainingKm * 1000)} m left`
                      : `${displayRemainingKm.toFixed(1)} km left`}
                  </span>
                  {typeof driverLocation?.speedKmh === 'number' &&
                    driverLocation.speedKmh >= 2 &&
                    navigationMode && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{Math.round(driverLocation.speedKmh)} km/h</span>
                      </>
                    )}
                </div>
              </div>

              {/* Preview Next Turn / Return to Live Step */}
              {activeRouteInfo.steps.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    if (manualStepPreviewIndex !== null) {
                      const nextIdx = manualStepPreviewIndex + 1;
                      if (nextIdx >= activeRouteInfo.steps.length) {
                        setManualStepPreviewIndex(null);
                      } else {
                        setManualStepPreviewIndex(nextIdx);
                      }
                    } else {
                      const nextIdx = (liveStepIdx + 1) % activeRouteInfo.steps.length;
                      setManualStepPreviewIndex(nextIdx);
                    }
                  }}
                  className="min-h-[40px] px-2.5 py-1.5 bg-white/15 hover:bg-white/25 text-white text-[11px] font-extrabold rounded-xl shrink-0 whitespace-nowrap transition-colors cursor-pointer"
                >
                  {manualStepPreviewIndex !== null ? 'Next' : 'Steps'}
                </button>
              )}
            </div>

            {/* Upcoming turn preview row ("Then ...") */}
            {upcomingStep && !isRerouting && (
              <div className="mt-2 pt-1.5 border-t border-white/15 flex items-center justify-between gap-2 text-[11px] text-white/90">
                <span className="truncate font-medium">
                  <strong className="font-extrabold text-white">Then:</strong>{' '}
                  {upcomingStep.instruction}
                </span>
                {manualStepPreviewIndex !== null && (
                  <button
                    type="button"
                    onClick={() => setManualStepPreviewIndex(null)}
                    className="text-[11px] font-extrabold underline text-white shrink-0 whitespace-nowrap cursor-pointer"
                  >
                    Live
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* FLOATING GOOGLE MAPS-STYLE CAMERA CONTROLS (Overview + Re-center / Follow) */}
      <div className="absolute bottom-4 right-3 sm:bottom-6 sm:right-4 z-10 flex flex-col items-end gap-2">
        {activeRouteInfo && (
          <button
            onClick={handleToggleOverview}
            type="button"
            className="min-h-[44px] bg-white text-[#0D47A1] hover:bg-[#E3F2FD] px-3 py-2 rounded-2xl border-2 border-[#0D47A1] text-xs font-extrabold shadow-xl backdrop-blur active:scale-95 transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            title={cameraMode === 'overview' ? 'Follow live position' : 'View full route'}
          >
            <RouteIcon className="w-4 h-4 shrink-0" />
            <span>{cameraMode === 'overview' ? 'Follow' : 'Overview'}</span>
          </button>
        )}

        <button
          onClick={handleRecenter}
          type="button"
          className={`min-h-[44px] px-3.5 py-2 rounded-2xl border-2 text-xs font-extrabold shadow-xl backdrop-blur active:scale-95 transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
            cameraMode !== 'follow' && driverLocation
              ? 'bg-[#0D47A1] text-white border-white hover:bg-[#1565C0]'
              : 'bg-white text-[#0D47A1] border-[#0D47A1] hover:bg-[#0D47A1] hover:text-white'
          }`}
          title="Re-center on live GPS"
        >
          {cameraMode === 'follow' && driverLocation ? (
            <LocateFixed className="w-4 h-4 shrink-0" />
          ) : (
            <Compass className="w-4 h-4 shrink-0" />
          )}
          <span>{cameraMode !== 'follow' && driverLocation ? 'Re-center' : 'Recenter'}</span>
        </button>
      </div>
    </div>
  );
};
