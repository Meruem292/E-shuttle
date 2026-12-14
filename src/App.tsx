import React, { useState, useEffect, useRef } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { NativeBackProvider, useBackHandler } from './contexts/NativeBackContext';
import { ToastProvider } from './contexts/ToastContext';
import { AdminPinProvider } from './contexts/AdminPinContext';
import { AuthModal } from './components/Auth/AuthModal';
import { BottomNav } from './components/BottomNav';
import { HomeMapBooking } from './components/Customer/HomeMapBooking';
import { CustomerRideHistory } from './components/Customer/RideHistory';
import { CustomerProfile } from './components/Customer/CustomerProfile';
import { DriverHome } from './components/Driver/DriverHome';
import { DriverRides } from './components/Driver/DriverRides';
import { DriverProfile } from './components/Driver/DriverProfile';
import { AdminDashboard } from './components/Admin/AdminDashboard';
import { PWAInstallButton } from './components/PWAInstallPrompt';
import { ChatDrawer } from './components/Common/ChatDrawer';
import { SupportTicketsModal } from './components/Common/SupportTicketsModal';
import { NotificationModal } from './components/Common/NotificationModal';
import { SessionInactivityHandler } from './components/Common/SessionInactivityHandler';
import { PasswordExpiryNotification } from './components/Common/PasswordExpiryNotification';
import { SuspendedAccountPortal } from './components/Common/SuspendedAccountPortal';
import { useAppLogo, markLogoUrlAsFailed, officialLogoFallback } from './services/logoService';
import { useToast } from './contexts/ToastContext';
import {
  subscribeToNotifications,
  INCOMING_ALERT_EVENT,
  AppNotificationItem,
  playPickupChime,
  triggerHapticVibrate,
  sendNativePickupNotification,
  claimAlertKeyOnce,
} from './services/notificationService';

const MainAppContent: React.FC = () => {
  const { role, currentUser, userProfile, driverProfile, loading } = useAuth();
  const { logoUrl } = useAppLogo();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<string>('home');
  const [isChatOpen, setIsChatOpen] = useState<boolean>(false);
  const [chatChannelId, setChatChannelId] = useState<string | undefined>(undefined);
  const [isSupportTicketsOpen, setIsSupportTicketsOpen] = useState<boolean>(false);
  const [initialTicketId, setInitialTicketId] = useState<string | undefined>(undefined);
  const [isNotificationOpen, setIsNotificationOpen] = useState<boolean>(false);
  const tabHistoryRef = useRef<string[]>(['home']);

  // Keep global Firestore & FCM real-time notification subscription active (even if a subscribed driver was auto-logged out due to inactivity)
  useEffect(() => {
    const unsub = subscribeToNotifications(currentUser?.uid, role || undefined, () => {});
    return () => unsub();
  }, [currentUser?.uid, role]);

  // Global listener to trigger notification modal, support tickets, chat, tab navigation, and live incoming alerts
  useEffect(() => {
    const handleOpenModal = () => setIsNotificationOpen(true);
    const handleOpenTickets = (e: Event) => {
      const customEvent = e as CustomEvent<{ ticketId?: string }>;
      setInitialTicketId(customEvent.detail?.ticketId);
      setIsSupportTicketsOpen(true);
    };
    const handleOpenChat = (e: Event) => {
      const customEvent = e as CustomEvent<{ channelId?: string }>;
      setChatChannelId(customEvent.detail?.channelId);
      setIsChatOpen(true);
    };
    const handleNavigateTab = (e: Event) => {
      const customEvent = e as CustomEvent<{ tab?: string }>;
      if (customEvent.detail?.tab) {
        setActiveTab(customEvent.detail.tab);
      }
    };
    const handleIncomingAlert = (e: Event) => {
      const customEvent = e as CustomEvent<{ item?: AppNotificationItem }>;
      const item = customEvent.detail?.item;
      if (!item) return;

      const notifTag =
        (typeof item.meta?.dedupeKey === 'string' && item.meta.dedupeKey) ||
        (item.meta?.bookingId ? `${item.type}_${item.meta.bookingId}` : item.id);

      // Fire chime, toast, and OS notification at most once per unique notification/event
      if (!claimAlertKeyOnce(`ui_alert:${notifTag}`)) {
        return;
      }

      // Play synthetic audio chime + haptic vibration + native browser notification + pop-up toast banner
      if (item.type === 'account' && item.meta?.accountStatus === 'APPROVED') {
        playPickupChime('driver_arrived');
        triggerHapticVibrate([200, 100, 250]);
        toast.success(`${item.title} — ${item.message}`);
      } else if (item.type === 'warning' || item.meta?.accountStatus === 'SUSPENDED') {
        playPickupChime('new_request');
        triggerHapticVibrate([300, 100, 300]);
        toast.warning(`${item.title} — ${item.message}`);
      } else if (item.type === 'support' || item.type === 'account') {
        playPickupChime('driver_assigned');
        triggerHapticVibrate([150, 80, 150]);
        toast.info(`${item.title} — ${item.message}`);
      } else {
        playPickupChime('driver_approaching');
        triggerHapticVibrate([150, 80, 150]);
        toast.info(`${item.title} — ${item.message}`);
      }

      sendNativePickupNotification(item.title, {
        body: item.message,
        tag: notifTag,
        data: {
          url: '/',
          bookingId: item.meta?.bookingId,
          notificationId: item.id,
        },
      });
    };

    window.addEventListener('eshuttle_open_notifications', handleOpenModal);
    window.addEventListener('eshuttle_open_support_tickets', handleOpenTickets);
    window.addEventListener('eshuttle_open_chat', handleOpenChat);
    window.addEventListener('eshuttle_navigate_tab', handleNavigateTab);
    window.addEventListener(INCOMING_ALERT_EVENT, handleIncomingAlert);

    return () => {
      window.removeEventListener('eshuttle_open_notifications', handleOpenModal);
      window.removeEventListener('eshuttle_open_support_tickets', handleOpenTickets);
      window.removeEventListener('eshuttle_open_chat', handleOpenChat);
      window.removeEventListener('eshuttle_navigate_tab', handleNavigateTab);
      window.removeEventListener(INCOMING_ALERT_EVENT, handleIncomingAlert);
    };
  }, [toast]);

  // Track tab history for back button navigation
  const handleTabChange = (newTab: string) => {
    if (newTab === 'support') {
      setIsSupportTicketsOpen(true);
      return;
    }
    if (newTab !== activeTab) {
      tabHistoryRef.current.push(newTab);
      setActiveTab(newTab);
    }
  };

  // Native back button for sub-tab navigation (Priority 5, lower than modals which are Priority 10-20)
  const isRootTab = role === 'admin' ? activeTab === 'dashboard' : activeTab === 'home';
  useBackHandler(
    !isRootTab,
    () => {
      if (tabHistoryRef.current.length > 1) {
        tabHistoryRef.current.pop();
        const prevTab = tabHistoryRef.current[tabHistoryRef.current.length - 1];
        setActiveTab(prevTab || (role === 'admin' ? 'dashboard' : 'home'));
      } else {
        setActiveTab(role === 'admin' ? 'dashboard' : 'home');
      }
      return true;
    },
    5,
    'tab-nav'
  );

  // Ensure default active tab matches role upon page refresh or role change
  useEffect(() => {
    if (role === 'admin') {
      const validAdminTabs = ['dashboard', 'map', 'zones', 'stations', 'users', 'customers', 'drivers', 'rides', 'ebikes', 'incidents', 'settings', 'logs', 'audit'];
      if (!validAdminTabs.includes(activeTab)) {
        setActiveTab('dashboard');
        tabHistoryRef.current = ['dashboard'];
      }
    } else if (role === 'customer' || role === 'driver') {
      const validUserTabs = ['home', 'history', 'profile', 'support'];
      if (!validUserTabs.includes(activeTab)) {
        setActiveTab('home');
        tabHistoryRef.current = ['home'];
      }
    }
  }, [role, activeTab]);

  if (loading) {
    return (
      <div className="h-full w-full bg-[#E3F2FD] flex flex-col items-center justify-center text-[#0D47A1] p-4 space-y-4">
        <div className="relative flex items-center justify-center">
          <img
            src={logoUrl}
            onError={(e) => {
              markLogoUrlAsFailed(logoUrl);
              (e.target as HTMLImageElement).src = officialLogoFallback;
            }}
            alt="E-Shuttle Official Logo"
            className="w-16 h-16 rounded-2xl object-cover shadow-xl border-2 border-[#0D47A1]"
          />
          <div className="absolute -inset-1 rounded-2xl border-2 border-[#0D47A1]/40 animate-ping pointer-events-none" />
        </div>
        <div className="flex flex-col items-center space-y-2">
          <div className="w-6 h-6 border-3 border-[#0D47A1] border-t-transparent rounded-full animate-spin" />
          <span className="text-xs font-bold text-[#0D47A1]">Loading E-Shuttle...</span>
        </div>
      </div>
    );
  }

  if (!currentUser || !role) {
    return (
      <div className="h-full w-full bg-[#E3F2FD] flex flex-col overflow-hidden">
        <PWAInstallButton variant="banner" />
        <div className="flex-1 overflow-auto">
          <AuthModal />
        </div>
      </div>
    );
  }

  // Account Suspension Enforcement & Appeal Portal
  const isSuspended =
    (role === 'driver' && driverProfile?.accountStatus === 'SUSPENDED') ||
    (role === 'customer' && userProfile?.accountStatus === 'SUSPENDED');

  if (isSuspended) {
    return (
      <div className="h-full w-full bg-slate-900 flex flex-col overflow-hidden select-none">
        <SuspendedAccountPortal />
      </div>
    );
  }

  // Fallback tab computation to guarantee no blank screen is rendered before/during state updates
  const customerTab = ['home', 'history', 'profile'].includes(activeTab) ? activeTab : 'home';
  const driverTab = ['home', 'history', 'profile'].includes(activeTab) ? activeTab : 'home';
  const adminTab = ['dashboard', 'map', 'zones', 'stations', 'users', 'customers', 'drivers', 'rides', 'ebikes', 'incidents', 'settings', 'logs', 'audit'].includes(activeTab) ? activeTab : 'dashboard';

  return (
    <div className="h-full w-full bg-[#E3F2FD] flex flex-col overflow-hidden select-none">
      {/* Top Direct PWA Install Banner */}
      <PWAInstallButton variant="banner" />

      {/* Role-based View Routing */}
      <div className="flex-1 w-full h-full relative overflow-hidden">
        {role === 'customer' && (
          <>
            {customerTab === 'home' && <HomeMapBooking />}
            {customerTab === 'history' && <CustomerRideHistory />}
            {customerTab === 'profile' && <CustomerProfile />}
          </>
        )}

        {role === 'driver' && (
          <>
            {driverTab === 'home' && <DriverHome />}
            {driverTab === 'history' && <DriverRides />}
            {driverTab === 'profile' && <DriverProfile />}
          </>
        )}

        {role === 'admin' && (
          <AdminDashboard activeTab={adminTab} setActiveTab={handleTabChange} />
        )}
      </div>

      {/* Global Live Chat Drawer */}
      <ChatDrawer
        isOpen={isChatOpen}
        initialChannelId={chatChannelId}
        onClose={() => {
          setIsChatOpen(false);
          setChatChannelId(undefined);
        }}
        onOpenSupportTickets={() => {
          setIsChatOpen(false);
          setIsSupportTicketsOpen(true);
        }}
      />

      {/* Dedicated Support Tickets Modal */}
      <SupportTicketsModal
        isOpen={isSupportTicketsOpen}
        onClose={() => {
          setIsSupportTicketsOpen(false);
          setInitialTicketId(undefined);
        }}
        initialTicketId={initialTicketId}
      />

      {/* Global Notification Center Modal */}
      <NotificationModal
        isOpen={isNotificationOpen}
        onClose={() => setIsNotificationOpen(false)}
      />

      {/* Global 5-Minute Session Inactivity Timeout Watchdog & Warning Modal */}
      <SessionInactivityHandler />

      {/* Global Password Expiry & Day-Range Rotation Prompt */}
      <PasswordExpiryNotification />

      {/* Bottom Navigation */}
      <BottomNav
        activeTab={role === 'admin' ? adminTab : role === 'customer' ? customerTab : driverTab}
        setActiveTab={handleTabChange}
        role={role}
        onOpenChat={() => setIsChatOpen(true)}
        onOpenNotifications={() => setIsNotificationOpen(true)}
      />
    </div>
  );
};

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <NativeBackProvider>
          <AdminPinProvider>
            <MainAppContent />
          </AdminPinProvider>
        </NativeBackProvider>
      </AuthProvider>
    </ToastProvider>
  );
}
