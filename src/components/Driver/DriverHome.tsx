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
  Bike,
  Info,
  X,
  Users,
  CreditCard,
  Headphones,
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
import { updateEBikeGpsLocation, unbindDriverFromEbike } from '../../services/ebikeService';
import { calculateDistanceMeters } from '../../services/stationService';
import { doc, updateDoc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { useAppLogo, markLogoUrlAsFailed, officialLogoFallback } from '../../services/logoService';
import { sanitizeVehicleInfo } from '../../utils/sanitizeVehicle';
import {
  playPickupChime,
  triggerHapticVibrate,
  sendNativePickupNotification,
  speakPickupAnnouncement,
  addAppNotification,
  registerDriverFcmPushSubscription,
  getSubscribedDriverPushInfo,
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
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusUpdatingId, setStatusUpdatingId] = useState<string | null>(null);
  const [batchUpdating, setBatchUpdating] = useState<boolean>(false);
  const [showInfoTooltip, setShowInfoTooltip] = useState<boolean>(false);
  const [fcmPushReady, setFcmPushReady] = useState<boolean>(() =>
    Boolean(getSubscribedDriverPushInfo()?.fcmToken)
  );
  const [driverNotification, setDriverNotification] = useState<PickupNotificationData | null>(null);
  const prevRequestCountRef = React.useRef<number>(0);
  const driverAlerted300mRef = React.useRef<string | null>(null);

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

        // Multi-user pickup detection & alert
        if (bookings.length > prevRequestCountRef.current && bookings.length > 0) {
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
            .map(([st, info]) => `${st} (${info.reqs} req • ${info.pax} pax)`)
            .join(' • ');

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

          playPickupChime('new_request');
          triggerHapticVibrate(isMulti ? [250, 100, 250, 100, 250] : [200, 100, 200]);

          if (isMulti) {
            speakPickupAnnouncement(
              `Pickup alert: ${bookings.length} requests with ${totalWaitingPax} passengers waiting across stations.`
            );
            sendNativePickupNotification(
              `${bookings.length} Requests (${totalWaitingPax} Pax Waiting)!`,
              {
                body: `Waiting stops: ${stationBreakdown}`,
              }
            );
            addAppNotification(
              {
                title: `${bookings.length} Pickup Requests (${totalWaitingPax} Pax)`,
                message: `Waiting along route: ${stationBreakdown}`,
                type: 'pickup',
                meta: { count: bookings.length, totalPassengers: totalWaitingPax },
              },
              currentUser?.uid
            );
            setDriverNotification({
              id: String(Date.now()),
              type: 'new_request',
              centeredModal: true,
              requestCount: bookings.length,
              totalPassengers: totalWaitingPax,
              requestItems,
              title: `${bookings.length} Pickup Requests • ${totalWaitingPax} Pax`,
              message: `Stations waiting: ${stationBreakdown}`,
              actionLabel: `Accept First Request (${firstPax} ${firstPax > 1 ? 'Pax' : 'Person'})`,
              onAction: () => {
                handleAcceptRide(firstAcceptableBooking);
              },
            });
          } else {
            const newest = bookings[0];
            const newestPax = Math.max(1, Number(newest.passengerCount || 1));
            speakPickupAnnouncement(
              `New pickup request: ${newestPax} ${newestPax > 1 ? 'passengers' : 'passenger'} from ${newest.customerName} at ${newest.pickup.address.split('(')[0]}.`
            );
            sendNativePickupNotification(`New Request: ${newestPax} Pax Waiting!`, {
              body: `${newest.customerName} (${newestPax} Pax) requested a pickup at ${newest.pickup.address}`,
            });
            addAppNotification(
              {
                title: `New Pickup Request (${newestPax} ${newestPax > 1 ? 'Pax' : 'Person'})`,
                message: `${newest.customerName} (${newestPax} Pax) waiting at ${newest.pickup.address}`,
                type: 'pickup',
                meta: { bookingId: newest.id, passengerCount: newestPax },
              },
              currentUser?.uid
            );
            setDriverNotification({
              id: String(Date.now()),
              type: 'new_request',
              centeredModal: true,
              requestCount: 1,
              totalPassengers: newestPax,
              requestItems,
              title: 'New Pickup Request!',
              message: `${newest.customerName} (${newestPax} ${newestPax > 1 ? 'Pax' : 'Person'}) is waiting at ${newest.pickup.address.split('(')[0].trim()} (${newest.distanceKm} km route).`,
              actionLabel: `Accept Ride (${newestPax} ${newestPax > 1 ? 'Pax' : 'Person'})`,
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

  // 3. Throttled periodic driver / e-shuttle location update & automatic device GPS watch
  // Throttled to write at most once every 10 seconds (or >15m movement) so Firestore transactions never collide with GPS writes
  useEffect(() => {
    if (!navigator.geolocation || !currentUser?.uid || availability === 'OFFLINE') return;

    const handleDriverGpsSuccess = async (position: GeolocationPosition) => {
      const { latitude, longitude } = position.coords;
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

        if (distToPickupMeters <= 300 && driverAlerted300mRef.current !== curRide.id) {
          driverAlerted300mRef.current = curRide.id || null;
          playPickupChime('driver_approaching');
          triggerHapticVibrate([200, 100, 200]);
          speakPickupAnnouncement(
            `Approaching pickup point in 300 meters. Prepare to stop for ${curRide.customerName}.`
          );
          sendNativePickupNotification('Approaching Pickup (~300m)', {
            body: `You are ~${Math.round(distToPickupMeters)}m from ${curRide.pickup.address}. Prepare to stop for ${curRide.customerName}.`,
          });
          addAppNotification(
            {
              title: `Approaching Pickup (~${Math.round(distToPickupMeters)}m)`,
              message: `Prepare to stop for ${curRide.customerName} at ${curRide.pickup.address}`,
              type: 'proximity',
              meta: { bookingId: curRide.id, distance: Math.round(distToPickupMeters) },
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

      // Throttle Firestore GPS writes to at most once every 10 seconds and only if moved >= 12 meters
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

      if (elapsedMs < 10000 && movedMeters < 15) {
        return;
      }

      lastGpsWriteRef.current = { time: now, lat: latitude, lng: longitude };

      if (curProfile) {
        try {
          if (curProfile.activeEbikeId) {
            await updateEBikeGpsLocation(curProfile.activeEbikeId, latitude, longitude, 22);
          } else {
            const updatedPoint: LocationPoint = {
              latitude,
              longitude,
              address: curProfile.currentLocation?.address || 'Live Driver GPS Location',
            };
            const activeIds = curRides.map((r) => r.id!).filter(Boolean);
            await updateDriverLocation(currentUser.uid, updatedPoint, activeIds);
          }
        } catch (err) {
          console.error('Error updating driver live GPS:', err);
        }
      }
    };

    const watchId = navigator.geolocation.watchPosition(handleDriverGpsSuccess, () => {}, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 8000,
    });

    return () => navigator.geolocation.clearWatch(watchId);
  }, [currentUser?.uid, availability]);

  // Toggle Online/Offline State
  const handleToggleOnline = async () => {
    if (!currentUser || !driverProfile) return;
    if (activeRides.length > 0) {
      toast.warning('Complete active pooled bookings before going offline.');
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
        toast.info('You are now OFFLINE. E-Shuttle released.');
      } else {
        await updateDoc(doc(db, 'drivers', currentUser.uid), {
          availability: 'ONLINE',
          updatedAt: serverTimestamp(),
        });
        setAvailability('ONLINE');
        if (!driverProfile.activeEbikeId) {
          toast.warning('Hardware Device Required: Tap your RFID card on an E-Shuttle or pair a device to receive ride requests.');
        } else {
          toast.success('You are ONLINE. Ready to receive shuttle requests.');
        }
      }
    } catch (err: any) {
      const errMsg = err.message || 'Failed to update availability.';
      setActionError(errMsg);
      toast.error(errMsg);
    }
  };

  // Handle Accepting Ride (Atomic Transaction with 3-Seat / 3-Booking Pooling Enforcement)
  const handleAcceptRide = async (booking: Booking) => {
    if (!driverProfile || !booking.id) return;
    const reqPax = Math.max(1, Number(booking.passengerCount || 1));
    if (occupiedSeats + reqPax > MAX_SHUTTLE_PASSENGERS) {
      const msg = `Cannot pool booking: Request needs ${reqPax} seat(s), but only ${remainingSeats} seat(s) left on shuttle.`;
      setActionError(msg);
      toast.warning(msg);
      return;
    }
    if (activeRides.length >= MAX_POOLED_BOOKINGS) {
      const msg = `Maximum of ${MAX_POOLED_BOOKINGS} pooled bookings reached.`;
      setActionError(msg);
      toast.warning(msg);
      return;
    }

    setAcceptingId(booking.id);
    setActionError(null);

    try {
      await acceptBookingAtomic(booking.id, driverProfile);
      const newOccupied = occupiedSeats + reqPax;
      const newBookingsCount = activeRides.length + 1;
      if (newOccupied >= MAX_SHUTTLE_PASSENGERS || newBookingsCount >= MAX_POOLED_BOOKINGS) {
        setAvailability('BUSY');
      } else {
        setAvailability('ONLINE');
      }
      toast.success(
        `Pooled ride accepted for ${booking.customerName || 'user'} (${reqPax} Pax)! Seats: ${newOccupied}/${MAX_SHUTTLE_PASSENGERS}`
      );
    } catch (err: any) {
      console.error('Accept booking failed:', err);
      const errMsg = err.message || 'Ride already accepted by another driver.';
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
        toast.success('Marked as Arrived at Pickup Station.');
      } else if (newStatus === 'RIDE_STARTED') {
        toast.success('Passenger boarded! Trip Started.');
      } else if (newStatus === 'COMPLETED') {
        toast.success('Passenger Drop-off Completed!');
      } else if (newStatus === 'CANCELLED') {
        toast.info('Booking cancelled. Seat capacity freed.');
      }
    } catch (err: any) {
      console.error('Error updating ride status:', err);
      const errMsg = err.message || 'Failed to update ride status.';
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
        toast.success(`Arrived at ${stationLabel} for ${bookingIds.length} pooled bookings!`);
      } else if (newStatus === 'RIDE_STARTED') {
        toast.success(`Boarded ${bookingIds.length} pooled bookings at ${stationLabel}!`);
      } else if (newStatus === 'COMPLETED') {
        toast.success(`Completed drop-off for ${bookingIds.length} pooled bookings at ${stationLabel}!`);
      }
    } catch (err: any) {
      console.error('Error executing batch station update:', err);
      toast.error(err.message || 'Failed to batch update bookings.');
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
          buttonLabel: `Mark All Arrived at ${stationName} (${list.length} Bookings · ${totalPax} Pax)`,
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
          buttonLabel: `Board All & Start Ride at ${stationName} (${list.length} Bookings · ${totalPax} Pax)`,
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
          buttonLabel: `Drop Off All at ${stationName} (${list.length} Bookings · ${totalPax} Pax)`,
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

          {/* ONLINE / OFFLINE TOGGLE BUTTON */}
          <button
            onClick={handleToggleOnline}
            disabled={availability === 'BUSY'}
            className={`shrink-0 px-2 sm:px-3.5 py-1.5 rounded-full font-black text-[10px] sm:text-xs shadow-lg backdrop-blur transition-transform active:scale-95 uppercase flex items-center gap-1 sm:gap-1.5 border-2 whitespace-nowrap ${
              availability === 'ONLINE'
                ? 'bg-emerald-600 text-white border-emerald-700'
                : availability === 'BUSY'
                ? 'bg-[#0D47A1] text-white border-[#0D47A1] cursor-not-allowed'
                : 'bg-white text-[#0D47A1] border-[#0D47A1]'
            }`}
          >
            <Power className="w-3.5 h-3.5 shrink-0" />
            <span>{availability}</span>
          </button>
        </div>

        {/* Floating Interactive Tooltip Popover */}
        {showInfoTooltip && (
          <div className="mt-2.5 pointer-events-auto max-w-md mx-auto bg-white border-2 border-[#0D47A1] rounded-2xl p-3.5 shadow-2xl text-xs space-y-2.5 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-[#0D47A1]/20 pb-2">
              <div className="flex items-center gap-1.5 font-black text-[#0D47A1]">
                <Info className="w-4 h-4 text-[#0D47A1]" />
                <span>Vehicle & Operating Zone Details</span>
              </div>
              <button
                type="button"
                onClick={() => setShowInfoTooltip(false)}
                className="p-1 text-slate-400 hover:text-[#0D47A1] hover:bg-[#E3F2FD] rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5 text-slate-700">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-bold text-slate-500 text-[10px] uppercase">Driver Name:</span>
                <span className="font-black text-[#0D47A1] truncate max-w-[200px] text-right">{driverProfile?.fullName || 'Driver'}</span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-bold text-slate-500 text-[10px] uppercase">Assigned Vehicle:</span>
                <span className="font-bold text-[#0D47A1] truncate max-w-[200px] text-right">
                  {sanitizeVehicleInfo(driverProfile?.vehicleInfo)}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-bold text-slate-500 text-[10px] uppercase">Operational Zone:</span>
                <span className="font-bold text-[#0D47A1] flex items-center gap-1 truncate max-w-[200px]">
                  {driverProfile?.zoneName ? `📍 ${driverProfile.zoneName}` : 'All Operational Zones'}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-slate-100">
                <span className="font-bold text-slate-500 text-[10px] uppercase">Hardware Linking:</span>
                {driverProfile?.activeEbikeId ? (
                  <span className="text-[10px] font-black bg-[#E3F2FD] text-[#0D47A1] border border-[#0D47A1] px-2 py-0.5 rounded-md flex items-center gap-1">
                    <span className="w-1.5 h-1.5 bg-[#0D47A1] rounded-full animate-pulse"></span>
                    <span>GPS LINKED</span>
                  </span>
                ) : (
                  <span className="text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-md">
                    SWIPE RFID CARD TO LINK
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-slate-100">
                <span className="font-bold text-slate-500 text-[10px] uppercase">Zone Push Alerts (FCM):</span>
                {fcmPushReady || driverProfile?.pushEnabled ? (
                  <span className="text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-400 px-2 py-0.5 rounded-md flex items-center gap-1">
                    <span className="w-1.5 h-1.5 bg-emerald-600 rounded-full animate-pulse"></span>
                    <span>ACTIVE (BACKGROUND READY)</span>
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
                        toast.success('FCM Background Push notifications enabled for your operating zone!');
                      } else {
                        toast.warning('Please allow browser notifications to receive background booking push alerts.');
                      }
                    }}
                    className="text-[10px] font-black bg-[#0D47A1] hover:bg-[#1565C0] text-white px-2.5 py-1 rounded-md shadow-xs transition-colors cursor-pointer"
                  >
                    ENABLE PUSH ALERTS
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
          driverLocation={driverProfile?.currentLocation || null}
          rideStatus={activeRide?.status}
          showNavigationBanner={!!activeRide}
          className="w-full h-full"
        />
      </div>

      {/* DRIVER BOTTOM CONTROL SHEET */}
      <div className="absolute bottom-20 left-0 right-0 z-20 max-w-md mx-auto px-4 pb-2">
        {driverProfile?.disconnectNotice && (
          <div className="mb-2 bg-amber-50 border-2 border-amber-400 text-amber-900 text-xs p-3.5 rounded-2xl shadow-xl flex items-center justify-between gap-2 animate-pulse">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 bg-amber-500 rounded-full animate-ping shrink-0"></span>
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
              className="bg-amber-600 hover:bg-amber-700 text-white font-black text-[10px] px-2.5 py-1.5 rounded-xl uppercase tracking-wider shrink-0 shadow-sm"
            >
              DISMISS
            </button>
          </div>
        )}

        {actionError && (
          <div className="mb-2 bg-rose-50 border border-rose-300 text-rose-700 text-xs p-3 rounded-2xl flex items-center justify-between font-medium">
            <span>{actionError}</span>
            <button onClick={() => setActionError(null)} className="text-rose-600 hover:text-rose-800 font-bold text-xs uppercase">
              DISMISS
            </button>
          </div>
        )}

        {/* SHUTTLE SEAT & POOLING CAPACITY BAR (Shown whenever driver is on duty or carrying passengers) */}
        {(availability !== 'OFFLINE' || activeRides.length > 0) && (
          <div className="mb-2 bg-[#0D47A1] text-white border-2 border-white/80 rounded-2xl px-3.5 py-2 shadow-xl flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="w-7 h-7 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                <Users className="w-4 h-4 text-white" />
              </div>
              <div>
                <div className="text-[10px] font-black uppercase tracking-wider text-blue-100 leading-none">
                  Shuttle Pooling Capacity
                </div>
                <div className="text-xs font-black text-white mt-0.5">
                  Seats: {occupiedSeats}/{MAX_SHUTTLE_PASSENGERS} Pax • Bookings: {activeRides.length}/{MAX_POOLED_BOOKINGS}
                </div>
              </div>
            </div>
            <span
              className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full border shrink-0 ${
                remainingSeats === 0 || activeRides.length >= MAX_POOLED_BOOKINGS
                  ? 'bg-amber-400 text-amber-950 border-amber-300'
                  : 'bg-emerald-400 text-emerald-950 border-emerald-300'
              }`}
            >
              {remainingSeats === 0 || activeRides.length >= MAX_POOLED_BOOKINGS
                ? 'FULL (3/3)'
                : `${remainingSeats} Seat${remainingSeats > 1 ? 's' : ''} Open`}
            </span>
          </div>
        )}

        {/* ACTIVE POOLED RIDES & NEARBY POOLABLE REQUESTS */}
        {activeRides.length > 0 || availability !== 'OFFLINE' ? (
          <div className="bg-white/95 backdrop-blur-xl border-2 border-[#0D47A1] rounded-3xl p-4 shadow-2xl space-y-3 text-[#0D47A1] max-h-[62vh] overflow-y-auto">
            {/* 1. SAME-STATION BATCH ACTION BANNERS */}
            {sameStationGroups.length > 0 && (
              <div className="space-y-2">
                {sameStationGroups.map((batch) => (
                  <div
                    key={batch.key}
                    className="bg-emerald-50 border-2 border-emerald-500 rounded-2xl p-2.5 space-y-2 shadow-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs font-black text-emerald-900">
                      <span className="flex items-center gap-1.5 uppercase min-w-0">
                        <Users className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span className="truncate">Same Stop: {batch.stationName}</span>
                      </span>
                      <span className="text-[10px] bg-emerald-200 text-emerald-950 px-2 py-0.5 rounded-full font-extrabold">
                        {batch.bookings.length} Bookings • {batch.totalPax} Pax
                      </span>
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
                      className="w-full py-2 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black text-xs uppercase shadow flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{batchUpdating ? 'Updating All...' : batch.buttonLabel}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* 2. ACTIVE POOLED BOOKINGS LIST */}
            {activeRides.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5 px-1">
                  <span className="text-[11px] font-black uppercase tracking-wider text-[#0D47A1]">
                    Active Pooled Riders ({activeRides.length}/{MAX_POOLED_BOOKINGS} Bookings • {occupiedSeats}/{MAX_SHUTTLE_PASSENGERS} Pax)
                  </span>
                  {activeRides.length > 1 && (
                    <span className="text-[9px] font-bold text-slate-500">Tap card to focus map</span>
                  )}
                </div>

                {activeRides.map((ride, idx) => {
                  const isMapFocused = activeRide?.id === ride.id;
                  const pax = Math.max(1, Number(ride.passengerCount || 1));
                  const isUpdatingThis = statusUpdatingId === ride.id;

                  return (
                    <div
                      key={ride.id}
                      onClick={() => setSelectedMapBookingId(ride.id || null)}
                      className={`rounded-2xl p-3.5 space-y-2.5 border-2 transition-all cursor-pointer min-w-0 overflow-hidden ${
                        isMapFocused
                          ? 'bg-[#E3F2FD]/60 border-[#0D47A1] shadow-md'
                          : 'bg-[#F8FAFC] border-[#0D47A1]/30 hover:border-[#0D47A1]'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#0D47A1]/20 pb-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[9px] font-black bg-[#0D47A1] text-white px-2 py-0.5 rounded-full uppercase">
                              Pool #{idx + 1}
                            </span>
                            <span className="text-[10px] font-black bg-white text-[#0D47A1] border border-[#0D47A1] px-2 py-0.5 rounded-full uppercase">
                              👥 {pax} {pax > 1 ? 'Passengers' : 'Passenger'}
                            </span>
                            <span className="text-[9px] font-extrabold text-[#0D47A1] uppercase">
                              {ride.status === 'DRIVER_ASSIGNED' && '• To Pickup'}
                              {ride.status === 'DRIVER_ARRIVING' && '• Arriving'}
                              {ride.status === 'DRIVER_ARRIVED' && '• Waiting at Stop'}
                              {ride.status === 'RIDE_STARTED' && '• On Board'}
                            </span>
                          </div>
                          <h4 className="text-sm font-black text-[#0D47A1] mt-1 truncate">
                            {ride.customerName || 'Passenger'}
                          </h4>
                        </div>

                        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => {
                              setChatTargetUser({
                                id: ride.customerId,
                                name: ride.customerName || 'Passenger',
                                role: 'customer',
                              });
                              setChatBookingId(ride.id);
                              setShowChatDrawer(true);
                            }}
                            className="py-1.5 px-2.5 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-[10px] font-bold uppercase flex items-center gap-1 shadow-sm"
                            title="Chat with passenger"
                          >
                            <MessageSquare className="w-3 h-3 text-white" />
                            <span>Chat</span>
                          </button>
                          {ride.customerPhone && ride.customerPhone !== 'N/A' && (
                            <a
                              href={`tel:${ride.customerPhone}`}
                              className="py-1.5 px-2 bg-white hover:bg-[#0D47A1] hover:text-white text-[#0D47A1] rounded-xl text-[10px] font-bold uppercase flex items-center gap-1 border border-[#0D47A1]"
                              title="Call passenger"
                            >
                              <Phone className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>

                      {/* Pickup & Drop-off Stations */}
                      <div className="space-y-1 text-xs bg-white p-2.5 rounded-xl border border-[#0D47A1]/30 min-w-0">
                        <div className="flex items-start gap-1.5 min-w-0">
                          <span className="text-[9px] font-mono font-bold text-white bg-[#0D47A1] px-1.5 py-0.5 rounded uppercase shrink-0">
                            FROM
                          </span>
                          <span className="text-slate-700 font-semibold truncate min-w-0 flex-1">{ride.pickup.address}</span>
                        </div>
                        <div className="flex items-start gap-1.5 pt-1 border-t border-slate-100 min-w-0">
                          <span className="text-[9px] font-mono font-bold text-white bg-[#0D47A1] px-1.5 py-0.5 rounded uppercase shrink-0">
                            TO
                          </span>
                          <span className="text-slate-700 font-semibold truncate min-w-0 flex-1">{ride.destination.address}</span>
                        </div>
                      </div>

                      {/* Per-Booking Action Controls */}
                      <div className="flex flex-wrap items-center gap-2 pt-0.5" onClick={(e) => e.stopPropagation()}>
                        {(ride.status === 'DRIVER_ASSIGNED' || ride.status === 'DRIVER_ARRIVING') && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleDriverAction('DRIVER_ARRIVED', ride.id)}
                              disabled={isUpdatingThis}
                              className="flex-1 py-2.5 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl font-black text-xs shadow flex items-center justify-center gap-1.5 active:scale-95 transition-transform uppercase"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>{isUpdatingThis ? 'Updating...' : 'Arrived at Stop'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDriverAction('CANCELLED', ride.id)}
                              disabled={isUpdatingThis}
                              className="py-2.5 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl font-black text-[10px] uppercase"
                              title="Cancel this pooled request"
                            >
                              Cancel
                            </button>
                          </>
                        )}

                        {ride.status === 'DRIVER_ARRIVED' && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleDriverAction('RIDE_STARTED', ride.id)}
                              disabled={isUpdatingThis}
                              className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black text-xs shadow flex items-center justify-center gap-1.5 active:scale-95 transition-transform uppercase"
                            >
                              <Play className="w-3.5 h-3.5" />
                              <span>{isUpdatingThis ? 'Starting...' : `Board ${pax} Pax & Start`}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDriverAction('CANCELLED', ride.id)}
                              disabled={isUpdatingThis}
                              className="py-2.5 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl font-black text-[10px] uppercase"
                            >
                              Cancel
                            </button>
                          </>
                        )}

                        {ride.status === 'RIDE_STARTED' && (
                          <button
                            type="button"
                            onClick={() => handleDriverAction('COMPLETED', ride.id)}
                            disabled={isUpdatingThis}
                            className="w-full py-2.5 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl font-black text-xs shadow flex items-center justify-center gap-1.5 active:scale-95 transition-transform uppercase"
                          >
                            <CheckSquare className="w-3.5 h-3.5" />
                            <span>{isUpdatingThis ? 'Completing...' : `Complete Drop-off (${pax} Pax)`}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* 3. NEARBY POOLABLE REQUESTS QUEUE (Visible while shuttle has remaining seats < 3) */}
            {canPoolMore && (
              <div className="space-y-2.5 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-1.5 px-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 bg-[#0D47A1] rounded-full animate-ping shrink-0"></span>
                    <h3 className="text-xs font-black text-[#0D47A1] uppercase tracking-wider">
                      {activeRides.length > 0
                        ? `Add Pooled Riders (${nearbyRequests.length} Nearby)`
                        : `Nearby Pick-up Requests (${nearbyRequests.length})`}
                    </h3>
                  </div>
                  <span className="text-[10px] font-black uppercase bg-[#E3F2FD] text-[#0D47A1] border border-[#0D47A1] px-2 py-0.5 rounded-full shrink-0">
                    {remainingSeats} Seat{remainingSeats > 1 ? 's' : ''} Available
                  </span>
                </div>

                {nearbyRequests.length === 0 ? (
                  activeRides.length === 0 ? (
                    <div className="p-5 text-center text-slate-500 text-xs space-y-1.5">
                      <div className="font-mono text-[#0D47A1] font-bold uppercase tracking-widest text-xs animate-pulse">
                        RADAR SCANNING
                      </div>
                      <p className="font-medium">Scanning for nearby user pick-up requests (up to 3 seats)...</p>
                    </div>
                  ) : null
                ) : (
                  <div className="space-y-2.5">
                    {nearbyRequests.map((req) => {
                      const reqPax = Math.max(1, Number(req.passengerCount || 1));
                      const fitsInShuttle = reqPax <= remainingSeats && activeRides.length < MAX_POOLED_BOOKINGS;

                      return (
                        <div
                          key={req.id}
                          className="bg-[#F8FAFC] border-2 border-[#0D47A1] rounded-2xl p-3 space-y-2.5 shadow-sm min-w-0 overflow-hidden"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <h4 className="font-bold text-sm text-[#0D47A1] truncate">{req.customerName || 'User'}</h4>
                                <span className="inline-flex items-center gap-1 bg-[#0D47A1] text-white text-[10px] font-black px-2 py-0.5 rounded-full uppercase shrink-0">
                                  <Users className="w-3 h-3" />
                                  <span>{reqPax} Pax</span>
                                </span>
                              </div>
                              <div className="text-[10px] text-[#0D47A1] font-bold">
                                {req.distanceKm} km trip • ~{req.estimatedDurationMinutes} mins
                              </div>
                            </div>
                            <span className="inline-block bg-[#E3F2FD] text-[#0D47A1] border border-[#0D47A1] text-[10px] font-bold px-2 py-0.5 rounded-full uppercase shrink-0">
                              Free Shuttle
                            </span>
                          </div>

                          <div className="space-y-1 text-xs text-slate-700 bg-white p-2.5 rounded-xl border border-[#0D47A1]/40 min-w-0">
                            <div className="flex items-start gap-1.5 min-w-0">
                              <span className="text-[9px] font-mono font-bold text-white bg-[#0D47A1] px-1 py-0.5 rounded uppercase shrink-0">
                                FROM
                              </span>
                              <span className="truncate font-medium min-w-0 flex-1">{req.pickup.address}</span>
                            </div>
                            <div className="flex items-start gap-1.5 min-w-0">
                              <span className="text-[9px] font-mono font-bold text-white bg-[#0D47A1] px-1 py-0.5 rounded uppercase shrink-0">
                                TO
                              </span>
                              <span className="truncate font-medium min-w-0 flex-1">{req.destination.address}</span>
                            </div>
                          </div>

                          <button
                            onClick={() => handleAcceptRide(req)}
                            disabled={acceptingId === req.id || !fitsInShuttle}
                            title={
                              fitsInShuttle
                                ? 'Accept and pool this user request'
                                : `Requires ${reqPax} seats, only ${remainingSeats} left`
                            }
                            className={`w-full py-2.5 rounded-xl font-black text-xs shadow-md flex items-center justify-center gap-2 transition-transform uppercase border ${
                              fitsInShuttle
                                ? 'bg-[#0D47A1] hover:bg-[#1565C0] text-white border-[#0D47A1] active:scale-95'
                                : 'bg-slate-200 text-slate-500 border-slate-300 cursor-not-allowed'
                            }`}
                          >
                            <Zap className="w-3.5 h-3.5" />
                            <span>
                              {acceptingId === req.id
                                ? 'Assigning...'
                                : !fitsInShuttle
                                ? `Needs ${reqPax} Seats (${remainingSeats} Left)`
                                : activeRides.length > 0
                                ? `+ Pool Ride (${reqPax} Pax)`
                                : `Accept Request (${reqPax} Pax)`}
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
        ) : (
          /* OFFLINE BANNER */
          <div className="bg-white/95 backdrop-blur-xl border-2 border-[#0D47A1] rounded-3xl p-4 shadow-2xl text-center space-y-3 text-[#0D47A1]">
            <div className="flex items-center justify-center gap-2 p-2.5 bg-[#E3F2FD] border border-[#0D47A1]/40 rounded-2xl text-[11px] text-[#0D47A1] font-bold">
              <CreditCard className="w-4 h-4 text-[#0D47A1] shrink-0" />
              <span>Tap your RFID card on any E-Shuttle device to automatically go ONLINE.</span>
            </div>

            <p className="text-xs text-slate-600 font-medium">You are currently <b className="text-[#0D47A1]">OFFLINE</b>.</p>

            <button
              onClick={handleToggleOnline}
              title="Go online to start receiving pick-up and drop-off requests from users"
              className="w-full py-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white font-black text-xs rounded-2xl shadow-lg flex items-center justify-center gap-2 uppercase tracking-wider border border-[#0D47A1]"
            >
              <Power className="w-4 h-4" />
              <span>Go Online Manually</span>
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
