import React, { useState, useEffect } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { MapView } from '../MapView';
import { Booking, DriverAvailability, LocationPoint } from '../../types';
import {
  Power,
  CheckCircle2,
  Play,
  CheckSquare,
  Zap,
  Phone,
  MessageSquare,
  Info,
  X,
  Users,
  CreditCard,
  Headphones,
  ChevronDown,
  ChevronUp,
  ChevronRight,
} from 'lucide-react';
import {
  listenToNearbySearchingBookings,
  listenToDriverActiveBookings,
  acceptBookingAtomic,
  updateBookingStatus,
  updateMultipleBookingsStatus,
  updateDriverLocation,
  MAX_SHUTTLE_PASSENGERS,
  MAX_POOLED_BOOKINGS,
} from '../../services/bookingService';
import { unbindDriverFromEbike } from '../../services/ebikeService';
import { calculateBearingDegrees } from '../../services/routingService';
import { calculateDistanceMeters } from '../../services/stationService';
import { doc, updateDoc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { useAppLogo, markLogoUrlAsFailed, officialLogoFallback } from '../../services/logoService';
import { sanitizeVehicleInfo } from '../../utils/sanitizeVehicle';
import {
  playPickupChime,
  speakPickupAnnouncement,
  addAppNotification,
  registerDriverFcmPushSubscription,
  getSubscribedDriverPushInfo,
  claimAlertKeyOnce,
  hasAlertKeyFired,
} from '../../services/notificationService';
import {
  PickupNotificationBanner,
  PickupNotificationData,
} from '../Common/PickupNotificationBanner';
import { NotificationBellButton } from '../Common/NotificationBellButton';
import { SuspendedAccountPortal } from '../Common/SuspendedAccountPortal';
import { ChatDrawer } from '../Common/ChatDrawer';

export const DriverHome: React.FC = () => {
  const { driverProfile, currentUser, logout } = useAuth();
  const { logoUrl: appLogo } = useAppLogo();
  const toast = useToast();

  if (driverProfile?.accountStatus === 'SUSPENDED') {
    return <SuspendedAccountPortal />;
  }

  const [availability, setAvailability] = useState<DriverAvailability>(
    driverProfile?.availability || 'OFFLINE'
  );
  const [nearbyRequests, setNearbyRequests] = useState<Booking[]>([]);
  const [activeRides, setActiveRides] = useState<Booking[]>([]);
  const [selectedMapBookingId, setSelectedMapBookingId] = useState<string | null>(null);
  const [sheetExpanded, setSheetExpanded] = useState<boolean>(true);
  const [sheetTab, setSheetTab] = useState<'active' | 'requests'>('active');
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusUpdatingId, setStatusUpdatingId] = useState<string | null>(null);
  const [batchUpdating, setBatchUpdating] = useState<boolean>(false);
  const [showInfoTooltip, setShowInfoTooltip] = useState<boolean>(false);
  const [fcmPushReady, setFcmPushReady] = useState<boolean>(() =>
    Boolean(getSubscribedDriverPushInfo()?.fcmToken)
  );
  const [driverNotification, setDriverNotification] = useState<PickupNotificationData | null>(null);
  const [driverLiveLocation, setDriverLiveLocation] = useState<LocationPoint | null>(
    driverProfile?.currentLocation || null
  );
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsRetryTick, setGpsRetryTick] = useState<number>(0);
  const prevRequestCountRef = React.useRef<number>(0);
  const driverAlerted300mRef = React.useRef<string | null>(null);
  const prevDriverGpsRef = React.useRef<{ lat: number; lng: number; heading: number | null } | null>(null);

  // Compute Pooling & Seat Capacity
  const occupiedSeats = activeRides.reduce((sum, b) => sum + Math.max(1, Number(b.passengerCount || 1)), 0);
  const remainingSeats = Math.max(0, MAX_SHUTTLE_PASSENGERS - occupiedSeats);
  const canPoolMore = occupiedSeats < MAX_SHUTTLE_PASSENGERS && activeRides.length < MAX_POOLED_BOOKINGS;
  const activeRide = activeRides.find((r) => r.id === selectedMapBookingId) || activeRides[0] || null;

  // Chat Drawer State
  const [showChatDrawer, setShowChatDrawer] = useState<boolean>(false);
  const [chatTargetUser, setChatTargetUser] = useState<{ id: string; name: string; role: 'customer' | 'driver' | 'admin' } | null>(null);
  const [chatBookingId, setChatBookingId] = useState<string | undefined>(undefined);

  // Stable refs for live values inside callbacks without tearing down Firestore/GPS listeners
  const driverProfileRef = React.useRef(driverProfile);
  const activeRidesRef = React.useRef(activeRides);
  const activeRideRef = React.useRef(activeRide);
  const remainingSeatsRef = React.useRef(remainingSeats);
  const lastGpsWriteRef = React.useRef<{ time: number; lat: number; lng: number }>({
    time: 0,
    lat: 0,
    lng: 0,
  });

  useEffect(() => {
    driverProfileRef.current = driverProfile;
  }, [driverProfile]);

  useEffect(() => {
    activeRidesRef.current = activeRides;
    activeRideRef.current = activeRide;
    remainingSeatsRef.current = remainingSeats;
  }, [activeRides, activeRide, remainingSeats]);

  // Sync driver availability state only when primitive availability changes
  useEffect(() => {
    if (driverProfile?.availability) {
      setAvailability(driverProfile.availability);
    }
  }, [driverProfile?.availability]);

  // Register FCM / Service Worker Web Push only when driver ID, approval status, or zone changes
  useEffect(() => {
    if (currentUser?.uid && driverProfile?.accountStatus === 'APPROVED') {
      registerDriverFcmPushSubscription(
        currentUser.uid,
        driverProfile.zoneId,
        driverProfile.zoneName
      )
        .then((res) => {
          if (res.granted && res.fcmToken) {
            setFcmPushReady(true);
          }
        })
        .catch(() => {});
    }
  }, [
    currentUser?.uid,
    driverProfile?.accountStatus,
    driverProfile?.zoneId,
    driverProfile?.zoneName,
  ]);

  // 0. Auto-reconcile & disconnect if active E-Shuttle was taken over by another driver
  useEffect(() => {
    if (!currentUser || !driverProfile?.activeEbikeId) return;

    const ebikeRef = doc(db, 'ebikes', driverProfile.activeEbikeId);
    const unsub = onSnapshot(
      ebikeRef,
      async (snap) => {
        if (snap.exists()) {
          const bikeData = snap.data();
          if (bikeData.currentDriverId && bikeData.currentDriverId !== currentUser.uid) {
            // E-Shuttle has been taken over by another driver
            await updateDoc(doc(db, 'drivers', currentUser.uid), {
              activeEbikeId: null,
              availability: 'OFFLINE',
              vehicleInfo: 'Unassigned E-Shuttle',
              disconnectNotice: `Disconnected from ${bikeData.name || 'E-Shuttle'}: Vehicle was taken over by another driver.`,
              updatedAt: serverTimestamp(),
            });
          }
        } else {
          await updateDoc(doc(db, 'drivers', currentUser.uid), {
            activeEbikeId: null,
            availability: 'OFFLINE',
            vehicleInfo: 'Unassigned E-Shuttle',
            updatedAt: serverTimestamp(),
          });
        }
      },
      (err) => {
        if (err.code !== 'permission-denied') {
          console.error('Error monitoring ebike takeover:', err);
        }
      }
    );

    return () => unsub();
  }, [currentUser?.uid, driverProfile?.activeEbikeId]);

  // 1. Subscribe to all active pooled rides assigned to this driver
  useEffect(() => {
    if (!currentUser?.uid) return;
    const unsub = listenToDriverActiveBookings(currentUser.uid, (bookings) => {
      setActiveRides(bookings);
      const totalPax = bookings.reduce((sum, b) => sum + Math.max(1, Number(b.passengerCount || 1)), 0);
      if (bookings.length >= MAX_POOLED_BOOKINGS || totalPax >= MAX_SHUTTLE_PASSENGERS) {
        setAvailability('BUSY');
      } else if (bookings.length > 0) {
        setAvailability('ONLINE');
      } else {
        driverAlerted300mRef.current = null;
      }
    });
    return () => unsub();
  }, [currentUser?.uid]);

  // 2. Subscribe to nearby searching requests when driver is on duty, approved, paired, and has remaining shuttle seat capacity
  // IMPORTANT: Depends only on primitive status/zone/capacity flags so GPS updates never reset this listener!
  useEffect(() => {
    if (
      !driverProfile?.uid ||
      driverProfile.accountStatus !== 'APPROVED' ||
      availability === 'OFFLINE' ||
      !driverProfile.activeEbikeId ||
      !canPoolMore
    ) {
      setNearbyRequests([]);
      prevRequestCountRef.current = 0;
      return;
    }

    const unsub = listenToNearbySearchingBookings(
      driverProfileRef.current?.currentLocation,
      5, // 5 km search radius fallback
      (bookings) => {
        const curRemainingSeats = remainingSeatsRef.current;
        const curActiveCount = activeRidesRef.current.length;

        // Alert once per unseen booking ID (persisted so tab switches, reloads, or capacity changes never re-fire)
        const unseenBookings = bookings.filter(
          (b) => b.id && claimAlertKeyOnce(`driver_modal_req:${driverProfile.uid}:${b.id}`)
        );

        if (unseenBookings.length > 0 && bookings.length > 0) {
          const isMulti = bookings.length > 1;
          const totalWaitingPax = bookings.reduce(
            (sum, b) => sum + Math.max(1, Number(b.passengerCount || 1)),
            0
          );

          // Group by station stops with passenger counts
          const stationCounts: Record<string, { reqs: number; pax: number }> = {};
          bookings.forEach((b) => {
            const stName = b.pickup.address.split('(')[0].trim();
            const pax = Math.max(1, Number(b.passengerCount || 1));
            if (!stationCounts[stName]) {
              stationCounts[stName] = { reqs: 0, pax: 0 };
            }
            stationCounts[stName].reqs += 1;
            stationCounts[stName].pax += pax;
          });
          const stationBreakdown = Object.entries(stationCounts)
            .map(([st, info]) => `${st} (${info.reqs} req · ${info.pax} ${info.pax > 1 ? 'people' : 'person'})`)
            .join(' · ');

          const requestItems = bookings.map((b) => {
            const reqPax = Math.max(1, Number(b.passengerCount || 1));
            const fitsCapacity = reqPax <= curRemainingSeats && curActiveCount < MAX_POOLED_BOOKINGS;
            return {
              id: b.id,
              customerName: b.customerName,
              passengerCount: reqPax,
              pickupAddress: b.pickup.address,
              destinationAddress: b.destination.address,
              distanceKm: b.distanceKm,
              canAccept: fitsCapacity,
              onAccept: () => {
                handleAcceptRide(b);
              },
            };
          });

          const firstAcceptableBooking =
            bookings.find((b) => Math.max(1, Number(b.passengerCount || 1)) <= curRemainingSeats) ||
            bookings[0];
          const firstPax = Math.max(1, Number(firstAcceptableBooking.passengerCount || 1));

          const firstUnseenKey = `ui_alert:booking_req_${unseenBookings[0].id}`;
          if (!hasAlertKeyFired(firstUnseenKey)) {
            playPickupChime('new_request');
          }

          if (isMulti) {
            speakPickupAnnouncement(
              `Pickup alert: ${bookings.length} ride requests with ${totalWaitingPax} ${totalWaitingPax > 1 ? 'people' : 'person'} waiting.`
            );
            setDriverNotification({
              id: String(Date.now()),
              type: 'new_request',
              centeredModal: true,
              requestCount: bookings.length,
              totalPassengers: totalWaitingPax,
              requestItems,
              title: `${bookings.length} Waiting Rides · ${totalWaitingPax} ${totalWaitingPax > 1 ? 'People' : 'Person'}`,
              message: `Stops waiting: ${stationBreakdown}`,
              actionLabel: `Accept First Ride (${firstPax} ${firstPax > 1 ? 'People' : 'Person'})`,
              onAction: () => {
                handleAcceptRide(firstAcceptableBooking);
              },
            });
          } else {
            const newest = unseenBookings[0] || bookings[0];
            const newestPax = Math.max(1, Number(newest.passengerCount || 1));
            speakPickupAnnouncement(
              `New ride request: ${newestPax} ${newestPax > 1 ? 'people' : 'person'} from ${newest.customerName} at ${newest.pickup.address.split('(')[0]}.`
            );
            setDriverNotification({
              id: String(Date.now()),
              type: 'new_request',
              centeredModal: true,
              requestCount: 1,
              totalPassengers: newestPax,
              requestItems,
              title: 'New Ride Request!',
              message: `${newest.customerName} (${newestPax} ${newestPax > 1 ? 'people' : 'person'}) is waiting at ${newest.pickup.address.split('(')[0].trim()} (${newest.distanceKm} km trip).`,
              actionLabel: `Accept Ride (${newestPax} ${newestPax > 1 ? 'People' : 'Person'})`,
              onAction: () => {
                handleAcceptRide(newest);
              },
            });
          }
        }
        prevRequestCountRef.current = bookings.length;
        setNearbyRequests(bookings);
      },
      driverProfile.zoneId
    );

    return () => unsub();
  }, [
    driverProfile?.uid,
    driverProfile?.accountStatus,
    driverProfile?.activeEbikeId,
    driverProfile?.zoneId,
    availability,
    canPoolMore,
  ]);

  // 3. Real-time driver phone GPS navigation stream (instant local UI + throttled Firestore sync)
  useEffect(() => {
    if (!navigator.geolocation || !currentUser?.uid) return;

    const handleDriverGpsSuccess = async (position: GeolocationPosition) => {
      const { latitude, longitude, heading, speed, accuracy } = position.coords;
      const speedKmh =
        typeof speed === 'number' && !Number.isNaN(speed) && speed >= 0
          ? parseFloat((speed * 3.6).toFixed(1))
          : null;

      // Resolve reliable heading from phone GPS course or movement bearing
      let resolvedHeading: number | null =
        typeof heading === 'number' && !Number.isNaN(heading) && heading >= 0 && (speedKmh ?? 0) >= 3
          ? heading
          : prevDriverGpsRef.current?.heading ?? null;

      if (prevDriverGpsRef.current) {
        const stepMeters = calculateDistanceMeters(
          prevDriverGpsRef.current.lat,
          prevDriverGpsRef.current.lng,
          latitude,
          longitude
        );
        if (stepMeters >= 2.5 && (resolvedHeading === null || (speedKmh ?? 0) < 3)) {
          resolvedHeading = calculateBearingDegrees(
            prevDriverGpsRef.current.lat,
            prevDriverGpsRef.current.lng,
            latitude,
            longitude
          );
        }
      }
      prevDriverGpsRef.current = { lat: latitude, lng: longitude, heading: resolvedHeading };

      const livePoint: LocationPoint = {
        latitude,
        longitude,
        address: 'Live Driver Phone GPS',
        updatedAt: new Date().toISOString(),
        heading: resolvedHeading,
        speedKmh,
        accuracy: typeof accuracy === 'number' && !Number.isNaN(accuracy) ? Math.round(accuracy) : null,
        source: 'driver_phone',
      };

      // Update local map immediately for zero-lag Google Maps-style movement
      setDriverLiveLocation(livePoint);
      setGpsError(null);

      const curProfile = driverProfileRef.current;
      const curRide = activeRideRef.current;
      const curRides = activeRidesRef.current;

      // 300-METER PROXIMITY TRIGGER FOR DRIVER: Alert driver when within 300m of user pickup
      if (
        curRide?.status === 'DRIVER_ASSIGNED' &&
        curRide.pickup?.latitude &&
        curRide.pickup?.longitude
      ) {
        const distToPickupMeters = calculateDistanceMeters(
          latitude,
          longitude,
          curRide.pickup.latitude,
          curRide.pickup.longitude
        );

        if (
          distToPickupMeters <= 300 &&
          driverAlerted300mRef.current !== curRide.id &&
          claimAlertKeyOnce(`driver_300m:${curRide.id}`)
        ) {
          driverAlerted300mRef.current = curRide.id || null;
          speakPickupAnnouncement(
            `Approaching pickup point in 300 meters. Prepare to stop for ${curRide.customerName}.`
          );
          addAppNotification(
            {
              title: `Approaching Pickup (~${Math.round(distToPickupMeters)}m)`,
              message: `Prepare to stop for ${curRide.customerName} at ${curRide.pickup.address}`,
              type: 'proximity',
              meta: {
                bookingId: curRide.id,
                distance: Math.round(distToPickupMeters),
                dedupeKey: `driver_300m_${curRide.id}`,
              },
            },
            currentUser.uid
          );
          setDriverNotification({
            id: String(Date.now()),
            type: 'driver_approaching',
            title: `Approaching Pickup (~${Math.round(distToPickupMeters)}m)!`,
            message: `You are within 300m of ${curRide.pickup.address}. Prepare to stop for ${curRide.customerName}.`,
            actionLabel: 'Mark Arrived',
            onAction: () => {
              handleDriverAction('DRIVER_ARRIVED', curRide.id);
            },
          });
        }
      }

      // Only sync to Firestore while driver is on duty or carrying riders
      if (availability === 'OFFLINE' && curRides.length === 0) {
        return;
      }

      // Smart-throttle Firestore GPS writes (~3s or >= 8m moved) for smooth rider/admin live view
      const now = Date.now();
      const elapsedMs = now - lastGpsWriteRef.current.time;
      const movedMeters =
        lastGpsWriteRef.current.time > 0
          ? calculateDistanceMeters(
              lastGpsWriteRef.current.lat,
              lastGpsWriteRef.current.lng,
              latitude,
              longitude
            )
          : 999;

      if (elapsedMs < 3000 && movedMeters < 8) {
        return;
      }

      lastGpsWriteRef.current = { time: now, lat: latitude, lng: longitude };

      if (curProfile) {
        try {
          const activeIds = curRides.map((r) => r.id!).filter(Boolean);
          await updateDriverLocation(
            currentUser.uid,
            livePoint,
            activeIds,
            curProfile.activeEbikeId
          );
        } catch (err) {
          console.error('Error syncing driver phone GPS:', err);
        }
      }
    };

    const handleDriverGpsError = (err: GeolocationPositionError) => {
      if (err.code === err.PERMISSION_DENIED) {
        setGpsError('Phone GPS is blocked. Please allow location access for live turn-by-turn navigation.');
      } else {
        setGpsError('Waiting for phone GPS signal. Make sure Location is turned on.');
      }
    };

    navigator.geolocation.getCurrentPosition(handleDriverGpsSuccess, handleDriverGpsError, {
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 2000,
    });

    const watchId = navigator.geolocation.watchPosition(
      handleDriverGpsSuccess,
      handleDriverGpsError,
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 1000,
      }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [currentUser?.uid, availability, gpsRetryTick]);

  // Toggle Online/Offline State
  const handleToggleOnline = async () => {
    if (!currentUser || !driverProfile) return;
    if (activeRides.length > 0) {
      toast.warning('Finish your current rides before going off duty.');
      return;
    }
    setActionError(null);

    const nextState: DriverAvailability = availability === 'OFFLINE' ? 'ONLINE' : 'OFFLINE';
    try {
      if (nextState === 'OFFLINE') {
        if (driverProfile.activeEbikeId) {
          await unbindDriverFromEbike(
            driverProfile.activeEbikeId,
            currentUser.uid,
            'Driver switched to OFFLINE in app'
          );
        } else {
          await updateDoc(doc(db, 'drivers', currentUser.uid), {
            availability: 'OFFLINE',
            updatedAt: serverTimestamp(),
          });
        }
        setAvailability('OFFLINE');
        toast.info('You are now Off Duty. E-Shuttle released.');
      } else {
        await updateDoc(doc(db, 'drivers', currentUser.uid), {
          availability: 'ONLINE',
          updatedAt: serverTimestamp(),
        });
        setAvailability('ONLINE');
        if (!driverProfile.activeEbikeId) {
          toast.warning('Tap your RFID card on an E-Shuttle to receive ride requests.');
        } else {
          toast.success('You are now On Duty! Ready for ride requests.');
        }
      }
    } catch (err: any) {
      const errMsg = err.message || 'Could not change duty status.';
      setActionError(errMsg);
      toast.error(errMsg);
    }
  };

  // Handle Accepting Ride (Atomic Transaction with 3-Seat / 3-Booking Pooling Enforcement)
  const handleAcceptRide = async (booking: Booking) => {
    if (!driverProfile || !booking.id) return;
    const reqPax = Math.max(1, Number(booking.passengerCount || 1));
    if (occupiedSeats + reqPax > MAX_SHUTTLE_PASSENGERS) {
      const msg = `Not enough seats left: this ride needs ${reqPax}, and you have ${remainingSeats} free.`;
      setActionError(msg);
      toast.warning(msg);
      return;
    }
    if (activeRides.length >= MAX_POOLED_BOOKINGS) {
      const msg = `You already have ${MAX_POOLED_BOOKINGS} active rides.`;
      setActionError(msg);
      toast.warning(msg);
      return;
    }

    setAcceptingId(booking.id);
    setActionError(null);

    try {
      const driverWithLiveGps = driverLiveLocation
        ? { ...driverProfile, currentLocation: driverLiveLocation }
        : driverProfile;
      await acceptBookingAtomic(booking.id, driverWithLiveGps);
      const newOccupied = occupiedSeats + reqPax;
      const newBookingsCount = activeRides.length + 1;
      if (newOccupied >= MAX_SHUTTLE_PASSENGERS || newBookingsCount >= MAX_POOLED_BOOKINGS) {
        setAvailability('BUSY');
      } else {
        setAvailability('ONLINE');
      }
      setSelectedMapBookingId(booking.id);
      setSheetTab('active');
      toast.success(
        `Ride accepted for ${booking.customerName || 'user'} (${reqPax} ${reqPax > 1 ? 'people' : 'person'})! Seats used: ${newOccupied}/${MAX_SHUTTLE_PASSENGERS}`
      );
    } catch (err: any) {
      console.error('Accept booking failed:', err);
      const errMsg = err.message || 'Another driver already accepted this ride.';
      setActionError(errMsg);
      toast.error(errMsg);
    } finally {
      setAcceptingId(null);
    }
  };

  // Per-Booking Driver Ride Lifecycle Actions
  const handleDriverAction = async (
    newStatus: 'DRIVER_ARRIVED' | 'RIDE_STARTED' | 'COMPLETED' | 'CANCELLED',
    targetBookingId?: string
  ) => {
    const bId = targetBookingId || activeRide?.id;
    if (!bId) return;
    setStatusUpdatingId(bId);
    setActionError(null);

    try {
      await updateBookingStatus(bId, newStatus, currentUser?.uid);
      if (newStatus === 'DRIVER_ARRIVED') {
        toast.success('Marked as arrived at the pickup stop.');
      } else if (newStatus === 'RIDE_STARTED') {
        toast.success('Users are on board! Drive safely.');
      } else if (newStatus === 'COMPLETED') {
        toast.success('Ride finished! Great job.');
      } else if (newStatus === 'CANCELLED') {
        toast.info('Ride cancelled. Seats are free again.');
      }
    } catch (err: any) {
      console.error('Error updating ride status:', err);
      const errMsg = err.message || 'Could not update ride status.';
      setActionError(errMsg);
      toast.error(errMsg);
    } finally {
      setStatusUpdatingId(null);
    }
  };

  // Same-Station Batch Action Handler
  const handleBatchStationAction = async (
    bookingIds: string[],
    newStatus: 'DRIVER_ARRIVED' | 'RIDE_STARTED' | 'COMPLETED',
    stationLabel: string
  ) => {
    if (bookingIds.length === 0) return;
    setBatchUpdating(true);
    setActionError(null);
    try {
      await updateMultipleBookingsStatus(bookingIds, newStatus, currentUser?.uid);
      if (newStatus === 'DRIVER_ARRIVED') {
        toast.success(`Arrived at ${stationLabel} for ${bookingIds.length} rides!`);
      } else if (newStatus === 'RIDE_STARTED') {
        toast.success(`Picked up ${bookingIds.length} rides at ${stationLabel}!`);
      } else if (newStatus === 'COMPLETED') {
        toast.success(`Finished drop-off for ${bookingIds.length} rides at ${stationLabel}!`);
      }
    } catch (err: any) {
      console.error('Error executing batch station update:', err);
      toast.error(err.message || 'Could not update rides.');
    } finally {
      setBatchUpdating(false);
    }
  };

  // Group active pooled rides by same pickup station or same destination station for batch actions
  const sameStationGroups = React.useMemo(() => {
    const arrivingGroups: Record<string, Booking[]> = {};
    const boardingGroups: Record<string, Booking[]> = {};
    const dropoffGroups: Record<string, Booking[]> = {};

    activeRides.forEach((r) => {
      const pickupName = (r.pickup?.address || 'Pickup Station').split('(')[0].trim();
      const destName = (r.destination?.address || 'Drop-off Station').split('(')[0].trim();

      if (r.status === 'DRIVER_ASSIGNED' || r.status === 'DRIVER_ARRIVING') {
        arrivingGroups[pickupName] = arrivingGroups[pickupName] || [];
        arrivingGroups[pickupName].push(r);
      } else if (r.status === 'DRIVER_ARRIVED') {
        boardingGroups[pickupName] = boardingGroups[pickupName] || [];
        boardingGroups[pickupName].push(r);
      } else if (r.status === 'RIDE_STARTED') {
        dropoffGroups[destName] = dropoffGroups[destName] || [];
        dropoffGroups[destName].push(r);
      }
    });

    const batches: Array<{
      key: string;
      stationName: string;
      bookings: Booking[];
      totalPax: number;
      nextStatus: 'DRIVER_ARRIVED' | 'RIDE_STARTED' | 'COMPLETED';
      buttonLabel: string;
    }> = [];

    Object.entries(arrivingGroups).forEach(([stationName, list]) => {
      if (list.length > 1) {
        const totalPax = list.reduce((s, b) => s + (b.passengerCount || 1), 0);
        batches.push({
          key: `arrive-${stationName}`,
          stationName,
          bookings: list,
          totalPax,
          nextStatus: 'DRIVER_ARRIVED',
          buttonLabel: `Mark All Arrived at ${stationName} (${list.length} Rides · ${totalPax} ${totalPax > 1 ? 'People' : 'Person'})`,
        });
      }
    });

    Object.entries(boardingGroups).forEach(([stationName, list]) => {
      if (list.length > 1) {
        const totalPax = list.reduce((s, b) => s + (b.passengerCount || 1), 0);
        batches.push({
          key: `board-${stationName}`,
          stationName,
          bookings: list,
          totalPax,
          nextStatus: 'RIDE_STARTED',
          buttonLabel: `Pick Up All at ${stationName} (${list.length} Rides · ${totalPax} ${totalPax > 1 ? 'People' : 'Person'})`,
        });
      }
    });

    Object.entries(dropoffGroups).forEach(([stationName, list]) => {
      if (list.length > 1) {
        const totalPax = list.reduce((s, b) => s + (b.passengerCount || 1), 0);
        batches.push({
          key: `drop-${stationName}`,
          stationName,
          bookings: list,
          totalPax,
          nextStatus: 'COMPLETED',
          buttonLabel: `Finish All at ${stationName} (${list.length} Rides · ${totalPax} ${totalPax > 1 ? 'People' : 'Person'})`,
        });
      }
    });

    return batches;
  }, [activeRides]);

  // PENDING VERIFICATION SCREEN
  if (driverProfile?.accountStatus === 'PENDING') {
    return (
      <div className="min-h-full bg-[#E3F2FD] text-[#0D47A1] p-6 flex flex-col items-center justify-center text-center space-y-5">
        <div className="w-16 h-16 bg-white border-2 border-[#0D47A1] rounded-full flex items-center justify-center text-[#0D47A1] font-bold text-xs uppercase shadow-md">
          WAIT
        </div>
        <div className="space-y-2 max-w-sm">
          <h2 className="text-xl font-black text-[#0D47A1]">Application Pending Approval</h2>
          <p className="text-xs text-slate-600 font-medium">
            Your e-shuttle driver account has been created and is currently awaiting administrator review. Once approved by the administrator, you will be able to go online and accept requests.
          </p>
        </div>
        <button
          onClick={() => logout()}
          className="mt-4 px-6 py-2.5 bg-white hover:bg-slate-50 text-[#0D47A1] border-2 border-[#0D47A1] rounded-xl font-bold text-xs shadow-sm hover:shadow transition-all active:scale-95"
        >
          Sign Out
        </button>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full flex flex-col bg-[#E3F2FD] overflow-hidden select-none">
      {/* Real-time Pickup Notification Banner for Driver */}
      <PickupNotificationBanner
        notification={driverNotification}
        onDismiss={() => setDriverNotification(null)}
      />

      {/* Top Driver Header Bar */}
      <div className="absolute top-0 left-0 right-0 z-20 p-2 sm:p-3 pointer-events-none">
        <div className="flex items-center justify-between gap-1 sm:gap-2 pointer-events-auto max-w-md mx-auto w-full">
          {/* Driver Profile & Status Pill (Click/Tap for Full Details Tooltip) */}
          <div
            onClick={() => setShowInfoTooltip((prev) => !prev)}
            title="Tap to view vehicle, zone & RFID details"
            className="flex items-center gap-1.5 sm:gap-2 bg-white/95 border-2 border-[#0D47A1] backdrop-blur-md px-2 sm:px-3 py-1.5 rounded-full shadow-lg min-w-0 flex-1 cursor-pointer hover:bg-slate-50 transition-all active:scale-[0.98] overflow-hidden"
          >
            <img
              src={appLogo}
              onError={(e) => {
                markLogoUrlAsFailed(appLogo);
                (e.target as HTMLImageElement).src = officialLogoFallback;
              }}
              alt="E-Shuttle Official Logo"
              className="w-6 h-6 sm:w-7 sm:h-7 rounded-full object-cover border border-[#0D47A1] shrink-0"
            />
            <div className="min-w-0 flex-1 overflow-hidden">
              <div className="flex items-center gap-1 min-w-0">
                <h1 className="text-[11px] sm:text-xs font-black text-[#0D47A1] leading-none truncate">
                  {driverProfile?.fullName || 'Driver'}
                </h1>
                <Info className="w-3 h-3 text-[#0D47A1]/70 shrink-0" />
              </div>
              <div className="flex items-center gap-1 mt-0.5 min-w-0">
                <p className="text-[9px] sm:text-[10px] text-[#0D47A1] font-bold truncate flex-1 min-w-0">
                  {driverProfile?.zoneName
                    ? `📍 ${driverProfile.zoneName}`
                    : sanitizeVehicleInfo(driverProfile?.vehicleInfo)}
                </p>
                {driverProfile?.activeEbikeId ? (
                  <span className="text-[8px] font-black bg-[#E3F2FD] text-[#0D47A1] border border-[#0D47A1] px-1 rounded uppercase shrink-0">
                    GPS
                  </span>
                ) : (
                  <span className="text-[8px] font-bold bg-amber-50 text-amber-800 border border-amber-300 px-1 rounded uppercase shrink-0">
                    RFID
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Notification Bell Button */}
          <NotificationBellButton
            className="bg-white/95 border-2 border-[#0D47A1] text-[#0D47A1] shadow-lg backdrop-blur-md hover:bg-slate-50 shrink-0"
            iconClassName="w-4 h-4 text-[#0D47A1]"
          />

          {/* Contact Dispatch Button */}
          <button
            type="button"
            onClick={() => {
              setChatTargetUser({
                id: 'admin',
                name: 'E-Shuttle Admin Dispatch',
                role: 'admin',
              });
              setChatBookingId(undefined);
              setShowChatDrawer(true);
            }}
            title="Contact Admin Dispatch"
            className="p-1.5 sm:p-2 bg-white/95 border-2 border-[#0D47A1] text-[#0D47A1] rounded-full hover:bg-[#E3F2FD] shadow-lg backdrop-blur-md transition-all active:scale-95 shrink-0 flex items-center justify-center"
          >
            <Headphones className="w-3.5 sm:w-4 h-3.5 sm:h-4 text-[#0D47A1]" />
          </button>

          {/* DUTY TOGGLE BUTTON */}
          <button
            onClick={handleToggleOnline}
            disabled={availability === 'BUSY'}
            className={`shrink-0 min-h-[44px] px-3 sm:px-3.5 py-2 rounded-full font-bold text-xs shadow-lg backdrop-blur transition-transform active:scale-95 flex items-center gap-1.5 border-2 whitespace-nowrap ${
              availability === 'ONLINE'
                ? 'bg-emerald-600 text-white border-emerald-700'
                : availability === 'BUSY'
                ? 'bg-[#0D47A1] text-white border-[#0D47A1] cursor-not-allowed'
                : 'bg-white text-[#0D47A1] border-[#0D47A1]'
            }`}
          >
            <Power className="w-3.5 h-3.5 shrink-0" />
            <span>
              {availability === 'ONLINE'
                ? 'On Duty'
                : availability === 'BUSY'
                ? 'Full Shuttle'
                : 'Off Duty'}
            </span>
          </button>
        </div>

        {/* Floating Interactive Tooltip Popover */}
        {showInfoTooltip && (
          <div className="mt-2.5 pointer-events-auto max-w-md mx-auto bg-white border-2 border-[#0D47A1] rounded-2xl p-3.5 shadow-2xl text-xs space-y-2.5 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-[#0D47A1]/20 pb-2">
              <div className="flex items-center gap-1.5 font-black text-[#0D47A1]">
                <Info className="w-4 h-4 text-[#0D47A1]" />
                <span>Shuttle & Area Details</span>
              </div>
              <button
                type="button"
                onClick={() => setShowInfoTooltip(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-[#0D47A1] hover:bg-[#E3F2FD] rounded-lg transition-colors"
                aria-label="Close details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5 text-slate-700">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-bold text-slate-500 text-[11px]">Driver:</span>
                <span className="font-black text-[#0D47A1] truncate max-w-[200px] text-right">{driverProfile?.fullName || 'Driver'}</span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-bold text-slate-500 text-[11px]">Assigned Shuttle:</span>
                <span className="font-bold text-[#0D47A1] truncate max-w-[200px] text-right">
                  {sanitizeVehicleInfo(driverProfile?.vehicleInfo)}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-bold text-slate-500 text-[11px]">Service Area:</span>
                <span className="font-bold text-[#0D47A1] flex items-center gap-1 truncate max-w-[200px]">
                  {driverProfile?.zoneName ? `📍 ${driverProfile.zoneName}` : 'All Service Areas'}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-slate-100">
                <span className="font-bold text-slate-500 text-[11px]">Shuttle Link:</span>
                {driverProfile?.activeEbikeId ? (
                  <span className="text-[11px] font-bold bg-[#E3F2FD] text-[#0D47A1] border border-[#0D47A1]/40 px-2 py-0.5 rounded-md">
                    Connected (GPS)
                  </span>
                ) : (
                  <span className="text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-md">
                    Tap RFID Card to Link
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-slate-100">
                <span className="font-bold text-slate-500 text-[11px]">Ride Sound & Alerts:</span>
                {fcmPushReady || driverProfile?.pushEnabled ? (
                  <span className="text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-400 px-2 py-0.5 rounded-md">
                    Alerts Ready
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!currentUser?.uid) return;
                      const res = await registerDriverFcmPushSubscription(
                        currentUser.uid,
                        driverProfile?.zoneId,
                        driverProfile?.zoneName
                      );
                      if (res.granted) {
                        setFcmPushReady(true);
                        toast.success('Ride alerts turned on for your area!');
                      } else {
                        toast.warning('Please allow notifications in your browser to hear new ride alerts.');
                      }
                    }}
                    className="min-h-[36px] text-[11px] font-bold bg-[#0D47A1] hover:bg-[#1565C0] text-white px-3 py-1 rounded-lg shadow-xs transition-colors cursor-pointer"
                  >
                    Turn On Alerts
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Main Map View */}
      <div className="flex-1 w-full h-full">
        <MapView
          pickup={activeRide?.pickup || null}
          destination={activeRide?.destination || null}
          driverLocation={driverLiveLocation || driverProfile?.currentLocation || null}
          customerLiveLocation={activeRide?.customerLocation || null}
          rideStatus={activeRide?.status}
          showNavigationBanner={!!activeRide}
          navigationMode={true}
          className="w-full h-full"
        />
      </div>

      {/* DRIVER BOTTOM CONTROL SHEET */}
      <div className="absolute bottom-20 left-0 right-0 z-20 max-w-md mx-auto px-4 pb-2">
        {gpsError && (
          <div className="mb-2 bg-amber-50 border-2 border-amber-400 text-amber-950 text-xs p-3 rounded-2xl shadow-lg flex items-center justify-between gap-2">
            <span className="font-bold leading-snug">{gpsError}</span>
            <button
              type="button"
              onClick={() => {
                setGpsError(null);
                setGpsRetryTick((n) => n + 1);
              }}
              className="min-h-[36px] bg-[#0D47A1] hover:bg-[#1565C0] text-white font-bold text-xs px-3 py-1.5 rounded-xl shrink-0 whitespace-nowrap cursor-pointer"
            >
              Retry GPS
            </button>
          </div>
        )}
        {driverProfile?.disconnectNotice && (
          <div className="mb-2 bg-amber-50 border-2 border-amber-400 text-amber-900 text-xs p-3.5 rounded-2xl shadow-xl flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2.5 h-2.5 bg-amber-500 rounded-full shrink-0"></span>
              <span className="font-bold leading-tight">{driverProfile.disconnectNotice}</span>
            </div>
            <button
              onClick={async () => {
                if (currentUser) {
                  await updateDoc(doc(db, 'drivers', currentUser.uid), {
                    disconnectNotice: null,
                  });
                }
              }}
              className="min-h-[36px] bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs px-3 py-1.5 rounded-xl shrink-0 shadow-sm"
            >
              Got It
            </button>
          </div>
        )}

        {actionError && (
          <div className="mb-2 bg-rose-50 border border-rose-300 text-rose-700 text-xs p-3 rounded-2xl flex items-center justify-between gap-2 font-medium">
            <span>{actionError}</span>
            <button onClick={() => setActionError(null)} className="text-rose-700 hover:text-rose-900 font-bold text-xs shrink-0">
              Close
            </button>
          </div>
        )}

        {/* COMPACT COLLAPSIBLE ACTIVE RIDES & REQUESTS SHEET */}
        {activeRides.length > 0 || availability !== 'OFFLINE' ? (
          <div className="bg-white/95 backdrop-blur-xl border-2 border-[#0D47A1] rounded-3xl shadow-2xl text-[#0D47A1] overflow-hidden">
            {/* Compact Sheet Header: Seats + Segmented Tab + Collapse Toggle */}
            <div className="px-3.5 py-2.5 bg-[#F8FAFC] border-b border-slate-200/80 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-[#0D47A1] text-white flex items-center justify-center shrink-0">
                  <Users className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-[#0D47A1] leading-tight tabular-nums truncate">
                    {occupiedSeats}/{MAX_SHUTTLE_PASSENGERS} Seats · {activeRides.length}/{MAX_POOLED_BOOKINGS} Rides
                  </div>
                  <div className="text-[10px] font-semibold text-slate-500 leading-tight tabular-nums">
                    {remainingSeats === 0 || activeRides.length >= MAX_POOLED_BOOKINGS
                      ? 'Shuttle full'
                      : `${remainingSeats} seat${remainingSeats > 1 ? 's' : ''} free`}
                    {nearbyRequests.length > 0 && activeRides.length > 0
                      ? ` · ${nearbyRequests.length} waiting`
                      : ''}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {activeRides.length > 0 && canPoolMore && (
                  <div className="flex items-center p-0.5 bg-slate-200/80 rounded-xl text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => {
                        setSheetTab('active');
                        setSheetExpanded(true);
                      }}
                      className={`px-2.5 py-1 rounded-lg transition-colors whitespace-nowrap ${
                        sheetTab === 'active'
                          ? 'bg-[#0D47A1] text-white shadow-xs'
                          : 'text-slate-600 hover:text-[#0D47A1]'
                      }`}
                    >
                      Trips ({activeRides.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSheetTab('requests');
                        setSheetExpanded(true);
                      }}
                      className={`px-2.5 py-1 rounded-lg transition-colors whitespace-nowrap ${
                        sheetTab === 'requests'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-[#0D47A1]'
                      }`}
                    >
                      Add{nearbyRequests.length > 0 ? ` (${nearbyRequests.length})` : ''}
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setSheetExpanded((prev) => !prev)}
                  aria-label={sheetExpanded ? 'Minimize ride panel' : 'Expand ride panel'}
                  title={sheetExpanded ? 'Minimize to see more map' : 'Expand ride details'}
                  className="min-h-[36px] min-w-[36px] rounded-xl bg-white border border-slate-200 hover:bg-[#E3F2FD] text-[#0D47A1] flex items-center justify-center transition-colors shrink-0"
                >
                  {sheetExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Minimized One-Line Driving Bar (leaves max map visibility) */}
            {!sheetExpanded ? (
              activeRide ? (
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
                  <div
                    onClick={() => setSheetExpanded(true)}
                    className="min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="text-xs font-black text-[#0D47A1] truncate">
                      {activeRide.customerName || 'User'} · {Math.max(1, Number(activeRide.passengerCount || 1))}{' '}
                      {Math.max(1, Number(activeRide.passengerCount || 1)) > 1 ? 'People' : 'Person'}
                    </div>
                    <div className="text-[11px] font-medium text-slate-500 truncate">
                      {activeRide.status === 'RIDE_STARTED'
                        ? `Drop-off: ${activeRide.destination.address}`
                        : `Pickup: ${activeRide.pickup.address}`}
                    </div>
                  </div>
                  {(activeRide.status === 'DRIVER_ASSIGNED' || activeRide.status === 'DRIVER_ARRIVING') && (
                    <button
                      type="button"
                      onClick={() => handleDriverAction('DRIVER_ARRIVED', activeRide.id)}
                      disabled={statusUpdatingId === activeRide.id}
                      className="min-h-[40px] px-3.5 py-2 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl font-bold text-xs whitespace-nowrap shrink-0"
                    >
                      {statusUpdatingId === activeRide.id ? 'Updating...' : 'Arrived'}
                    </button>
                  )}
                  {activeRide.status === 'DRIVER_ARRIVED' && (
                    <button
                      type="button"
                      onClick={() => handleDriverAction('RIDE_STARTED', activeRide.id)}
                      disabled={statusUpdatingId === activeRide.id}
                      className="min-h-[40px] px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs whitespace-nowrap shrink-0"
                    >
                      {statusUpdatingId === activeRide.id ? 'Starting...' : 'Picked Up'}
                    </button>
                  )}
                  {activeRide.status === 'RIDE_STARTED' && (
                    <button
                      type="button"
                      onClick={() => handleDriverAction('COMPLETED', activeRide.id)}
                      disabled={statusUpdatingId === activeRide.id}
                      className="min-h-[40px] px-3.5 py-2 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl font-bold text-xs whitespace-nowrap shrink-0"
                    >
                      {statusUpdatingId === activeRide.id ? 'Finishing...' : 'Finish'}
                    </button>
                  )}
                </div>
              ) : (
                <div
                  onClick={() => setSheetExpanded(true)}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-bold text-slate-600 cursor-pointer"
                >
                  <span>
                    {nearbyRequests.length > 0
                      ? `${nearbyRequests.length} ride request${nearbyRequests.length > 1 ? 's' : ''} waiting`
                      : 'On Duty · Waiting for requests'}
                  </span>
                  <span className="text-[#0D47A1]">View</span>
                </div>
              )
            ) : (
              <div className="p-3.5 space-y-3 max-h-[46vh] overflow-y-auto">
                {/* ACTIVE TRIPS VIEW (Shown when activeRides > 0 and either tab is active or shuttle is full) */}
                {activeRides.length > 0 && (sheetTab === 'active' || !canPoolMore) && (
                  <div className="space-y-2.5">
                    {/* Same-Stop Compact Quick Action Strip */}
                    {sameStationGroups.length > 0 && (
                      <div className="space-y-1.5">
                        {sameStationGroups.map((batch) => (
                          <div
                            key={batch.key}
                            className="bg-emerald-50 border border-emerald-300 rounded-xl px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-[11px] font-black text-emerald-900 truncate">
                                Same Stop: {batch.stationName}
                              </div>
                              <div className="text-[10px] font-semibold text-emerald-700 tabular-nums">
                                {batch.bookings.length} rides · {batch.totalPax} {batch.totalPax > 1 ? 'people' : 'person'}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={batchUpdating}
                              onClick={() =>
                                handleBatchStationAction(
                                  batch.bookings.map((b) => b.id!).filter(Boolean),
                                  batch.nextStatus,
                                  batch.stationName
                                )
                              }
                              className="min-h-[38px] px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-[11px] whitespace-nowrap shrink-0 active:scale-95 transition-transform"
                            >
                              {batchUpdating
                                ? 'Updating...'
                                : batch.nextStatus === 'DRIVER_ARRIVED'
                                ? 'All Arrived'
                                : batch.nextStatus === 'RIDE_STARTED'
                                ? 'Pick Up All'
                                : 'Finish All'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Focused Rider Card (Clean, Single-Elevation, Zero Nested Boxes) */}
                    {activeRide && (() => {
                      const focusedIdx = Math.max(
                        0,
                        activeRides.findIndex((r) => r.id === activeRide.id)
                      );
                      const pax = Math.max(1, Number(activeRide.passengerCount || 1));
                      const isUpdatingThis = statusUpdatingId === activeRide.id;
                      const currentStepNum =
                        activeRide.status === 'DRIVER_ARRIVED'
                          ? 2
                          : activeRide.status === 'RIDE_STARTED'
                          ? 3
                          : 1;
                      const statusLabel =
                        activeRide.status === 'DRIVER_ASSIGNED'
                          ? 'Head to Pickup'
                          : activeRide.status === 'DRIVER_ARRIVING'
                          ? 'Almost There'
                          : activeRide.status === 'DRIVER_ARRIVED'
                          ? 'Waiting at Stop'
                          : 'On Board';

                      return (
                        <div className="rounded-2xl p-3 bg-[#E3F2FD]/45 border border-[#0D47A1]/40 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="text-[11px] font-bold text-slate-600 tabular-nums">
                                User #{focusedIdx + 1} · {pax} {pax > 1 ? 'People' : 'Person'} ·{' '}
                                <span className="text-[#0D47A1] font-extrabold">{statusLabel}</span>
                              </div>
                              <h4 className="text-base font-black text-[#0D47A1] truncate mt-0.5">
                                {activeRide.customerName || 'User'}
                              </h4>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setChatTargetUser({
                                    id: activeRide.customerId,
                                    name: activeRide.customerName || 'User',
                                    role: 'customer',
                                  });
                                  setChatBookingId(activeRide.id);
                                  setShowChatDrawer(true);
                                }}
                                className="min-h-[40px] min-w-[40px] px-2.5 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5"
                                title="Message user"
                              >
                                <MessageSquare className="w-4 h-4 shrink-0" />
                                <span className="hidden sm:inline">Chat</span>
                              </button>
                              {activeRide.customerPhone && activeRide.customerPhone !== 'N/A' && (
                                <a
                                  href={`tel:${activeRide.customerPhone}`}
                                  className="min-h-[40px] min-w-[40px] bg-white hover:bg-[#0D47A1] hover:text-white text-[#0D47A1] rounded-xl flex items-center justify-center border border-[#0D47A1]/40"
                                  title="Call user"
                                >
                                  <Phone className="w-4 h-4" />
                                </a>
                              )}
                            </div>
                          </div>

                          {/* Clean Hairline-Separated Route Info (No Nested Box) */}
                          <div className="space-y-1 text-xs border-t border-b border-[#0D47A1]/15 py-2">
                            <div className="flex items-baseline gap-2 min-w-0">
                              <span className="text-[10px] font-bold uppercase text-slate-400 w-12 shrink-0">
                                Pickup
                              </span>
                              <span className="text-slate-800 font-semibold truncate flex-1">
                                {activeRide.pickup.address}
                              </span>
                            </div>
                            <div className="flex items-baseline gap-2 min-w-0">
                              <span className="text-[10px] font-bold uppercase text-slate-400 w-12 shrink-0">
                                Drop-off
                              </span>
                              <span className="text-slate-800 font-semibold truncate flex-1">
                                {activeRide.destination.address}
                              </span>
                            </div>
                          </div>

                          {/* Minimal Step Indicator + Primary Action */}
                          <div className="flex items-center justify-between text-[10px] font-bold text-slate-500 px-0.5">
                            <span className={currentStepNum >= 1 ? 'text-[#0D47A1] font-extrabold' : ''}>
                              {currentStepNum > 1 ? '✓ ' : '1. '}Arrived
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className={currentStepNum >= 2 ? 'text-[#0D47A1] font-extrabold' : ''}>
                              {currentStepNum > 2 ? '✓ ' : '2. '}Pick Up
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className={currentStepNum === 3 ? 'text-[#0D47A1] font-extrabold' : ''}>
                              3. Finish
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            {(activeRide.status === 'DRIVER_ASSIGNED' || activeRide.status === 'DRIVER_ARRIVING') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDriverAction('DRIVER_ARRIVED', activeRide.id)}
                                  disabled={isUpdatingThis}
                                  className="flex-1 min-h-[44px] py-2 px-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl font-bold text-xs shadow-sm flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                                >
                                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                                  <span>{isUpdatingThis ? 'Updating...' : 'Mark Arrived at Pickup'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDriverAction('CANCELLED', activeRide.id)}
                                  disabled={isUpdatingThis}
                                  className="min-h-[44px] py-2 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl font-bold text-xs shrink-0"
                                >
                                  Cancel
                                </button>
                              </>
                            )}

                            {activeRide.status === 'DRIVER_ARRIVED' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDriverAction('RIDE_STARTED', activeRide.id)}
                                  disabled={isUpdatingThis}
                                  className="flex-1 min-h-[44px] py-2 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs shadow-sm flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                                >
                                  <Play className="w-4 h-4 shrink-0" />
                                  <span>{isUpdatingThis ? 'Starting...' : `Picked Up (${pax} ${pax > 1 ? 'People' : 'Person'})`}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDriverAction('CANCELLED', activeRide.id)}
                                  disabled={isUpdatingThis}
                                  className="min-h-[44px] py-2 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl font-bold text-xs shrink-0"
                                >
                                  Cancel
                                </button>
                              </>
                            )}

                            {activeRide.status === 'RIDE_STARTED' && (
                              <button
                                type="button"
                                onClick={() => handleDriverAction('COMPLETED', activeRide.id)}
                                disabled={isUpdatingThis}
                                className="w-full min-h-[44px] py-2 px-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl font-bold text-xs shadow-sm flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                              >
                                <CheckSquare className="w-4 h-4 shrink-0" />
                                <span>{isUpdatingThis ? 'Finishing...' : `Finish Ride (${pax} ${pax > 1 ? 'People' : 'Person'})`}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Compact Queue Rows for Other Pooled Users (Zero Congestion for 2-6 Bookings) */}
                    {activeRides.length > 1 && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between px-1">
                          <span className="text-[11px] font-bold text-slate-500">
                            Other Pooled Users ({activeRides.length - 1}) · Tap to show on map
                          </span>
                        </div>
                        <div className="divide-y divide-slate-200/80 border border-slate-200 rounded-2xl overflow-hidden bg-slate-50/70">
                          {activeRides.map((ride, idx) => {
                            if (ride.id === activeRide?.id) return null;
                            const pax = Math.max(1, Number(ride.passengerCount || 1));
                            const isUpdatingThis = statusUpdatingId === ride.id;
                            const stopPreview =
                              ride.status === 'RIDE_STARTED'
                                ? ride.destination.address.split('(')[0].trim()
                                : ride.pickup.address.split('(')[0].trim();
                            const statusShort =
                              ride.status === 'DRIVER_ARRIVED'
                                ? 'At Stop'
                                : ride.status === 'RIDE_STARTED'
                                ? 'On Board'
                                : 'En Route';

                            return (
                              <div
                                key={ride.id}
                                onClick={() => setSelectedMapBookingId(ride.id || null)}
                                className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-[#E3F2FD]/50 cursor-pointer transition-colors"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-bold text-[#0D47A1] truncate tabular-nums">
                                    #{idx + 1} · {ride.customerName || 'User'} ({pax})
                                  </div>
                                  <div className="text-[11px] text-slate-500 font-medium truncate">
                                    {statusShort} · {stopPreview}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                                  {(ride.status === 'DRIVER_ASSIGNED' || ride.status === 'DRIVER_ARRIVING') && (
                                    <button
                                      type="button"
                                      onClick={() => handleDriverAction('DRIVER_ARRIVED', ride.id)}
                                      disabled={isUpdatingThis}
                                      className="min-h-[36px] px-2.5 py-1 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-lg text-[11px] font-bold whitespace-nowrap"
                                    >
                                      {isUpdatingThis ? '...' : 'Arrived'}
                                    </button>
                                  )}
                                  {ride.status === 'DRIVER_ARRIVED' && (
                                    <button
                                      type="button"
                                      onClick={() => handleDriverAction('RIDE_STARTED', ride.id)}
                                      disabled={isUpdatingThis}
                                      className="min-h-[36px] px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[11px] font-bold whitespace-nowrap"
                                    >
                                      {isUpdatingThis ? '...' : 'Pick Up'}
                                    </button>
                                  )}
                                  {ride.status === 'RIDE_STARTED' && (
                                    <button
                                      type="button"
                                      onClick={() => handleDriverAction('COMPLETED', ride.id)}
                                      disabled={isUpdatingThis}
                                      className="min-h-[36px] px-2.5 py-1 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-lg text-[11px] font-bold whitespace-nowrap"
                                    >
                                      {isUpdatingThis ? '...' : 'Finish'}
                                    </button>
                                  )}
                                  <ChevronRight className="w-4 h-4 text-slate-400" />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* WAITING RIDE REQUESTS VIEW (Shown automatically when idle, or via "Add" tab when pooling) */}
                {canPoolMore && (activeRides.length === 0 || sheetTab === 'requests') && (
                  <div className="space-y-2.5">
                    {nearbyRequests.length === 0 ? (
                      <div className="p-4 text-center text-slate-600 text-xs space-y-1 bg-[#F8FAFC] rounded-2xl border border-slate-200">
                        <div className="text-[#0D47A1] font-black text-sm">
                          Ready &amp; Waiting for Users
                        </div>
                        <p className="font-medium text-slate-500">
                          New ride requests near you will show up here automatically.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {nearbyRequests.map((req) => {
                          const reqPax = Math.max(1, Number(req.passengerCount || 1));
                          const fitsInShuttle = reqPax <= remainingSeats && activeRides.length < MAX_POOLED_BOOKINGS;

                          return (
                            <div
                              key={req.id}
                              className="bg-[#F8FAFC] border border-[#0D47A1]/30 rounded-2xl p-3 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <h4 className="font-black text-sm text-[#0D47A1] truncate">
                                    {req.customerName || 'User'}
                                  </h4>
                                  <div className="text-[11px] text-slate-600 font-semibold tabular-nums">
                                    {reqPax} {reqPax > 1 ? 'People' : 'Person'} · {req.distanceKm} km · ~{req.estimatedDurationMinutes} mins
                                  </div>
                                </div>
                              </div>

                              <div className="space-y-1 text-xs border-t border-slate-200/80 pt-1.5">
                                <div className="flex items-baseline gap-2 min-w-0">
                                  <span className="text-[10px] font-bold uppercase text-slate-400 w-12 shrink-0">
                                    Pickup
                                  </span>
                                  <span className="truncate font-medium text-slate-700 flex-1">
                                    {req.pickup.address}
                                  </span>
                                </div>
                                <div className="flex items-baseline gap-2 min-w-0">
                                  <span className="text-[10px] font-bold uppercase text-slate-400 w-12 shrink-0">
                                    Drop-off
                                  </span>
                                  <span className="truncate font-medium text-slate-700 flex-1">
                                    {req.destination.address}
                                  </span>
                                </div>
                              </div>

                              <button
                                onClick={() => handleAcceptRide(req)}
                                disabled={acceptingId === req.id || !fitsInShuttle}
                                title={
                                  fitsInShuttle
                                    ? 'Accept this ride request'
                                    : `Needs ${reqPax} seats, only ${remainingSeats} free`
                                }
                                className={`w-full min-h-[44px] py-2 px-3 rounded-xl font-bold text-xs shadow-sm flex items-center justify-center gap-1.5 transition-transform ${
                                  fitsInShuttle
                                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white active:scale-95'
                                    : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                                }`}
                              >
                                <Zap className="w-4 h-4 shrink-0" />
                                <span>
                                  {acceptingId === req.id
                                    ? 'Accepting Ride...'
                                    : !fitsInShuttle
                                    ? `Needs ${reqPax} Seats (${remainingSeats} Free)`
                                    : activeRides.length > 0
                                    ? `Add User (${reqPax} ${reqPax > 1 ? 'People' : 'Person'})`
                                    : `Accept Ride (${reqPax} ${reqPax > 1 ? 'People' : 'Person'})`}
                                </span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          /* OFF DUTY BANNER */
          <div className="bg-white/95 backdrop-blur-xl border-2 border-[#0D47A1] rounded-3xl p-4 shadow-2xl text-center space-y-3 text-[#0D47A1]">
            <p className="text-sm font-black text-[#0D47A1]">You are Off Duty right now.</p>

            <div className="flex items-center justify-center gap-2 p-2.5 bg-[#E3F2FD] border border-[#0D47A1]/30 rounded-2xl text-xs text-[#0D47A1] font-semibold">
              <CreditCard className="w-4 h-4 text-[#0D47A1] shrink-0" />
              <span>Tap your RFID card on an E-Shuttle, or press the green button below to start driving.</span>
            </div>

            <button
              onClick={handleToggleOnline}
              title="Start driving and receive ride requests"
              className="w-full min-h-[48px] py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm rounded-2xl shadow-lg flex items-center justify-center gap-2 border border-emerald-700 active:scale-95 transition-transform"
            >
              <Power className="w-4 h-4 shrink-0" />
              <span>Start Driving (Go On Duty)</span>
            </button>
          </div>
        )}
      </div>

      {/* LIVE RIDE CHAT DRAWER */}
      <ChatDrawer
        isOpen={showChatDrawer}
        onClose={() => setShowChatDrawer(false)}
        initialBookingId={chatBookingId}
        initialTargetUser={chatTargetUser || undefined}
        initialChannelType="booking"
      />
    </div>
  );
};
