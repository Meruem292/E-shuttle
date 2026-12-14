import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { MapView } from '../MapView';
import { LocationPoint, Booking, DriverProfile, ShuttleStation, OperationalZone } from '../../types';
import {
  Crosshair,
  MapPin,
  Search,
  Phone,
  MessageSquare,
  X,
  Star,
  Send,
  Bike,
  CheckCircle2,
  AlertTriangle,
  Navigation,
  Compass,
  Layers,
  ArrowRight,
  Headphones,
  Users,
  Minus,
  Plus,
} from 'lucide-react';
import {
  calculateFare,
  calculateDistanceKm,
  estimateDurationMinutes,
} from '../../constants/fare';
import {
  listenToShuttleStations,
  checkLocationWithinStationArea,
  calculateDistanceMeters,
  getStationsForZone,
  isStationInZone,
  findZoneForStation,
} from '../../services/stationService';
import { listenToOperationalZones, checkLocationWithinZone, findNearestZone } from '../../services/zoneService';
import {
  createBooking,
  updateBookingStatus,
  updateBookingCustomerLocation,
  listenToCustomerActiveBooking,
  listenToOnlineDrivers,
  MAX_SHUTTLE_PASSENGERS,
} from '../../services/bookingService';
import { useBackHandler } from '../../contexts/NativeBackContext';
import { useAppLogo, markLogoUrlAsFailed, officialLogoFallback } from '../../services/logoService';
import { sanitizeVehicleInfo } from '../../utils/sanitizeVehicle';
import {
  playPickupChime,
  triggerHapticVibrate,
  sendNativePickupNotification,
  speakPickupAnnouncement,
  requestNotificationPermission,
  addAppNotification,
} from '../../services/notificationService';
import {
  PickupNotificationBanner,
  PickupNotificationData,
} from '../Common/PickupNotificationBanner';
import { NotificationBellButton } from '../Common/NotificationBellButton';
import { SuspendedAccountPortal } from '../Common/SuspendedAccountPortal';
import { ChatDrawer } from '../Common/ChatDrawer';

export const HomeMapBooking: React.FC = () => {
  const { userProfile, currentUser } = useAuth();
  const { logoUrl: appLogo } = useAppLogo();
  const toast = useToast();

  if (userProfile?.accountStatus === 'SUSPENDED') {
    return <SuspendedAccountPortal />;
  }

  // Step management: 'select_zone' (Initial Page) | 'booking' (Stations & Request)
  const [bookingStep, setBookingStep] = useState<'select_zone' | 'booking'>('select_zone');
  const [zones, setZones] = useState<OperationalZone[]>([]);
  const [selectedZoneId, setSelectedZoneId] = useState<string>('all');
  const [detectedUserZone, setDetectedUserZone] = useState<OperationalZone | null>(null);
  const [stations, setStations] = useState<ShuttleStation[]>([]);
  const [stationsLoading, setStationsLoading] = useState<boolean>(true);

  // In-app pickup notification state
  const [pickupNotification, setPickupNotification] = useState<PickupNotificationData | null>(null);
  const lastBookingStatusRef = React.useRef<string | null>(null);
  const alerted300mBookingIdRef = React.useRef<string | null>(null);

  // Location state (Default to first station once loaded)
  const [pickup, setPickup] = useState<LocationPoint>({
    latitude: 14.5547,
    longitude: 121.0244,
    address: 'Central Station Hub',
  });
  const [destination, setDestination] = useState<LocationPoint | null>(null);
  const [isSelectingOnMap, setIsSelectingOnMap] = useState<'pickup' | 'destination' | null>(null);
  const [showDestinationModal, setShowDestinationModal] = useState<boolean>(false);
  const [showPickupModal, setShowPickupModal] = useState<boolean>(false);
  const [destinationSearch, setDestinationSearch] = useState<string>('');
  const [pickupSearch, setPickupSearch] = useState<string>('');

  // Fare & Active Booking State
  const [passengerCount, setPassengerCount] = useState<number>(1);
  const [activeBooking, setActiveBooking] = useState<Booking | null>(null);
  const [onlineDrivers, setOnlineDrivers] = useState<DriverProfile[]>([]);
  const [isBookingLoading, setIsBookingLoading] = useState<boolean>(false);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [isLocatingGps, setIsLocatingGps] = useState<boolean>(false);
  const [hasGpsAcquired, setHasGpsAcquired] = useState<boolean>(false);
  const [userLiveCoords, setUserLiveCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [customerLiveLocation, setCustomerLiveLocation] = useState<LocationPoint | null>(null);
  const hasGpsAcquiredRef = React.useRef<boolean>(false);
  const stationsRef = React.useRef<ShuttleStation[]>(stations);
  const activeBookingRef = React.useRef<Booking | null>(activeBooking);
  const lastCustomerGpsWriteRef = React.useRef<{
    time: number;
    lat: number;
    lng: number;
    bookingId: string;
  }>({ time: 0, lat: 0, lng: 0, bookingId: '' });

  useEffect(() => {
    stationsRef.current = stations;
  }, [stations]);

  useEffect(() => {
    activeBookingRef.current = activeBooking;
  }, [activeBooking]);

  // Chat Drawer State
  const [showChatDrawer, setShowChatDrawer] = useState<boolean>(false);
  const [chatTargetDriver, setChatTargetDriver] = useState<{ id: string; name: string; role: 'customer' | 'driver' | 'admin' } | null>(null);
  const [chatBookingId, setChatBookingId] = useState<string | undefined>(undefined);

  // Auto-detect operational zone strictly based on user's REAL GPS coordinates (when acquired)
  useEffect(() => {
    // CRITICAL: Must use userLiveCoords (the actual phone GPS), NOT an unverified pickup fallback point!
    if (!hasGpsAcquired || !userLiveCoords || zones.length === 0) {
      setDetectedUserZone(null);
      return;
    }

    // Check if user is ACTUALLY inside an active zone boundary or station pin catchment
    const nearest = findNearestZone(userLiveCoords.latitude, userLiveCoords.longitude, zones, stations);
    if (nearest.nearestZone && nearest.isWithinBoundary) {
      setDetectedUserZone(nearest.nearestZone);
      if (selectedZoneId === 'all' || selectedZoneId === 'auto') {
        setSelectedZoneId(nearest.nearestZone.id);
      }
      return;
    }

    // If user's real GPS is outside ALL operational zones / station pins:
    setDetectedUserZone(null);
  }, [hasGpsAcquired, userLiveCoords, zones, stations]);

  // Auto-acquire and continuously track rider phone GPS without tearing down watcher on booking updates
  useEffect(() => {
    if (!navigator.geolocation) return;

    setIsLocatingGps(true);

    const handleGpsSuccess = (position: GeolocationPosition) => {
      const { latitude, longitude, accuracy, heading, speed } = position.coords;
      const speedKmh =
        typeof speed === 'number' && !Number.isNaN(speed) && speed >= 0
          ? parseFloat((speed * 3.6).toFixed(1))
          : null;

      hasGpsAcquiredRef.current = true;
      setHasGpsAcquired(true);
      setUserLiveCoords({ latitude, longitude });
      setCustomerLiveLocation({
        latitude,
        longitude,
        address: 'Live Rider Phone GPS',
        updatedAt: new Date().toISOString(),
        heading: typeof heading === 'number' && !Number.isNaN(heading) && heading >= 0 ? heading : null,
        speedKmh,
        accuracy: typeof accuracy === 'number' && !Number.isNaN(accuracy) ? Math.round(accuracy) : null,
        source: 'rider_phone',
      });
      setIsLocatingGps(false);

      setPickup((prev) => {
        // Don't overwrite if user has an active booking
        if (activeBookingRef.current) return prev;

        const curStations = stationsRef.current;
        const check = checkLocationWithinStationArea(latitude, longitude, curStations, 'pickup');
        let addr = `Current Location (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`;

        if (check.isWithinRadius && check.nearestStation) {
          addr = `GPS: Near ${check.nearestStation.name} (${check.distanceMeters}m)`;
        } else if (check.nearestStation) {
          addr = `Current GPS (${check.distanceMeters >= 1000 ? (check.distanceMeters / 1000).toFixed(1) + 'km' : check.distanceMeters + 'm'} from ${check.nearestStation.name})`;
        }

        return {
          latitude,
          longitude,
          address: addr,
        };
      });
    };

    const handleGpsError = (err: GeolocationPositionError) => {
      console.warn('Auto GPS location acquisition notice:', err.message);
      setIsLocatingGps(false);
      setHasGpsAcquired(false);
      setUserLiveCoords(null);
      setCustomerLiveLocation(null);
      hasGpsAcquiredRef.current = false;
      setDetectedUserZone(null);
    };

    navigator.geolocation.getCurrentPosition(handleGpsSuccess, handleGpsError, {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 1000,
    });

    const watchId = navigator.geolocation.watchPosition(handleGpsSuccess, handleGpsError, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 1500,
    });

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, []);

  // Sync live rider phone GPS to active booking so the driver sees the rider's live dot in real time
  useEffect(() => {
    const bookingId = activeBooking?.id;
    const status = activeBooking?.status;
    if (
      !bookingId ||
      !customerLiveLocation ||
      status === 'COMPLETED' ||
      status === 'CANCELLED' ||
      status === 'EXPIRED'
    ) {
      return;
    }

    const now = Date.now();
    const last = lastCustomerGpsWriteRef.current;
    const isNewBooking = last.bookingId !== bookingId;
    const elapsedMs = now - last.time;
    const movedMeters =
      !isNewBooking && last.time > 0
        ? calculateDistanceMeters(
            last.lat,
            last.lng,
            customerLiveLocation.latitude,
            customerLiveLocation.longitude
          )
        : 999;

    if (!isNewBooking && elapsedMs < 4000 && movedMeters < 10) {
      return;
    }

    lastCustomerGpsWriteRef.current = {
      time: now,
      lat: customerLiveLocation.latitude,
      lng: customerLiveLocation.longitude,
      bookingId,
    };

    updateBookingCustomerLocation(bookingId, customerLiveLocation).catch((err) => {
      console.warn('Failed to sync live rider phone GPS:', err);
    });
  }, [
    activeBooking?.id,
    activeBooking?.status,
    customerLiveLocation?.latitude,
    customerLiveLocation?.longitude,
  ]);

  // Native Back Button Handlers

  useBackHandler(
    showDestinationModal,
    () => {
      setShowDestinationModal(false);
      return true;
    },
    15,
    'destination-modal'
  );

  useBackHandler(
    showPickupModal,
    () => {
      setShowPickupModal(false);
      return true;
    },
    15,
    'pickup-modal'
  );

  useBackHandler(
    isSelectingOnMap !== null,
    () => {
      setIsSelectingOnMap(null);
      return true;
    },
    12,
    'map-select'
  );

  useBackHandler(
    !activeBooking && destination !== null && !showDestinationModal && isSelectingOnMap === null && !showPickupModal,
    () => {
      setDestination(null);
      return true;
    },
    10,
    'destination-clear'
  );

  useBackHandler(
    !activeBooking && bookingStep === 'booking' && destination === null && !showDestinationModal && isSelectingOnMap === null && !showPickupModal,
    () => {
      setBookingStep('select_zone');
      return true;
    },
    8,
    'booking-step-zone'
  );

  // 1. Subscribe to Operational Zones & Shuttle Stations
  useEffect(() => {
    const unsubZones = listenToOperationalZones((zoneList) => {
      setZones(zoneList);
    });

    const unsubStations = listenToShuttleStations((list) => {
      setStations(list);
      setStationsLoading(false);

      // If initial station exists and GPS has not been acquired yet, set to first active station as temporary fallback
      if (!hasGpsAcquiredRef.current && list.length > 0 && (!pickup.address || pickup.address === 'Central Station Hub')) {
        const firstActive = list.find((s) => s.isActive !== false) || list[0];
        setPickup({
          latitude: firstActive.latitude,
          longitude: firstActive.longitude,
          address: `${firstActive.name} (${firstActive.address})`,
        });
      }
    });

    return () => {
      unsubZones();
      unsubStations();
    };
  }, []);

  // Effective zone active for station filtering
  const effectiveZoneId = useMemo(() => {
    if (selectedZoneId && selectedZoneId !== 'all') {
      return selectedZoneId;
    }
    return detectedUserZone?.id || undefined;
  }, [selectedZoneId, detectedUserZone]);

  const activeZoneObj = useMemo(() => {
    if (effectiveZoneId) {
      return zones.find((z) => z.id === effectiveZoneId) || detectedUserZone;
    }
    return detectedUserZone;
  }, [effectiveZoneId, zones, detectedUserZone]);

  // Active stations strictly belonging to the currently active/selected zone
  const activeZoneStations = useMemo(() => {
    if (activeZoneObj) {
      return getStationsForZone(activeZoneObj, stations);
    }
    return stations.filter((s) => s.isActive !== false);
  }, [activeZoneObj, stations]);

  // 2. Real-time Service Zone Proximity Validation for Pickup & Destination (Strictly in active zone)
  const proximityCheck = useMemo(() => {
    return checkLocationWithinStationArea(pickup.latitude, pickup.longitude, activeZoneStations, 'pickup');
  }, [pickup, activeZoneStations]);

  const destinationProximityCheck = useMemo(() => {
    if (!destination) return null;
    return checkLocationWithinStationArea(destination.latitude, destination.longitude, activeZoneStations, 'dropoff');
  }, [destination, activeZoneStations]);

  // Physical Location vs Selected Pickup Station Match Validation
  const userLocationPickupMatch = useMemo(() => {
    if (!userLiveCoords) {
      return {
        isVerified: false,
        isMatch: false,
        distanceMeters: 0,
        stationName: proximityCheck.nearestStation?.name || pickup.address,
        message: 'Phone GPS not acquired yet. Please enable location services.',
      };
    }

    // Use designated station radius (minimum 100m catchment threshold to accommodate GPS drift)
    const stationRadius = proximityCheck.nearestStation?.radiusMeters || 100;
    const allowedRadius = Math.max(stationRadius, 100);

    const distMeters = calculateDistanceMeters(
      userLiveCoords.latitude,
      userLiveCoords.longitude,
      pickup.latitude,
      pickup.longitude
    );

    const isMatch = distMeters <= allowedRadius;
    const stationName = proximityCheck.nearestStation?.name || pickup.address;

    return {
      isVerified: true,
      isMatch,
      distanceMeters: Math.round(distMeters),
      allowedRadius,
      stationName,
      message: isMatch
        ? `Location Verified: You are at ${stationName} (${Math.round(distMeters)}m away)`
        : `Location Mismatch: You are ${distMeters >= 1000 ? (distMeters / 1000).toFixed(1) + 'km' : Math.round(distMeters) + 'm'} away from "${stationName}". You must be at the station (within ${allowedRadius}m) to book.`,
    };
  }, [userLiveCoords, pickup, proximityCheck]);

  // Format distance cleanly
  const formattedDistanceToNearest = useMemo(() => {
    if (!proximityCheck.nearestStation) return '';
    if (proximityCheck.distanceMeters >= 1000) {
      return `${(proximityCheck.distanceMeters / 1000).toFixed(1)} km`;
    }
    return `${proximityCheck.distanceMeters} meters`;
  }, [proximityCheck]);

  const formattedDistanceToNearestDest = useMemo(() => {
    if (!destinationProximityCheck?.nearestStation) return '';
    if (destinationProximityCheck.distanceMeters >= 1000) {
      return `${(destinationProximityCheck.distanceMeters / 1000).toFixed(1)} km`;
    }
    return `${destinationProximityCheck.distanceMeters} meters`;
  }, [destinationProximityCheck]);

  // Snap to Nearest Designated Station
  const handleSnapToNearestStation = () => {
    if (proximityCheck.nearestStation) {
      const st = proximityCheck.nearestStation;
      setPickup({
        latitude: st.latitude,
        longitude: st.longitude,
        address: `${st.name} (${st.address})`,
      });
      setBookingError(null);
    }
  };

  // Snap Pickup to User's Physically Nearest Station
  const handleSnapPickupToUserStation = () => {
    if (!userLiveCoords) {
      handleUseCurrentGpsLocation();
      return;
    }
    const check = checkLocationWithinStationArea(userLiveCoords.latitude, userLiveCoords.longitude, activeZoneStations, 'pickup');
    if (check.nearestStation) {
      const st = check.nearestStation;
      setPickup({
        latitude: st.latitude,
        longitude: st.longitude,
        address: `${st.name} (${st.address})`,
      });
      setBookingError(null);
      toast.success(`Pickup set to closest station: ${st.name}`);
    } else {
      toast.info('No operational shuttle stations found near your current location.');
    }
  };

  const handleSnapToNearestDestStation = () => {
    if (destinationProximityCheck?.nearestStation) {
      const st = destinationProximityCheck.nearestStation;
      setDestination({
        latitude: st.latitude,
        longitude: st.longitude,
        address: `${st.name} (${st.address})`,
      });
      setBookingError(null);
    }
  };

  // Phone GPS Location Handler (checks station catchment)
  const handleUseCurrentGpsLocation = () => {
    if (!navigator.geolocation) {
      setBookingError('Geolocation is not supported on this device.');
      return;
    }
    setIsLocatingGps(true);
    setBookingError(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        hasGpsAcquiredRef.current = true;
        setHasGpsAcquired(true);
        setUserLiveCoords({ latitude, longitude });
        // Verify proximity to nearest station
        const check = checkLocationWithinStationArea(latitude, longitude, activeZoneStations, 'pickup');

        if (check.isWithinRadius && check.nearestStation) {
          setPickup({
            latitude,
            longitude,
            address: `GPS: Near ${check.nearestStation.name} (${check.distanceMeters}m)`,
          });
        } else if (check.nearestStation) {
          setPickup({
            latitude,
            longitude,
            address: `Current GPS (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`,
          });
        } else {
          setPickup({
            latitude,
            longitude,
            address: `Current GPS (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`,
          });
        }
        setIsLocatingGps(false);
      },
      (error) => {
        console.warn('Geolocation error:', error);
        setIsLocatingGps(false);
        if (error.code === error.PERMISSION_DENIED) {
          setBookingError('Location permission denied. Please pick a designated station on the map.');
        } else {
          setBookingError('Unable to retrieve phone GPS position.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
    );
  };

  // 3. Subscribe to active customer booking
  useEffect(() => {
    if (!currentUser) return;

    const unsub = listenToCustomerActiveBooking(currentUser.uid, (booking) => {
      if (booking) {
        const prevStatus = lastBookingStatusRef.current;
        lastBookingStatusRef.current = booking.status;

        // Trigger pickup notification when driver accepts, approaches, or arrives
        if (prevStatus && prevStatus !== booking.status) {
          if (booking.status === 'DRIVER_ASSIGNED') {
            playPickupChime('driver_assigned');
            triggerHapticVibrate([150, 80, 150]);
            speakPickupAnnouncement(`E-Shuttle ride confirmed. Driver ${booking.driverName || ''} is on the way to ${booking.pickup.address}.`);
            sendNativePickupNotification('E-Shuttle Assigned!', {
              body: `Driver ${booking.driverName || 'E-Shuttle'} is heading to your pickup at ${booking.pickup.address}`,
            });
            addAppNotification({
              title: 'Shuttle Assigned & On The Way',
              message: `Driver ${booking.driverName || 'E-Shuttle'} is heading to your pickup at ${booking.pickup.address}`,
              type: 'pickup',
              meta: { bookingId: booking.id, driverName: booking.driverName },
            }, currentUser?.uid);
            setPickupNotification({
              id: String(Date.now()),
              type: 'driver_assigned',
              title: 'Shuttle Assigned & On The Way!',
              message: `Driver ${booking.driverName || 'E-Shuttle'} accepted your ride to ${booking.destination.address}.`,
              driverName: booking.driverName || undefined,
              driverPhone: booking.driverPhone || undefined,
            });
          } else if (booking.status === 'DRIVER_ARRIVING') {
            playPickupChime('driver_approaching');
            triggerHapticVibrate([150, 100, 150]);
            speakPickupAnnouncement(`Your shuttle is approaching your pickup at ${booking.pickup.address}.`);
            sendNativePickupNotification('E-Shuttle Arriving Soon!', {
              body: `Your shuttle is approaching your pickup at ${booking.pickup.address}`,
            });
            addAppNotification({
              title: 'Shuttle Arriving in ~2 Minutes',
              message: `Please head to the pickup point at ${booking.pickup.address}`,
              type: 'pickup',
              meta: { bookingId: booking.id },
            }, currentUser?.uid);
            setPickupNotification({
              id: String(Date.now()),
              type: 'driver_approaching',
              title: 'Shuttle Arriving in ~2 Minutes!',
              message: `Please head to the pickup point at ${booking.pickup.address}.`,
              driverName: booking.driverName || undefined,
              driverPhone: booking.driverPhone || undefined,
            });
          } else if (booking.status === 'DRIVER_ARRIVED') {
            playPickupChime('driver_arrived');
            triggerHapticVibrate([250, 100, 250, 100, 250]);
            speakPickupAnnouncement(`Your E-Shuttle has arrived at ${booking.pickup.address}. Please proceed to board.`);
            sendNativePickupNotification('Your E-Shuttle Has Arrived!', {
              body: `Your driver is waiting at ${booking.pickup.address}. Please proceed to board.`,
            });
            addAppNotification({
              title: 'Your E-Shuttle Has Arrived!',
              message: `Driver is waiting at ${booking.pickup.address}. Vehicle: ${sanitizeVehicleInfo(booking.driverVehicleInfo)}.`,
              type: 'pickup',
              meta: { bookingId: booking.id },
            }, currentUser?.uid);
            setPickupNotification({
              id: String(Date.now()),
              type: 'driver_arrived',
              title: 'Your E-Shuttle Has Arrived!',
              message: `Driver is waiting at ${booking.pickup.address}. Look for vehicle info: ${sanitizeVehicleInfo(booking.driverVehicleInfo)}.`,
              driverName: booking.driverName || undefined,
              driverPhone: booking.driverPhone || undefined,
            });
          }
        }

        // 300-METER PROXIMITY TRIGGER: Proximity alert when driver approaches within 300m
        if (
          (booking.status === 'DRIVER_ASSIGNED' || booking.status === 'DRIVER_ARRIVING') &&
          booking.driverLocation?.latitude &&
          booking.driverLocation?.longitude &&
          booking.pickup?.latitude &&
          booking.pickup?.longitude
        ) {
          const distToPickupMeters = calculateDistanceMeters(
            booking.driverLocation.latitude,
            booking.driverLocation.longitude,
            booking.pickup.latitude,
            booking.pickup.longitude
          );

          if (distToPickupMeters <= 300 && alerted300mBookingIdRef.current !== booking.id) {
            alerted300mBookingIdRef.current = booking.id;
            playPickupChime('driver_approaching');
            triggerHapticVibrate([200, 100, 200]);
            speakPickupAnnouncement(`Your E-Shuttle is within 300 meters. Please prepare to board at ${booking.pickup.address}.`);
            sendNativePickupNotification('E-Shuttle is 300m Away!', {
              body: `Driver ${booking.driverName || 'E-Shuttle'} is approximately ${Math.round(distToPickupMeters)}m from your pickup at ${booking.pickup.address}.`,
            });
            addAppNotification({
              title: `Shuttle Nearby (~${Math.round(distToPickupMeters)}m)!`,
              message: `Driver ${booking.driverName || 'E-Shuttle'} is within 300m of ${booking.pickup.address}. Please proceed to the boarding area.`,
              type: 'proximity',
              meta: { bookingId: booking.id, distance: Math.round(distToPickupMeters) },
            }, currentUser?.uid);
            setPickupNotification({
              id: String(Date.now()),
              type: 'driver_approaching',
              title: `Shuttle Nearby (~${Math.round(distToPickupMeters)}m)!`,
              message: `Driver ${booking.driverName || 'E-Shuttle'} is within 300m of ${booking.pickup.address}. Please proceed to the boarding area.`,
              driverName: booking.driverName || undefined,
              driverPhone: booking.driverPhone || undefined,
            });
          }
        }

        setActiveBooking(booking);
        setPickup(booking.pickup);
        setDestination(booking.destination);
      } else {
        lastBookingStatusRef.current = null;
        alerted300mBookingIdRef.current = null;
        if (activeBooking && activeBooking.status === 'RIDE_STARTED') {
          setDestination(null);
          toast.success('Trip completed! Thank you for riding E-Shuttle.');
        }
        setActiveBooking(null);
      }
    });

    return () => unsub();
  }, [currentUser]);

  // 4. Subscribe to online drivers for map display
  useEffect(() => {
    if (!currentUser) return;

    const unsub = listenToOnlineDrivers((drivers) => {
      setOnlineDrivers(drivers);
    });
    return () => unsub();
  }, [currentUser]);

  // Handle map tap selection
  const handleMapLocationSelect = (lat: number, lng: number) => {
    if (isSelectingOnMap === 'pickup') {
      const check = checkLocationWithinStationArea(lat, lng, activeZoneStations, 'pickup');
      if (check.isWithinRadius && check.nearestStation) {
        setPickup({
          latitude: lat,
          longitude: lng,
          address: `${check.nearestStation.name} (Tagged)`,
        });
      } else {
        setPickup({
          latitude: lat,
          longitude: lng,
          address: `Pinned Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
        });
      }
      setBookingError(null);
    } else if (isSelectingOnMap === 'destination') {
      const check = checkLocationWithinStationArea(lat, lng, activeZoneStations, 'dropoff');
      if (check.isWithinRadius && check.nearestStation) {
        setDestination({
          latitude: check.nearestStation.latitude,
          longitude: check.nearestStation.longitude,
          address: `${check.nearestStation.name} (${check.nearestStation.address})`,
        });
      } else if (check.nearestStation) {
        setDestination({
          latitude: lat,
          longitude: lng,
          address: `Pinned near ${check.nearestStation.name} (${check.distanceMeters}m)`,
        });
      } else {
        setDestination({
          latitude: lat,
          longitude: lng,
          address: `Drop-off Point (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
        });
      }
      setBookingError(null);
    }
    setIsSelectingOnMap(null);
  };

  // Handle direct Station Pin tagging from MapView popup buttons
  const handleDirectStationTag = (station: ShuttleStation, type: 'pickup' | 'destination') => {
    if (type === 'pickup') {
      setPickup({
        latitude: station.latitude,
        longitude: station.longitude,
        address: `${station.name} (${station.address})`,
      });
      setBookingError(null);
    } else {
      setDestination({
        latitude: station.latitude,
        longitude: station.longitude,
        address: `${station.name} (${station.address})`,
      });
      setBookingError(null);
    }
  };

  // Compute calculated values
  const distanceKm = destination
    ? calculateDistanceKm(pickup.latitude, pickup.longitude, destination.latitude, destination.longitude)
    : 0;
  const estMinutes = destination ? estimateDurationMinutes(distanceKm) : 0;
  const fareAmount = destination ? calculateFare(distanceKm) : 0;

  // Handle Book Ride (Blocked if outside station service zone, location mismatch, or outside drop-off)
  const handleConfirmBooking = async () => {
    if (!currentUser || !userProfile || !destination) return;

    // 1. Physical Location vs Pick-up Station Verification
    if (userLiveCoords) {
      const allowedRadius = Math.max(proximityCheck.nearestStation?.radiusMeters || 100, 100);
      const distMeters = calculateDistanceMeters(
        userLiveCoords.latitude,
        userLiveCoords.longitude,
        pickup.latitude,
        pickup.longitude
      );

      if (distMeters > allowedRadius) {
        const distFormatted = distMeters >= 1000 ? `${(distMeters / 1000).toFixed(1)} km` : `${Math.round(distMeters)} meters`;
        const err = `Pickup Location Mismatch: You are currently ${distFormatted} away from "${proximityCheck.nearestStation?.name || pickup.address}". You must be physically at or within ${allowedRadius}m of the designated pickup station before requesting a shuttle.`;
        setBookingError(err);
        toast.error(err);
        return;
      }
    } else if (navigator.geolocation) {
      // If live GPS hasn't been acquired yet, request it now to verify presence
      setIsLocatingGps(true);
      try {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 8000,
            maximumAge: 0,
          });
        });
        const { latitude, longitude } = pos.coords;
        setUserLiveCoords({ latitude, longitude });
        hasGpsAcquiredRef.current = true;
        setHasGpsAcquired(true);

        const allowedRadius = Math.max(proximityCheck.nearestStation?.radiusMeters || 100, 100);
        const distMeters = calculateDistanceMeters(latitude, longitude, pickup.latitude, pickup.longitude);
        if (distMeters > allowedRadius) {
          const distFormatted = distMeters >= 1000 ? `${(distMeters / 1000).toFixed(1)} km` : `${Math.round(distMeters)} meters`;
          const err = `Pickup Location Mismatch: Your current location is ${distFormatted} away from "${proximityCheck.nearestStation?.name || pickup.address}". You must be physically at or within ${allowedRadius}m of the pickup station to request a ride.`;
          setBookingError(err);
          toast.error(err);
          setIsLocatingGps(false);
          return;
        }
      } catch (locErr: any) {
        setIsLocatingGps(false);
        const err = 'Location verification required: Please enable device GPS permission so we can confirm you are physically at your selected pickup station.';
        setBookingError(err);
        toast.warning(err);
        return;
      } finally {
        setIsLocatingGps(false);
      }
    }

    if (!proximityCheck.isWithinRadius) {
      const err = `Pickup point is outside the 100m pin geofence. Please select or walk within 100m of a designated station pin (${proximityCheck.nearestStation?.name || 'Nearest Station'}).`;
      setBookingError(err);
      toast.warning(err);
      return;
    }

    if (destinationProximityCheck && !destinationProximityCheck.isWithinRadius) {
      const err = `Drop-off destination is outside the 100m pin geofence. Please select a point within 100m of a designated station pin (${destinationProximityCheck.nearestStation?.name || 'Nearest Destination'}).`;
      setBookingError(err);
      toast.warning(err);
      return;
    }

    // Get the zone of the pickup station
    const effectiveZoneId = proximityCheck.nearestStation?.zoneId || null;
    const effectiveZoneName = proximityCheck.nearestStation?.zoneName || null;

    setIsBookingLoading(true);
    setBookingError(null);

    try {
      await createBooking(
        currentUser.uid,
        userProfile.fullName || 'Customer',
        userProfile.phone || 'N/A',
        pickup,
        destination,
        distanceKm,
        estMinutes,
        fareAmount,
        effectiveZoneId,
        effectiveZoneName,
        passengerCount
      );
      toast.success(`Shuttle requested for ${passengerCount} passenger${passengerCount > 1 ? 's' : ''}! Searching for available drivers nearby...`);
    } catch (err: any) {
      console.error('Booking error:', err);
      const errMsg = err.message || 'Failed to create booking.';
      setBookingError(errMsg);
      toast.error(errMsg);
    } finally {
      setIsBookingLoading(false);
    }
  };

  // Handle Cancel Booking
  const handleCancelBooking = async () => {
    if (!activeBooking || !activeBooking.id) return;
    try {
      await updateBookingStatus(activeBooking.id, 'CANCELLED');
      setActiveBooking(null);
      toast.info('Your shuttle ride request has been cancelled.');
    } catch (err: any) {
      console.error('Error cancelling booking:', err);
      toast.error(err?.message || 'Failed to cancel booking.');
    }
  };


  // Active stations only for lists
  const activeStations = useMemo(() => {
    return stations.filter((s) => s.isActive !== false);
  }, [stations]);

  // Zone derived from nearest station OR user's GPS detected zone
  const pickupStationZoneId = proximityCheck.nearestStation?.zoneId || detectedUserZone?.id;

  // Handle explicit zone switching by customer
  const handleSelectZone = (zoneId: string) => {
    setSelectedZoneId(zoneId);
    setBookingError(null);
    setBookingStep('booking');

    const targetZone = zones.find((z) => z.id === zoneId);
    const activeSts = stations.filter((s) => s.isActive !== false);
    const zoneStations = targetZone ? getStationsForZone(targetZone, activeSts) : [];

    if (zoneStations.length > 0) {
      const refLat = userLiveCoords?.latitude ?? pickup.latitude;
      const refLng = userLiveCoords?.longitude ?? pickup.longitude;

      let nearest = zoneStations[0];
      let minDist = Infinity;
      for (const st of zoneStations) {
        const dist = calculateDistanceMeters(refLat, refLng, st.latitude, st.longitude);
        if (dist < minDist) {
          minDist = dist;
          nearest = st;
        }
      }

      setPickup({
        latitude: nearest.latitude,
        longitude: nearest.longitude,
        address: `${nearest.name} (${nearest.address})`,
      });

      if (destination) {
        const destInZone = zoneStations.some(
          (s) => calculateDistanceMeters(destination.latitude, destination.longitude, s.latitude, s.longitude) <= (s.radiusMeters || 100)
        );
        if (!destInZone) {
          setDestination(null);
        }
      }
    } else {
      // If the selected zone does not have stations yet, clear destination
      setDestination(null);
    }
  };

  const filteredDestinationStations = useMemo(() => {
    let allowed = activeStations.filter(
      (s) => s.allowedType !== 'pickup_only' && s.allowDropoff !== false
    );

    // Filter strictly by effective zone if selected or auto-detected
    if (activeZoneObj) {
      allowed = getStationsForZone(activeZoneObj, allowed);
    } else if (effectiveZoneId && effectiveZoneId !== 'all') {
      const zoneMatch = zones.find((z) => z.id === effectiveZoneId);
      if (zoneMatch) {
        allowed = getStationsForZone(zoneMatch, allowed);
      }
    }

    if (!destinationSearch.trim()) return allowed;
    return allowed.filter(
      (s) =>
        s.name.toLowerCase().includes(destinationSearch.toLowerCase()) ||
        s.address.toLowerCase().includes(destinationSearch.toLowerCase())
    );
  }, [activeStations, destinationSearch, activeZoneObj, effectiveZoneId, zones]);

  const filteredPickupStations = useMemo(() => {
    let allowed = activeStations.filter(
      (s) => s.allowedType !== 'dropoff_only' && s.allowPickup !== false
    );

    // Filter strictly by effective zone if selected or auto-detected
    if (activeZoneObj) {
      allowed = getStationsForZone(activeZoneObj, allowed);
    } else if (effectiveZoneId && effectiveZoneId !== 'all') {
      const zoneMatch = zones.find((z) => z.id === effectiveZoneId);
      if (zoneMatch) {
        allowed = getStationsForZone(zoneMatch, allowed);
      }
    }

    if (pickupSearch.trim()) {
      allowed = allowed.filter(
        (s) =>
          s.name.toLowerCase().includes(pickupSearch.toLowerCase()) ||
          s.address.toLowerCase().includes(pickupSearch.toLowerCase())
      );
    }

    // Sort by proximity to user's current GPS / pickup coordinates
    if (pickup.latitude && pickup.longitude) {
      return [...allowed].sort((a, b) => {
        const distA = calculateDistanceMeters(pickup.latitude, pickup.longitude, a.latitude, a.longitude);
        const distB = calculateDistanceMeters(pickup.latitude, pickup.longitude, b.latitude, b.longitude);
        return distA - distB;
      });
    }

    return allowed;
  }, [activeStations, pickupSearch, activeZoneObj, effectiveZoneId, zones, pickup]);

  // Stations visible on map (filtered strictly by active zone if one is selected)
  const displayStationsOnMap = useMemo(() => {
    if (activeZoneObj) {
      return getStationsForZone(activeZoneObj, stations);
    }
    return stations;
  }, [stations, activeZoneObj]);

  // Shuttles visible to customer (filtered by zone if user has picked a station with a zone)
  const displayOnlineDrivers = useMemo(() => {
    if (!pickupStationZoneId) return onlineDrivers;
    return onlineDrivers.filter(
      (d) => !d.zoneId || d.zoneId === pickupStationZoneId
    );
  }, [onlineDrivers, pickupStationZoneId]);

  return (
    <div className="relative w-full h-full flex flex-col bg-[#E3F2FD] overflow-hidden select-none">
      {/* Real-time In-App Pickup Notification Banner */}
      <PickupNotificationBanner
        notification={pickupNotification}
        onDismiss={() => setPickupNotification(null)}
      />

      {/* Map Header Overlay */}
      <div className="absolute top-0 left-0 right-0 z-20 p-2.5 sm:p-4 pointer-events-none">
        <div className="flex items-center justify-between gap-1.5 sm:gap-2 pointer-events-auto max-w-md mx-auto w-full">
          <div className="flex items-center gap-1.5 sm:gap-2.5 bg-white/95 border-2 border-[#0D47A1] backdrop-blur-md px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-full shadow-lg min-w-0 overflow-hidden">
            <img
              src={appLogo}
              onError={(e) => {
                markLogoUrlAsFailed(appLogo);
                (e.target as HTMLImageElement).src = officialLogoFallback;
              }}
              alt="E-Shuttle Logo"
              className="w-6 h-6 sm:w-7 sm:h-7 rounded-full object-cover border border-[#0D47A1] shrink-0"
            />
            <div className="min-w-0">
              <h1 className="font-black text-[#0D47A1] leading-none text-sm sm:text-lg truncate">E-Shuttle</h1>
              <p className="text-[9px] sm:text-[10px] text-[#0D47A1] font-bold truncate">Transit Service</p>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {/* Online Drivers & Stations Indicator */}
            <div
              title="E-Shuttles ready to pick you up"
              className="flex items-center gap-1 sm:gap-1.5 bg-white/95 border-2 border-[#0D47A1] backdrop-blur-md px-2 sm:px-3 py-1 sm:py-1.5 rounded-full text-[#0D47A1] text-[10px] sm:text-xs font-bold shadow-lg whitespace-nowrap"
            >
              <span className="hidden sm:inline">{displayOnlineDrivers.length} Shuttles Ready</span>
              <span className="sm:hidden">{displayOnlineDrivers.length} Ready</span>
            </div>

            {/* Notification Bell Button */}
            <NotificationBellButton
              className="bg-white/95 border-2 border-[#0D47A1] text-[#0D47A1] shadow-lg backdrop-blur-md hover:bg-slate-50 shrink-0"
              iconClassName="w-4 h-4 text-[#0D47A1]"
            />

            {/* Admin Support Chat Button */}
            <button
              type="button"
              onClick={() => {
                setChatTargetDriver({
                  id: 'admin',
                  name: 'E-Shuttle Support Desk',
                  role: 'admin',
                });
                setChatBookingId(undefined);
                setShowChatDrawer(true);
              }}
              title="Contact Admin Support"
              className="p-1.5 sm:p-2 bg-white/95 border-2 border-[#0D47A1] text-[#0D47A1] rounded-full hover:bg-[#E3F2FD] shadow-lg backdrop-blur-md transition-all active:scale-95 shrink-0 flex items-center justify-center"
            >
              <Headphones className="w-3.5 sm:w-4 h-3.5 sm:h-4 text-[#0D47A1]" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Interactive Map View */}
      <div className="flex-1 w-full h-full relative">
        <MapView
          pickup={pickup}
          destination={destination}
          driverLocation={activeBooking?.driverLocation || null}
          customerLiveLocation={customerLiveLocation}
          nearbyDrivers={activeBooking ? [] : displayOnlineDrivers}
          stations={displayStationsOnMap}
          onStationTag={handleDirectStationTag}
          isSelectingLocation={isSelectingOnMap}
          onLocationSelect={handleMapLocationSelect}
          rideStatus={activeBooking?.status}
          showNavigationBanner={!!activeBooking}
          className="w-full h-full"
        />

        {/* Floating Quick Phone GPS Pin Button */}
        {!activeBooking && (
          <button
            onClick={handleUseCurrentGpsLocation}
            disabled={isLocatingGps}
            title="Use my current location"
            className="absolute right-3 sm:right-4 top-20 z-20 min-h-[44px] bg-white hover:bg-[#0D47A1] hover:text-white border-2 border-[#0D47A1] text-[#0D47A1] px-3.5 py-2 rounded-2xl shadow-xl backdrop-blur flex items-center gap-2 active:scale-95 transition-all group"
          >
            <Crosshair className="w-4 h-4 text-[#0D47A1] group-hover:text-white transition-colors" />
            <span className="text-xs font-extrabold tracking-tight">
              {isLocatingGps ? 'Finding...' : 'My Location'}
            </span>
          </button>
        )}
      </div>

      {/* ACTIVE RIDE DISPLAY SHEET (When customer has active booking) */}
      {activeBooking ? (
        <div className="absolute bottom-20 left-0 right-0 z-20 max-w-md mx-auto px-3 sm:px-4 pb-2">
          <div className="bg-white/95 backdrop-blur-xl border-2 border-[#0D47A1] rounded-3xl p-4 sm:p-5 shadow-2xl text-[#0D47A1] animate-in slide-in-from-bottom duration-300">
            {/* Status Header */}
            {activeBooking.status === 'SEARCHING' && (
              <div className="flex flex-col items-center justify-center text-center py-3 space-y-3">
                <span className="text-xs font-bold text-[#0D47A1]/80">
                  Step 1 of 4 · Request Sent
                </span>
                <div className="relative flex items-center justify-center">
                  <div className="w-16 h-16 bg-[#E3F2FD] border-2 border-[#0D47A1] rounded-full flex items-center justify-center animate-pulse text-[#0D47A1]">
                    <Bike className="w-8 h-8 text-[#0D47A1]" />
                  </div>
                  <span className="absolute inset-0 rounded-full border-2 border-[#0D47A1]/40 animate-ping"></span>
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-black text-[#0D47A1]">Looking for a Free Shuttle...</h3>
                  <p className="text-xs text-slate-600 font-medium leading-relaxed">
                    Sent your request for {activeBooking.passengerCount || 1}{' '}
                    {(activeBooking.passengerCount || 1) === 1 ? 'person' : 'people'}. Please wait near your pickup stop.
                  </p>
                </div>
                <div className="w-full bg-[#E3F2FD] h-2 rounded-full overflow-hidden border border-[#0D47A1]/40">
                  <div className="bg-[#0D47A1] h-full w-2/3 animate-pulse"></div>
                </div>
                <button
                  onClick={handleCancelBooking}
                  title="Cancel this shuttle request"
                  className="w-full min-h-[44px] mt-1 text-xs font-bold text-rose-700 hover:text-rose-800 py-2.5 px-4 rounded-2xl border border-rose-300 bg-rose-50/70 hover:bg-rose-100 transition-colors flex items-center justify-center gap-1.5"
                >
                  <X className="w-4 h-4" />
                  <span>Cancel Ride Request</span>
                </button>
              </div>
            )}

            {(activeBooking.status === 'DRIVER_ASSIGNED' ||
              activeBooking.status === 'DRIVER_ARRIVING' ||
              activeBooking.status === 'DRIVER_ARRIVED' ||
              activeBooking.status === 'RIDE_STARTED') && (
              <div className="space-y-3.5">
                {/* 4-Step Ride Progress Bar */}
                {(() => {
                  const stageIdx =
                    activeBooking.status === 'DRIVER_ASSIGNED' || activeBooking.status === 'DRIVER_ARRIVING'
                      ? 1
                      : activeBooking.status === 'DRIVER_ARRIVED'
                      ? 2
                      : 3;
                  const steps = ['Sent', 'Coming', 'Arrived', 'On Ride'];
                  return (
                    <div className="grid grid-cols-4 gap-1 bg-[#F8FAFC] p-2 rounded-2xl border border-[#0D47A1]/20">
                      {steps.map((label, idx) => {
                        const isDone = idx < stageIdx;
                        const isCurrent = idx === stageIdx;
                        return (
                          <div key={label} className="flex flex-col items-center text-center min-w-0">
                            <div
                              className={`w-6 h-6 rounded-full text-[10px] font-black flex items-center justify-center border ${
                                isCurrent
                                  ? 'bg-[#0D47A1] text-white border-[#0D47A1] shadow-sm'
                                  : isDone
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-white text-slate-400 border-slate-300'
                              }`}
                            >
                              {isDone ? '✓' : idx + 1}
                            </div>
                            <span
                              className={`text-[10px] mt-1 truncate w-full ${
                                isCurrent
                                  ? 'font-black text-[#0D47A1]'
                                  : isDone
                                  ? 'font-bold text-emerald-700'
                                  : 'font-medium text-slate-400'
                              }`}
                            >
                              {label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {/* Status Headline & Guidance */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#E3F2FD] border-2 border-[#0D47A1] p-3 rounded-2xl">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-10 h-10 bg-[#0D47A1] rounded-xl flex items-center justify-center text-white shadow-md shrink-0">
                      <Bike className="w-5 h-5 text-white" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-black text-[#0D47A1] leading-tight">
                        {activeBooking.status === 'DRIVER_ASSIGNED' && 'Driver Is On the Way'}
                        {activeBooking.status === 'DRIVER_ARRIVING' && 'Driver Almost Here'}
                        {activeBooking.status === 'DRIVER_ARRIVED' && 'Your Shuttle Is Here!'}
                        {activeBooking.status === 'RIDE_STARTED' && 'On Your Ride'}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-700 mt-0.5 leading-snug">
                        {activeBooking.status === 'DRIVER_ARRIVED'
                          ? 'Look for your shuttle at the stop and hop on.'
                          : activeBooking.status === 'RIDE_STARTED'
                          ? 'Sit back and relax until your drop-off stop.'
                          : 'Please stay ready at your pickup stop (~3 mins).'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Driver Info & Contact Buttons */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F8FAFC] border border-[#0D47A1]/30 p-3 rounded-2xl">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-11 h-11 bg-[#0D47A1] text-white rounded-full flex items-center justify-center text-lg font-black shadow-sm shrink-0">
                      {activeBooking.driverName?.charAt(0) || 'D'}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="font-bold text-sm text-[#0D47A1] truncate">{activeBooking.driverName || 'E-Shuttle Driver'}</h4>
                      <p className="text-xs text-slate-600 font-medium truncate">
                        {sanitizeVehicleInfo(activeBooking.driverVehicleInfo)} · {activeBooking.passengerCount || 1}{' '}
                        {(activeBooking.passengerCount || 1) === 1 ? 'Person' : 'People'} · Free
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 w-full sm:w-auto">
                    {activeBooking.driverId && (
                      <button
                        type="button"
                        onClick={() => {
                          if (activeBooking && activeBooking.driverId) {
                            setChatTargetDriver({
                              id: activeBooking.driverId,
                              name: activeBooking.driverName || 'E-Shuttle Driver',
                              role: 'driver',
                            });
                            setChatBookingId(activeBooking.id);
                            setShowChatDrawer(true);
                          }
                        }}
                        title="Message your driver"
                        className="flex-1 sm:flex-initial min-h-[44px] px-3 py-2 bg-[#0D47A1] hover:bg-[#1565C0] text-white font-bold text-xs rounded-xl shadow-md active:scale-95 transition-transform flex items-center justify-center gap-1.5 border border-[#0D47A1]"
                      >
                        <MessageSquare className="w-4 h-4 text-white" />
                        <span>Message</span>
                      </button>
                    )}
                    {activeBooking.driverPhone && (
                      <a
                        href={`tel:${activeBooking.driverPhone}`}
                        title="Call your driver"
                        className="flex-1 sm:flex-initial min-h-[44px] px-3 py-2 bg-[#E3F2FD] hover:bg-[#0D47A1] hover:text-white text-[#0D47A1] font-bold text-xs rounded-xl shadow-md active:scale-95 transition-transform flex items-center justify-center gap-1.5 border border-[#0D47A1]"
                      >
                        <Phone className="w-4 h-4" />
                        <span>Call</span>
                      </a>
                    )}
                  </div>
                </div>

                {/* Pickup & Destination Summary */}
                <div className="space-y-2 text-xs bg-[#F8FAFC] p-3 rounded-xl border border-[#0D47A1]/30 min-w-0">
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="text-[10px] font-bold text-[#0D47A1] w-14 shrink-0">Pickup:</span>
                    <span className="text-slate-700 font-semibold truncate min-w-0 flex-1">{activeBooking.pickup.address}</span>
                  </div>
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="text-[10px] font-bold text-[#0D47A1] w-14 shrink-0">Drop-off:</span>
                    <span className="text-slate-700 font-semibold truncate min-w-0 flex-1">{activeBooking.destination.address}</span>
                  </div>
                </div>

                {/* Cancel option before ride starts */}
                {activeBooking.status !== 'RIDE_STARTED' && (
                  <button
                    onClick={handleCancelBooking}
                    title="Cancel pick-up request"
                    className="w-full min-h-[44px] text-xs font-bold text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-xl text-center py-2 transition-colors flex items-center justify-center gap-1.5"
                  >
                    <X className="w-4 h-4" />
                    <span>Cancel Ride Request</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      ) : bookingStep === 'select_zone' ? (
        /* STEP 1: CHOOSE SERVICE AREA */
        <div className="absolute bottom-20 left-0 right-0 z-20 max-w-md mx-auto px-3 sm:px-4 pb-2 animate-in fade-in duration-200">
          <div className="bg-white/95 backdrop-blur-xl border-2 border-[#0D47A1] rounded-3xl p-4 sm:p-5 shadow-2xl space-y-3.5 text-[#0D47A1]">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#0D47A1]/20 pb-3">
              <div>
                <span className="text-[11px] font-black text-[#0D47A1]/75 block">Step 1 of 2</span>
                <h3 className="font-black text-base text-[#0D47A1] leading-tight">
                  Where are you riding?
                </h3>
                <p className="text-xs text-slate-600 font-medium mt-0.5">
                  Tap your service area below to start
                </p>
              </div>
              {isLocatingGps ? (
                <span className="text-[11px] bg-blue-50 text-[#0D47A1] border border-blue-200 px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5 shrink-0">
                  <Compass className="w-3.5 h-3.5 text-[#0D47A1] animate-spin" />
                  <span>Finding area...</span>
                </span>
              ) : hasGpsAcquired && detectedUserZone ? (
                <span className="text-[11px] bg-emerald-50 text-emerald-800 border border-emerald-300 px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5 shrink-0">
                  <Compass className="w-3.5 h-3.5 text-emerald-600" />
                  <span>You are in {detectedUserZone.name}</span>
                </span>
              ) : hasGpsAcquired && !detectedUserZone ? (
                <span
                  title="Your phone location is currently outside service areas"
                  className="text-[11px] bg-amber-50 text-amber-900 border border-amber-300 px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5 shrink-0"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>Outside Service Area</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleUseCurrentGpsLocation}
                  className="min-h-[40px] text-xs bg-[#E3F2FD] hover:bg-[#0D47A1] text-[#0D47A1] hover:text-white border border-[#0D47A1]/40 px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5 shrink-0 transition-all active:scale-95 shadow-sm"
                  title="Use phone location to find your area"
                >
                  <Compass className="w-4 h-4" />
                  <span>Find My Area</span>
                </button>
              )}
            </div>

            {/* Error Banner */}
            {bookingError && (
              <div className="bg-rose-50 border border-rose-300 text-rose-700 text-xs p-2.5 rounded-xl font-medium flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{bookingError}</span>
              </div>
            )}

            {/* Area Cards List */}
            <div className="space-y-3 max-h-[52vh] overflow-y-auto pr-1">
              {zones.length === 0 ? (
                <div className="p-6 text-center bg-[#F8FAFC] rounded-2xl border border-dashed border-[#0D47A1]/30 text-xs text-slate-500 font-medium">
                  Loading shuttle areas...
                </div>
              ) : (
                zones.map((z) => {
                  const isGpsMatch = Boolean(
                    hasGpsAcquired &&
                    userLiveCoords &&
                    detectedUserZone?.id === z.id &&
                    checkLocationWithinZone(userLiveCoords.latitude, userLiveCoords.longitude, z, activeStations).isWithinZone
                  );
                  const stationCount = getStationsForZone(z, activeStations).length;

                  return (
                    <div
                      key={z.id}
                      onClick={() => handleSelectZone(z.id)}
                      className="group relative min-h-[88px] bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-3xl p-4 flex items-center justify-between shadow-xl hover:shadow-2xl active:scale-[0.98] transition-all cursor-pointer border-2 border-[#0D47A1] overflow-hidden"
                    >
                      <div className="absolute right-0 top-0 bottom-0 w-1/3 bg-gradient-to-l from-white/10 to-transparent pointer-events-none" />

                      <div className="flex items-center gap-3.5 min-w-0 flex-1">
                        <div className="w-14 h-14 sm:w-16 sm:h-16 shrink-0 rounded-2xl bg-white p-0.5 flex items-center justify-center shadow-md border border-white/50 overflow-hidden">
                          <img
                            src={appLogo}
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              markLogoUrlAsFailed(appLogo);
                              (e.target as HTMLImageElement).src = officialLogoFallback;
                            }}
                            alt="E-Shuttle Official Logo"
                            className="w-full h-full object-cover rounded-[14px]"
                          />
                        </div>

                        <div className="min-w-0 flex-1 pr-2">
                          <h4 className="font-black text-base sm:text-lg text-white leading-tight truncate">
                            {z.name}
                          </h4>
                          <p className="text-blue-100 font-medium text-xs mt-1 truncate">
                            {isGpsMatch ? 'Recommended (Near You) · ' : 'Tap to book · '}
                            <span className="tabular-nums font-bold text-white">{stationCount} stops</span>
                          </p>
                        </div>
                      </div>

                      <div className="w-11 h-11 bg-white rounded-full flex items-center justify-center text-[#0D47A1] shrink-0 shadow-md group-hover:translate-x-1 transition-transform">
                        <ArrowRight className="w-5 h-5 stroke-[2.5]" />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : (
        /* STEP 2: NUMBERED 1-2-3 RIDE BOOKING SHEET */
        <div className="absolute bottom-20 left-0 right-0 z-20 max-w-md mx-auto px-3 sm:px-4 pb-2 animate-in fade-in duration-200">
          <div className="bg-white/95 backdrop-blur-xl border-2 border-[#0D47A1] rounded-3xl p-4 shadow-2xl space-y-3 text-[#0D47A1] max-h-[72vh] overflow-y-auto">
            {/* Always-Visible Area Header with Back Button on Mobile & Desktop */}
            <div className="flex items-center justify-between gap-2 bg-[#E3F2FD] border border-[#0D47A1]/40 px-3 py-2 rounded-2xl">
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-bold text-[#0D47A1]/75 block leading-none">
                  Step 2 of 2 · Selected Area
                </span>
                <span className="text-sm font-black text-[#0D47A1] truncate block mt-0.5">
                  {activeZoneObj?.name || 'Service Area'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setBookingStep('select_zone')}
                className="min-h-[40px] px-3 py-1.5 bg-white hover:bg-[#0D47A1] hover:text-white text-[#0D47A1] text-xs font-bold rounded-xl border-2 border-[#0D47A1] shrink-0 shadow-xs transition-all active:scale-95 flex items-center gap-1"
              >
                <span>← Back to Areas</span>
              </button>
            </div>

            {/* Error Banner */}
            {bookingError && (
              <div className="bg-rose-50 border border-rose-300 text-rose-700 text-xs p-2.5 rounded-xl font-medium flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{bookingError}</span>
              </div>
            )}

            {/* FRIENDLY PICKUP LOCATION HELPER IF NOT AT STOP */}
            {userLiveCoords && !userLocationPickupMatch.isMatch && (
              <div className="bg-rose-50 border-2 border-rose-400 p-3 rounded-2xl space-y-2 animate-in slide-in-from-bottom duration-200">
                <div className="flex items-start gap-2 text-rose-900">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <span className="font-black block text-rose-800">Not at This Pickup Stop Yet</span>
                    <span className="font-medium text-rose-700">
                      You are <b>{userLocationPickupMatch.distanceMeters >= 1000 ? `${(userLocationPickupMatch.distanceMeters / 1000).toFixed(1)} km` : `${userLocationPickupMatch.distanceMeters}m`}</b> away from <b>{userLocationPickupMatch.stationName}</b>. Walk to that stop or switch to the closest stop below.
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleSnapPickupToUserStation}
                    className="flex-1 min-h-[44px] py-2 px-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-transform"
                  >
                    <Navigation className="w-4 h-4" />
                    <span>Use Closest Pickup Stop</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleUseCurrentGpsLocation}
                    className="min-h-[44px] py-2 px-3 bg-white hover:bg-rose-100 text-rose-800 border border-rose-300 rounded-xl text-xs font-bold flex items-center justify-center gap-1 shadow-sm active:scale-95 transition-transform"
                  >
                    <Crosshair className="w-4 h-4" />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>
            )}

            {/* FRIENDLY OUTSIDE AREA WARNING FOR PICKUP */}
            {!proximityCheck.isWithinRadius && (
              <div className="bg-amber-50 border-2 border-amber-400 p-3 rounded-2xl space-y-2 animate-in slide-in-from-bottom duration-200">
                <div className="flex items-start gap-2 text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <span className="font-black block text-amber-900">Pickup Stop Too Far</span>
                    <span className="font-medium text-amber-800">
                      This pin is <b>{formattedDistanceToNearest}</b> from the closest shuttle stop (<b>{proximityCheck.nearestStation?.name || 'Closest Stop'}</b>).
                    </span>
                  </div>
                </div>

                {proximityCheck.nearestStation && (
                  <button
                    type="button"
                    onClick={handleSnapToNearestStation}
                    className="w-full min-h-[44px] py-2 px-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-transform"
                  >
                    <Navigation className="w-4 h-4" />
                    <span>Use Closest Pickup Stop</span>
                  </button>
                )}
              </div>
            )}

            {/* FRIENDLY OUTSIDE AREA WARNING FOR DROP-OFF */}
            {destination && destinationProximityCheck && !destinationProximityCheck.isWithinRadius && (
              <div className="bg-amber-50 border-2 border-amber-400 p-3 rounded-2xl space-y-2 animate-in slide-in-from-bottom duration-200">
                <div className="flex items-start gap-2 text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <span className="font-black block text-amber-900">Drop-off Stop Outside Route</span>
                    <span className="font-medium text-amber-800">
                      This pin is <b>{formattedDistanceToNearestDest}</b> from the closest stop (<b>{destinationProximityCheck.nearestStation?.name || 'Closest Stop'}</b>).
                    </span>
                  </div>
                </div>

                {destinationProximityCheck.nearestStation && (
                  <button
                    type="button"
                    onClick={handleSnapToNearestDestStation}
                    className="w-full min-h-[44px] py-2 px-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition-transform"
                  >
                    <Navigation className="w-4 h-4" />
                    <span>Use Closest Drop-off Stop</span>
                  </button>
                )}
              </div>
            )}

            {/* READY LOCATION CONFIRMATION */}
            {hasGpsAcquired && userLiveCoords && userLocationPickupMatch.isMatch && proximityCheck.isWithinRadius && proximityCheck.nearestStation && (!destination || destinationProximityCheck?.isWithinRadius) && (
              <div className="bg-emerald-50 border border-emerald-300 px-3 py-2 rounded-xl flex flex-wrap items-center justify-between gap-1.5 text-xs text-emerald-900 font-bold">
                <div className="flex items-center gap-1.5 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>You are at this pickup stop</span>
                </div>
                <span className="text-[11px] font-semibold text-emerald-800 tabular-nums shrink-0">
                  {userLocationPickupMatch.distanceMeters}m away
                </span>
              </div>
            )}

            {/* NUMBERED STEP 1: PICKUP STOP */}
            <div className="bg-[#F8FAFC] rounded-2xl p-3 border border-[#0D47A1]/30 space-y-2.5 min-w-0 overflow-hidden">
              <div className="flex items-start gap-2.5 min-w-0">
                <span className="w-6 h-6 rounded-full bg-[#0D47A1] text-white text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <div className="min-w-0 flex-1 overflow-hidden">
                  <div className="text-xs font-black text-[#0D47A1]">
                    Step 1 · Pickup Stop (Where you are)
                  </div>
                  <div className="text-xs font-semibold text-slate-700 truncate mt-0.5">{pickup.address}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowPickupModal(true)}
                  className="flex-1 min-w-[120px] min-h-[44px] py-2 px-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all active:scale-95"
                >
                  <Layers className="w-4 h-4 text-white shrink-0" />
                  <span>Pick Stop</span>
                </button>

                <button
                  type="button"
                  onClick={handleUseCurrentGpsLocation}
                  disabled={isLocatingGps}
                  className="min-h-[44px] py-2 px-3 bg-white hover:bg-[#E3F2FD] text-[#0D47A1] border border-[#0D47A1] rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm shrink-0"
                >
                  <Crosshair className="w-4 h-4 shrink-0" />
                  <span>My Location</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsSelectingOnMap('pickup')}
                  className="min-h-[44px] py-2 px-3 bg-white hover:bg-[#E3F2FD] text-[#0D47A1] border border-[#0D47A1] rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm shrink-0"
                >
                  <MapPin className="w-4 h-4 shrink-0" />
                  <span>Map</span>
                </button>
              </div>
            </div>

            {/* NUMBERED STEP 2: DROP-OFF STOP */}
            <button
              type="button"
              onClick={() => setShowDestinationModal(true)}
              className={`w-full text-left rounded-2xl p-3 border-2 flex items-center justify-between gap-2.5 cursor-pointer transition-colors min-w-0 overflow-hidden min-h-[64px] ${
                destination
                  ? 'bg-[#F8FAFC] hover:bg-[#E3F2FD] border-[#0D47A1]/30'
                  : 'bg-[#E3F2FD]/70 hover:bg-[#E3F2FD] border-[#0D47A1]'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1 overflow-hidden">
                <span className="w-6 h-6 rounded-full bg-[#0D47A1] text-white text-xs font-black flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <div className="min-w-0 flex-1 overflow-hidden">
                  <div className="text-xs font-black text-[#0D47A1]">
                    Step 2 · Where are you going?
                  </div>
                  <div className={`text-xs truncate mt-0.5 ${destination ? 'font-semibold text-slate-700' : 'font-bold text-[#0D47A1]'}`}>
                    {destination ? destination.address : 'Tap here to pick your drop-off stop'}
                  </div>
                </div>
              </div>
              <span className="text-xs font-bold text-white bg-[#0D47A1] px-3 py-2 rounded-xl flex items-center gap-1 shrink-0 min-h-[40px]">
                <Search className="w-3.5 h-3.5 text-white" />
                <span>{destination ? 'Change' : 'Choose'}</span>
              </span>
            </button>

            {/* NUMBERED STEP 3: NUMBER OF RIDERS (1 TO 6 STEPPER) */}
            <div className="bg-[#F8FAFC] rounded-2xl p-3 border border-[#0D47A1]/30 space-y-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-6 h-6 rounded-full bg-[#0D47A1] text-white text-xs font-black flex items-center justify-center shrink-0">
                  3
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-black text-[#0D47A1] leading-tight">
                    Step 3 · How many people are riding?
                  </div>
                  <div className="text-[11px] text-slate-500 font-medium">
                    Shuttle fits up to {MAX_SHUTTLE_PASSENGERS} seats total
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 bg-white border border-[#0D47A1]/35 rounded-xl p-1.5">
                <button
                  type="button"
                  onClick={() => setPassengerCount((prev) => Math.max(1, prev - 1))}
                  disabled={passengerCount <= 1}
                  aria-label="Decrease number of riders"
                  className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[#E3F2FD] hover:bg-[#BBDEFB] text-[#0D47A1] disabled:bg-slate-100 disabled:text-slate-300 disabled:cursor-not-allowed flex items-center justify-center transition-all active:scale-95 shrink-0"
                >
                  <Minus className="w-4 h-4 stroke-[2.5]" />
                </button>

                <div className="flex-1 text-center min-w-0 px-2">
                  <div className="text-sm font-black text-[#0D47A1] tabular-nums">
                    {passengerCount === 1 ? '1 Person' : `${passengerCount} People`}
                  </div>
                  <div className="text-[11px] text-slate-500 font-medium tabular-nums">
                    Up to {MAX_SHUTTLE_PASSENGERS} max
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setPassengerCount((prev) => Math.min(MAX_SHUTTLE_PASSENGERS, prev + 1))}
                  disabled={passengerCount >= MAX_SHUTTLE_PASSENGERS}
                  aria-label="Increase number of riders"
                  className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[#0D47A1] hover:bg-[#1565C0] text-white disabled:bg-slate-100 disabled:text-slate-300 disabled:cursor-not-allowed flex items-center justify-center transition-all active:scale-95 shrink-0"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                </button>
              </div>
            </div>

            {/* Route & Shuttle Preview Summary */}
            {destination && (
              <div className="bg-[#E3F2FD] border-2 border-[#0D47A1] rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2 text-[#0D47A1] animate-in fade-in duration-200">
                <div className="min-w-0">
                  <div className="text-sm font-black text-[#0D47A1]">Free Shuttle Ride</div>
                  <div className="text-xs text-slate-700 font-medium">
                    {passengerCount === 1 ? '1 Person' : `${passengerCount} People`} · No fare required
                  </div>
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <div className="text-xs font-black text-[#0D47A1]">{distanceKm} km trip</div>
                  <div className="text-[11px] text-[#0D47A1] font-bold">About {estMinutes} mins</div>
                </div>
              </div>
            )}

            {/* Big Primary Action Button */}
            <button
              onClick={handleConfirmBooking}
              disabled={
                !destination ||
                isBookingLoading ||
                !proximityCheck.isWithinRadius ||
                (userLiveCoords !== null && !userLocationPickupMatch.isMatch) ||
                (destinationProximityCheck !== null && !destinationProximityCheck.isWithinRadius)
              }
              className={`w-full min-h-[48px] py-3.5 px-4 rounded-2xl font-black text-sm shadow-xl flex items-center justify-center gap-2 transition-all active:scale-[0.98] ${
                destination &&
                !isBookingLoading &&
                proximityCheck.isWithinRadius &&
                (userLiveCoords === null || userLocationPickupMatch.isMatch) &&
                (!destinationProximityCheck || destinationProximityCheck.isWithinRadius)
                  ? 'bg-[#0D47A1] hover:bg-[#1565C0] text-white shadow-blue-900/30 border border-[#0D47A1]'
                  : 'bg-slate-200 text-slate-500 cursor-not-allowed border border-slate-300'
              }`}
            >
              <Send className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {isBookingLoading
                  ? 'Sending Your Request...'
                  : userLiveCoords !== null && !userLocationPickupMatch.isMatch
                  ? 'Move Closer to Pickup Stop First'
                  : !proximityCheck.isWithinRadius
                  ? 'Pick a Stop Inside Area First'
                  : destination && destinationProximityCheck && !destinationProximityCheck.isWithinRadius
                  ? 'Pick a Valid Drop-off Stop'
                  : destination
                  ? `Request Free Shuttle (${passengerCount === 1 ? '1 Person' : `${passengerCount} People`})`
                  : 'First, Pick Drop-off in Step 2'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* PICKUP STATION SELECTION MODAL */}
      {showPickupModal && (
        <div className="fixed inset-0 z-50 bg-[#0D47A1]/30 backdrop-blur-sm flex items-end sm:items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl w-full max-w-md p-5 space-y-3.5 max-h-[85vh] flex flex-col shadow-2xl text-[#0D47A1]">
            <div className="flex items-center justify-between gap-2 border-b border-[#0D47A1]/20 pb-3">
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-black text-[#0D47A1] flex items-center gap-2 truncate">
                  <MapPin className="w-4 h-4 text-[#0D47A1]" />
                  <span>Pick Your Pickup Stop</span>
                </h3>
                {activeZoneObj && (
                  <div className="text-xs text-slate-600 font-semibold mt-0.5">
                    {activeZoneObj.name} · {filteredPickupStations.length} stops
                  </div>
                )}
              </div>
              <button
                onClick={() => setShowPickupModal(false)}
                className="min-h-[40px] text-[#0D47A1] hover:bg-[#0D47A1] hover:text-white px-3 py-1.5 rounded-xl bg-[#E3F2FD] text-xs font-bold flex items-center gap-1 border border-[#0D47A1] transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
                <span>Close</span>
              </button>
            </div>

            {/* Search filter */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400" />
              <input
                type="text"
                placeholder={`Search stop name in ${activeZoneObj?.name || 'Area'}...`}
                value={pickupSearch}
                onChange={(e) => setPickupSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-2.5 bg-[#E3F2FD]/50 border border-[#0D47A1] rounded-xl text-xs text-[#0D47A1] font-bold placeholder-slate-400 focus:outline-none"
              />
            </div>

            <div className="overflow-y-auto space-y-2 flex-1 pr-1">
              <div className="text-xs font-bold text-slate-500">
                Stops ({filteredPickupStations.length})
              </div>

              {filteredPickupStations.length === 0 ? (
                <div className="p-4 text-center bg-[#F8FAFC] rounded-2xl border border-dashed border-[#0D47A1]/30 text-xs text-slate-500 font-medium">
                  No stops found in this area. Close and go back to choose another area.
                </div>
              ) : (
                filteredPickupStations.map((st) => {
                  const distFromUser = userLiveCoords
                    ? calculateDistanceMeters(userLiveCoords.latitude, userLiveCoords.longitude, st.latitude, st.longitude)
                    : null;
                  const isUserAtStation = distFromUser !== null && distFromUser <= (st.radiusMeters || 100);
                  const formattedDist = distFromUser !== null
                    ? distFromUser >= 1000
                      ? `${(distFromUser / 1000).toFixed(1)} km from you`
                      : `${Math.round(distFromUser)}m from you`
                    : null;

                  return (
                    <button
                      key={st.id}
                      onClick={() => {
                        setPickup({
                          latitude: st.latitude,
                          longitude: st.longitude,
                          address: `${st.name} (${st.address})`,
                        });
                        setBookingError(null);
                        setShowPickupModal(false);
                      }}
                      className={`w-full text-left p-3 rounded-2xl border transition-colors group flex items-start gap-3 ${
                        isUserAtStation
                          ? 'bg-emerald-50/60 border-emerald-400 hover:bg-emerald-100/70'
                          : 'bg-[#F8FAFC] hover:bg-[#E3F2FD] border-[#0D47A1]/30 hover:border-[#0D47A1]'
                      }`}
                    >
                      <div className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
                        isUserAtStation
                          ? 'bg-emerald-600 border-emerald-700 text-white'
                          : 'bg-[#E3F2FD] border-[#0D47A1] text-[#0D47A1] group-hover:bg-[#0D47A1] group-hover:text-white'
                      }`}>
                        <MapPin className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <div className="text-sm font-bold text-[#0D47A1] truncate min-w-0">{st.name}</div>
                          <div className="flex flex-wrap items-center gap-1 shrink-0">
                            {isUserAtStation ? (
                              <span className="text-[9px] font-mono font-black text-emerald-900 bg-emerald-200 border border-emerald-400 px-1.5 py-0.5 rounded animate-pulse">
                                ✓ You are here
                              </span>
                            ) : formattedDist ? (
                              <span className="text-[9px] font-mono font-bold text-slate-600 bg-slate-100 border border-slate-300 px-1.5 py-0.5 rounded">
                                {formattedDist}
                              </span>
                            ) : null}
                            <span className="text-[9px] font-bold text-white bg-[#0D47A1] px-1.5 py-0.5 rounded uppercase">
                              {st.category || 'Stop'}
                            </span>
                          </div>
                        </div>
                        <div className="text-xs text-slate-500 truncate">{st.address}</div>
                        {st.description && <div className="text-[10px] text-slate-400 italic truncate mt-0.5">{st.description}</div>}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <button
              onClick={() => {
                setShowPickupModal(false);
                setIsSelectingOnMap('pickup');
              }}
              className="w-full py-3 rounded-2xl bg-[#0D47A1] hover:bg-[#1565C0] text-white border border-[#0D47A1] font-black text-xs uppercase flex items-center justify-center gap-2 transition-colors shadow-md"
            >
              <Crosshair className="w-4 h-4 text-white" />
              <span>Tap Station Pin on Map</span>
            </button>
          </div>
        </div>
      )}

      {/* DESTINATION SELECTION MODAL */}
      {showDestinationModal && (
        <div className="fixed inset-0 z-50 bg-[#0D47A1]/30 backdrop-blur-sm flex items-end sm:items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl w-full max-w-md p-5 space-y-3.5 max-h-[85vh] flex flex-col shadow-2xl text-[#0D47A1]">
            <div className="flex items-center justify-between gap-2 border-b border-[#0D47A1]/20 pb-3">
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-black text-[#0D47A1] flex items-center gap-2 truncate">
                  <MapPin className="w-4 h-4 text-[#0D47A1] shrink-0" />
                  <span className="truncate">Pick Your Drop-off Stop</span>
                </h3>
                {activeZoneObj && (
                  <div className="text-xs text-slate-600 font-semibold mt-0.5">
                    {activeZoneObj.name} · {filteredDestinationStations.length} stops
                  </div>
                )}
              </div>
              <button
                onClick={() => setShowDestinationModal(false)}
                className="min-h-[40px] text-[#0D47A1] hover:bg-[#0D47A1] hover:text-white px-3 py-1.5 rounded-xl bg-[#E3F2FD] text-xs font-bold flex items-center gap-1 border border-[#0D47A1] transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
                <span>Close</span>
              </button>
            </div>

            {/* Search filter */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400" />
              <input
                type="text"
                placeholder={`Search stop name in ${activeZoneObj?.name || 'Area'}...`}
                value={destinationSearch}
                onChange={(e) => setDestinationSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-2.5 bg-[#E3F2FD]/50 border border-[#0D47A1] rounded-xl text-xs text-[#0D47A1] font-bold placeholder-slate-400 focus:outline-none"
              />
            </div>

            <div className="overflow-y-auto space-y-2 flex-1 pr-1">
              <div className="text-xs font-bold text-slate-500">
                Stops ({filteredDestinationStations.length})
              </div>

              {filteredDestinationStations.length === 0 ? (
                <div className="p-4 text-center bg-[#F8FAFC] rounded-2xl border border-dashed border-[#0D47A1]/30 text-xs text-slate-500 font-medium">
                  No stops found in this area. Close and go back to choose another area.
                </div>
              ) : (
                filteredDestinationStations.map((st) => (
                  <button
                    key={st.id}
                    onClick={() => {
                      setDestination({
                        latitude: st.latitude,
                        longitude: st.longitude,
                        address: `${st.name} (${st.address})`,
                      });
                      setShowDestinationModal(false);
                    }}
                    className="w-full text-left p-3 rounded-2xl bg-[#F8FAFC] hover:bg-[#E3F2FD] border border-[#0D47A1]/30 hover:border-[#0D47A1] flex items-start gap-3 transition-colors group"
                  >
                    <div className="w-8 h-8 rounded-xl bg-[#E3F2FD] border border-[#0D47A1] flex items-center justify-center text-[#0D47A1] shrink-0 group-hover:bg-[#0D47A1] group-hover:text-white transition-colors">
                      <MapPin className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <div className="text-sm font-bold text-[#0D47A1] truncate min-w-0">{st.name}</div>
                        <span className="text-[9px] font-bold text-white bg-[#0D47A1] px-1.5 py-0.5 rounded uppercase shrink-0">
                          {st.category || 'Stop'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 truncate">{st.address}</div>
                    </div>
                  </button>
                ))
              )}
            </div>

            <button
              onClick={() => {
                setShowDestinationModal(false);
                setIsSelectingOnMap('destination');
              }}
              className="w-full py-3 rounded-2xl bg-[#0D47A1] hover:bg-[#1565C0] text-white border border-[#0D47A1] font-black text-xs uppercase flex items-center justify-center gap-2 transition-colors shadow-md"
            >
              <Crosshair className="w-4 h-4 text-white" />
              <span>Tap Station Pin on Map</span>
            </button>
          </div>
        </div>
      )}


      {/* LIVE RIDE CHAT DRAWER */}
      <ChatDrawer
        isOpen={showChatDrawer}
        onClose={() => setShowChatDrawer(false)}
        initialBookingId={chatBookingId}
        initialTargetUser={chatTargetDriver || undefined}
        initialChannelType="booking"
      />
    </div>
  );
};
