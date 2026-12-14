// Browser audio, native notification, FCM / Web Push, and Firestore real-time cross-device notification service for E-Shuttle
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  query,
  where,
  onSnapshot,
} from 'firebase/firestore';
import { getMessaging, getToken, onMessage, isSupported } from 'firebase/messaging';
import { app, db } from '../firebase/config';

export type PickupNotificationType =
  | 'new_request'        // Driver receives new passenger pickup request
  | 'driver_assigned'    // Passenger's pickup was accepted by driver
  | 'driver_approaching' // Shuttle is within 200m or 2 minutes from pickup
  | 'driver_arrived'     // Shuttle has arrived at passenger's pickup stop
  | 'ride_started';      // Ride has begun from pickup stop

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioContextClass) {
        audioCtx = new AudioContextClass();
      }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch (e) {
    return null;
  }
}

/**
 * Plays a clean, pleasant synthetic chime using Web Audio API (zero asset loading required)
 */
export function playPickupChime(type: PickupNotificationType) {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    if (type === 'new_request') {
      // Attention chime for drivers/admins: 2 crisp pulses (440Hz -> 880Hz)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.setValueAtTime(880, now + 0.12);

      gain.gain.setValueAtTime(0.3, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.35);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.36);
    } else if (type === 'driver_assigned' || type === 'driver_approaching') {
      // Pleasant rising melody (C5 -> E5): 523Hz -> 659Hz
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc1.type = 'triangle';
      osc2.type = 'sine';

      osc1.frequency.setValueAtTime(523.25, now);
      osc1.frequency.setValueAtTime(659.25, now + 0.15);

      gain.gain.setValueAtTime(0.25, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.45);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);

      osc1.start(now);
      osc1.stop(now + 0.46);
    } else if (type === 'driver_arrived') {
      // Cheerful 3-note arrival fanfare: 523Hz (C5) -> 659Hz (E5) -> 783.99Hz (G5)
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const startTime = now + idx * 0.12;

        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, startTime);

        gain.gain.setValueAtTime(0.3, startTime);
        gain.gain.exponentialRampToValueAtTime(0.01, startTime + 0.28);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(startTime);
        osc.stop(startTime + 0.3);
      });
    }
  } catch (e) {
    // Ignore audio errors if blocked by browser autoplay policies
  }
}

/**
 * Triggers mobile device vibration if supported
 */
export function triggerHapticVibrate(pattern: number[] = [150, 80, 150]) {
  try {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(pattern);
    }
  } catch (e) {
    // Unsupported or permission denied
  }
}

/**
 * Speaks an audio announcement using browser Speech Synthesis (hands-free driver / commuter alert)
 */
export function speakPickupAnnouncement(text: string) {
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      if (localStorage.getItem('pickup_sound_muted') === 'true') return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.02;
      utterance.pitch = 1.0;
      utterance.volume = 0.9;
      window.speechSynthesis.speak(utterance);
    }
  } catch (e) {
    // Unsupported or blocked
  }
}

/**
 * Requests native browser Notification permission
 */
export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'denied';
  }
  try {
    return await Notification.requestPermission();
  } catch (e) {
    return 'denied';
  }
}

const FIRED_ALERT_KEYS_STORAGE = 'eshuttle_fired_alert_keys_v1';
const MAX_STORED_ALERT_KEYS = 400;
const firedAlertKeysMemory = new Set<string>();
let firedAlertKeysLoaded = false;

function loadFiredAlertKeys(): Set<string> {
  if (!firedAlertKeysLoaded && typeof window !== 'undefined') {
    firedAlertKeysLoaded = true;
    try {
      const raw = localStorage.getItem(FIRED_ALERT_KEYS_STORAGE);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach((k) => {
            if (typeof k === 'string' && k) firedAlertKeysMemory.add(k);
          });
        }
      }
    } catch {}
  }
  return firedAlertKeysMemory;
}

export function hasAlertKeyFired(key: string): boolean {
  if (!key) return false;
  return loadFiredAlertKeys().has(key);
}

export function markAlertKeyFired(key: string): void {
  if (!key) return;
  const set = loadFiredAlertKeys();
  if (set.has(key)) return;
  set.add(key);
  if (typeof window !== 'undefined') {
    try {
      const arr = Array.from(set).slice(-MAX_STORED_ALERT_KEYS);
      if (arr.length < set.size) {
        set.clear();
        arr.forEach((k) => set.add(k));
      }
      localStorage.setItem(FIRED_ALERT_KEYS_STORAGE, JSON.stringify(arr));
    } catch {}
  }
}

export function claimAlertKeyOnce(key: string): boolean {
  if (!key) return true;
  if (hasAlertKeyFired(key)) return false;
  markAlertKeyFired(key);
  return true;
}

function stableTagHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Shows a native OS / Service Worker push notification if granted (works in background & mobile PWA).
 * Deduplicated persistently by tag so the same alert never fires repeatedly or stacks duplicates.
 */
export function sendNativePickupNotification(
  title: string,
  options?: {
    body?: string;
    icon?: string;
    tag?: string;
    data?: Record<string, any>;
    requireInteraction?: boolean;
  }
) {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const notifBody = options?.body || 'E-Shuttle Update';
    const notifIcon = options?.icon || '/official_logo.jpg';
    const notifTag = options?.tag || `e-shuttle-${stableTagHash(`${title}|${notifBody}`)}`;

    // Guarantee each notification tag only fires once
    if (!claimAlertKeyOnce(`native:${notifTag}`)) {
      return;
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((registration) => {
          if (registration && typeof registration.showNotification === 'function') {
            return registration.showNotification(title, {
              body: notifBody,
              icon: notifIcon,
              badge: '/icon.svg',
              tag: notifTag,
              renotify: false,
              requireInteraction: options?.requireInteraction ?? true,
              vibrate: [250, 100, 250, 100, 250],
              data: options?.data || { url: '/' },
            } as any);
          } else {
            new Notification(title, {
              body: notifBody,
              icon: notifIcon,
              tag: notifTag,
            });
          }
        })
        .catch(() => {
          try {
            new Notification(title, {
              body: notifBody,
              icon: notifIcon,
              tag: notifTag,
            });
          } catch {}
        });
      return;
    }

    new Notification(title, {
      body: notifBody,
      icon: notifIcon,
      tag: notifTag,
    });
  } catch (e) {
    // Ignore background permission restrictions
  }
}

export interface SubscribedDriverPushInfo {
  driverId: string;
  zoneId?: string | null;
  zoneName?: string | null;
  fcmToken: string;
  registeredAt: number;
}

const SUBSCRIBED_DRIVER_PUSH_KEY = 'eshuttle_fcm_subscribed_driver';

export function getSubscribedDriverPushInfo(): SubscribedDriverPushInfo | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SUBSCRIBED_DRIVER_PUSH_KEY);
    if (raw) return JSON.parse(raw) as SubscribedDriverPushInfo;
  } catch {}
  return null;
}

let fcmForegroundListenerBound = false;

/**
 * Registers Firebase Cloud Messaging (FCM) & Service Worker Web Push for a driver
 * so eligible drivers inside an operating zone receive pickup alerts even when backgrounded or signed out.
 */
export async function registerDriverFcmPushSubscription(
  driverId: string,
  zoneId?: string | null,
  zoneName?: string | null
): Promise<{ granted: boolean; fcmToken: string | null }> {
  if (typeof window === 'undefined' || !driverId) {
    return { granted: false, fcmToken: null };
  }

  const perm = await requestNotificationPermission();
  if (perm !== 'granted') {
    return { granted: false, fcmToken: null };
  }

  let swReg: ServiceWorkerRegistration | undefined;
  try {
    if ('serviceWorker' in navigator) {
      swReg = await navigator.serviceWorker.register('/sw.js');
    }
  } catch (e) {
    console.warn('Service worker registration warning:', e);
  }

  let token: string | null = null;
  try {
    const fcmSupported = await isSupported();
    if (fcmSupported) {
      const messaging = getMessaging(app);
      const env = (import.meta as unknown as { env: Record<string, string> }).env || {};
      const vapidKey = env.VITE_FIREBASE_VAPID_KEY || undefined;
      token = await getToken(messaging, {
        vapidKey,
        serviceWorkerRegistration: swReg,
      }).catch(() => null);

      if (!fcmForegroundListenerBound) {
        fcmForegroundListenerBound = true;
        onMessage(messaging, (payload) => {
          const title = payload.notification?.title || 'New E-Shuttle Pickup Request!';
          const body =
            payload.notification?.body ||
            'A passenger in your operating zone is waiting for pickup.';
          const notifTag =
            payload.data?.dedupeKey ||
            (payload.data?.bookingId ? `booking_req_${payload.data.bookingId}` : 'fcm-live-booking');
          if (!claimAlertKeyOnce(`ui_alert:${notifTag}`)) return;
          playPickupChime('new_request');
          triggerHapticVibrate([250, 100, 250, 100, 250]);
          sendNativePickupNotification(title, {
            body,
            tag: notifTag,
            data: payload.data,
            requireInteraction: true,
          });
        });
      }
    }
  } catch {
    // Fallback to Service Worker Web Push device token if VAPID key is not configured
  }

  if (!token) {
    let deviceId = localStorage.getItem('eshuttle_push_device_id');
    if (!deviceId) {
      deviceId = Math.random().toString(36).slice(2, 12);
      try {
        localStorage.setItem('eshuttle_push_device_id', deviceId);
      } catch {}
    }
    token = `fcm_sw_${driverId}_${deviceId}`;
  }

  const prevInfo = getSubscribedDriverPushInfo();
  const isSameSubscription =
    prevInfo &&
    prevInfo.driverId === driverId &&
    prevInfo.fcmToken === token &&
    (prevInfo.zoneId || null) === (zoneId || null) &&
    Date.now() - (prevInfo.registeredAt || 0) < 10 * 60 * 1000;

  const info: SubscribedDriverPushInfo = {
    driverId,
    zoneId: zoneId || null,
    zoneName: zoneName || null,
    fcmToken: token,
    registeredAt: isSameSubscription ? prevInfo.registeredAt : Date.now(),
  };

  try {
    localStorage.setItem(SUBSCRIBED_DRIVER_PUSH_KEY, JSON.stringify(info));
  } catch {}

  if (!isSameSubscription) {
    try {
      await updateDoc(doc(db, 'drivers', driverId), {
        fcmToken: token,
        pushEnabled: true,
        lastPushRegisteredAt: Date.now(),
      });
    } catch (e) {
      console.warn('Failed to persist driver FCM token to Firestore:', e);
    }
  }

  return { granted: true, fcmToken: token };
}

export interface AppNotificationItem {
  id: string;
  targetUserId?: string;
  title: string;
  message: string;
  type:
    | 'driver_approaching'
    | 'driver_assigned'
    | 'driver_arrived'
    | 'ride_started'
    | 'new_request'
    | 'multi_passenger'
    | 'proximity_300m'
    | 'proximity'
    | 'pickup'
    | 'system'
    | 'support'
    | 'account'
    | 'warning';
  timestamp: number;
  read: boolean;
  meta?: {
    bookingId?: string;
    distanceMeters?: number;
    distance?: number;
    driverName?: string;
    pickupAddress?: string;
    passengerCount?: number;
    count?: number;
    ticketId?: string;
    ticketNumber?: string;
    accountStatus?: string;
    driverId?: string;
    userId?: string;
    rfidCardUid?: string;
    adminTab?: string;
    [key: string]: any;
  };
}

const NOTIFICATION_EVENT = 'eshuttle_notifications_updated';
export const INCOMING_ALERT_EVENT = 'eshuttle_incoming_notification_alert';

function getStorageKey(userId?: string): string {
  return `eshuttle_notifications_${userId || 'guest'}`;
}

function cleanObjectForFirestore(obj: any): any {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.filter((v) => v !== undefined).map(cleanObjectForFirestore);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = cleanObjectForFirestore(v);
    }
  }
  return out;
}

export function getStoredNotifications(userId?: string, role?: string): AppNotificationItem[] {
  if (typeof window === 'undefined') return [];

  const readKey = (key: string): AppNotificationItem[] => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {
      console.warn('Error reading stored notifications:', e);
    }
    return [];
  };

  const primaryItems = readKey(getStorageKey(userId));

  // If role is admin or userId is admin, also include general 'admin' notifications
  if (role === 'admin' && userId !== 'admin') {
    const adminItems = readKey(getStorageKey('admin'));
    const map = new Map<string, AppNotificationItem>();
    primaryItems.forEach((n) => map.set(n.id, n));
    adminItems.forEach((n) => map.set(n.id, n));
    const merged = Array.from(map.values());
    merged.sort((a, b) => b.timestamp - a.timestamp);
    return merged.length > 0 ? merged : [getDefaultWelcomeNotification()];
  }

  return primaryItems.length > 0 ? primaryItems : [getDefaultWelcomeNotification()];
}

function getDefaultWelcomeNotification(): AppNotificationItem {
  return {
    id: 'welcome-init',
    title: 'Welcome to E-Shuttle Service',
    message: 'Eco-friendly campus and community shuttle transit between designated station stops.',
    type: 'system',
    timestamp: Date.now() - 3600000,
    read: false,
  };
}

function mergeAndSaveLocalNotifications(targetUserId: string, remoteItems: AppNotificationItem[]) {
  const targetKey = getStorageKey(targetUserId);
  let localCurrent: AppNotificationItem[] = [];
  try {
    const raw = localStorage.getItem(targetKey);
    if (raw) localCurrent = JSON.parse(raw);
  } catch {}

  const map = new Map<string, AppNotificationItem>();
  localCurrent.forEach((item) => {
    if (item && item.id && item.id !== 'welcome-init') {
      map.set(item.id, item);
    }
  });
  // Remote items overwrite local items (authoritative read status & new cross-device items)
  remoteItems.forEach((item) => {
    if (item && item.id) {
      const existing = map.get(item.id);
      map.set(item.id, {
        ...item,
        // If marked read locally or remotely, keep it read
        read: Boolean(item.read || existing?.read),
      });
    }
  });

  const merged = Array.from(map.values())
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 60);

  try {
    localStorage.setItem(targetKey, JSON.stringify(merged));
  } catch {}
}

export function addAppNotification(
  item: Omit<AppNotificationItem, 'id' | 'timestamp' | 'read'>,
  userId?: string
): AppNotificationItem {
  const effectiveTargetId = userId || 'guest';
  const targetKey = getStorageKey(effectiveTargetId);
  let current: AppNotificationItem[] = [];
  try {
    const raw = localStorage.getItem(targetKey);
    if (raw) current = JSON.parse(raw);
  } catch {}

  const dedupeKey = typeof item.meta?.dedupeKey === 'string' ? item.meta.dedupeKey : '';
  if (dedupeKey) {
    const safeDedupeSuffix = dedupeKey.replace(/[^a-zA-Z0-9_-]/g, '_');
    const deterministicId = `notif_${effectiveTargetId}_${safeDedupeSuffix}`;
    const existing = current.find(
      (n) => n.id === deterministicId || n.meta?.dedupeKey === dedupeKey
    );
    if (existing) {
      return existing;
    }
    if (!claimAlertKeyOnce(`emit:${effectiveTargetId}:${dedupeKey}`)) {
      return {
        ...item,
        id: deterministicId,
        targetUserId: effectiveTargetId,
        timestamp: Date.now(),
        read: false,
      };
    }

    const newNotif: AppNotificationItem = {
      ...item,
      id: deterministicId,
      targetUserId: effectiveTargetId,
      timestamp: Date.now(),
      read: false,
    };

    const updated = [newNotif, ...current.filter((n) => n.id !== 'welcome-init' && n.id !== deterministicId)].slice(0, 60);
    try {
      localStorage.setItem(targetKey, JSON.stringify(updated));
      window.dispatchEvent(
        new CustomEvent(NOTIFICATION_EVENT, { detail: { userId: effectiveTargetId, item: newNotif } })
      );
    } catch (e) {
      console.warn('Error persisting notification locally:', e);
    }

    if (effectiveTargetId && effectiveTargetId !== 'guest') {
      const notifRef = doc(db, 'notifications', newNotif.id);
      setDoc(notifRef, cleanObjectForFirestore(newNotif)).catch((err) => {
        console.warn('Firestore notification sync warning:', err);
      });
    }

    return newNotif;
  }

  const newNotif: AppNotificationItem = {
    ...item,
    id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    targetUserId: effectiveTargetId,
    timestamp: Date.now(),
    read: false,
  };

  // 1. Save immediately in local cache
  const updated = [newNotif, ...current.filter((n) => n.id !== 'welcome-init')].slice(0, 60);
  try {
    localStorage.setItem(targetKey, JSON.stringify(updated));
    window.dispatchEvent(
      new CustomEvent(NOTIFICATION_EVENT, { detail: { userId: effectiveTargetId, item: newNotif } })
    );
  } catch (e) {
    console.warn('Error persisting notification locally:', e);
  }

  // 2. Persist in Firestore `notifications` collection so other devices/roles receive it in real time
  if (effectiveTargetId && effectiveTargetId !== 'guest') {
    const notifRef = doc(db, 'notifications', newNotif.id);
    setDoc(notifRef, cleanObjectForFirestore(newNotif)).catch((err) => {
      console.warn('Firestore notification sync warning:', err);
    });
  }

  return newNotif;
}

export function markNotificationAsRead(id: string, userId?: string, role?: string): void {
  const markInKey = (key: string) => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const list: AppNotificationItem[] = JSON.parse(raw);
        const updated = list.map((n) => (n.id === id ? { ...n, read: true } : n));
        localStorage.setItem(key, JSON.stringify(updated));
      }
    } catch {}
  };

  markInKey(getStorageKey(userId));
  if (role === 'admin' || userId === 'admin') {
    markInKey(getStorageKey('admin'));
  }

  if (id && id !== 'welcome-init') {
    updateDoc(doc(db, 'notifications', id), { read: true }).catch(() => {});
  }

  try {
    window.dispatchEvent(new CustomEvent(NOTIFICATION_EVENT, { detail: { userId } }));
  } catch {}
}

export function markAllNotificationsAsRead(userId?: string, role?: string): void {
  const idsToUpdate: string[] = [];
  const markAllInKey = (key: string) => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const list: AppNotificationItem[] = JSON.parse(raw);
        const updated = list.map((n) => {
          if (!n.read && n.id && n.id !== 'welcome-init') {
            idsToUpdate.push(n.id);
          }
          return { ...n, read: true };
        });
        localStorage.setItem(key, JSON.stringify(updated));
      }
    } catch {}
  };

  markAllInKey(getStorageKey(userId));
  if (role === 'admin' || userId === 'admin') {
    markAllInKey(getStorageKey('admin'));
  }

  idsToUpdate.forEach((nId) => {
    updateDoc(doc(db, 'notifications', nId), { read: true }).catch(() => {});
  });

  try {
    window.dispatchEvent(new CustomEvent(NOTIFICATION_EVENT, { detail: { userId } }));
  } catch {}
}

export function clearAllNotifications(userId?: string, role?: string): void {
  const idsToDelete: string[] = [];
  const collectIds = (key: string) => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const list: AppNotificationItem[] = JSON.parse(raw);
        list.forEach((n) => {
          if (n.id && n.id !== 'welcome-init') idsToDelete.push(n.id);
        });
      }
    } catch {}
  };

  collectIds(getStorageKey(userId));
  if (role === 'admin' || userId === 'admin') {
    collectIds(getStorageKey('admin'));
  }

  try {
    localStorage.setItem(getStorageKey(userId), JSON.stringify([]));
    if (role === 'admin' || userId === 'admin') {
      localStorage.setItem(getStorageKey('admin'), JSON.stringify([]));
    }
    window.dispatchEvent(new CustomEvent(NOTIFICATION_EVENT, { detail: { userId } }));
  } catch (e) {
    console.warn('Error clearing notifications:', e);
  }

  // Delete from Firestore
  idsToDelete.forEach((nId) => {
    deleteDoc(doc(db, 'notifications', nId)).catch(() => {});
  });

  if (userId) {
    const targets = role === 'admin' && userId !== 'admin' ? [userId, 'admin'] : [userId];
    targets.forEach((tId) => {
      const q = query(collection(db, 'notifications'), where('targetUserId', '==', tId));
      getDocs(q)
        .then((snap) => {
          snap.forEach((d) => deleteDoc(d.ref).catch(() => {}));
        })
        .catch(() => {});
    });
  }
}

export function getUnreadNotificationsCount(userId?: string, role?: string): number {
  const list = getStoredNotifications(userId, role);
  return list.filter((n) => !n.read).length;
}

export function openNotificationModal(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('eshuttle_open_notifications'));
  }
}

// Track which notifications have already fired a live chime/toast in this browser session
const alertedNotificationIds = new Set<string>();
const sessionBootTimestamp = Date.now();

export function subscribeToNotifications(
  userId: string | undefined,
  roleOrCallback?: string | ((items: AppNotificationItem[]) => void),
  optionalCallback?: (items: AppNotificationItem[]) => void
): () => void {
  const role = typeof roleOrCallback === 'string' ? roleOrCallback : undefined;
  const callback = typeof roleOrCallback === 'function' ? roleOrCallback : optionalCallback;

  if (!callback) return () => {};

  const handler = () => {
    callback(getStoredNotifications(userId, role));
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(NOTIFICATION_EVENT, handler);
    window.addEventListener('storage', handler);
  }

  // Initial local emit (mark existing items as seen both in memory & persistent store)
  const initialItems = getStoredNotifications(userId, role);
  initialItems.forEach((item) => {
    alertedNotificationIds.add(item.id);
    markAlertKeyFired(`notif:${item.id}`);
    if (item.meta?.dedupeKey) {
      markAlertKeyFired(`event:${item.meta.dedupeKey}`);
    }
  });
  callback(initialItems);

  // Attach Firestore real-time listener(s) for cross-device & background FCM push notification delivery
  const unsubFirestoreList: Array<() => void> = [];

  const subscribedDriverPush = getSubscribedDriverPushInfo();
  const effectiveUserId = userId || subscribedDriverPush?.driverId;

  if (effectiveUserId) {
    const targetIds =
      role === 'admin' && effectiveUserId !== 'admin'
        ? [effectiveUserId, 'admin']
        : role === 'admin'
        ? ['admin']
        : [effectiveUserId];

    // If a different user is logged in, don't mix driver push subscription unless signed out or same driver
    if (
      subscribedDriverPush?.driverId &&
      !targetIds.includes(subscribedDriverPush.driverId) &&
      !userId
    ) {
      targetIds.push(subscribedDriverPush.driverId);
    }

    targetIds.forEach((tId) => {
      try {
        const q = query(collection(db, 'notifications'), where('targetUserId', '==', tId));
        const unsub = onSnapshot(
          q,
          (snapshot) => {
            const remoteItems: AppNotificationItem[] = [];
            snapshot.forEach((d) => {
              const data = d.data() as AppNotificationItem;
              remoteItems.push({
                ...data,
                id: d.id,
              });
            });

            // Detect newly arrived unread notifications created after session boot (once only, never repeated)
            remoteItems.forEach((item) => {
              const dedupeKey = typeof item.meta?.dedupeKey === 'string' ? item.meta.dedupeKey : '';
              const alreadyAlerted =
                alertedNotificationIds.has(item.id) ||
                hasAlertKeyFired(`notif:${item.id}`) ||
                (dedupeKey ? hasAlertKeyFired(`event:${dedupeKey}`) : false);

              if (!alreadyAlerted) {
                alertedNotificationIds.add(item.id);
                markAlertKeyFired(`notif:${item.id}`);
                if (dedupeKey) {
                  markAlertKeyFired(`event:${dedupeKey}`);
                }
                if (!item.read && item.timestamp >= sessionBootTimestamp - 15000) {
                  if (typeof window !== 'undefined') {
                    window.dispatchEvent(
                      new CustomEvent(INCOMING_ALERT_EVENT, {
                        detail: { item },
                      })
                    );
                  }
                }
              }
            });

            mergeAndSaveLocalNotifications(tId, remoteItems);
            callback(getStoredNotifications(userId || effectiveUserId, role));
          },
          (err) => {
            if (err.code !== 'permission-denied') {
              console.warn('Firestore notifications listener error:', err);
            }
          }
        );
        unsubFirestoreList.push(unsub);
      } catch (e) {
        console.warn('Failed to attach Firestore notifications listener:', e);
      }
    });
  }

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener(NOTIFICATION_EVENT, handler);
      window.removeEventListener('storage', handler);
    }
    unsubFirestoreList.forEach((u) => u());
  };
}
