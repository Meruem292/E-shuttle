import React, { useState, useEffect } from 'react';
import {
  Bell,
  X,
  CheckCheck,
  Trash2,
  Navigation,
  CheckCircle2,
  Bike,
  Users,
  MessageSquare,
  Info,
  Radio,
  Volume2,
  ChevronRight,
  ShieldAlert,
  AlertTriangle,
  UserCheck,
  CreditCard,
} from 'lucide-react';
import {
  AppNotificationItem,
  getStoredNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  clearAllNotifications,
  subscribeToNotifications,
  playPickupChime,
} from '../../services/notificationService';
import { openSupportTicketsModal } from '../../services/ticketService';
import { useAuth } from '../../contexts/AuthContext';

interface NotificationModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const NotificationModal: React.FC<NotificationModalProps> = ({ isOpen, onClose }) => {
  const { currentUser, role } = useAuth();
  const [notifications, setNotifications] = useState<AppNotificationItem[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    const unsub = subscribeToNotifications(currentUser?.uid, role || undefined, (items) => {
      setNotifications(items);
    });
    return () => unsub();
  }, [isOpen, currentUser?.uid, role]);

  // When modal is opened, user is looking at notifications, but allow manual or auto-mark
  const unreadCount = notifications.filter((n) => !n.read).length;

  const handleMarkAllRead = () => {
    markAllNotificationsAsRead(currentUser?.uid, role || undefined);
  };

  const handleClearAll = () => {
    clearAllNotifications(currentUser?.uid, role || undefined);
  };

  const handleNotificationClick = (item: AppNotificationItem) => {
    if (!item.read) {
      markNotificationAsRead(item.id, currentUser?.uid, role || undefined);
    }
    if (item.type === 'support' || item.meta?.ticketId || item.meta?.ticketNumber) {
      onClose();
      if (role === 'admin') {
        window.dispatchEvent(
          new CustomEvent('eshuttle_navigate_tab', { detail: { tab: 'incidents' } })
        );
      } else {
        openSupportTicketsModal(item.meta?.ticketId || item.meta?.ticketNumber);
      }
    } else if (item.type === 'account' || item.type === 'warning') {
      onClose();
      if (role === 'admin') {
        window.dispatchEvent(
          new CustomEvent('eshuttle_navigate_tab', {
            detail: { tab: item.meta?.adminTab || 'users' },
          })
        );
      }
    }
  };

  const handleTestChime = () => {
    playPickupChime('driver_approaching');
  };

  if (!isOpen) return null;

  const formatTime = (timestamp: number) => {
    const diffSec = Math.floor((Date.now() - timestamp) / 1000);
    if (diffSec < 60) return 'Just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };

  const getIcon = (type: AppNotificationItem['type'], item?: AppNotificationItem) => {
    switch (type) {
      case 'proximity_300m':
      case 'driver_approaching':
        return <Radio className="w-5 h-5 text-amber-600 animate-pulse" />;
      case 'driver_assigned':
        return <CheckCircle2 className="w-5 h-5 text-emerald-600" />;
      case 'driver_arrived':
        return <Navigation className="w-5 h-5 text-indigo-600" />;
      case 'multi_passenger':
        return <Users className="w-5 h-5 text-[#0D47A1]" />;
      case 'new_request':
      case 'ride_started':
        return <Bike className="w-5 h-5 text-emerald-600" />;
      case 'account':
        if (item?.meta?.rfidCardUid) {
          return <CreditCard className="w-5 h-5 text-[#0D47A1]" />;
        }
        return <UserCheck className="w-5 h-5 text-emerald-600" />;
      case 'warning':
        return <AlertTriangle className="w-5 h-5 text-amber-600 animate-pulse" />;
      case 'support':
        return <ShieldAlert className="w-5 h-5 text-rose-600 animate-pulse" />;
      default:
        return <Info className="w-5 h-5 text-slate-500" />;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div
        className="bg-white border-2 border-[#0D47A1] w-full max-w-md rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#0D47A1] text-white px-4 py-3.5 flex items-center justify-between gap-2 shadow-md">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 backdrop-blur flex items-center justify-center relative shrink-0">
              <Bell className="w-4 h-4 text-white" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-rose-500 rounded-full border-2 border-[#0D47A1] animate-pulse" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-black text-sm uppercase tracking-tight whitespace-nowrap">
                  Notifications
                </h3>
                {unreadCount > 0 && (
                  <span className="text-[10px] bg-rose-500 text-white font-black px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 leading-none">
                    {unreadCount} New
                  </span>
                )}
              </div>
              <p className="text-[11px] text-blue-100 font-medium truncate">
                Shuttle proximity, rides & dispatch updates
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-white/20 text-white/80 hover:text-white transition-colors shrink-0"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Quick Toolbar */}
        <div className="bg-[#F0F7FF] px-4 py-2 border-b border-[#0D47A1]/15 flex flex-wrap items-center justify-between gap-2 text-xs">
          <button
            onClick={handleTestChime}
            title="Test synthetic notification chime"
            className="flex items-center gap-1.5 font-bold text-[#0D47A1] hover:underline text-[11px] whitespace-nowrap"
          >
            <Volume2 className="w-3.5 h-3.5 shrink-0" />
            <span>Test Sound</span>
          </button>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {unreadCount > 0 && (
              <button
                onClick={handleMarkAllRead}
                className="flex items-center gap-1 font-bold text-[#0D47A1] hover:text-[#0D47A1]/80 transition-colors text-[11px] whitespace-nowrap"
              >
                <CheckCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Mark all read</span>
              </button>
            )}
            {notifications.length > 0 && (
              <button
                onClick={handleClearAll}
                className="flex items-center gap-1 font-bold text-rose-600 hover:text-rose-700 transition-colors text-[11px] whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Notifications List */}
        <div className="p-3 overflow-y-auto space-y-2.5 flex-1 bg-slate-50/60">
          {notifications.length === 0 ? (
            <div className="py-12 text-center text-slate-400 space-y-3">
              <div className="w-14 h-14 mx-auto rounded-3xl bg-slate-100 flex items-center justify-center text-slate-400">
                <Bell className="w-7 h-7" />
              </div>
              <p className="text-xs font-bold text-slate-600">You're all caught up!</p>
              <p className="text-[11px] text-slate-400 max-w-xs mx-auto">
                No active notifications right now. Incident alerts and transit notices will appear here.
              </p>
            </div>
          ) : (
            notifications.map((item) => {
              const isSupportTicket = item.type === 'support' || Boolean(item.meta?.ticketId);
              const isAccountNotice = item.type === 'account' || item.type === 'warning';

              return (
                <div
                  key={item.id}
                  onClick={() => handleNotificationClick(item)}
                  className={`cursor-pointer rounded-2xl p-3.5 transition-all border ${
                    !item.read
                      ? isSupportTicket
                        ? 'bg-rose-50/75 border-rose-300 shadow-sm'
                        : item.type === 'warning'
                        ? 'bg-amber-50/80 border-amber-300 shadow-sm'
                        : item.type === 'account'
                        ? 'bg-emerald-50/70 border-emerald-300 shadow-sm'
                        : 'bg-white border-[#0D47A1]/30 shadow-sm'
                      : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                        !item.read
                          ? isSupportTicket
                            ? 'bg-rose-100 border border-rose-300 text-rose-600'
                            : item.type === 'warning'
                            ? 'bg-amber-100 border border-amber-300 text-amber-700'
                            : item.type === 'account'
                            ? 'bg-emerald-100 border border-emerald-300 text-emerald-700'
                            : 'bg-[#E3F2FD] border border-[#0D47A1]/20'
                          : 'bg-slate-100'
                      }`}
                    >
                      {getIcon(item.type, item)}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <h4
                          className={`text-xs leading-snug break-words ${
                            !item.read
                              ? isSupportTicket
                                ? 'font-black text-rose-700'
                                : item.type === 'warning'
                                ? 'font-black text-amber-800'
                                : item.type === 'account'
                                ? 'font-black text-emerald-800'
                                : 'font-black text-[#0D47A1]'
                              : 'font-bold text-slate-800'
                          }`}
                        >
                          {item.title}
                        </h4>
                        <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                          <span className="text-[10px] text-slate-400 font-semibold whitespace-nowrap">
                            {formatTime(item.timestamp)}
                          </span>
                          {!item.read && (
                            <span className="w-2 h-2 rounded-full bg-rose-600 shrink-0 animate-pulse" />
                          )}
                        </div>
                      </div>

                      <p className="text-xs text-slate-600 mt-1 leading-relaxed break-words">
                        {item.message}
                      </p>

                      {/* Proximity / Meta chips */}
                      {item.type === 'proximity_300m' || item.meta?.distanceMeters ? (
                        <div className="mt-2 flex items-center gap-1.5">
                          <span className="text-[10px] font-black uppercase tracking-wider bg-amber-100 text-amber-900 px-2.5 py-0.5 rounded-full border border-amber-300 whitespace-nowrap">
                            🎯 300m Proximity Trigger
                          </span>
                        </div>
                      ) : item.type === 'multi_passenger' ? (
                        <div className="mt-2 flex items-center gap-1.5">
                          <span className="text-[10px] font-black uppercase tracking-wider bg-blue-100 text-[#0D47A1] px-2.5 py-0.5 rounded-full border border-blue-200 whitespace-nowrap">
                            👥 Multi-User Boarding
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Full-Width Incident Action Bar so badges & button never wrap or cut words */}
                  {isSupportTicket && (
                    <div className="mt-3 pt-2.5 border-t border-rose-200/70 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span className="text-[10px] font-black uppercase tracking-wider bg-rose-600 text-white px-2.5 py-1 rounded-lg whitespace-nowrap shrink-0">
                          {item.meta?.status
                            ? `STATUS: ${String(item.meta.status).toUpperCase().replace('_', ' ')}`
                            : item.meta?.priority
                            ? `${item.meta.priority.toUpperCase()} PRIORITY`
                            : 'INCIDENT'}
                        </span>
                        {item.meta?.ticketNumber && (
                          <span className="text-[10px] font-mono font-bold text-slate-700 bg-white px-2 py-0.5 rounded-lg border border-slate-200 whitespace-nowrap shrink-0">
                            #{item.meta.ticketNumber}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleNotificationClick(item);
                        }}
                        className="px-3 py-1.5 bg-[#0D47A1] hover:bg-[#1565C0] text-white text-[11px] font-black uppercase tracking-wider rounded-xl shadow-xs transition-all flex items-center gap-1 active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>{role === 'admin' ? 'Resolve' : 'View Report'}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Full-Width Account & RFID Governance Action Bar */}
                  {!isSupportTicket && isAccountNotice && (
                    <div className="mt-3 pt-2.5 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span
                          className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-lg whitespace-nowrap shrink-0 ${
                            item.type === 'warning' || item.meta?.accountStatus === 'SUSPENDED'
                              ? 'bg-amber-600 text-white'
                              : item.meta?.accountStatus === 'PENDING'
                              ? 'bg-[#0D47A1] text-white'
                              : 'bg-emerald-600 text-white'
                          }`}
                        >
                          {item.meta?.rfidCardUid
                            ? `RFID: ${item.meta.rfidCardUid}`
                            : item.meta?.accountStatus
                            ? `ACCOUNT ${item.meta.accountStatus}`
                            : item.type === 'warning'
                            ? 'OFFICIAL NOTICE'
                            : 'ACCOUNT UPDATE'}
                        </span>
                      </div>
                      {role === 'admin' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleNotificationClick(item);
                          }}
                          className="px-3 py-1.5 bg-[#0D47A1] hover:bg-[#1565C0] text-white text-[11px] font-black uppercase tracking-wider rounded-xl shadow-xs transition-all flex items-center gap-1 active:scale-95 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <span>Review Account</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-3 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>Real-time Transit & Safety Notifications</span>
          <button
            onClick={() => {
              handleMarkAllRead();
              onClose();
            }}
            className="font-bold text-[#0D47A1] hover:underline"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

