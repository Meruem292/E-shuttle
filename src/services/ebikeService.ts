import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { EBikeDevice, DriverProfile } from '../types';
import { logActivity } from './activityLogService';
import { addAppNotification } from './notificationService';

/**
 * Real-time listener for all E-Bike hardware devices
 */
export function subscribeToEBikes(callback: (bikes: EBikeDevice[]) => void) {
  const ebikesRef = collection(db, 'ebikes');
  return onSnapshot(
    ebikesRef,
    (snapshot) => {
      const bikes: EBikeDevice[] = snapshot.docs.map((d) => ({
        ...(d.data() as EBikeDevice),
        deviceId: d.id,
      }));
      callback(bikes);
    },
    (err) => {
      if (err.code !== 'permission-denied') {
        console.error('Error listening to ebikes:', err);
      }
      callback([]);
    }
  );
}

/**
 * Register a new E-Bike Hardware Device in Firestore
 */
export async function registerEBike(data: {
  deviceId: string;
  serialNumber: string;
  name: string;
  zoneId?: string | null;
  zoneName?: string | null;
  initialLat?: number;
  initialLng?: number;
}): Promise<void> {
  const deviceId = data.deviceId.trim().toUpperCase();
  const ebikeRef = doc(db, 'ebikes', deviceId);

  const newBike: EBikeDevice = {
    deviceId,
    serialNumber: data.serialNumber.trim(),
    name: data.name.trim(),
    zoneId: data.zoneId || null,
    zoneName: data.zoneName || null,
    status: 'AVAILABLE',
    currentDriverId: null,
    currentDriverName: null,
    currentDriverPhone: null,
    lastRfidCardUid: null,
    location: {
      latitude: data.initialLat || 14.5995,
      longitude: data.initialLng || 120.9842,
      address: 'Station Depot Position',
      updatedAt: new Date().toISOString(),
    },
    speedKmH: 0,
    lastSeen: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(ebikeRef, newBike);

  // Audit log creation
  logActivity({
    action: 'CREATE',
    actionLabel: 'Registered E-Shuttle',
    entityType: 'SHUTTLE',
    entityId: deviceId,
    entityName: newBike.name,
    summary: `Registered e-shuttle hardware device "${newBike.name}" (ID: ${deviceId}, S/N: ${newBike.serialNumber})`,
    details: {
      summary: `E-Shuttle added to active inventory in zone "${newBike.zoneName || 'Default'}"`,
      after: {
        deviceId,
        name: newBike.name,
        serialNumber: newBike.serialNumber,
        zoneId: newBike.zoneId,
        zoneName: newBike.zoneName,
      },
    },
    severity: 'success',
  }).catch(() => {});
}

/**
 * Update an E-Bike / E-Shuttle hardware device in Firestore with full audit logging
 */
export async function updateEBike(
  deviceId: string,
  updates: Partial<EBikeDevice>,
  performedBy?: { uid: string; name: string; email?: string; role?: string }
): Promise<void> {
  const cleanDeviceId = deviceId.trim().toUpperCase();
  const ebikeRef = doc(db, 'ebikes', cleanDeviceId);

  const existingDoc = await getDoc(ebikeRef);
  if (!existingDoc.exists()) {
    throw new Error(`E-Shuttle "${cleanDeviceId}" does not exist in registry.`);
  }

  const existingData = existingDoc.data() as EBikeDevice;

  // Clean updates
  const cleanedUpdates: Record<string, any> = {
    ...updates,
    updatedAt: serverTimestamp(),
  };

  if (updates.name !== undefined) cleanedUpdates.name = updates.name.trim();
  if (updates.serialNumber !== undefined) cleanedUpdates.serialNumber = updates.serialNumber.trim().toUpperCase();
  if (updates.zoneId !== undefined) cleanedUpdates.zoneId = updates.zoneId || null;
  if (updates.zoneName !== undefined) cleanedUpdates.zoneName = updates.zoneName || null;
  if (updates.status !== undefined) cleanedUpdates.status = updates.status;

  // If status is changed to MAINTENANCE and vehicle currently has a driver, unbind driver
  if (updates.status === 'MAINTENANCE' && existingData.currentDriverId) {
    try {
      await updateDoc(doc(db, 'drivers', existingData.currentDriverId), {
        activeEbikeId: null,
        availability: 'OFFLINE',
        vehicleInfo: 'Unassigned E-Shuttle',
        disconnectNotice: `E-Shuttle "${existingData.name}" was placed under maintenance by administrator.`,
        updatedAt: serverTimestamp(),
      });
      cleanedUpdates.currentDriverId = null;
      cleanedUpdates.currentDriverName = null;
      cleanedUpdates.currentDriverPhone = null;
    } catch (driverErr) {
      console.warn('Could not unbind driver during maintenance toggle:', driverErr);
    }
  }

  await updateDoc(ebikeRef, cleanedUpdates);

  // Compute changed field list for logging
  const changedFields: string[] = [];
  if (updates.name && updates.name !== existingData.name) {
    changedFields.push(`Name: "${existingData.name}" → "${updates.name}"`);
  }
  if (updates.serialNumber && updates.serialNumber !== existingData.serialNumber) {
    changedFields.push(`Plate #: "${existingData.serialNumber}" → "${updates.serialNumber}"`);
  }
  if (updates.zoneId !== undefined && updates.zoneId !== existingData.zoneId) {
    changedFields.push(`Zone: "${existingData.zoneName || 'None'}" → "${updates.zoneName || 'None'}"`);
  }
  if (updates.status && updates.status !== existingData.status) {
    changedFields.push(`Status: "${existingData.status}" → "${updates.status}"`);
  }

  const updatedName = updates.name || existingData.name;

  // Audit log update
  await logActivity({
    action: 'UPDATE',
    actionLabel: 'Updated E-Shuttle',
    entityType: 'SHUTTLE',
    entityId: cleanDeviceId,
    entityName: updatedName,
    summary: `Administrator updated e-shuttle device "${updatedName}" (${cleanDeviceId})`,
    details: {
      summary: changedFields.length > 0 ? `Updated properties: ${changedFields.join(', ')}` : `E-shuttle details updated by administrator`,
      before: {
        deviceId: cleanDeviceId,
        name: existingData.name,
        serialNumber: existingData.serialNumber,
        zoneId: existingData.zoneId,
        zoneName: existingData.zoneName,
        status: existingData.status,
      },
      after: {
        deviceId: cleanDeviceId,
        name: updatedName,
        serialNumber: updates.serialNumber || existingData.serialNumber,
        zoneId: updates.zoneId !== undefined ? updates.zoneId : existingData.zoneId,
        zoneName: updates.zoneName !== undefined ? updates.zoneName : existingData.zoneName,
        status: updates.status || existingData.status,
      },
      metadata: {
        changedFields,
      },
    },
    performedBy,
    severity: updates.status === 'MAINTENANCE' ? 'warning' : 'info',
  });
}

/**
 * Delete an E-Bike device
 */
export async function deleteEBike(
  deviceId: string,
  nameHint?: string,
  performedBy?: { uid: string; name: string; email?: string; role?: string }
): Promise<void> {
  const existingDoc = await getDoc(doc(db, 'ebikes', deviceId)).catch(() => null);
  const existingData = existingDoc?.exists() ? (existingDoc.data() as EBikeDevice) : null;
  const ebikeName = nameHint || existingData?.name || deviceId;

  // If bike has an active driver, unbind driver
  if (existingData?.currentDriverId) {
    try {
      await updateDoc(doc(db, 'drivers', existingData.currentDriverId), {
        activeEbikeId: null,
        availability: 'OFFLINE',
        vehicleInfo: 'Unassigned E-Shuttle',
        disconnectNotice: `E-Shuttle "${ebikeName}" was decommissioned and removed from E-Shuttle service.`,
        updatedAt: serverTimestamp(),
      });
    } catch (driverErr) {
      console.warn('Could not unbind driver during shuttle deletion:', driverErr);
    }
  }

  await deleteDoc(doc(db, 'ebikes', deviceId));

  // Audit log deletion
  await logActivity({
    action: 'DELETE',
    actionLabel: 'Decommissioned E-Shuttle',
    entityType: 'SHUTTLE',
    entityId: deviceId,
    entityName: ebikeName,
    summary: `Decommissioned and deleted e-shuttle device "${ebikeName}" (ID: ${deviceId})`,
    details: {
      summary: `Device removed from active E-Shuttle inventory by administrator`,
      before: existingData ? {
        deviceId,
        name: existingData.name,
        serialNumber: existingData.serialNumber,
        zoneName: existingData.zoneName,
        status: existingData.status,
      } : null,
      metadata: {
        deviceId,
        serialNumber: existingData?.serialNumber,
        zoneName: existingData?.zoneName,
        status: existingData?.status,
      },
    },
    performedBy,
    severity: 'danger',
  });
}

/**
 * Normalizes RFID Card UIDs to uppercase alphanumeric string for flexible format matching
 */
export function normalizeRfidUid(uid: string | null | undefined): string {
  if (!uid) return '';
  return uid.replace(/[^A-Fa-f0-9]/g, '').toUpperCase();
}

/**
 * Assign an RFID Card UID to a Driver Profile
 */
export async function pairDriverRfidCard(driverUid: string, rfidCardUid: string): Promise<void> {
  const cleanRfid = rfidCardUid.trim().toUpperCase();
  const normalizedNewRfid = normalizeRfidUid(cleanRfid);
  
  // Check if another driver already has this RFID card
  const driversRef = collection(db, 'drivers');
  const snap = await getDocs(driversRef);

  for (const driverDoc of snap.docs) {
    if (driverDoc.id !== driverUid) {
      const dData = driverDoc.data() as DriverProfile;
      if (dData.rfidCardUid && normalizeRfidUid(dData.rfidCardUid) === normalizedNewRfid) {
        // Clear RFID from previous driver to avoid duplicate card conflicts
        await updateDoc(doc(db, 'drivers', driverDoc.id), {
          rfidCardUid: null,
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  // Update current driver
  const driverRef = doc(db, 'drivers', driverUid);
  await updateDoc(driverRef, {
    rfidCardUid: cleanRfid,
    updatedAt: serverTimestamp(),
  });

  // Audit log RFID pairing
  const currentDriverSnap = await getDoc(driverRef).catch(() => null);
  const driverData = currentDriverSnap?.data() as DriverProfile | undefined;

  // Send real-time notification to the driver about their linked RFID card
  addAppNotification(
    {
      title: `🪪 RFID Card Linked: ${cleanRfid}`,
      message: `Administrator linked RFID card [${cleanRfid}] to your driver account. You can now tap this card on any E-Shuttle to go ONLINE.`,
      type: 'account',
      meta: {
        driverId: driverUid,
        rfidCardUid: cleanRfid,
        accountStatus: driverData?.accountStatus || 'APPROVED',
      },
    },
    driverUid
  );

  logActivity({
    action: 'UPDATE',
    actionLabel: 'Paired RFID Card',
    entityType: 'DRIVER',
    entityId: driverUid,
    entityName: driverData?.fullName || driverUid,
    summary: `Paired RFID card "${cleanRfid}" to driver "${driverData?.fullName || driverUid}"`,
    details: {
      summary: `Hardware RFID card linked to driver credentials for tap-in/out authentication`,
      after: { driverUid, rfidCardUid: cleanRfid },
    },
    severity: 'info',
  }).catch(() => {});
}

/**
 * Process RFID Tap Event from ESP32 or Simulator
 * Handles automatic Tap-to-Drive activation:
 * - Driver is automatically set to ONLINE (On Duty) upon tapping their RFID card
 * - If current driver was on another vehicle, transfers them to this vehicle and releases previous vehicle
 * - If another driver was previously occupying this vehicle, disconnects them and sets them to OFFLINE
 * - If the same driver taps again, confirms/keeps them ONLINE and paired
 */
export async function processRfidTapEvent(
  deviceId: string,
  rawRfidCardUid: string
): Promise<{ success: boolean; message: string; action: 'TAP_IN' | 'TAP_OUT' | 'ERROR' }> {
  const cleanDeviceId = deviceId.trim().toUpperCase();
  const cleanRfid = rawRfidCardUid.trim().toUpperCase();
  const normalizedRfid = normalizeRfidUid(cleanRfid);

  // 1. Fetch E-Bike Document
  const ebikeRef = doc(db, 'ebikes', cleanDeviceId);
  const ebikeSnap = await getDoc(ebikeRef);

  if (!ebikeSnap.exists()) {
    return {
      success: false,
      message: `E-Bike Device "${cleanDeviceId}" not found in system registry.`,
      action: 'ERROR',
    };
  }

  const ebike = ebikeSnap.data() as EBikeDevice;

  // 2. Find Driver associated with this RFID Card (normalized comparison)
  const driversRef = collection(db, 'drivers');
  const driversSnap = await getDocs(driversRef);
  const matchingDriverDoc = driversSnap.docs.find((d) => {
    const drvData = d.data() as DriverProfile;
    return drvData.rfidCardUid && normalizeRfidUid(drvData.rfidCardUid) === normalizedRfid;
  });

  if (!matchingDriverDoc) {
    return {
      success: false,
      message: `Unrecognized RFID Card [${rawRfidCardUid}]. Please pair this card to a Driver in the Admin Portal.`,
      action: 'ERROR',
    };
  }

  const driver = matchingDriverDoc.data() as DriverProfile;
  const driverUid = matchingDriverDoc.id;

  // 3. VEHICLE TRANSFER & DISPLACING LOGIC

  // 3a. Disconnect and set to OFFLINE any previous driver(s) currently occupying THIS shuttle (if different from driverUid)
  let prevDriverNames: string[] = [];

  const activeDriversQuery = query(driversRef, where('activeEbikeId', '==', cleanDeviceId));
  const activeDriversSnap = await getDocs(activeDriversQuery);

  for (const prevDoc of activeDriversSnap.docs) {
    if (prevDoc.id !== driverUid) {
      const prevData = prevDoc.data() as DriverProfile;
      if (prevData.fullName) prevDriverNames.push(prevData.fullName);
      await updateDoc(doc(db, 'drivers', prevDoc.id), {
        availability: 'OFFLINE',
        activeEbikeId: null,
        vehicleInfo: 'Unassigned E-Shuttle',
        disconnectNotice: `Disconnected from ${ebike.name}: Driver ${driver.fullName} tapped their RFID card on this vehicle.`,
        updatedAt: serverTimestamp(),
      });
    }
  }

  // Also verify ebike.currentDriverId if different from driverUid and not yet covered
  if (ebike.currentDriverId && ebike.currentDriverId !== driverUid) {
    const prevDriverRef = doc(db, 'drivers', ebike.currentDriverId);
    const prevDriverSnap = await getDoc(prevDriverRef);
    if (prevDriverSnap.exists()) {
      const prevDriver = prevDriverSnap.data() as DriverProfile;
      if (!prevDriverNames.includes(prevDriver.fullName)) {
        prevDriverNames.push(prevDriver.fullName);
      }
      await updateDoc(prevDriverRef, {
        availability: 'OFFLINE',
        activeEbikeId: null,
        vehicleInfo: 'Unassigned E-Shuttle',
        disconnectNotice: `Disconnected from ${ebike.name}: Driver ${driver.fullName} tapped their RFID card on this vehicle.`,
        updatedAt: serverTimestamp(),
      });
    }
  }

  const prevDriverName = prevDriverNames.join(', ');

  // 3b. Vehicle Transfer: If this tapping driver was previously on ANOTHER shuttle, release that shuttle
  if (driver.activeEbikeId && driver.activeEbikeId !== cleanDeviceId) {
    const prevBikeRef = doc(db, 'ebikes', driver.activeEbikeId);
    const prevBikeSnap = await getDoc(prevBikeRef);
    if (prevBikeSnap.exists()) {
      await updateDoc(prevBikeRef, {
        currentDriverId: null,
        currentDriverName: null,
        currentDriverPhone: null,
        status: 'AVAILABLE',
        updatedAt: serverTimestamp(),
      });
    }
  }

  // 4. AUTOMATIC "TAP-TO-DRIVE" ACTIVATION
  // Bind shuttle to driver & set status to IN_USE
  const vehicleInfo = `${ebike.name} (Plate #${ebike.serialNumber})`;
  await updateDoc(ebikeRef, {
    currentDriverId: driverUid,
    currentDriverName: driver.fullName,
    currentDriverPhone: driver.phone || null,
    status: 'IN_USE',
    lastRfidCardUid: cleanRfid,
    updatedAt: serverTimestamp(),
  });

  // Automatically switch driver availability to ONLINE
  const driverUpdates: Record<string, any> = {
    availability: 'ONLINE',
    activeEbikeId: cleanDeviceId,
    vehicleInfo,
    disconnectNotice: null, // Clear any previous disconnect notice
    updatedAt: serverTimestamp(),
  };

  if (ebike.zoneId) {
    driverUpdates.zoneId = ebike.zoneId;
    driverUpdates.zoneName = ebike.zoneName;
  }

  // Only seed driver location from shuttle hardware if driver has no phone GPS yet
  if (ebike.location && !driver.currentLocation) {
    driverUpdates.currentLocation = ebike.location;
  }

  await updateDoc(doc(db, 'drivers', driverUid), driverUpdates);

  // If driver has an active booking and no phone GPS yet, seed fallback location
  if (driver.activeBookingId && !driver.currentLocation && ebike.location) {
    await updateDoc(doc(db, 'bookings', driver.activeBookingId), {
      driverLocation: ebike.location,
    });
  }

  const takeoverDetail = prevDriverName
    ? ` Displaced previous driver (${prevDriverName}).`
    : '';

  // Log activity
  logActivity({
    action: 'STATUS_CHANGE',
    actionLabel: 'Driver Tap-to-Drive Activated',
    entityType: 'SHUTTLE',
    entityId: cleanDeviceId,
    entityName: ebike.name,
    summary: `Driver "${driver.fullName}" tapped RFID on "${ebike.name}" and went ONLINE (Automatic Tap-to-Drive)${takeoverDetail}`,
    details: {
      summary: `Automatic Tap-to-Drive RFID activation authorized vehicle deployment and activated driver to ONLINE status`,
      after: {
        driverUid,
        driverName: driver.fullName,
        availability: 'ONLINE',
        shuttleStatus: 'IN_USE',
        vehicleInfo,
        prevDriverName: prevDriverName || null,
      },
    },
    performedBy: { uid: driverUid, name: driver.fullName, role: 'driver' },
    severity: 'success',
  }).catch(() => {});

  return {
    success: true,
    message: `Driver ${driver.fullName} tapped on ${ebike.name} and is now ONLINE (On Duty)!${takeoverDetail}`,
    action: 'TAP_IN',
  };
}

/**
 * Unbind Driver from an E-Bike (sets driver to OFFLINE and releases shuttle)
 */
export async function unbindDriverFromEbike(
  deviceId: string,
  driverUid?: string,
  reason: string = 'Driver went offline'
): Promise<void> {
  const cleanDeviceId = deviceId.trim().toUpperCase();
  const ebikeRef = doc(db, 'ebikes', cleanDeviceId);
  const ebikeSnap = await getDoc(ebikeRef).catch(() => null);
  const ebike = ebikeSnap?.exists() ? (ebikeSnap.data() as EBikeDevice) : null;

  const targetDriverUid = driverUid || ebike?.currentDriverId;

  // Release e-bike
  await updateDoc(ebikeRef, {
    currentDriverId: null,
    currentDriverName: null,
    currentDriverPhone: null,
    status: 'AVAILABLE',
    updatedAt: serverTimestamp(),
  });

  // If driver identified, set to OFFLINE
  if (targetDriverUid) {
    const driverRef = doc(db, 'drivers', targetDriverUid);
    const driverSnap = await getDoc(driverRef).catch(() => null);
    const driverData = driverSnap?.exists() ? (driverSnap.data() as DriverProfile) : null;

    await updateDoc(driverRef, {
      availability: 'OFFLINE',
      activeEbikeId: null,
      vehicleInfo: 'Unassigned E-Shuttle',
      updatedAt: serverTimestamp(),
    });

    logActivity({
      action: 'STATUS_CHANGE',
      actionLabel: 'Driver Released Vehicle',
      entityType: 'SHUTTLE',
      entityId: cleanDeviceId,
      entityName: ebike?.name || cleanDeviceId,
      summary: `Driver "${driverData?.fullName || targetDriverUid}" released shuttle "${ebike?.name || cleanDeviceId}" and is now OFFLINE`,
      details: {
        summary: reason,
        after: { availability: 'OFFLINE', shuttleStatus: 'AVAILABLE' },
      },
      performedBy: { uid: targetDriverUid, name: driverData?.fullName || targetDriverUid, role: 'driver' },
      severity: 'info',
    }).catch(() => {});
  }
}

/**
 * Auto-resolves driver pairing if an E-Bike has a scanned lastRfidCardUid
 * that belongs to a paired driver who is not currently assigned to the bike.
 */
// Track recent auto-resolutions to prevent redundant multi-tab Firestore write loops
const recentRfidAutoResolveMap = new Map<string, number>();

export async function autoResolveRfidAssignment(
  bike: EBikeDevice,
  drivers: DriverProfile[]
): Promise<boolean> {
  if (!bike.lastRfidCardUid) return false;
  const cleanRfid = bike.lastRfidCardUid.trim();
  const normalizedScannedRfid = normalizeRfidUid(cleanRfid);
  if (!normalizedScannedRfid) return false;

  const matchingDriver = drivers.find(
    (d) => d.rfidCardUid && normalizeRfidUid(d.rfidCardUid) === normalizedScannedRfid
  );

  if (!matchingDriver) return false;

  // IMPORTANT: A driver who is 'ONLINE' or 'BUSY' (carrying pooled passengers) on this bike is already properly paired!
  const isAlreadyPairedToThisBike =
    bike.currentDriverId === matchingDriver.uid &&
    matchingDriver.activeEbikeId === bike.deviceId &&
    (matchingDriver.availability === 'ONLINE' || matchingDriver.availability === 'BUSY');

  if (isAlreadyPairedToThisBike) {
    return false;
  }

  // Only auto-resolve if the bike currently claims this RFID card AND the bike is not already bound to this driver
  if (bike.currentDriverId !== matchingDriver.uid || matchingDriver.activeEbikeId !== bike.deviceId) {
    const throttleKey = `${bike.deviceId}_${matchingDriver.uid}_${normalizedScannedRfid}`;
    const lastAttempt = recentRfidAutoResolveMap.get(throttleKey) || 0;
    if (Date.now() - lastAttempt < 15000) {
      return false;
    }
    recentRfidAutoResolveMap.set(throttleKey, Date.now());
    await processRfidTapEvent(bike.deviceId, cleanRfid);
    return true;
  }

  return false;
}

/**
 * Update Live GPS Telemetry for an E-Bike (from ESP32 or Simulator)
 * Automatically syncs with Driver's live location and active customer bookings.
 */
export async function updateEBikeGpsLocation(
  deviceId: string,
  latitude: number,
  longitude: number,
  speedKmH: number = 0,
  address: string = 'Live GPS Position',
  source: 'hardware' | 'driver_phone' = 'hardware'
): Promise<void> {
  const cleanDeviceId = deviceId.trim().toUpperCase();
  const ebikeRef = doc(db, 'ebikes', cleanDeviceId);
  const ebikeSnap = await getDoc(ebikeRef);

  if (!ebikeSnap.exists()) return;

  const ebike = ebikeSnap.data() as EBikeDevice;
  const nowIso = new Date().toISOString();

  const locationData = {
    latitude,
    longitude,
    address,
    updatedAt: nowIso,
    speedKmh: speedKmH,
    source,
  };

  // If a driver is currently using live phone GPS on this shuttle, do not let hardware GPS clobber it
  if (source === 'hardware' && ebike.currentDriverId) {
    const driverRef = doc(db, 'drivers', ebike.currentDriverId);
    const driverSnap = await getDoc(driverRef);
    if (driverSnap.exists()) {
      const driver = driverSnap.data() as DriverProfile;
      const lastUpdatedMs = driver.currentLocation?.updatedAt
        ? new Date(driver.currentLocation.updatedAt).getTime()
        : 0;
      const hasRecentPhoneGps =
        driver.currentLocation?.source === 'driver_phone' &&
        Date.now() - lastUpdatedMs < 120000;
      if (hasRecentPhoneGps) {
        await updateDoc(ebikeRef, {
          lastSeen: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return;
      }
    }
  }

  // Update E-Bike document
  await updateDoc(ebikeRef, {
    location: locationData,
    speedKmH,
    lastSeen: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // If a driver is currently assigned to this E-Bike, update driver location & active pooled bookings
  if (ebike.currentDriverId) {
    const driverRef = doc(db, 'drivers', ebike.currentDriverId);
    const driverSnap = await getDoc(driverRef);

    if (driverSnap.exists()) {
      const driver = driverSnap.data() as DriverProfile;

      await updateDoc(driverRef, {
        currentLocation: locationData,
        updatedAt: serverTimestamp(),
      });

      const bookingIds = Array.isArray(driver.activeBookingIds) && driver.activeBookingIds.length > 0
        ? driver.activeBookingIds
        : driver.activeBookingId
        ? [driver.activeBookingId]
        : [];

      for (const bId of bookingIds) {
        if (!bId) continue;
        await updateDoc(doc(db, 'bookings', bId), {
          driverLocation: locationData,
        }).catch(() => {});
      }
    }
  }
}

/**
  * Subscribe to real-time RFID scans sent via ESP32 Admin Registration Mode
  */
export function subscribeToAdminRegistrationRfid(
  callback: (data: { rfidUid: string; scannedAt?: string } | null) => void
) {
  const regRef = doc(db, 'system', 'adminRegistration');
  return onSnapshot(
    regRef,
    (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.data();
        if (data?.lastScannedRegistrationRfid) {
          callback({
            rfidUid: data.lastScannedRegistrationRfid,
            scannedAt: data.scannedAt,
          });
          return;
        }
      }
      callback(null);
    },
    (err) => {
      if (err.code !== 'permission-denied') {
        console.error('Error listening to admin registration rfid:', err);
      }
      callback(null);
    }
  );
}

/**
 * Broadcast an RFID scan in Admin Registration Mode (from ESP32 hardware or Simulator)
 */
export async function sendAdminRegistrationScan(rfidUid: string): Promise<void> {
  const cleanRfid = rfidUid.trim().toUpperCase();
  const regRef = doc(db, 'system', 'adminRegistration');
  await setDoc(
    regRef,
    {
      lastScannedRegistrationRfid: cleanRfid,
      scannedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}
