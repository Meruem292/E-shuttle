import {
  collection,
  doc,
  addDoc,
  updateDoc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import {
  Booking,
  BookingStatus,
  DriverProfile,
  LocationPoint,
  RideHistoryItem,
  AdminSettings,
  ShuttleStation,
} from '../types';
import { calculateDistanceKm } from '../constants/fare';
import { checkLocationWithinStationArea, getShuttleStations } from './stationService';
import { logActivity } from './activityLogService';
import { addAppNotification } from './notificationService';

export const MAX_SHUTTLE_PASSENGERS = 6;
export const MAX_POOLED_BOOKINGS = 6;

// 1. Create new booking (with active booking and station proximity validation for pickup & drop-off)
export async function createBooking(
  customerId: string,
  customerName: string,
  customerPhone: string,
  pickup: LocationPoint,
  destination: LocationPoint,
  distanceKm: number,
  estimatedDurationMinutes: number,
  estimatedFare: number,
  zoneId?: string | null,
  zoneName?: string | null,
  passengerCount: number = 1
): Promise<string> {
  const safePassengerCount = Math.min(
    MAX_SHUTTLE_PASSENGERS,
    Math.max(1, Math.round(Number(passengerCount) || 1))
  );
  // 0. Check User Account Suspension Status
  try {
    const userSnap = await getDoc(doc(db, 'users', customerId));
    if (userSnap.exists()) {
      const userData = userSnap.data();
      if (userData.accountStatus === 'SUSPENDED') {
        const suspendedUntil = userData.suspendedUntil;
        if (!suspendedUntil || Date.now() < suspendedUntil) {
          const untilStr = suspendedUntil ? new Date(suspendedUntil).toLocaleString() : 'further notice (Permanent)';
          const reasonSuffix = userData.suspensionReason ? ` Reason: ${userData.suspensionReason}` : '';
          throw new Error(`Your account is suspended until ${untilStr}.${reasonSuffix} You cannot book a ride while under suspension.`);
        }
      }
    }
  } catch (suspendErr: any) {
    if (suspendErr.message && suspendErr.message.includes('suspended until')) {
      throw suspendErr;
    }
  }

  // 1. Proximity Geofence Verification: Verify pickup and destination are within allowed radius of designated stations
  try {
    const stations = await getShuttleStations();
    if (stations && stations.length > 0) {
      // Check Pick-up Station Proximity
      const pickupCheck = checkLocationWithinStationArea(pickup.latitude, pickup.longitude, stations, 'pickup');
      if (!pickupCheck.isWithinRadius) {
        const nearestName = pickupCheck.nearestStation?.name || 'Central Terminal';
        throw new Error(
          `Pick-up location is outside the authorized shuttle service zone. You are ${pickupCheck.distanceMeters}m away from the nearest station (${nearestName}). Please tag an official designated station pin.`
        );
      }

      // Check Drop-off Station Proximity
      const destCheck = checkLocationWithinStationArea(destination.latitude, destination.longitude, stations, 'dropoff');
      if (!destCheck.isWithinRadius) {
        const nearestDestName = destCheck.nearestStation?.name || 'Destination Hub';
        throw new Error(
          `Drop-off destination is outside authorized shuttle station radius (${destCheck.distanceMeters}m from ${nearestDestName}). Shuttles only operate to designated station pins.`
        );
      }

      // Enforce Intra-Zone Booking: If pickup station belongs to a zone, ensure dropoff station is in the same zone
      if (pickupCheck.nearestStation?.zoneId && destCheck.nearestStation?.zoneId) {
        if (pickupCheck.nearestStation.zoneId !== destCheck.nearestStation.zoneId) {
          throw new Error(
            `Cross-zone trips are not permitted. Both pick-up and drop-off must be within the same operational area (${pickupCheck.nearestStation.zoneName || 'Assigned Zone'}).`
          );
        }
      }
    }
  } catch (err: any) {
    if (
      err.message &&
      (err.message.includes('outside the authorized shuttle service zone') ||
        err.message.includes('outside authorized shuttle station radius') ||
        err.message.includes('Cross-zone trips are not permitted'))
    ) {
      throw err;
    }
    // If fetching stations encounters an error or db is booting, allow fallback
    console.warn('Station proximity check warning:', err);
  }

  // 2. Check if user already has an active booking
  const activeStatuses: BookingStatus[] = [
    'SEARCHING',
    'DRIVER_ASSIGNED',
    'DRIVER_ARRIVING',
    'DRIVER_ARRIVED',
    'RIDE_STARTED',
  ];

  const q = query(
    collection(db, 'bookings'),
    where('customerId', '==', customerId),
    where('status', 'in', activeStatuses)
  );

  const activeSnap = await getDocs(q);
  if (!activeSnap.empty) {
    throw new Error('You already have an active booking in progress.');
  }

  const bookingData = {
    customerId,
    customerName,
    customerPhone: customerPhone || 'N/A',
    passengerCount: safePassengerCount,
    driverId: null,
    driverName: null,
    driverPhone: null,
    driverVehicleInfo: null,
    zoneId: zoneId || null,
    zoneName: zoneName || null,
    status: 'SEARCHING' as BookingStatus,
    pickup,
    destination,
    distanceKm,
    estimatedDurationMinutes,
    estimatedFare,
    createdAt: serverTimestamp(),
  };

  const docRef = await addDoc(collection(db, 'bookings'), bookingData);

  // Audit log ride request creation
  logActivity({
    action: 'CREATE',
    actionLabel: 'Requested Ride',
    entityType: 'RIDE',
    entityId: docRef.id,
    entityName: `Ride #${docRef.id.slice(-6).toUpperCase()}`,
    summary: `User "${customerName}" requested ride (${safePassengerCount} pax) from "${pickup.address}" to "${destination.address}"`,
    details: {
      summary: `Booking created: ${safePassengerCount} passenger(s), ${distanceKm} km, ~${estimatedDurationMinutes} mins`,
      after: {
        bookingId: docRef.id,
        customerId,
        customerName,
        passengerCount: safePassengerCount,
        pickup: pickup.address,
        destination: destination.address,
        distanceKm,
        estimatedFare,
        zoneName,
      },
    },
    performedBy: { uid: customerId, name: customerName, role: 'customer' },
    severity: 'info',
  }).catch(() => {});

  // 3. Dispatch FCM / Cross-Device Push Notification to eligible drivers inside the operating zone
  // Runs asynchronously so booking creation resolves immediately while alerting eligible zone drivers (even if backgrounded or signed out)
  getDocs(query(collection(db, 'drivers'), where('accountStatus', '==', 'APPROVED')))
    .then((driverSnap) => {
      const pickupStationShort = pickup.address.split('(')[0].trim();
      const destStationShort = destination.address.split('(')[0].trim();

      driverSnap.forEach((dDoc) => {
        const drv = dDoc.data() as DriverProfile;
        const drvId = dDoc.id || drv.uid;
        if (!drvId) return;

        // Skip suspended drivers
        if (drv.suspendedUntil && Date.now() < drv.suspendedUntil) return;

        // Check shuttle remaining seat & pooling capacity
        const currentOccupiedSeats = Number(drv.activePassengerCount || 0);
        const currentPooledCount = Array.isArray(drv.activeBookingIds)
          ? drv.activeBookingIds.length
          : drv.activeBookingId
          ? 1
          : 0;
        if (
          currentOccupiedSeats + safePassengerCount > MAX_SHUTTLE_PASSENGERS ||
          currentPooledCount >= MAX_POOLED_BOOKINGS
        ) {
          return;
        }

        // Check operating zone eligibility:
        // Match assigned zoneId OR check if driver GPS is within 5km of pickup inside the zone
        let isInsideZone = false;
        if (zoneId && drv.zoneId) {
          isInsideZone = drv.zoneId === zoneId;
        } else if (drv.currentLocation?.latitude && drv.currentLocation?.longitude) {
          const distKm = calculateDistanceKm(
            drv.currentLocation.latitude,
            drv.currentLocation.longitude,
            pickup.latitude,
            pickup.longitude
          );
          isInsideZone = distKm <= 5;
        } else {
          // Unassigned zone fallback
          isInsideZone = !drv.zoneId || !zoneId;
        }

        if (!isInsideZone) return;

        addAppNotification(
          {
            title: `New Pickup Request (${safePassengerCount} ${safePassengerCount > 1 ? 'Pax' : 'Person'})!`,
            message: `${customerName} (${safePassengerCount} Pax) is requesting pickup at ${pickupStationShort} → ${destStationShort}${zoneName ? ` [${zoneName}]` : ''}.`,
            type: 'new_request',
            meta: {
              bookingId: docRef.id,
              dedupeKey: `booking_req_${docRef.id}`,
              passengerCount: safePassengerCount,
              pickupAddress: pickup.address,
              destinationAddress: destination.address,
              zoneId: zoneId || drv.zoneId || null,
              zoneName: zoneName || drv.zoneName || null,
              fcmToken: drv.fcmToken || null,
            },
          },
          drvId
        );
      });
    })
    .catch((err) => {
      console.warn('Eligible zone driver FCM push dispatch warning:', err);
    });

  return docRef.id;
}

// 2. ATOMIC TRANSACTION: Driver accepts booking (Supports Pooling up to 6 passengers across up to 6 bookings)
// Guarantees two drivers NEVER get the same booking and shuttle capacity (6 seats / 6 bookings) is never exceeded
export async function acceptBookingAtomic(
  bookingId: string,
  driver: DriverProfile
): Promise<void> {
  const bookingRef = doc(db, 'bookings', bookingId);
  const driverRef = doc(db, 'drivers', driver.uid);

  const activeStatuses: BookingStatus[] = [
    'DRIVER_ASSIGNED',
    'DRIVER_ARRIVING',
    'DRIVER_ARRIVED',
    'RIDE_STARTED',
  ];

  // Query driver's current active bookings so we can lock and verify them inside the transaction
  const activeQuery = query(
    collection(db, 'bookings'),
    where('driverId', '==', driver.uid),
    where('status', 'in', activeStatuses)
  );
  const existingActiveQuerySnap = await getDocs(activeQuery);
  const existingActiveRefs = existingActiveQuerySnap.docs
    .filter((d) => d.id !== bookingId)
    .map((d) => doc(db, 'bookings', d.id));

  await runTransaction(db, async (transaction) => {
    const bookingDoc = await transaction.get(bookingRef);

    if (!bookingDoc.exists()) {
      throw new Error('Booking no longer exists.');
    }

    const bookingData = bookingDoc.data();

    // Verify booking is still SEARCHING and unassigned
    if (bookingData.status !== 'SEARCHING' || bookingData.driverId) {
      throw new Error('This ride request has already been accepted by another driver.');
    }

    // Verify driver is approved, online, paired to a device, and designated to the booking zone
    const driverDoc = await transaction.get(driverRef);
    if (!driverDoc.exists()) {
      throw new Error('Driver account not found.');
    }
    const driverData = driverDoc.data();
    if (driverData.accountStatus === 'SUSPENDED') {
      const suspendedUntil = driverData.suspendedUntil;
      if (!suspendedUntil || Date.now() < suspendedUntil) {
        const untilStr = suspendedUntil ? new Date(suspendedUntil).toLocaleString() : 'further notice (Permanent)';
        const reasonSuffix = driverData.suspensionReason ? ` Reason: ${driverData.suspensionReason}` : '';
        throw new Error(`Your driver account is suspended until ${untilStr}.${reasonSuffix} You cannot receive or accept bookings while suspended.`);
      }
    }
    if (driverData.accountStatus !== 'APPROVED') {
      throw new Error('Your driver account is not approved.');
    }
    if (driverData.availability === 'OFFLINE') {
      throw new Error('You must be ONLINE and on duty to accept bookings.');
    }
    if (!driverData.activeEbikeId) {
      throw new Error('Device Pairing Required: You must be paired to an active E-Shuttle hardware unit (via RFID tap) to accept ride requests.');
    }

    // Read all existing active bookings transactionally to calculate real-time pooled seat occupancy
    const activeSnaps = await Promise.all(
      existingActiveRefs.map((ref) => transaction.get(ref))
    );
    const verifiedActiveDocs = activeSnaps.filter(
      (snap) => snap.exists() && activeStatuses.includes(snap.data()?.status)
    );

    const currentActiveBookingsCount = verifiedActiveDocs.length;
    const currentOccupiedSeats = verifiedActiveDocs.reduce(
      (sum, snap) => sum + Math.min(MAX_SHUTTLE_PASSENGERS, Math.max(1, Number(snap.data()?.passengerCount) || 1)),
      0
    );
    const requestedPassengers = Math.min(
      MAX_SHUTTLE_PASSENGERS,
      Math.max(1, Number(bookingData.passengerCount) || 1)
    );

    if (currentActiveBookingsCount >= MAX_POOLED_BOOKINGS) {
      throw new Error(
        `Shuttle Pooling Limit Reached: You already have the maximum of ${MAX_POOLED_BOOKINGS} concurrent bookings active.`
      );
    }

    if (currentOccupiedSeats + requestedPassengers > MAX_SHUTTLE_PASSENGERS) {
      const remainingSeats = Math.max(0, MAX_SHUTTLE_PASSENGERS - currentOccupiedSeats);
      throw new Error(
        remainingSeats === 0
          ? `Shuttle Full: All ${MAX_SHUTTLE_PASSENGERS} passenger seats are currently occupied.`
          : `Insufficient Seats for Pooling: Your shuttle has ${remainingSeats} seat${
              remainingSeats > 1 ? 's' : ''
            } remaining, but this request is for ${requestedPassengers} passengers.`
      );
    }

    // Zone Designation Enforcement
    if (bookingData.zoneId) {
      if (!driverData.zoneId) {
        throw new Error(`Operational Zone Mismatch: You are not designated to any operational zone. This booking requires a driver assigned to "${bookingData.zoneName || bookingData.zoneId}".`);
      }
      if (driverData.zoneId !== bookingData.zoneId) {
        throw new Error(`Operational Zone Mismatch: You are designated to "${driverData.zoneName || driverData.zoneId}", but this ride request is for "${bookingData.zoneName || bookingData.zoneId}". You cannot accept bookings outside your designated zone.`);
      }
    } else if (driverData.zoneId) {
      throw new Error(`Operational Zone Mismatch: You are designated to zone "${driverData.zoneName || driverData.zoneId}", but this ride request has no assigned zone.`);
    }

    // Atomically assign booking
    transaction.update(bookingRef, {
      driverId: driver.uid,
      driverName: driver.fullName,
      driverPhone: driver.phone || 'N/A',
      driverVehicleInfo: driver.vehicleInfo || 'E-Shuttle Transit',
      driverLocation: driver.currentLocation || null,
      status: 'DRIVER_ASSIGNED',
      acceptedAt: serverTimestamp(),
    });

    const newOccupiedSeats = currentOccupiedSeats + requestedPassengers;
    const newActiveBookingIds = [...verifiedActiveDocs.map((s) => s.id), bookingId];
    const isShuttleFull =
      newOccupiedSeats >= MAX_SHUTTLE_PASSENGERS ||
      newActiveBookingIds.length >= MAX_POOLED_BOOKINGS;

    // Keep driver ONLINE while seats remain available for pooling; mark BUSY when all 6 seats / 6 bookings are full
    transaction.update(driverRef, {
      availability: isShuttleFull ? 'BUSY' : 'ONLINE',
      activeBookingId: newActiveBookingIds[0] || bookingId,
      activeBookingIds: newActiveBookingIds,
      activePassengerCount: newOccupiedSeats,
      updatedAt: serverTimestamp(),
    });
  });

  // Audit log driver dispatch acceptance
  logActivity({
    action: 'STATUS_CHANGE',
    actionLabel: 'Driver Accepted Ride',
    entityType: 'RIDE',
    entityId: bookingId,
    entityName: `Ride #${bookingId.slice(-6).toUpperCase()}`,
    summary: `Driver "${driver.fullName}" accepted dispatch for ride #${bookingId.slice(-6).toUpperCase()}`,
    details: {
      summary: `Booking assigned to driver ${driver.fullName}`,
      after: {
        bookingId,
        driverId: driver.uid,
        driverName: driver.fullName,
        driverVehicleInfo: driver.vehicleInfo,
        status: 'DRIVER_ASSIGNED',
      },
    },
    performedBy: { uid: driver.uid, name: driver.fullName, role: 'driver' },
    severity: 'info',
  }).catch(() => {});
}

// 3. Update booking status state machine
export async function updateBookingStatus(
  bookingId: string,
  newStatus: BookingStatus,
  driverId?: string
): Promise<void> {
  const bookingRef = doc(db, 'bookings', bookingId);
  const updatePayload: Record<string, any> = {
    status: newStatus,
  };

  const now = serverTimestamp();

  if (newStatus === 'DRIVER_ARRIVING') {
    // optional transition flag
  } else if (newStatus === 'DRIVER_ARRIVED') {
    updatePayload.driverArrivedAt = now;
  } else if (newStatus === 'RIDE_STARTED') {
    updatePayload.startedAt = now;
  } else if (newStatus === 'COMPLETED') {
    updatePayload.completedAt = now;
  } else if (newStatus === 'CANCELLED') {
    updatePayload.cancelledAt = now;
  }

  await updateDoc(bookingRef, updatePayload);

  // Audit log status transition
  logActivity({
    action: 'STATUS_CHANGE',
    actionLabel: `Ride ${newStatus.replace('_', ' ')}`,
    entityType: 'RIDE',
    entityId: bookingId,
    entityName: `Ride #${bookingId.slice(-6).toUpperCase()}`,
    summary: `Ride #${bookingId.slice(-6).toUpperCase()} status changed to ${newStatus}`,
    details: {
      summary: `Trip progress milestone reached`,
      after: { bookingId, status: newStatus, driverId: driverId || null },
    },
    severity: newStatus === 'COMPLETED' ? 'success' : newStatus === 'CANCELLED' ? 'danger' : 'info',
  }).catch(() => {});

  // Handle completion or cancellation driver state cleanup (recalculate remaining pooled seats)
  if (newStatus === 'COMPLETED' || newStatus === 'CANCELLED') {
    const bookingSnap = await getDoc(bookingRef);
    if (bookingSnap.exists()) {
      const bData = bookingSnap.data();
      const assignedDriverId = driverId || bData.driverId;

      if (assignedDriverId) {
        const activeStatuses: BookingStatus[] = [
          'DRIVER_ASSIGNED',
          'DRIVER_ARRIVING',
          'DRIVER_ARRIVED',
          'RIDE_STARTED',
        ];
        const remainingQuery = query(
          collection(db, 'bookings'),
          where('driverId', '==', assignedDriverId),
          where('status', 'in', activeStatuses)
        );
        const remainingSnap = await getDocs(remainingQuery);
        const remainingDocs = remainingSnap.docs.filter((d) => d.id !== bookingId);
        const remainingIds = remainingDocs.map((d) => d.id);
        const remainingSeats = remainingDocs.reduce(
          (sum, d) =>
            sum + Math.min(MAX_SHUTTLE_PASSENGERS, Math.max(1, Number(d.data()?.passengerCount) || 1)),
          0
        );
        const stillFull =
          remainingSeats >= MAX_SHUTTLE_PASSENGERS || remainingIds.length >= MAX_POOLED_BOOKINGS;

        const driverRef = doc(db, 'drivers', assignedDriverId);
        await updateDoc(driverRef, {
          availability: stillFull ? 'BUSY' : 'ONLINE',
          activeBookingId: remainingIds[0] || null,
          activeBookingIds: remainingIds,
          activePassengerCount: remainingSeats,
          updatedAt: now,
        });
      }

      // If completed, record in rides history collection
      if (newStatus === 'COMPLETED') {
        await addDoc(collection(db, 'rides'), {
          bookingId,
          customerId: bData.customerId,
          customerName: bData.customerName,
          passengerCount: Math.min(MAX_SHUTTLE_PASSENGERS, Math.max(1, Number(bData.passengerCount) || 1)),
          driverId: assignedDriverId,
          driverName: bData.driverName,
          driverVehicleInfo: bData.driverVehicleInfo,
          pickup: bData.pickup,
          destination: bData.destination,
          distanceKm: bData.distanceKm,
          durationMinutes: bData.estimatedDurationMinutes,
          fare: bData.estimatedFare,
          startedAt: bData.startedAt || now,
          completedAt: now,
          createdAt: now,
        });
      }
    }
  }
}

// 3b. Batch update multiple pooled bookings sharing a pickup or drop-off station
export async function updateMultipleBookingsStatus(
  bookingIds: string[],
  newStatus: BookingStatus,
  driverId?: string
): Promise<void> {
  for (const id of bookingIds) {
    await updateBookingStatus(id, newStatus, driverId);
  }
}

// 4. Update live driver phone location (mirrors across driver profile, active pooled bookings, and paired shuttle)
export async function updateDriverLocation(
  driverId: string,
  location: LocationPoint,
  activeBookingIdOrIds?: string | string[] | null,
  activeEbikeId?: string | null
): Promise<void> {
  const driverRef = doc(db, 'drivers', driverId);
  const updatedLocation: LocationPoint = {
    latitude: location.latitude,
    longitude: location.longitude,
    address: location.address || 'Live Driver Phone GPS',
    updatedAt: new Date().toISOString(),
    heading: typeof location.heading === 'number' && !Number.isNaN(location.heading) ? location.heading : null,
    speedKmh: typeof location.speedKmh === 'number' && !Number.isNaN(location.speedKmh) ? location.speedKmh : null,
    accuracy: typeof location.accuracy === 'number' && !Number.isNaN(location.accuracy) ? Math.round(location.accuracy) : null,
    source: location.source || 'driver_phone',
  };

  const writes: Promise<any>[] = [
    updateDoc(driverRef, {
      currentLocation: updatedLocation,
      updatedAt: serverTimestamp(),
    }),
  ];

  // Mirror driver phone GPS to paired shuttle so Admin Live Map stays in sync without relying on hardware GPS
  if (activeEbikeId) {
    const cleanBikeId = activeEbikeId.trim().toUpperCase();
    writes.push(
      updateDoc(doc(db, 'ebikes', cleanBikeId), {
        location: updatedLocation,
        speedKmH: updatedLocation.speedKmh ?? 0,
        lastSeen: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {})
    );
  }

  // Mirror current location to all active pooled bookings for real-time tracking
  const ids = Array.isArray(activeBookingIdOrIds)
    ? activeBookingIdOrIds
    : activeBookingIdOrIds
    ? [activeBookingIdOrIds]
    : [];

  for (const bId of ids) {
    if (!bId) continue;
    const bookingRef = doc(db, 'bookings', bId);
    writes.push(
      updateDoc(bookingRef, {
        driverLocation: updatedLocation,
      }).catch(() => {})
    );
  }

  await Promise.all(writes);
}

// 4b. Update live rider phone GPS on an active booking so the driver can see where the rider actually is
export async function updateBookingCustomerLocation(
  bookingId: string,
  location: LocationPoint
): Promise<void> {
  if (!bookingId) return;
  const bookingRef = doc(db, 'bookings', bookingId);
  const updatedLocation: LocationPoint = {
    latitude: location.latitude,
    longitude: location.longitude,
    address: location.address || 'Live User Phone GPS',
    updatedAt: new Date().toISOString(),
    heading: typeof location.heading === 'number' && !Number.isNaN(location.heading) ? location.heading : null,
    speedKmh: typeof location.speedKmh === 'number' && !Number.isNaN(location.speedKmh) ? location.speedKmh : null,
    accuracy: typeof location.accuracy === 'number' && !Number.isNaN(location.accuracy) ? Math.round(location.accuracy) : null,
    source: 'rider_phone',
  };

  await updateDoc(bookingRef, {
    customerLocation: updatedLocation,
  });
}

// 5. Submit Customer Rating
export async function submitRideRating(
  bookingId: string,
  customerId: string,
  driverId: string,
  rating: number,
  comment: string
): Promise<void> {
  await addDoc(collection(db, 'ratings'), {
    bookingId,
    customerId,
    driverId,
    rating,
    comment,
    createdAt: serverTimestamp(),
  });

  // Update booking doc with rating
  await updateDoc(doc(db, 'bookings', bookingId), {
    rating,
    comment,
  });

  // Recalculate average driver rating
  const ratingsQuery = query(
    collection(db, 'ratings'),
    where('driverId', '==', driverId)
  );
  const snap = await getDocs(ratingsQuery);
  let totalStars = 0;
  let count = 0;
  snap.forEach((d) => {
    const data = d.data();
    if (data.rating) {
      totalStars += data.rating;
      count += 1;
    }
  });

  if (count > 0) {
    const avg = Math.round((totalStars / count) * 10) / 10;
    await updateDoc(doc(db, 'drivers', driverId), {
      rating: avg,
      totalRides: count,
    });
  }

  // Audit log rating submission
  logActivity({
    action: 'UPDATE',
    actionLabel: 'Submitted Ride Review',
    entityType: 'RIDE',
    entityId: bookingId,
    entityName: `Ride #${bookingId.slice(-6).toUpperCase()}`,
    summary: `User rated ride #${bookingId.slice(-6).toUpperCase()} ${rating}★${comment ? ` - "${comment}"` : ''}`,
    details: {
      summary: `Customer feedback recorded for driver ${driverId}`,
      after: { rating, comment, bookingId, driverId },
    },
    performedBy: { uid: customerId, role: 'customer' },
    severity: 'info',
  }).catch(() => {});
}

// 6. Listeners

// Listen to customer active booking
export function listenToCustomerActiveBooking(
  customerId: string,
  callback: (booking: Booking | null) => void
) {
  const activeStatuses: BookingStatus[] = [
    'SEARCHING',
    'DRIVER_ASSIGNED',
    'DRIVER_ARRIVING',
    'DRIVER_ARRIVED',
    'RIDE_STARTED',
  ];

  const q = query(
    collection(db, 'bookings'),
    where('customerId', '==', customerId),
    where('status', 'in', activeStatuses)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      if (snapshot.empty) {
        callback(null);
      } else {
        const docSnap = snapshot.docs[0];
        callback({
          id: docSnap.id,
          ...docSnap.data(),
        } as Booking);
      }
    },
    (err) => {
      if (err.code !== 'permission-denied') {
        console.error('Error listening to active booking:', err);
      }
      callback(null);
    }
  );
}

// Listen to nearby searching ride requests for online drivers (filtered by driver's assigned operational zone)
export function listenToNearbySearchingBookings(
  driverLocation: LocationPoint | undefined,
  radiusKm: number,
  callback: (bookings: Booking[]) => void,
  driverZoneId?: string | null
) {
  const q = query(
    collection(db, 'bookings'),
    where('status', '==', 'SEARCHING')
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const results: Booking[] = [];
      snapshot.forEach((docSnap) => {
        const b = { id: docSnap.id, ...docSnap.data() } as Booking;

        // Zone Filtering:
        // If both the booking and the driver have an operational zone assigned, they must match.
        if (b.zoneId && driverZoneId && b.zoneId !== driverZoneId) {
          return;
        }

        // If booking is in the driver's assigned zone (or either has no specific zone constraint),
        // include it directly so GPS jitter between hardware simulator and browser GPS never makes requests disappear!
        if (
          (b.zoneId && driverZoneId && b.zoneId === driverZoneId) ||
          !driverZoneId ||
          !b.zoneId
        ) {
          results.push(b);
          return;
        }

        // Fallback radius check
        if (driverLocation && b.pickup) {
          const dist = calculateDistanceKm(
            driverLocation.latitude,
            driverLocation.longitude,
            b.pickup.latitude,
            b.pickup.longitude
          );
          if (dist <= Math.max(radiusKm, 25)) {
            results.push(b);
          }
        } else {
          results.push(b);
        }
      });

      // Sort oldest/first-in requests first so queue order is stable and never flickers
      results.sort((a, b) => {
        const tA = a.createdAt?.toMillis ? a.createdAt.toMillis() : new Date(a.createdAt || 0).getTime();
        const tB = b.createdAt?.toMillis ? b.createdAt.toMillis() : new Date(b.createdAt || 0).getTime();
        return tA - tB;
      });

      callback(results);
    },
    (err) => {
      if (err.code !== 'permission-denied') {
        console.error('Error listening to nearby bookings:', err);
      }
      callback([]);
    }
  );
}

// Listen to driver active booking (single primary booking for legacy callers)
export function listenToDriverActiveBooking(
  driverId: string,
  callback: (booking: Booking | null) => void
) {
  return listenToDriverActiveBookings(driverId, (bookings) => {
    callback(bookings[0] || null);
  });
}

// Listen to all concurrent pooled active bookings assigned to a driver (up to 6 bookings / 6 seats)
export function listenToDriverActiveBookings(
  driverId: string,
  callback: (bookings: Booking[]) => void
) {
  const activeStatuses: BookingStatus[] = [
    'DRIVER_ASSIGNED',
    'DRIVER_ARRIVING',
    'DRIVER_ARRIVED',
    'RIDE_STARTED',
  ];

  const q = query(
    collection(db, 'bookings'),
    where('driverId', '==', driverId),
    where('status', 'in', activeStatuses)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      if (snapshot.empty) {
        callback([]);
      } else {
        const list: Booking[] = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data(),
        })) as Booking[];

        list.sort((a, b) => {
          const tA = a.acceptedAt?.toMillis ? a.acceptedAt.toMillis() : new Date(a.acceptedAt || a.createdAt || 0).getTime();
          const tB = b.acceptedAt?.toMillis ? b.acceptedAt.toMillis() : new Date(b.acceptedAt || b.createdAt || 0).getTime();
          return tA - tB;
        });

        callback(list);
      }
    },
    (err) => {
      if (err.code !== 'permission-denied') {
        console.error('Error listening to driver active bookings:', err);
      }
      callback([]);
    }
  );
}

// Listen to online drivers for customer map view
export function listenToOnlineDrivers(callback: (drivers: DriverProfile[]) => void) {
  const q = query(
    collection(db, 'drivers'),
    where('accountStatus', '==', 'APPROVED'),
    where('availability', 'in', ['ONLINE', 'BUSY'])
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const drivers: DriverProfile[] = [];
      snapshot.forEach((docSnap) => {
        const d = docSnap.data() as DriverProfile;
        // Only display drivers that are currently paired with an active E-Shuttle device/unit
        if (d.activeEbikeId) {
          drivers.push({
            uid: docSnap.id,
            ...d,
          } as DriverProfile);
        }
      });
      callback(drivers);
    },
    (err) => {
      if (err.code !== 'permission-denied') {
        console.error('Error listening to online drivers:', err);
      }
      callback([]);
    }
  );
}
