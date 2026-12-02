import React, { useEffect, useState } from 'react';
import {
  Bell,
  X,
  Bus,
  CheckCircle2,
  MapPin,
  Volume2,
  VolumeX,
  Phone,
  Users,
  Navigation,
} from 'lucide-react';
import { PickupNotificationType, playPickupChime } from '../../services/notificationService';

export interface PickupRequestItemSummary {
  id?: string;
  customerName: string;
  passengerCount: number;
  pickupAddress: string;
  destinationAddress: string;
  distanceKm?: number;
  canAccept?: boolean;
  onAccept?: () => void;
}

export interface PickupNotificationData {
  id: string;
  type: PickupNotificationType;
  title: string;
  message: string;
  stationName?: string;
  driverName?: string;
  driverPhone?: string;
  vehiclePlate?: string;
  actionLabel?: string;
  onAction?: () => void;
  centeredModal?: boolean;
  requestCount?: number;
  totalPassengers?: number;
  requestItems?: PickupRequestItemSummary[];
}

interface PickupNotificationBannerProps {
  notification: PickupNotificationData | null;
  onDismiss: () => void;
}

export const PickupNotificationBanner: React.FC<PickupNotificationBannerProps> = ({
  notification,
  onDismiss,
}) => {
  const [isSoundMuted, setIsSoundMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pickup_sound_muted') === 'true';
    } catch {
      return false;
    }
  });

  const isCenteredDriverAlert =
    Boolean(notification) &&
    (notification?.centeredModal || notification?.type === 'new_request');

  useEffect(() => {
    if (!notification) return;

    // Auto dismiss after 18s for centered driver alerts so driver has ample time to view & tap, or 8s for top banners
    const timeoutMs = isCenteredDriverAlert ? 18000 : 8000;
    const timer = setTimeout(() => {
      onDismiss();
    }, timeoutMs);

    return () => clearTimeout(timer);
  }, [notification, onDismiss, isCenteredDriverAlert]);

  if (!notification) return null;

  const toggleSound = (e: React.MouseEvent) => {
    e.stopPropagation();
    const newMuted = !isSoundMuted;
    setIsSoundMuted(newMuted);
    try {
      localStorage.setItem('pickup_sound_muted', String(newMuted));
    } catch {}
    if (!newMuted) {
      playPickupChime(notification.type);
    }
  };

  // Large Centered Modal for Driver Incoming Pickup Requests
  if (isCenteredDriverAlert) {
    const reqCount = notification.requestCount ?? (notification.requestItems?.length || 1);
    const paxCount =
      notification.totalPassengers ??
      (notification.requestItems?.reduce((sum, item) => sum + (item.passengerCount || 1), 0) || 1);

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Incoming pickup request alert"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-200 pointer-events-auto"
      >
        <div className="w-full max-w-md bg-white border-4 border-amber-500 rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 max-h-[92vh] flex flex-col">
          {/* High-Visibility Alert Header */}
          <div className="bg-amber-500 px-3.5 py-3 sm:px-5 sm:py-4 flex items-center justify-between gap-2 text-slate-950 shrink-0">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-slate-950 text-amber-400 flex items-center justify-center shrink-0 shadow-lg animate-bounce">
                <Bell className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div className="min-w-0">
                <span className="inline-block text-[10px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-md bg-slate-950 text-amber-400">
                  Incoming Dispatch Alert
                </span>
                <h3 className="text-base sm:text-lg font-black text-slate-950 leading-tight mt-0.5 truncate">
                  {notification.title}
                </h3>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={toggleSound}
                title={isSoundMuted ? 'Unmute pickup chime' : 'Mute pickup chime'}
                className="w-9 h-9 rounded-xl bg-slate-950/15 hover:bg-slate-950/25 flex items-center justify-center text-slate-950 transition-colors"
              >
                {isSoundMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={onDismiss}
                title="Close alert"
                className="w-9 h-9 rounded-xl bg-slate-950/15 hover:bg-slate-950/25 flex items-center justify-center text-slate-950 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Center Giant Request & Passenger Counters */}
          <div className="p-4 sm:p-5 space-y-3.5 sm:space-y-4 overflow-y-auto">
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-3.5 text-center shadow-xs">
                <p className="text-[10px] font-black uppercase tracking-widest text-amber-800">
                  Waiting Requests
                </p>
                <p className="text-4xl sm:text-5xl font-black text-slate-950 leading-none mt-1">
                  {reqCount}
                </p>
                <p className="text-xs font-extrabold text-amber-900 mt-1">
                  {reqCount === 1 ? 'Pickup Booking' : 'Pickup Bookings'}
                </p>
              </div>

              <div className="bg-blue-50 border-2 border-blue-300 rounded-2xl p-3.5 text-center shadow-xs">
                <p className="text-[10px] font-black uppercase tracking-widest text-[#0D47A1]">
                  Total Passengers
                </p>
                <div className="flex items-center justify-center gap-1.5 mt-1">
                  <Users className="w-6 h-6 text-[#0D47A1]" />
                  <p className="text-4xl sm:text-5xl font-black text-[#0D47A1] leading-none">
                    {paxCount}
                  </p>
                </div>
                <p className="text-xs font-extrabold text-blue-900 mt-1">
                  {paxCount === 1 ? 'Passenger Waiting' : 'Passengers Waiting'}
                </p>
              </div>
            </div>

            {/* Summary Message */}
            <p className="text-xs sm:text-sm font-bold text-slate-700 bg-slate-100 border border-slate-200 rounded-xl px-3.5 py-2.5 text-center leading-snug">
              {notification.message}
            </p>

            {/* Detailed Request List */}
            {notification.requestItems && notification.requestItems.length > 0 && (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {notification.requestItems.slice(0, 4).map((item, idx) => (
                  <div
                    key={item.id || idx}
                    className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 min-w-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs sm:text-sm font-black text-slate-900 truncate">
                          {item.customerName}
                        </span>
                        <span className="text-[11px] font-black uppercase px-2 py-0.5 rounded-md bg-blue-100 text-[#0D47A1] border border-blue-200">
                          👥 {item.passengerCount} {item.passengerCount > 1 ? 'Pax' : 'Person'}
                        </span>
                        {item.distanceKm !== undefined && (
                          <span className="text-[10px] font-bold text-slate-500">
                            • {item.distanceKm} km
                          </span>
                        )}
                      </div>
                      <div className="mt-1 space-y-0.5 text-[11px] text-slate-600 font-semibold min-w-0">
                        <p className="min-w-0 flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-emerald-600 shrink-0" />
                          <span className="font-bold text-slate-800 shrink-0">Pickup:</span>
                          <span className="truncate min-w-0">{item.pickupAddress.split('(')[0].trim()}</span>
                        </p>
                        <p className="min-w-0 flex items-center gap-1">
                          <Navigation className="w-3 h-3 text-blue-600 shrink-0" />
                          <span className="font-bold text-slate-800 shrink-0">Drop-off:</span>
                          <span className="truncate min-w-0">{item.destinationAddress.split('(')[0].trim()}</span>
                        </p>
                      </div>
                    </div>

                    {item.onAccept && (
                      <button
                        type="button"
                        disabled={item.canAccept === false}
                        onClick={() => {
                          item.onAccept?.();
                          onDismiss();
                        }}
                        className="px-3.5 py-2 rounded-xl bg-[#0D47A1] hover:bg-[#1565C0] disabled:bg-slate-300 disabled:text-slate-500 text-white font-black text-xs uppercase tracking-wider shadow-sm transition-all shrink-0 cursor-pointer"
                      >
                        {item.canAccept === false ? 'Full' : 'Accept'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Large Bottom Action Buttons */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
              {notification.actionLabel && notification.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    notification.onAction?.();
                    onDismiss();
                  }}
                  className="flex-1 py-3.5 px-5 bg-[#0D47A1] hover:bg-[#1565C0] active:scale-[0.99] text-white font-black text-sm uppercase tracking-wider rounded-2xl shadow-lg shadow-blue-900/25 transition-all cursor-pointer text-center"
                >
                  {notification.actionLabel}
                </button>
              )}
              <button
                type="button"
                onClick={onDismiss}
                className="py-3.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold text-xs uppercase tracking-wider rounded-2xl transition-colors cursor-pointer text-center"
              >
                View All ({reqCount})
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const getTheme = () => {
    switch (notification.type) {
      case 'driver_arrived':
        return {
          bg: 'bg-emerald-600',
          border: 'border-emerald-700',
          iconBg: 'bg-white text-emerald-700',
          badge: 'bg-emerald-800 text-white',
          Icon: CheckCircle2,
        };
      case 'driver_assigned':
      case 'driver_approaching':
        return {
          bg: 'bg-[#0D47A1]',
          border: 'border-[#1565C0]',
          iconBg: 'bg-white text-[#0D47A1]',
          badge: 'bg-blue-900 text-blue-100',
          Icon: Bus,
        };
      case 'new_request':
        return {
          bg: 'bg-amber-500',
          border: 'border-amber-600',
          iconBg: 'bg-slate-900 text-amber-400',
          badge: 'bg-amber-700 text-white',
          Icon: Bell,
        };
      default:
        return {
          bg: 'bg-[#0D47A1]',
          border: 'border-blue-700',
          iconBg: 'bg-white text-[#0D47A1]',
          badge: 'bg-blue-900 text-white',
          Icon: MapPin,
        };
    }
  };

  const theme = getTheme();
  const IconComponent = theme.Icon;

  return (
    <aside
      aria-label="Pickup status alert"
      className="fixed top-3 left-3 right-3 sm:left-auto sm:right-4 sm:w-96 z-50 animate-in slide-in-from-top duration-300 pointer-events-auto"
    >
      <div
        className={`${theme.bg} ${theme.border} border-2 text-white rounded-2xl shadow-2xl p-3.5 flex items-start gap-3 backdrop-blur-xs min-w-0`}
      >
        <div
          className={`w-10 h-10 rounded-xl ${theme.iconBg} flex items-center justify-center font-black shrink-0 shadow-md`}
        >
          <IconComponent className="w-5 h-5" />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <span
              className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full ${theme.badge} tracking-wider`}
            >
              Pickup Alert
            </span>
            <span className="text-[10px] text-white/80 font-semibold">Just now</span>
          </div>

          <h4 className="text-sm font-black text-white mt-0.5 leading-tight truncate">
            {notification.title}
          </h4>

          <p className="text-xs text-white/90 font-medium mt-0.5 leading-snug line-clamp-2">
            {notification.message}
          </p>

          {/* Quick Actions if available */}
          {(notification.actionLabel || notification.driverPhone) && (
            <div className="flex flex-wrap items-center gap-2 mt-2 pt-1.5 border-t border-white/20">
              {notification.actionLabel && notification.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    notification.onAction?.();
                    onDismiss();
                  }}
                  className="px-3 py-1 bg-white text-slate-900 font-bold text-xs rounded-lg shadow hover:bg-slate-100 transition-colors"
                >
                  {notification.actionLabel}
                </button>
              )}

              {notification.driverPhone && (
                <a
                  href={`tel:${notification.driverPhone}`}
                  className="px-2.5 py-1 bg-white/20 hover:bg-white/30 text-white font-bold text-xs rounded-lg flex items-center gap-1 transition-colors"
                >
                  <Phone className="w-3 h-3" />
                  <span>Call Driver</span>
                </a>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={toggleSound}
            title={isSoundMuted ? 'Unmute pickup chime' : 'Mute pickup chime'}
            className="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center text-white transition-colors"
          >
            {isSoundMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={onDismiss}
            title="Dismiss alert"
            className="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center text-white transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </aside>
  );
};

