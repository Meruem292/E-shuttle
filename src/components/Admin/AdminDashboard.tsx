import React, { useEffect, useState } from 'react';
import {
  collection,
  doc,
  updateDoc,
  setDoc,
  getDoc,
  deleteDoc,
  serverTimestamp,
  onSnapshot,
} from 'firebase/firestore';
import { updatePassword, EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { auth, db } from '../../firebase/config';
import { useAuth, sanitizeFirestoreData } from '../../contexts/AuthContext';
import { AdminSettings, DriverProfile, UserProfile, Booking } from '../../types';
import { DEFAULT_FARE_SETTINGS } from '../../constants/fare';
import { EBikeManagement } from './EBikeManagement';
import { AdminEBikeMap } from './AdminEBikeMap';
import { StationManagement } from './StationManagement';
import { ZoneManagement } from './ZoneManagement';
import ActivityLogsView from './ActivityLogsView';
import { AdminTutorialModal } from './AdminTutorialModal';
import { listenToOperationalZones } from '../../services/zoneService';
import { OperationalZone } from '../../types';
import { pairDriverRfidCard, subscribeToAdminRegistrationRfid } from '../../services/ebikeService';
import { useBackHandler } from '../../contexts/NativeBackContext';
import { useAdminPin } from '../../contexts/AdminPinContext';
import { useToast } from '../../contexts/ToastContext';
import { AdminPinSettingsCard } from './AdminPinSettingsCard';
import { PasswordManagementCard } from '../Common/PasswordManagementCard';
import { ChatDrawer } from '../Common/ChatDrawer';
import officialLogo from '../../images/official_logo.jpg';
import { sanitizeVehicleInfo } from '../../utils/sanitizeVehicle';
import {
  isValidEmail,
  getEmailValidationError,
  isValidPhoneNumber,
  getPhoneValidationError,
  formatPhoneNumber,
  isValidDriverLicense,
  getDriverLicenseValidationError,
  formatDriverLicense,
  isValidFullName,
  getFullNameValidationError,
  formatFullName,
  isValidRfidUid,
  getRfidValidationError,
  formatRfidUid,
} from '../../utils/validation';
import { verifyDriverLicenseImage, LicenseVerificationResult } from '../../services/licenseVerificationService';
import { FaqAboutModal } from '../Common/FaqAboutModal';
import { NotificationBellButton } from '../Common/NotificationBellButton';
import {
  IncidentTicket,
  subscribeToTickets,
  updateTicketStatus,
  issueTicketWarning,
  getOrCreateTicketChatChannel,
  resolveReportedTarget,
  INCIDENT_CATEGORIES,
} from '../../services/ticketService';
import {
  subscribeToUserChannels,
  getOrCreateChannel,
  archiveChatChannel,
  ChatChannel,
} from '../../services/chatService';
import { logActivity } from '../../services/activityLogService';
import { addAppNotification } from '../../services/notificationService';
import {
  LogOut,
  HelpCircle,
  CheckCircle,
  AlertCircle,
  XCircle,
  Ban,
  Save,
  Users,
  User,
  Route,
  Cpu,
  CreditCard,
  Search,
  MapPin,
  Eye,
  ChevronRight,
  UserCheck,
  Settings,
  Layers,
  LayoutDashboard,
  Landmark,
  ShieldAlert,
  AlertTriangle,
  MessageSquare,
  Headphones,
  Upload,
  Image as ImageIcon,
  Database,
  Key,
  Trash2,
  EyeOff,
  ExternalLink,
  FileCode,
  CheckCircle2,
  Globe,
  Lock,
  ShieldCheck,
  UserCog,
  BookOpen,
  Sparkles,
  GraduationCap,
  Plus,
  ClipboardList,
  AlertOctagon,
  Check,
  Bike,
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
} from 'lucide-react';
import { useAppLogo, markLogoUrlAsFailed, officialLogoFallback } from '../../services/logoService';
import { uploadLogoToFirebaseStorage, convertFileToBase64 } from '../../services/firebaseStorageService';

export interface AdminDashboardProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
}

const AdminDashboardContent: React.FC<AdminDashboardProps> = ({
  activeTab,
  setActiveTab,
}) => {
  const { role, logout, currentUser, userProfile, refreshProfile } = useAuth();
  const { promptAdminPin } = useAdminPin();
  const toast = useToast();

  // Admin Profile State
  const [profileFullName, setProfileFullName] = useState<string>('');
  const [profileEmail, setProfileEmail] = useState<string>('');
  const [profileUsername, setProfileUsername] = useState<string>('');
  const [profilePhone, setProfilePhone] = useState<string>('');
  const [showHeaderInfo, setShowHeaderInfo] = useState<boolean>(false);
  const [profileSaving, setProfileSaving] = useState<boolean>(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Sync profile state when userProfile loads or changes
  useEffect(() => {
    if (userProfile) {
      setProfileFullName(userProfile.fullName || 'Platform Administrator');
      setProfileEmail(userProfile.email || currentUser?.email || 'admin@eshuttle.com');
      setProfileUsername(userProfile.username || 'admin');
      setProfilePhone(userProfile.phone || '+63 917 000 0000');
    } else if (currentUser) {
      setProfileEmail(currentUser.email || 'admin@eshuttle.com');
      setProfileUsername('admin');
    }
  }, [userProfile, currentUser]);

  const handleSaveAdminProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setProfileSaving(true);
    setProfileMsg(null);

    try {
      const cleanUsername = profileUsername.trim().toLowerCase() || 'admin';
      const cleanFullName = profileFullName.trim() || 'Platform Administrator';
      const cleanPhone = profilePhone.trim();

      if (cleanPhone) {
        const phoneErr = getPhoneValidationError(cleanPhone);
        if (phoneErr) {
          setProfileMsg({ type: 'error', text: phoneErr });
          toast.warning(phoneErr);
          return;
        }
      }

      const userDocRef = doc(db, 'users', currentUser.uid);
      const updatedData = {
        fullName: cleanFullName,
        username: cleanUsername,
        phone: cleanPhone,
        updatedAt: serverTimestamp(),
      };

      await updateDoc(userDocRef, updatedData);
      if (refreshProfile) await refreshProfile();

      logActivity({
        action: 'UPDATE',
        actionLabel: 'Updated Admin Profile',
        entityType: 'ADMIN',
        entityId: currentUser.uid,
        entityName: cleanFullName,
        summary: `Administrator profile updated (Username: @${cleanUsername}, Name: "${cleanFullName}")`,
        details: {
          summary: 'Platform administrator profile modified in database',
          before: {
            fullName: userProfile?.fullName,
            username: userProfile?.username,
            phone: userProfile?.phone,
          },
          after: {
            fullName: cleanFullName,
            username: cleanUsername,
            phone: cleanPhone,
          },
        },
        performedBy: {
          uid: currentUser.uid,
          name: cleanFullName,
          email: currentUser.email || undefined,
          role: 'admin',
        },
        severity: 'info',
      }).catch(() => {});

      const successMsg = `Admin profile updated! You can now log in using username: ${cleanUsername}`;
      setProfileMsg({
        type: 'success',
        text: successMsg,
      });
      toast.success(successMsg);
    } catch (err: any) {
      console.error('Failed to update admin profile:', err);
      const errMsg = err?.message || 'Failed to update admin profile.';
      setProfileMsg({ type: 'error', text: errMsg });
      toast.error(errMsg);
    } finally {
      setProfileSaving(false);
    }
  };

  // Change Password State
  const [currentPass, setCurrentPass] = useState<string>('');
  const [newPass, setNewPass] = useState<string>('');
  const [confirmPass, setConfirmPass] = useState<string>('');
  const [showCurrentPass, setShowCurrentPass] = useState<boolean>(false);
  const [showNewPass, setShowNewPass] = useState<boolean>(false);
  const [passChanging, setPassChanging] = useState<boolean>(false);
  const [passMsg, setPassMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const handleChangeAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !currentUser.email) return;

    if (newPass.length < 6) {
      const err = 'New password must be at least 6 characters long.';
      setPassMsg({ type: 'error', text: err });
      toast.warning(err);
      return;
    }

    if (newPass !== confirmPass) {
      const err = 'New password and confirmation do not match.';
      setPassMsg({ type: 'error', text: err });
      toast.warning(err);
      return;
    }

    promptAdminPin({
      title: 'Authorize Master Password Change',
      actionDescription: 'Enter Secret PIN to authorize changing administrator master login password',
      severity: 'danger',
      onConfirm: async () => {
        setPassChanging(true);
        setPassMsg(null);

        try {
          const credential = EmailAuthProvider.credential(currentUser.email!, currentPass);
          await reauthenticateWithCredential(currentUser, credential);
          await updatePassword(currentUser, newPass);

          logActivity({
            action: 'UPDATE',
            actionLabel: 'Changed Admin Password',
            entityType: 'ADMIN',
            entityId: currentUser.uid,
            entityName: userProfile?.fullName || currentUser.email || 'Admin',
            summary: `Administrator "${currentUser.email}" successfully updated account password`,
            details: {
              summary: 'Security credentials modified for administrator account',
            },
            performedBy: {
              uid: currentUser.uid,
              name: userProfile?.fullName || 'Platform Administrator',
              email: currentUser.email,
              role: 'admin',
            },
            severity: 'warning',
          }).catch(() => {});

          setPassMsg({ type: 'success', text: 'Admin password changed successfully!' });
          toast.success('Admin password changed successfully!');
          setCurrentPass('');
          setNewPass('');
          setConfirmPass('');
        } catch (err: any) {
          console.error('Change password failed:', err);
          let errorText = 'Failed to change password.';
          if (err?.code === 'auth/wrong-password' || err?.code === 'auth/invalid-credential') {
            errorText = 'Current password is incorrect. Please verify and try again.';
          } else if (err?.code === 'auth/requires-recent-login') {
            errorText = 'Session expired. Please log out and sign in again to update password.';
          } else if (err?.message) {
            errorText = err.message;
          }
          setPassMsg({ type: 'error', text: errorText });
          toast.error(errorText);
        } finally {
          setPassChanging(false);
        }
      },
    });
  };

  if (role !== 'admin') {
    return (
      <div className="h-full w-full bg-[#E3F2FD] flex flex-col items-center justify-center p-6 text-center space-y-3">
        <div className="w-12 h-12 bg-rose-50 border-2 border-rose-500 rounded-full flex items-center justify-center text-rose-600 font-black text-xs uppercase">
          DENIED
        </div>
        <h2 className="text-lg font-black text-[#0D47A1]">Access Restricted</h2>
        <p className="text-xs text-slate-600 max-w-sm font-medium">
          You do not have administrative privileges to view this portal.
        </p>
        <button
          onClick={logout}
          aria-label="Log Out Account"
          className="px-4 py-2 bg-[#2196F3] hover:bg-[#1E88E5] text-xs font-black text-white rounded-xl uppercase tracking-wider"
        >
          Return to Sign In
        </button>
      </div>
    );
  }

  // State
  const [customers, setCustomers] = useState<UserProfile[]>([]);
  const [drivers, setDrivers] = useState<DriverProfile[]>([]);
  const [zones, setZones] = useState<OperationalZone[]>([]);
  const [allBookings, setAllBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Settings state
  const [fareSettings, setFareSettings] = useState<AdminSettings>(DEFAULT_FARE_SETTINGS);
  const [settingsSaving, setSettingsSaving] = useState<boolean>(false);
  const [settingsSuccess, setSettingsSuccess] = useState<boolean>(false);

  // Logo & Firebase Storage Upload State
  const { logoUrl: activeAppLogo, isCustomLogo } = useAppLogo();
  const [logoUploading, setLogoUploading] = useState<boolean>(false);
  const [logoSuccessMsg, setLogoSuccessMsg] = useState<string | null>(null);
  const [logoErrorMsg, setLogoErrorMsg] = useState<string | null>(null);

  // Handle Logo Image Upload (Firebase Storage with Base64 fallback)
  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLogoUploading(true);
    setLogoSuccessMsg(null);
    setLogoErrorMsg(null);

    try {
      const res = await uploadLogoToFirebaseStorage(file);
      let finalLogoUrl = '';

      if (res.success && res.url) {
        finalLogoUrl = res.url;
        const successMsg = res.storageType === 'firebase'
          ? 'Logo uploaded successfully to Firebase Storage!'
          : 'Logo uploaded and saved successfully!';
        setLogoSuccessMsg(successMsg);
        toast.success(successMsg);
      } else {
        const errorMsg = res.error || 'Failed to upload logo image.';
        setLogoErrorMsg(errorMsg);
        toast.error(errorMsg);
        return;
      }

      const updatedSettings = {
        ...fareSettings,
        appLogoUrl: finalLogoUrl,
        updatedAt: serverTimestamp(),
      };

      setFareSettings(updatedSettings);

      // Instantly persist to Firestore
      await setDoc(doc(db, 'adminSettings', 'default'), updatedSettings);

      logActivity({
        action: 'SETTINGS_UPDATE',
        actionLabel: 'Updated Application Logo',
        entityType: 'SETTINGS',
        entityId: 'default',
        entityName: 'App Branding Logo',
        summary: 'Administrator uploaded and configured new application branding logo',
        details: {
          summary: 'Application branding logo URL updated in system settings',
          after: { appLogoUrl: finalLogoUrl },
        },
        performedBy: {
          uid: currentUser?.uid || 'admin',
          name: userProfile?.fullName || 'Platform Administrator',
          email: currentUser?.email || undefined,
          role: 'admin',
        },
        severity: 'info',
      }).catch(() => {});
    } catch (err: any) {
      console.error('Error uploading logo:', err);
      const errMsg = err?.message || 'Failed to process image file.';
      setLogoErrorMsg(errMsg);
      toast.error(errMsg);
    } finally {
      setLogoUploading(false);
      e.target.value = '';
    }
  };

  // Reset Logo back to Default (Protected by Secret PIN)
  const handleResetLogo = () => {
    promptAdminPin({
      title: 'Authorize App Logo Reset',
      actionDescription: 'Enter Secret PIN to reset the application branding back to default official asset',
      severity: 'warning',
      onConfirm: async () => {
        setLogoUploading(true);
        setLogoErrorMsg(null);
        try {
          const updatedSettings = {
            ...fareSettings,
            appLogoUrl: '',
            updatedAt: serverTimestamp(),
          };
          setFareSettings(updatedSettings);
          await setDoc(doc(db, 'adminSettings', 'default'), updatedSettings);

          logActivity({
            action: 'SETTINGS_UPDATE',
            actionLabel: 'Reset Application Logo',
            entityType: 'SETTINGS',
            entityId: 'default',
            entityName: 'App Branding Logo',
            summary: 'Administrator restored application branding logo to default official asset',
            details: {
              summary: 'Application branding logo reset to default system asset with Secret PIN authorization',
            },
            performedBy: {
              uid: currentUser?.uid || 'admin',
              name: userProfile?.fullName || 'Platform Administrator',
              email: currentUser?.email || undefined,
              role: 'admin',
            },
            severity: 'info',
          }).catch(() => {});

          setLogoSuccessMsg('Logo reset to default official logo.');
          toast.success('Logo reset to default official logo.');
        } catch (err: any) {
          console.error('Failed to reset logo:', err);
          const errMsg = err?.message || 'Failed to reset logo.';
          setLogoErrorMsg(errMsg);
          toast.error(errMsg);
        } finally {
          setLogoUploading(false);
        }
        setTimeout(() => setLogoSuccessMsg(null), 3000);
      },
    });
  };

  // RFID Pairing Modal State
  const [rfidModalDriver, setRfidModalDriver] = useState<DriverProfile | null>(null);
  const [modalRfidInput, setModalRfidInput] = useState('');
  const [modalRfidError, setModalRfidError] = useState<string | null>(null);
  const [modalPairing, setModalPairing] = useState(false);
  const [modalSuccessMsg, setModalSuccessMsg] = useState('');
  const [targetRfidDriverId, setTargetRfidDriverId] = useState<string | null>(null);
  const [ebikeSubTab, setEbikeSubTab] = useState<'shuttles' | 'rfid' | 'simulator' | 'esp32_code'>('shuttles');
  const [latestScannedRfid, setLatestScannedRfid] = useState<{ rfidUid: string; scannedAt?: string } | null>(null);

  // Suspension Modal State
  const [suspendModalData, setSuspendModalData] = useState<{
    type: 'customer' | 'driver';
    id: string;
    name: string;
  } | null>(null);
  const [suspensionDurationChoice, setSuspensionDurationChoice] = useState<'1_day' | '3_days' | 'other'>('1_day');
  const [customSuspensionDays, setCustomSuspensionDays] = useState<number>(7);
  const [suspensionReason, setSuspensionReason] = useState<string>('');

  // Detail View Modals
  const [selectedCustomer, setSelectedCustomer] = useState<UserProfile | null>(null);
  const [selectedDriverModal, setSelectedDriverModal] = useState<DriverProfile | null>(null);
  const [selectedBookingModal, setSelectedBookingModal] = useState<Booking | null>(null);
  const [licensePreviewUrl, setLicensePreviewUrl] = useState<string | null>(null);
  const [adminOcrScanning, setAdminOcrScanning] = useState(false);
  const [adminOcrProgress, setAdminOcrProgress] = useState(0);
  const [adminOcrResult, setAdminOcrResult] = useState<LicenseVerificationResult | null>(null);

  // Incident Tickets & Support Channels State
  const [supportChannels, setSupportChannels] = useState<ChatChannel[]>([]);
  const [incidentTickets, setIncidentTickets] = useState<IncidentTicket[]>([]);
  const [ticketStatusFilter, setTicketStatusFilter] = useState<string>('active');
  const [selectedTicketChannelId, setSelectedTicketChannelId] = useState<string | null>(null);
  const [directChatTarget, setDirectChatTarget] = useState<{ id: string; name: string; role: 'customer' | 'driver' | 'admin' } | null>(null);
  const [isSupportChatsModalOpen, setIsSupportChatsModalOpen] = useState<boolean>(false);
  const [isHelpdeskExpanded, setIsHelpdeskExpanded] = useState<boolean>(true);
  const [helpdeskViewTab, setHelpdeskViewTab] = useState<'active' | 'archived'>('active');
  const [helpdeskPage, setHelpdeskPage] = useState<number>(1);
  const HELPDESK_PAGE_SIZE = 4;
  const AUTO_ARCHIVE_MS = 3 * 24 * 60 * 60 * 1000; // Auto-archive read chats inactive for > 3 days

  const isSupportChannelArchived = React.useCallback(
    (c: ChatChannel): boolean => {
      if (c.archived === true) return true;
      if (c.sessionStatus === 'ended') return true;
      if (c.lastMessage?.includes('🔒 Session Ended') || c.lastMessage?.includes('🔒 [SESSION ENDED]')) {
        return true;
      }

      // Check if channel is linked to tickets and all tickets for this reporter/channel are resolved/dismissed
      const participantUid = c.id.replace(/^ua_|^da_/, '');
      const matchingTickets = incidentTickets.filter(
        (t) => t.channelId === c.id || (participantUid && t.reporterId === participantUid)
      );
      if (matchingTickets.length > 0) {
        const hasActiveTicket = matchingTickets.some(
          (t) => t.status === 'open' || t.status === 'in_progress'
        );
        const hasClosedTicket = matchingTickets.some(
          (t) => t.status === 'resolved' || t.status === 'closed' || t.status === 'dismissed'
        );
        if (!hasActiveTicket && hasClosedTicket && c.archived !== false) {
          return true;
        }
      }

      // Auto-archive read conversations inactive for > 3 days
      const unread = c.unreadCounts?.['admin'] || 0;
      const lastActiveTime = new Date(c.updatedAt || c.lastMessageTime || 0).getTime();
      if (unread === 0 && lastActiveTime > 0 && Date.now() - lastActiveTime > AUTO_ARCHIVE_MS) {
        return true;
      }

      return false;
    },
    [incidentTickets, AUTO_ARCHIVE_MS]
  );
  const [adminWarningModal, setAdminWarningModal] = useState<{
    ticket: IncidentTicket;
    reason: string;
    selectedTargetId: string;
  } | null>(null);
  const [isSubmittingAdminWarning, setIsSubmittingAdminWarning] = useState<boolean>(false);
  const [adminResolutionModal, setAdminResolutionModal] = useState<{
    ticket: IncidentTicket;
    status: 'resolved' | 'dismissed';
    note: string;
  } | null>(null);
  const [isSubmittingResolution, setIsSubmittingResolution] = useState<boolean>(false);
  const [isFaqOpen, setIsFaqOpen] = useState<boolean>(false);
  const [isTutorialOpen, setIsTutorialOpen] = useState<boolean>(false);
  const [tutorialInitialStep, setTutorialInitialStep] = useState<number>(0);
  const [isTutorialBannerDismissed, setIsTutorialBannerDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('admin_tutorial_banner_dismissed') === 'true';
    } catch {
      return false;
    }
  });

  const [managingAccount, setManagingAccount] = useState<{
    type: 'driver' | 'customer' | 'admin';
    id: string;
  } | null>(null);
  const [managingTicketId, setManagingTicketId] = useState<string | null>(null);
  const [showAccountFilterDrawer, setShowAccountFilterDrawer] = useState<boolean>(false);
  const [selectedPerformanceDay, setSelectedPerformanceDay] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [filterRidesByPerformanceDay, setFilterRidesByPerformanceDay] = useState<boolean>(false);
  const [driverModalDayFilter, setDriverModalDayFilter] = useState<string>('ALL');

  // Native Back Button Handlers for Admin Modals
  useBackHandler(
    managingAccount !== null,
    () => {
      setManagingAccount(null);
      return true;
    },
    22,
    'admin-manage-account-drawer'
  );

  useBackHandler(
    managingTicketId !== null,
    () => {
      setManagingTicketId(null);
      return true;
    },
    22,
    'admin-manage-ticket-drawer'
  );

  useBackHandler(
    showAccountFilterDrawer,
    () => {
      setShowAccountFilterDrawer(false);
      return true;
    },
    21,
    'admin-account-filter-drawer'
  );

  useBackHandler(
    rfidModalDriver !== null,
    () => {
      setRfidModalDriver(null);
      setModalRfidInput('');
      setModalSuccessMsg('');
      return true;
    },
    25,
    'admin-rfid-modal'
  );

  useBackHandler(
    selectedBookingModal !== null,
    () => {
      setSelectedBookingModal(null);
      return true;
    },
    20,
    'admin-booking-modal'
  );

  useBackHandler(
    licensePreviewUrl !== null,
    () => {
      setLicensePreviewUrl(null);
      return true;
    },
    30,
    'admin-license-preview-modal'
  );

  useBackHandler(
    selectedDriverModal !== null,
    () => {
      setSelectedDriverModal(null);
      return true;
    },
    20,
    'admin-driver-modal'
  );

  useBackHandler(
    selectedCustomer !== null,
    () => {
      setSelectedCustomer(null);
      return true;
    },
    20,
    'admin-customer-modal'
  );

  useBackHandler(
    ebikeSubTab !== 'shuttles',
    () => {
      setEbikeSubTab('shuttles');
      return true;
    },
    15,
    'admin-ebike-subtab'
  );

  // Filters & Search
  const [userTabRole, setUserTabRole] = useState<'ALL' | 'CUSTOMERS' | 'DRIVERS' | 'PENDING' | 'ADMINS'>('ALL');
  const [accountSearch, setAccountSearch] = useState('');
  const [accountStatusFilter, setAccountStatusFilter] = useState<string>('ALL');
  const [rideStatusFilter, setRideStatusFilter] = useState<string>('ALL');
  const [rideSearch, setRideSearch] = useState('');

  // Account CRUD Management State (Passenger, Driver)
  const [showCreateAccountModal, setShowCreateAccountModal] = useState(false);
  const [createRole, setCreateRole] = useState<'customer' | 'driver'>('customer');
  const [createFullName, setCreateFullName] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createPhone, setCreatePhone] = useState('');
  const [createUsername, setCreateUsername] = useState('');
  const [createVehicleInfo, setCreateVehicleInfo] = useState('');
  const [createZoneId, setCreateZoneId] = useState('');
  const [createLicenseNumber, setCreateLicenseNumber] = useState('');
  const [createRfidUid, setCreateRfidUid] = useState('');
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Account Deletion State
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<{
    id: string;
    name: string;
    role: 'customer' | 'driver' | 'admin';
    email?: string;
  } | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Back handlers for CRUD modals
  useBackHandler(
    showCreateAccountModal,
    () => {
      setShowCreateAccountModal(false);
      setCreateError(null);
      return true;
    },
    22,
    'admin-create-account-modal'
  );

  useBackHandler(
    deleteConfirmTarget !== null,
    () => {
      setDeleteConfirmTarget(null);
      return true;
    },
    24,
    'admin-delete-account-modal'
  );

  // Handler: Confirm Account Suspension with Duration Choices, Reason & Admin PIN
  const handleConfirmSuspension = () => {
    if (!suspendModalData) return;
    if (!suspendModalData.id) {
      toast.error('Please select the reported driver account to suspend.');
      return;
    }
    const reasonText = suspensionReason.trim();
    if (!reasonText) {
      toast.error('Please enter a reason why this account is being suspended.');
      return;
    }
    const { type, id, name } = suspendModalData;

    let days = 1;
    if (suspensionDurationChoice === '1_day') days = 1;
    else if (suspensionDurationChoice === '3_days') days = 3;
    else days = customSuspensionDays;

    const suspendedUntil = days > 0 ? Date.now() + days * 24 * 60 * 60 * 1000 : 0;

    promptAdminPin({
      title: `Authorize Account Suspension (${days > 0 ? `${days} Day(s)` : 'Permanent'})`,
      actionDescription: `Enter Action PIN to suspend ${type} "${name}" for ${days > 0 ? `${days} days` : 'indefinite time'}. Reason: ${reasonText}`,
      entityName: `${name} (${type})`,
      severity: 'danger',
      onConfirm: async () => {
        try {
          if (type === 'customer') {
            await updateDoc(doc(db, 'users', id), {
              accountStatus: 'SUSPENDED',
              suspendedUntil,
              suspensionReason: reasonText,
              updatedAt: serverTimestamp(),
            });
            if (selectedCustomer && selectedCustomer.uid === id) {
              setSelectedCustomer({ ...selectedCustomer, accountStatus: 'SUSPENDED', suspendedUntil, suspensionReason: reasonText });
            }
            logActivity({
              action: 'STATUS_CHANGE',
              actionLabel: 'User Suspended',
              entityType: 'USER',
              entityId: id,
              entityName: name,
              summary: `User "${name}" suspended for ${days > 0 ? `${days} days` : 'indefinite time'} — Reason: ${reasonText}`,
              details: {
                summary: `Admin applied temporary account suspension with ACTION PIN authorization`,
                metadata: { suspendedUntil, days, suspensionReason: reasonText },
              },
              performedBy: {
                uid: currentUser?.uid || 'admin',
                name: userProfile?.fullName || 'Platform Administrator',
                email: currentUser?.email || undefined,
                role: 'admin',
              },
              severity: 'danger',
            }).catch(() => {});

            // Notify customer of suspension
            addAppNotification(
              {
                title: `⛔ Account Suspended (${days > 0 ? `${days} Day(s)` : 'Indefinite'})`,
                message: `Your E-Shuttle account has been suspended by an Administrator for ${
                  days > 0 ? `${days} day(s)` : 'an indefinite duration'
                }. Reason: ${reasonText}`,
                type: 'warning',
                meta: {
                  userId: id,
                  accountStatus: 'SUSPENDED',
                  suspendedUntil,
                  suspensionReason: reasonText,
                },
              },
              id
            );

            toast.success(`User "${name}" suspended for ${days > 0 ? `${days} days` : 'indefinite time'}.`);
          } else {
            await updateDoc(doc(db, 'drivers', id), {
              accountStatus: 'SUSPENDED',
              suspendedUntil,
              suspensionReason: reasonText,
              updatedAt: serverTimestamp(),
            });
            if (selectedDriverModal && selectedDriverModal.uid === id) {
              setSelectedDriverModal({ ...selectedDriverModal, accountStatus: 'SUSPENDED', suspendedUntil, suspensionReason: reasonText });
            }
            logActivity({
              action: 'STATUS_CHANGE',
              actionLabel: 'Driver Suspended',
              entityType: 'DRIVER',
              entityId: id,
              entityName: name,
              summary: `Driver "${name}" suspended for ${days > 0 ? `${days} days` : 'indefinite time'} — Reason: ${reasonText}`,
              details: {
                summary: `Admin applied temporary driver suspension with ACTION PIN authorization`,
                metadata: { suspendedUntil, days, suspensionReason: reasonText },
              },
              performedBy: {
                uid: currentUser?.uid || 'admin',
                name: userProfile?.fullName || 'Platform Administrator',
                email: currentUser?.email || undefined,
                role: 'admin',
              },
              severity: 'danger',
            }).catch(() => {});

            // Notify driver of suspension
            addAppNotification(
              {
                title: `⛔ Driver Account Suspended (${days > 0 ? `${days} Day(s)` : 'Indefinite'})`,
                message: `Your E-Shuttle driver account has been suspended by an Administrator for ${
                  days > 0 ? `${days} day(s)` : 'an indefinite duration'
                }. Reason: ${reasonText}`,
                type: 'warning',
                meta: {
                  driverId: id,
                  accountStatus: 'SUSPENDED',
                  suspendedUntil,
                  suspensionReason: reasonText,
                },
              },
              id
            );

            toast.success(`Driver "${name}" suspended for ${days > 0 ? `${days} days` : 'indefinite time'}.`);
          }
          setSuspendModalData(null);
          setSuspensionReason('');
        } catch (err: any) {
          console.error('Error suspending account:', err);
          toast.error(err?.message || 'Error suspending account');
        }
      },
    });
  };

  // Handler: Delete Account with Audit Logging & Secret PIN
  const handleDeleteAccount = () => {
    if (!deleteConfirmTarget) return;
    const target = deleteConfirmTarget;

    promptAdminPin({
      title: `Authorize Delete ${target.role.toUpperCase()} Account`,
      actionDescription: `Enter Secret PIN to permanently delete ${target.role} account "${target.name}" from database records`,
      entityName: `${target.name} (${target.role})`,
      severity: 'danger',
      onConfirm: async () => {
        setDeletingAccount(true);
        const { id, name, role: targetRole, email } = target;

        try {
          if (targetRole === 'driver') {
            await deleteDoc(doc(db, 'drivers', id));
          } else {
            await deleteDoc(doc(db, 'users', id));
          }

          if (selectedCustomer?.uid === id) setSelectedCustomer(null);
          if (selectedDriverModal?.uid === id) setSelectedDriverModal(null);

          logActivity({
            action: 'DELETE',
            actionLabel: `Deleted ${targetRole.toUpperCase()} Account`,
            entityType: targetRole === 'driver' ? 'DRIVER' : targetRole === 'admin' ? 'ADMIN' : 'USER',
            entityId: id,
            entityName: name,
            summary: `Administrator permanently deleted ${targetRole} account "${name}" (${email || id})`,
            details: {
              summary: `Account deleted from database records by administrator with Secret PIN authorization`,
              metadata: { id, name, role: targetRole, email },
            },
            performedBy: {
              uid: currentUser?.uid || 'admin',
              name: userProfile?.fullName || 'Platform Administrator',
              email: currentUser?.email || undefined,
              role: 'admin',
            },
            severity: 'danger',
          }).catch(() => {});

          toast.success(`Account "${name}" (${targetRole}) permanently deleted.`);
          setDeleteConfirmTarget(null);
        } catch (err: any) {
          console.error('Failed to delete account:', err);
          const errMsg = 'Failed to delete account: ' + (err?.message || 'Error occurred');
          toast.error(errMsg);
        } finally {
          setDeletingAccount(false);
        }
      },
    });
  };

  // Handler: Create Account with Audit Logging
  const handleCreateAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createFullName.trim() || !createEmail.trim()) {
      const err = 'Full name and email are required.';
      setCreateError(err);
      toast.warning(err);
      return;
    }

    const nameErr = getFullNameValidationError(createFullName.trim());
    if (nameErr) {
      setCreateError(nameErr);
      toast.warning(nameErr);
      return;
    }

    const emailFormatErr = getEmailValidationError(createEmail.trim());
    if (emailFormatErr) {
      setCreateError(emailFormatErr);
      toast.warning(emailFormatErr);
      return;
    }

    if (createPhone.trim()) {
      const phoneErr = getPhoneValidationError(createPhone.trim());
      if (phoneErr) {
        setCreateError(phoneErr);
        toast.warning(phoneErr);
        return;
      }
    }

    if (createRole === 'driver') {
      if (!createLicenseNumber.trim()) {
        const err = "Driver's License Number is required for driver accounts.";
        setCreateError(err);
        toast.warning(err);
        return;
      }
      const licenseErr = getDriverLicenseValidationError(createLicenseNumber.trim());
      if (licenseErr) {
        setCreateError(licenseErr);
        toast.warning(licenseErr);
        return;
      }
      if (createRfidUid.trim()) {
        const rfidErr = getRfidValidationError(createRfidUid.trim());
        if (rfidErr) {
          setCreateError(rfidErr);
          toast.warning(rfidErr);
          return;
        }
      }
    }

    setCreatingAccount(true);
    setCreateError(null);

    try {
      const newUid = 'acc_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);

      if (createRole === 'driver') {
        const selectedZone = zones.find((z) => z.id === createZoneId);
        const driverDoc: DriverProfile = {
          uid: newUid,
          fullName: createFullName.trim(),
          email: createEmail.trim().toLowerCase(),
          phone: createPhone.trim() || '+63 900 000 0000',
          role: 'driver',
          accountStatus: 'APPROVED',
          availability: 'OFFLINE',
          vehicleType: 'E-Shuttle',
          vehicleInfo: createVehicleInfo.trim() || 'Official City E-Shuttle',
          driverLicenseNumber: createLicenseNumber.trim().toUpperCase(),
          zoneId: createZoneId || null,
          zoneName: selectedZone?.name || null,
          rfidCardUid: createRfidUid.trim().toUpperCase() || null,
          rating: 5.0,
          totalRides: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        await setDoc(doc(db, 'drivers', newUid), sanitizeFirestoreData(driverDoc));

        logActivity({
          action: 'CREATE',
          actionLabel: 'Created Driver Account',
          entityType: 'DRIVER',
          entityId: newUid,
          entityName: createFullName.trim(),
          summary: `Administrator provisioned new driver account for "${createFullName.trim()}" (${createEmail.trim()})`,
          details: {
            summary: 'Driver created via admin console with approved status',
            after: {
              fullName: createFullName.trim(),
              email: createEmail.trim(),
              phone: createPhone.trim(),
              zone: selectedZone?.name || 'All Zones',
              rfidCardUid: createRfidUid.trim().toUpperCase() || null,
            },
          },
          performedBy: {
            uid: currentUser?.uid || 'admin',
            name: userProfile?.fullName || 'Platform Administrator',
            email: currentUser?.email || undefined,
            role: 'admin',
          },
          severity: 'success',
        }).catch(() => {});

        toast.success(`Driver account created for "${createFullName.trim()}".`);
      } else {
        const userDoc: UserProfile = {
          uid: newUid,
          fullName: createFullName.trim(),
          email: createEmail.trim().toLowerCase(),
          phone: createPhone.trim() || '+63 900 000 0000',
          role: 'customer',
          accountStatus: 'APPROVED',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        await setDoc(doc(db, 'users', newUid), userDoc);

        logActivity({
          action: 'CREATE',
          actionLabel: 'Created User Account',
          entityType: 'USER',
          entityId: newUid,
          entityName: createFullName.trim(),
          summary: `Administrator manually created user account for "${createFullName.trim()}" (${createEmail.trim()})`,
          details: {
            summary: 'User account registered via admin dashboard',
            after: {
              fullName: createFullName.trim(),
              email: createEmail.trim(),
              phone: createPhone.trim(),
              role: 'customer',
            },
          },
          performedBy: {
            uid: currentUser?.uid || 'admin',
            name: userProfile?.fullName || 'Platform Administrator',
            email: currentUser?.email || undefined,
            role: 'admin',
          },
          severity: 'success',
        }).catch(() => {});

        toast.success(`User account created for "${createFullName.trim()}".`);
      }

      // Reset form and close
      setShowCreateAccountModal(false);
      setCreateFullName('');
      setCreateEmail('');
      setCreatePhone('');
      setCreateUsername('');
      setCreateVehicleInfo('');
      setCreateZoneId('');
      setCreateLicenseNumber('');
      setCreateRfidUid('');
    } catch (err: any) {
      console.error('Failed to create account:', err);
      const errMsg = err?.message || 'Failed to create account.';
      setCreateError(errMsg);
      toast.error(errMsg);
    } finally {
      setCreatingAccount(false);
    }
  };

  // Subscribe to live scanned RFID tags
  useEffect(() => {
    const unsubRfid = subscribeToAdminRegistrationRfid((data) => {
      if (data) {
        setLatestScannedRfid(data);
        setModalRfidInput(data.rfidUid); // AUTO-FILL live scanned RFID tag on pairing
      }
    });
    return () => unsubRfid();
  }, []);

  // Sync activeTab prop with userTabRole sub-tab filter
  useEffect(() => {
    if (activeTab === 'customers') {
      setUserTabRole('CUSTOMERS');
    } else if (activeTab === 'drivers') {
      setUserTabRole('DRIVERS');
    }
  }, [activeTab]);

  // Load Admin Data (Customers, Drivers, Bookings, Settings)
  useEffect(() => {
    if (!currentUser) return;

    // 1. Subscribe to Customers (users collection where role != 'driver')
    const unsubCustomers = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        const list: UserProfile[] = [];
        snap.forEach((d) => {
          const data = d.data();
          if (data.role !== 'driver') {
            list.push({ uid: d.id, ...data } as UserProfile);
          }
        });
        setCustomers(list);
      },
      (err) => console.error('Error fetching customers:', err)
    );

    // 2. Subscribe to Drivers
    const unsubDrivers = onSnapshot(
      collection(db, 'drivers'),
      (snap) => {
        const list: DriverProfile[] = [];
        snap.forEach((d) => list.push({ uid: d.id, ...d.data() } as DriverProfile));
        setDrivers(list);
      },
      (err) => console.error('Error fetching drivers:', err)
    );

    // 3. Subscribe to All Bookings (Active, Completed, Cancelled)
    const unsubBookings = onSnapshot(
      collection(db, 'bookings'),
      (snap) => {
        const list: Booking[] = [];
        snap.forEach((d) => {
          list.push({ id: d.id, ...d.data() } as Booking);
        });
        // Sort descending by date
        list.sort((a, b) => {
          const tA = a.createdAt?.seconds || 0;
          const tB = b.createdAt?.seconds || 0;
          return tB - tA;
        });
        setAllBookings(list);
        setLoading(false);
      },
      (err) => console.error('Error fetching bookings:', err)
    );

    // 4. Fetch Fare Settings
    getDoc(doc(db, 'adminSettings', 'default'))
      .then((snap) => {
        if (snap.exists()) {
          setFareSettings(snap.data() as AdminSettings);
        }
      })
      .catch((err) => console.error('Error fetching fare settings:', err));

    // 5. Subscribe to Operational Zones
    const unsubZones = listenToOperationalZones((zList) => {
      setZones(zList);
    });

    // 6. Subscribe to Incident Tickets & Support Channels
    const unsubTickets = subscribeToTickets('admin', 'admin', (tList) => {
      setIncidentTickets(tList);
    });

    const unsubChannels = subscribeToUserChannels('admin', 'admin', (chans) => {
      // Defense in depth: Admins only manage live helpdesk/dispatch/ticket support channels
      const helpdeskOnly = chans.filter(
        (c) =>
          c.channelType === 'user_admin' ||
          c.channelType === 'driver_admin' ||
          (c.participants?.includes('admin') && c.channelType !== 'booking' && c.channelType !== 'user_driver')
      );
      setSupportChannels(helpdeskOnly);
    });

    return () => {
      unsubCustomers();
      unsubDrivers();
      unsubBookings();
      unsubZones();
      unsubTickets();
      unsubChannels();
    };
  }, [currentUser]);

  // Handler: Update Driver Zone
  const handleUpdateDriverZone = async (driverId: string, zoneId: string) => {
    const matchedZone = zones.find((z) => z.id === zoneId);
    const targetDriver = drivers.find((d) => d.uid === driverId);
    try {
      await updateDoc(doc(db, 'drivers', driverId), {
        zoneId: zoneId || null,
        zoneName: matchedZone?.name || null,
        updatedAt: serverTimestamp(),
      });
      if (selectedDriverModal && selectedDriverModal.uid === driverId) {
        setSelectedDriverModal({
          ...selectedDriverModal,
          zoneId: zoneId || null,
          zoneName: matchedZone?.name || null,
        });
      }

      logActivity({
        action: 'UPDATE',
        actionLabel: 'Reassigned Driver Zone',
        entityType: 'DRIVER',
        entityId: driverId,
        entityName: targetDriver?.fullName || driverId,
        summary: `Driver "${targetDriver?.fullName || driverId}" zone updated to "${matchedZone?.name || 'Unassigned'}"`,
        details: {
          summary: `Driver assigned to operational coverage zone`,
          before: { zoneId: targetDriver?.zoneId, zoneName: targetDriver?.zoneName },
          after: { zoneId: zoneId || null, zoneName: matchedZone?.name || null },
        },
        severity: 'info',
      }).catch(() => {});

      addAppNotification(
        {
          title: `📍 Operational Zone Assigned: ${matchedZone?.name || 'All Zones'}`,
          message: `Administrator assigned your driver profile to operational zone "${
            matchedZone?.name || 'All Operational Zones'
          }".`,
          type: 'account',
          meta: {
            driverId,
            zoneId: zoneId || null,
            zoneName: matchedZone?.name || null,
          },
        },
        driverId
      );

      toast.success(`Driver "${targetDriver?.fullName || driverId}" assigned to ${matchedZone?.name || 'Unassigned'}.`);
    } catch (err: any) {
      console.error('Error updating driver zone:', err);
      toast.error(err?.message || 'Error updating driver zone');
    }
  };

  // Handler: Update Driver Status (Reactivation from SUSPENDED requires Security PIN)
  const handleUpdateDriverStatus = async (
    driverId: string,
    newStatus: 'APPROVED' | 'REJECTED' | 'SUSPENDED'
  ) => {
    const targetDriver = drivers.find((d) => d.uid === driverId);

    const executeStatusUpdate = async () => {
      try {
        await updateDoc(doc(db, 'drivers', driverId), {
          accountStatus: newStatus,
          ...(newStatus === 'APPROVED' ? { suspendedUntil: null, suspensionReason: null } : {}),
          updatedAt: serverTimestamp(),
        });
        if (selectedDriverModal && selectedDriverModal.uid === driverId) {
          setSelectedDriverModal({
            ...selectedDriverModal,
            accountStatus: newStatus,
            ...(newStatus === 'APPROVED' ? { suspendedUntil: null, suspensionReason: null } : {}),
          });
        }

        logActivity({
          action: 'STATUS_CHANGE',
          actionLabel: `Driver ${newStatus}`,
          entityType: 'DRIVER',
          entityId: driverId,
          entityName: targetDriver?.fullName || driverId,
          summary: `Driver "${targetDriver?.fullName || driverId}" account status changed to ${newStatus}`,
          details: {
            summary: `Admin modified driver approval state`,
            before: { accountStatus: targetDriver?.accountStatus },
            after: { accountStatus: newStatus },
          },
          severity: newStatus === 'APPROVED' ? 'success' : 'danger',
        }).catch(() => {});

        addAppNotification(
          {
            title:
              newStatus === 'APPROVED'
                ? `🎉 Driver Account Approved!`
                : newStatus === 'REJECTED'
                ? `❌ Driver Application Not Approved`
                : `⛔ Driver Account Suspended`,
            message:
              newStatus === 'APPROVED'
                ? `Congratulations ${
                    targetDriver?.fullName || 'Driver'
                  }! Your E-Shuttle driver account is now APPROVED and active. You can now go ONLINE and accept passenger pickup requests.`
                : newStatus === 'REJECTED'
                ? `Your E-Shuttle driver application was not approved by the Administrator. Please contact Admin Support for assistance.`
                : `Your E-Shuttle driver account has been suspended by the Administrator.`,
            type: newStatus === 'APPROVED' ? 'account' : 'warning',
            meta: {
              driverId,
              accountStatus: newStatus,
            },
          },
          driverId
        );

        toast.success(
          targetDriver?.accountStatus === 'SUSPENDED' && newStatus === 'APPROVED'
            ? `Driver "${targetDriver.fullName}" reactivated.`
            : `Driver status updated to ${newStatus}.`
        );
      } catch (err: any) {
        console.error('Error updating driver status:', err);
        toast.error(err?.message || 'Error updating driver status');
      }
    };

    if (targetDriver?.accountStatus === 'SUSPENDED' && newStatus === 'APPROVED') {
      promptAdminPin({
        title: 'Authorize Account Reactivation',
        actionDescription: `Enter Security PIN to reactivate driver "${targetDriver?.fullName || driverId}" and lift their suspension.`,
        entityName: `${targetDriver?.fullName || driverId} (driver)`,
        severity: 'warning',
        onConfirm: executeStatusUpdate,
      });
      return;
    }

    await executeStatusUpdate();
  };

  // Handler: Update Customer Account Status (Reactivation from SUSPENDED requires Security PIN)
  const handleUpdateCustomerStatus = async (
    userId: string,
    newStatus: 'APPROVED' | 'SUSPENDED'
  ) => {
    const targetCustomer = customers.find((c) => c.uid === userId);

    const executeStatusUpdate = async () => {
      try {
        await updateDoc(doc(db, 'users', userId), {
          accountStatus: newStatus,
          ...(newStatus === 'APPROVED' ? { suspendedUntil: null, suspensionReason: null } : {}),
          updatedAt: serverTimestamp(),
        });
        if (selectedCustomer && selectedCustomer.uid === userId) {
          setSelectedCustomer({
            ...selectedCustomer,
            accountStatus: newStatus,
            ...(newStatus === 'APPROVED' ? { suspendedUntil: null, suspensionReason: null } : {}),
          });
        }

        logActivity({
          action: 'STATUS_CHANGE',
          actionLabel: `User ${newStatus}`,
          entityType: 'USER',
          entityId: userId,
          entityName: targetCustomer?.fullName || userId,
          summary: `User "${targetCustomer?.fullName || userId}" account status changed to ${newStatus}`,
          details: {
            summary: `Admin modified customer account state`,
            before: { accountStatus: targetCustomer?.accountStatus },
            after: { accountStatus: newStatus },
          },
          severity: newStatus === 'APPROVED' ? 'success' : 'danger',
        }).catch(() => {});

        addAppNotification(
          {
            title:
              newStatus === 'APPROVED'
                ? `✅ Account Reinstated & Active`
                : `⛔ Account Suspended`,
            message:
              newStatus === 'APPROVED'
                ? `Welcome back ${
                    targetCustomer?.fullName || 'User'
                  }! Your E-Shuttle account has been reinstated by an Administrator. You can now request shuttle pickups.`
                : `Your E-Shuttle user account has been suspended by an Administrator.`,
            type: newStatus === 'APPROVED' ? 'account' : 'warning',
            meta: {
              userId,
              accountStatus: newStatus,
            },
          },
          userId
        );

        toast.success(
          targetCustomer?.accountStatus === 'SUSPENDED' && newStatus === 'APPROVED'
            ? `User "${targetCustomer.fullName}" reactivated.`
            : `User status updated to ${newStatus}.`
        );
      } catch (err: any) {
        console.error('Error updating customer status:', err);
        toast.error(err?.message || 'Error updating customer status');
      }
    };

    if (targetCustomer?.accountStatus === 'SUSPENDED' && newStatus === 'APPROVED') {
      promptAdminPin({
        title: 'Authorize Account Reactivation',
        actionDescription: `Enter Security PIN to reactivate user "${targetCustomer?.fullName || userId}" and lift their suspension.`,
        entityName: `${targetCustomer?.fullName || userId} (user)`,
        severity: 'warning',
        onConfirm: executeStatusUpdate,
      });
      return;
    }

    await executeStatusUpdate();
  };

  // Approve & Open RFID Pairing Modal
  const handleApproveAndOpenRfidModal = async (driver: DriverProfile) => {
    try {
      await updateDoc(doc(db, 'drivers', driver.uid), {
        accountStatus: 'APPROVED',
        suspendedUntil: null,
        suspensionReason: null,
        updatedAt: serverTimestamp(),
      });
      setTargetRfidDriverId(driver.uid);
      setEbikeSubTab('rfid');

      logActivity({
        action: 'STATUS_CHANGE',
        actionLabel: 'Driver Approved',
        entityType: 'DRIVER',
        entityId: driver.uid,
        entityName: driver.fullName,
        summary: `Admin approved driver application for "${driver.fullName}" and initiated RFID linking`,
        details: {
          summary: 'Driver account verified and approved by administrator',
          before: { accountStatus: driver.accountStatus },
          after: { accountStatus: 'APPROVED' },
        },
        performedBy: {
          uid: currentUser?.uid || 'admin',
          name: userProfile?.fullName || 'Platform Administrator',
          email: currentUser?.email || undefined,
          role: 'admin',
        },
        severity: 'success',
      }).catch(() => {});

      addAppNotification(
        {
          title: `🎉 Driver Account Approved!`,
          message: `Congratulations ${driver.fullName}! Your E-Shuttle driver application has been APPROVED by the Administrator. You can now go ONLINE and accept shuttle pickup requests.`,
          type: 'account',
          meta: {
            driverId: driver.uid,
            accountStatus: 'APPROVED',
          },
        },
        driver.uid
      );

      toast.success(`Driver "${driver.fullName}" approved! Ready for RFID card assignment.`);
      setRfidModalDriver({ ...driver, accountStatus: 'APPROVED' });
      setModalRfidInput(latestScannedRfid?.rfidUid || driver.rfidCardUid || '');
      setModalSuccessMsg('');
    } catch (err: any) {
      console.error('Error approving driver:', err);
      toast.error(err?.message || 'Error approving driver');
    }
  };

  // Save RFID Card from Modal
  const handleSaveRfidInModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rfidModalDriver || !modalRfidInput) return;

    const rfidErr = getRfidValidationError(modalRfidInput.trim());
    if (rfidErr) {
      setModalRfidError(rfidErr);
      toast.warning(rfidErr);
      return;
    }

    setModalRfidError(null);
    setModalPairing(true);
    setModalSuccessMsg('');

    try {
      await pairDriverRfidCard(rfidModalDriver.uid, modalRfidInput.trim().toUpperCase());
      const successText = `RFID Card [${modalRfidInput.toUpperCase()}] linked to ${rfidModalDriver.fullName}!`;
      setModalSuccessMsg(successText);
      toast.success(successText);
      setTimeout(() => {
        setRfidModalDriver(null);
        setModalSuccessMsg('');
        setModalRfidError(null);
      }, 1400);
    } catch (err: any) {
      console.error('Error pairing RFID card:', err);
      setModalRfidError('Failed to link RFID card. Please retry.');
      toast.error('Failed to link RFID card. Please retry.');
    } finally {
      setModalPairing(false);
    }
  };

  // Save Fare Settings (Protected by Secret PIN)
  const handleSaveSettings = () => {
    promptAdminPin({
      title: 'Authorize Save Dispatch Parameters',
      actionDescription: 'Enter Secret PIN to update shuttle system dispatch settings and operational rules',
      severity: 'warning',
      onConfirm: async () => {
        setSettingsSaving(true);
        setSettingsSuccess(false);

        try {
          await setDoc(doc(db, 'adminSettings', 'default'), {
            ...fareSettings,
            updatedAt: serverTimestamp(),
          });
          setSettingsSuccess(true);
          toast.success('Operational parameters and dispatch settings updated.');
          setTimeout(() => setSettingsSuccess(false), 3000);

          logActivity({
            action: 'SETTINGS_UPDATE',
            actionLabel: 'Updated Shuttle Dispatch Settings',
            entityType: 'SETTINGS',
            entityId: 'default',
            entityName: 'Operational Policy & Dispatch Settings',
            summary: `Admin updated operational parameters (Search Radius: ${fareSettings.initialSearchRadiusKm}km, Max Radius: ${fareSettings.maxServiceRadiusKm}km) - Free Shuttle Policy`,
            details: {
              summary: `Operational dispatch configuration updated (100% Free Public Shuttle)`,
              after: {
                initialSearchRadiusKm: fareSettings.initialSearchRadiusKm,
                maxServiceRadiusKm: fareSettings.maxServiceRadiusKm,
                isFreeShuttle: true,
              },
            },
            severity: 'info',
          }).catch(() => {});
        } catch (err: any) {
          console.error('Error saving settings:', err);
          toast.error(err?.message || 'Error saving settings');
        } finally {
          setSettingsSaving(false);
        }
      },
    });
  };

  // Date Formatter Helper
  const formatDate = (ts: any) => {
    if (!ts) return 'N/A';
    if (ts.seconds) return new Date(ts.seconds * 1000).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
    if (typeof ts === 'string' || typeof ts === 'number') return new Date(ts).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
    return 'N/A';
  };

  const getTimestampMs = (ts: any): number => {
    if (!ts) return 0;
    if (typeof ts.toMillis === 'function') return ts.toMillis();
    if (typeof ts.seconds === 'number') return ts.seconds * 1000;
    if (typeof ts === 'number') return ts;
    if (typeof ts === 'string') {
      const parsed = new Date(ts).getTime();
      return isNaN(parsed) ? 0 : parsed;
    }
    return 0;
  };

  const getDayKey = (ts: any): string => {
    const ms = getTimestampMs(ts);
    const d = ms > 0 ? new Date(ms) : new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const todayDayKey = getDayKey(Date.now());

  const formatDayLabel = (dayKey: string): string => {
    if (!dayKey) return 'Unknown Date';
    const [y, m, d] = dayKey.split('-').map(Number);
    if (!y || !m || !d) return dayKey;
    const dateObj = new Date(y, m - 1, d);
    const formatted = dateObj.toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    if (dayKey === todayDayKey) {
      return `Today (${formatted})`;
    }
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayKey = getDayKey(yesterday.getTime());
    if (dayKey === yesterdayKey) {
      return `Yesterday (${formatted})`;
    }
    return formatted;
  };

  const getDriverTripStats = (driverUid: string, targetDayKey: string = todayDayKey) => {
    const driverBookings = allBookings
      .filter((b) => b.driverId === driverUid)
      .sort(
        (a, b) =>
          getTimestampMs(b.completedAt || b.createdAt) -
          getTimestampMs(a.completedAt || a.createdAt)
      );

    const completedTrips = driverBookings.filter((b) => b.status === 'COMPLETED');
    const activeTrips = driverBookings.filter((b) =>
      ['DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'DRIVER_ARRIVED', 'RIDE_STARTED'].includes(b.status)
    );

    const byDayMap = new Map<
      string,
      { dayKey: string; label: string; tripsCount: number; passengersCount: number; trips: Booking[] }
    >();

    completedTrips.forEach((trip) => {
      const key = getDayKey(trip.completedAt || trip.createdAt);
      const pax = Math.max(1, Number(trip.passengerCount || 1));
      const existing = byDayMap.get(key);
      if (existing) {
        existing.tripsCount += 1;
        existing.passengersCount += pax;
        existing.trips.push(trip);
      } else {
        byDayMap.set(key, {
          dayKey: key,
          label: formatDayLabel(key),
          tripsCount: 1,
          passengersCount: pax,
          trips: [trip],
        });
      }
    });

    const dailyBreakdown = Array.from(byDayMap.values()).sort((a, b) =>
      b.dayKey.localeCompare(a.dayKey)
    );

    const todayEntry = byDayMap.get(todayDayKey);
    const todayTripsCount = todayEntry?.tripsCount || 0;
    const todayPassengersCount = todayEntry?.passengersCount || 0;
    const selectedEntry = byDayMap.get(targetDayKey);
    const selectedDayTripsCount = selectedEntry?.tripsCount || 0;
    const selectedDayPassengersCount = selectedEntry?.passengersCount || 0;
    const selectedDayTrips = selectedEntry?.trips || [];
    const totalCompletedCount = completedTrips.length;
    const totalPassengersCount = completedTrips.reduce(
      (sum, t) => sum + Math.max(1, Number(t.passengerCount || 1)),
      0
    );

    return {
      driverBookings,
      completedTrips,
      activeTrips,
      todayTripsCount,
      todayPassengersCount,
      selectedDayTripsCount,
      selectedDayPassengersCount,
      selectedDayTrips,
      totalCompletedCount,
      totalPassengersCount,
      dailyBreakdown,
    };
  };

  // Filter Computations
  const pendingDrivers = drivers.filter((d) => d.accountStatus === 'PENDING');
  const onlineDrivers = drivers.filter((d) => d.availability === 'ONLINE' || d.availability === 'BUSY');
  const activeBookings = allBookings.filter((b) =>
    ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'DRIVER_ARRIVED', 'RIDE_STARTED'].includes(b.status)
  );
  const completedBookings = allBookings.filter((b) => b.status === 'COMPLETED');

  // Build available day keys (Today + past 30 days + any historical dates with completed trips)
  const completedCountByDay = completedBookings.reduce<Record<string, number>>((acc, b) => {
    const key = getDayKey(b.completedAt || b.createdAt);
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});

  const availablePerformanceDays = (() => {
    const daySet = new Set<string>();
    const now = new Date();
    for (let i = 0; i < 30; i++) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      daySet.add(getDayKey(d.getTime()));
    }
    Object.keys(completedCountByDay).forEach((k) => daySet.add(k));
    if (selectedPerformanceDay) daySet.add(selectedPerformanceDay);
    return Array.from(daySet).sort((a, b) => b.localeCompare(a));
  })();

  // Strict separation: Filter out any drivers or admins from customer accounts
  const driverUids = new Set(drivers.map((d) => d.uid));
  const driverEmails = new Set(drivers.map((d) => d.email?.toLowerCase()).filter(Boolean));

  // Platform Administrators
  const adminsOnly = customers.filter(
    (c) => c.role === 'admin' || c.email?.toLowerCase() === 'admin@eshuttle.com'
  );

  // Filtered Administrators
  const filteredAdmins = adminsOnly.filter((a) => {
    if (userTabRole === 'PENDING') return false;
    const q = accountSearch.toLowerCase();
    const matchesSearch =
      a.fullName?.toLowerCase().includes(q) ||
      a.email?.toLowerCase().includes(q) ||
      a.username?.toLowerCase().includes(q) ||
      a.phone?.includes(q);
    return matchesSearch;
  });

  const customersOnly = customers.filter((c) => {
    if (c.role === 'driver' || c.role === 'admin') return false;
    if (c.email?.toLowerCase() === 'admin@eshuttle.com') return false;
    if (driverUids.has(c.uid)) return false;
    if (c.email && driverEmails.has(c.email.toLowerCase())) return false;
    if (c.fullName?.toLowerCase().startsWith('driver ')) return false;
    return true;
  });

  // Filtered Customers
  const filteredCustomers = customersOnly.filter((c) => {
    // Hide passengers when viewing PENDING approvals tab
    if (userTabRole === 'PENDING') return false;

    const q = accountSearch.toLowerCase();
    const matchesSearch =
      c.fullName?.toLowerCase().includes(q) ||
      c.email?.toLowerCase().includes(q) ||
      c.phone?.includes(q);

    if (!matchesSearch) return false;

    if (accountStatusFilter === 'ACTIVE' || accountStatusFilter === 'APPROVED') {
      return c.accountStatus !== 'SUSPENDED';
    }
    if (accountStatusFilter === 'SUSPENDED') {
      return c.accountStatus === 'SUSPENDED';
    }
    if (accountStatusFilter === 'ONLINE' || accountStatusFilter === 'PENDING') {
      return false;
    }
    return true;
  });

  // Filtered Drivers
  const filteredDrivers = drivers.filter((d) => {
    // If sub-tab filter is PENDING, strictly return drivers awaiting approval (accountStatus === 'PENDING')
    if (userTabRole === 'PENDING' && d.accountStatus !== 'PENDING') {
      return false;
    }

    const q = accountSearch.toLowerCase();
    const matchesSearch =
      d.fullName?.toLowerCase().includes(q) ||
      d.email?.toLowerCase().includes(q) ||
      d.phone?.includes(q) ||
      d.vehicleInfo?.toLowerCase().includes(q) ||
      d.rfidCardUid?.toLowerCase().includes(q) ||
      d.zoneName?.toLowerCase().includes(q);

    if (!matchesSearch) return false;

    if (accountStatusFilter === 'PENDING') return d.accountStatus === 'PENDING';
    if (accountStatusFilter === 'APPROVED' || accountStatusFilter === 'ACTIVE') return d.accountStatus === 'APPROVED';
    if (accountStatusFilter === 'SUSPENDED') return d.accountStatus === 'SUSPENDED';
    if (accountStatusFilter === 'ONLINE') return d.availability === 'ONLINE' || d.availability === 'BUSY';
    return true;
  });

  // Filtered Rides Log
  const filteredRides = allBookings.filter((b) => {
    if (filterRidesByPerformanceDay) {
      const rideDayKey = getDayKey(b.completedAt || b.createdAt);
      if (rideDayKey !== selectedPerformanceDay) return false;
    }

    const q = rideSearch.toLowerCase();
    const matchesSearch =
      b.customerName?.toLowerCase().includes(q) ||
      b.driverName?.toLowerCase().includes(q) ||
      b.pickup?.address?.toLowerCase().includes(q) ||
      b.destination?.address?.toLowerCase().includes(q) ||
      b.id?.toLowerCase().includes(q);

    if (!matchesSearch) return false;

    if (rideStatusFilter === 'ACTIVE') {
      return ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVING', 'DRIVER_ARRIVED', 'RIDE_STARTED'].includes(b.status);
    }
    if (rideStatusFilter === 'COMPLETED') return b.status === 'COMPLETED';
    if (rideStatusFilter === 'CANCELLED') return b.status === 'CANCELLED' || b.status === 'EXPIRED';
    return true;
  });

  // Strict tab resolution fallback to ensure contents never render blank on page refresh
  const validAdminTabs = ['dashboard', 'zones', 'stations', 'users', 'customers', 'drivers', 'rides', 'ebikes', 'incidents', 'settings', 'logs', 'audit'];
  const currentTab = activeTab === 'map' ? 'dashboard' : validAdminTabs.includes(activeTab) ? activeTab : 'dashboard';

  // Dynamic header information based on active page view
  const getPageHeaderInfo = () => {
    switch (currentTab) {
      case 'dashboard':
      case 'map':
        return {
          title: 'Dashboard',
          badge: 'OVERVIEW',
          subtitle: 'Real-time e-shuttle monitoring, pickup alerts, and trip management',
        };
      case 'logs':
      case 'audit':
        return {
          title: 'Activity History',
          badge: 'HISTORY',
          subtitle: 'See who approved drivers, added pickup stops, or updated settings',
        };
      case 'users':
      case 'customers':
      case 'drivers':
        return {
          title: 'People',
          badge: 'ACCOUNTS',
          subtitle: 'Manage users, shuttle drivers, approvals, and RFID cards',
        };
      case 'zones':
        return {
          title: 'Service Areas',
          badge: 'AREAS',
          subtitle: 'Set where shuttles can pick up and drop off users',
        };
      case 'stations':
        return {
          title: 'Pickup Stops',
          badge: 'STOPS',
          subtitle: 'Manage official pickup and drop-off stops on the map',
        };
      case 'rides':
        return {
          title: 'All Trips',
          badge: 'TRIPS',
          subtitle: 'Check current, finished, and cancelled shuttle rides',
        };
      case 'ebikes':
        return {
          title: 'Shuttles',
          badge: 'SHUTTLES',
          subtitle: 'Check shuttle status, battery, and live map location',
        };
      case 'incidents':
        return {
          title: 'Reports & Help',
          badge: 'SUPPORT',
          subtitle: 'View user and driver safety reports and help requests',
        };
      case 'settings':
        return {
          title: 'App Rules',
          badge: 'RULES',
          subtitle: 'Change how far away drivers are matched and general app rules',
        };
      case 'default':
      default:
        return {
          title: 'Home',
          badge: 'ADMIN',
          subtitle: 'Overview of users, drivers, shuttles, and live trips',
        };
    }
  };
  const pageHeader = getPageHeaderInfo();

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden bg-[#E3F2FD] text-[#0D47A1] p-3 sm:p-5 pb-36 max-w-6xl w-full mx-auto space-y-5">
      {/* Dynamic Page Title Header Bar */}
      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <img
            src={activeAppLogo}
            onError={(e) => {
              markLogoUrlAsFailed(activeAppLogo);
              (e.target as HTMLImageElement).src = officialLogoFallback;
            }}
            alt="E-Shuttle Official Logo"
            className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl object-cover border-2 border-[#0D47A1] shadow-md shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              <h1 className="text-sm sm:text-base font-black text-[#0D47A1] truncate max-w-full">
                {pageHeader.title}
              </h1>
              <button
                onClick={() => setShowHeaderInfo(!showHeaderInfo)}
                title="Explain this page"
                className="w-4 h-4 rounded-full bg-white text-[#0D47A1] font-black text-[10px] flex items-center justify-center border border-[#0D47A1]/40 hover:bg-[#0D47A1] hover:text-white transition-all shadow-xs shrink-0"
              >
                ?
              </button>
            </div>
            {showHeaderInfo && (
              <p className="text-xs text-slate-600 font-medium mt-1.5 animate-in fade-in duration-200 bg-white p-2.5 rounded-2xl border border-[#0D47A1]/20 shadow-sm max-w-lg">
                {pageHeader.subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            onClick={() => setIsSupportChatsModalOpen(true)}
            className="p-2 bg-[#0D47A1] text-white hover:bg-[#1565C0] border-2 border-[#0D47A1] rounded-xl flex items-center justify-center active:scale-95 shadow-sm transition-all relative shrink-0"
            title="Open Live Dispatch & Support Chats"
          >
            <MessageSquare className="w-4 h-4 text-white" />
            {supportChannels.filter((c) => (c.unreadCounts?.['admin'] || 0) > 0).length > 0 && (
              <span className="absolute -top-1.5 -right-1.5 px-1.5 py-0.2 bg-rose-600 text-white font-black text-[9px] rounded-full animate-bounce">
                {supportChannels.reduce((sum, c) => sum + (c.unreadCounts?.['admin'] || 0), 0) || supportChannels.length}
              </span>
            )}
          </button>

          <NotificationBellButton
            className="p-2 bg-white border-2 border-[#0D47A1] rounded-xl text-[#0D47A1] hover:bg-[#E3F2FD] transition-colors active:scale-95 shadow-sm shrink-0"
            iconClassName="w-4 h-4 text-[#0D47A1]"
          />
        </div>
      </div>

      {/* PEOPLE & REPORTS SUB-NAV */}
      {['users', 'customers', 'drivers', 'incidents'].includes(currentTab) && (
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 py-1">
          <button
            onClick={() => setActiveTab('users')}
            className={`min-h-[44px] px-3 sm:px-4 py-2 rounded-2xl font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm ${
              currentTab === 'users' || currentTab === 'customers' || currentTab === 'drivers'
                ? 'bg-[#0D47A1] text-white shadow-md'
                : 'bg-white border-2 border-[#0D47A1] text-[#0D47A1] hover:bg-[#E3F2FD]'
            }`}
          >
            <Users className="w-4 h-4 shrink-0" />
            <span className="tabular-nums">Users & Drivers ({customersOnly.length + drivers.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('incidents')}
            className={`min-h-[44px] px-3 sm:px-4 py-2 rounded-2xl font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm ${
              currentTab === 'incidents'
                ? 'bg-rose-600 text-white shadow-md'
                : 'bg-white border-2 border-rose-600 text-rose-700 hover:bg-rose-50'
            }`}
          >
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span className="tabular-nums">Reports & Help ({incidentTickets.length})</span>
          </button>
        </div>
      )}

      {/* SHUTTLES & STOPS SUB-NAV */}
      {['ebikes', 'stations', 'zones', 'rides'].includes(currentTab) && (
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 py-1">
          <button
            onClick={() => setActiveTab('ebikes')}
            className={`min-h-[44px] px-3 sm:px-4 py-2 rounded-2xl font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm ${
              currentTab === 'ebikes'
                ? 'bg-[#0D47A1] text-white shadow-md'
                : 'bg-white border-2 border-[#0D47A1] text-[#0D47A1] hover:bg-[#E3F2FD]'
            }`}
          >
            <Cpu className="w-4 h-4 shrink-0" />
            <span>Shuttles</span>
          </button>

          <button
            onClick={() => setActiveTab('stations')}
            className={`min-h-[44px] px-3 sm:px-4 py-2 rounded-2xl font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm ${
              currentTab === 'stations'
                ? 'bg-[#0D47A1] text-white shadow-md'
                : 'bg-white border-2 border-[#0D47A1] text-[#0D47A1] hover:bg-[#E3F2FD]'
            }`}
          >
            <Landmark className="w-4 h-4 shrink-0" />
            <span>Pickup Stops</span>
          </button>

          <button
            onClick={() => setActiveTab('zones')}
            className={`min-h-[44px] px-3 sm:px-4 py-2 rounded-2xl font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm ${
              currentTab === 'zones'
                ? 'bg-[#0D47A1] text-white shadow-md'
                : 'bg-white border-2 border-[#0D47A1] text-[#0D47A1] hover:bg-[#E3F2FD]'
            }`}
          >
            <Layers className="w-4 h-4 shrink-0" />
            <span>Service Areas</span>
          </button>

          <button
            onClick={() => setActiveTab('rides')}
            className={`min-h-[44px] px-3 sm:px-4 py-2 rounded-2xl font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm ${
              currentTab === 'rides'
                ? 'bg-[#0D47A1] text-white shadow-md'
                : 'bg-white border-2 border-[#0D47A1] text-[#0D47A1] hover:bg-[#E3F2FD]'
            }`}
          >
            <Route className="w-4 h-4 shrink-0" />
            <span>All Trips</span>
          </button>
        </div>
      )}

      {/* SETTINGS SUB-NAV */}
      {['settings', 'logs', 'audit'].includes(currentTab) && (
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 py-1">
          <button
            onClick={() => setActiveTab('settings')}
            className={`min-h-[44px] px-3 sm:px-4 py-2 rounded-2xl font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm ${
              currentTab === 'settings'
                ? 'bg-[#0D47A1] text-white shadow-md'
                : 'bg-white border-2 border-[#0D47A1] text-[#0D47A1] hover:bg-[#E3F2FD]'
            }`}
          >
            <Settings className="w-4 h-4 shrink-0" />
            <span>App Rules</span>
          </button>

          <button
            onClick={() => setActiveTab('logs')}
            className={`min-h-[44px] px-3 sm:px-4 py-2 rounded-2xl font-bold text-xs flex items-center gap-1.5 transition-all shadow-sm ${
              currentTab === 'logs' || currentTab === 'audit'
                ? 'bg-[#0D47A1] text-white shadow-md'
                : 'bg-white border-2 border-[#0D47A1] text-[#0D47A1] hover:bg-[#E3F2FD]'
            }`}
          >
            <ClipboardList className="w-4 h-4 shrink-0" />
            <span>Activity History</span>
          </button>
        </div>
      )}



      {/* =========================================================================
          VIEW 1: MERGED EXECUTIVE DASHBOARD & LIVE MAP
         ========================================================================= */}
      {currentTab === 'dashboard' && (
        <div className="space-y-5 animate-in fade-in duration-200">
          {/* Welcome & Simple Walkthrough Banner */}
          {!isTutorialBannerDismissed && (
            <div className="bg-gradient-to-r from-[#0D47A1] via-[#1565C0] to-[#0D47A1] text-white p-4 sm:p-5 rounded-3xl border-2 border-[#0D47A1] shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4 relative overflow-hidden">
              <div className="absolute -right-8 -bottom-8 w-40 h-40 bg-white/5 rounded-full blur-2xl pointer-events-none" />

              <div className="flex items-start sm:items-center gap-3.5 z-10">
                <div className="w-12 h-12 rounded-2xl bg-amber-400 text-slate-900 flex items-center justify-center shrink-0 shadow-lg font-black">
                  <BookOpen className="w-6 h-6" />
                </div>
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] font-black uppercase tracking-wider bg-amber-400 text-slate-900 px-2 py-0.5 rounded-full shadow-xs">
                      Quick Guide
                    </span>
                    <span className="text-xs text-blue-200 font-bold">New to the Tagaytay E-Shuttle Hub?</span>
                  </div>
                  <h2 className="text-base sm:text-lg font-black text-white">
                    Simple Walkthrough: How to Use E-Shuttle
                  </h2>
                  <p className="text-xs text-blue-100 font-medium max-w-2xl leading-relaxed">
                    Learn how to monitor active shuttles on the road, manage drivers & RFID cards, and assist users with a straightforward, step-by-step walkthrough.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0 z-10 w-full md:w-auto">
                <button
                  onClick={() => {
                    setTutorialInitialStep(0);
                    setIsTutorialOpen(true);
                  }}
                  className="flex-1 md:flex-initial px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs uppercase rounded-xl flex items-center justify-center gap-1.5 active:scale-95 shadow-md transition-all"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Start Walkthrough</span>
                </button>

                <button
                  onClick={() => {
                    setIsTutorialBannerDismissed(true);
                    try {
                      localStorage.setItem('admin_tutorial_banner_dismissed', 'true');
                    } catch {}
                  }}
                  className="px-2.5 py-2 text-blue-200 hover:text-white text-xs font-bold transition-colors"
                  title="Dismiss this onboarding banner"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Summary Stat Cards Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 sm:gap-3">
            <div
              onClick={() => {
                setUserTabRole('ALL');
                setActiveTab('users');
              }}
              title="Open Users & Drivers list"
              className="bg-white border-2 border-[#0D47A1] hover:bg-[#E3F2FD]/30 rounded-2xl p-3 sm:p-4 space-y-1 cursor-pointer transition-all shadow-md min-w-0"
            >
              <div className="flex items-center justify-between gap-1 text-slate-500">
                <span className="text-[11px] font-bold text-[#0D47A1] truncate">Users & Drivers</span>
                <Users className="w-4 h-4 text-[#0D47A1] shrink-0" />
              </div>
              <div className="text-2xl font-black text-[#0D47A1] flex flex-wrap items-baseline gap-1.5 tabular-nums">
                <span>{customersOnly.length + drivers.length}</span>
                {pendingDrivers.length > 0 && (
                  <span className="text-[10px] sm:text-xs font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-300">
                    {pendingDrivers.length} Waiting
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 font-medium truncate tabular-nums">
                {customersOnly.length} users · {drivers.length} drivers
              </p>
            </div>

            <div
              onClick={() => {
                setUserTabRole('DRIVERS');
                setActiveTab('users');
              }}
              title="Open Drivers list"
              className="bg-white border-2 border-[#0D47A1] hover:bg-[#E3F2FD]/30 rounded-2xl p-3 sm:p-4 space-y-1 cursor-pointer transition-all shadow-md min-w-0"
            >
              <div className="flex items-center justify-between gap-1 text-[#0D47A1]">
                <span className="text-[11px] font-bold text-[#0D47A1] truncate">Drivers On Duty</span>
                <Users className="w-4 h-4 text-[#0D47A1] shrink-0" />
              </div>
              <div className="text-2xl font-black text-[#0D47A1] flex flex-wrap items-baseline gap-2 tabular-nums">
                <span>{onlineDrivers.length}</span>
              </div>
              <p className="text-[11px] text-slate-500 font-semibold truncate tabular-nums">
                Out of {drivers.length} drivers
              </p>
            </div>

            <div
              onClick={() => setActiveTab('incidents')}
              title="Open Reports & Help"
              className="bg-white border-2 border-rose-500 hover:bg-rose-50/50 rounded-2xl p-3 sm:p-4 space-y-1 cursor-pointer transition-all shadow-md min-w-0"
            >
              <div className="flex items-center justify-between gap-1 text-rose-700">
                <span className="text-[11px] font-bold text-rose-800 truncate">Open Reports</span>
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
              </div>
              <div className="text-2xl font-black text-rose-700 flex flex-wrap items-baseline gap-2 tabular-nums">
                <span>{incidentTickets.length}</span>
              </div>
              <p className="text-[11px] text-rose-700 font-semibold truncate">
                Safety & help tickets
              </p>
            </div>

            <div
              onClick={() => setActiveTab('rides')}
              title="View active rides"
              className="bg-white border-2 border-[#0D47A1] hover:bg-[#E3F2FD]/30 rounded-2xl p-3 sm:p-4 space-y-1 cursor-pointer transition-all shadow-md min-w-0"
            >
              <div className="flex items-center justify-between gap-1 text-[#0D47A1]">
                <span className="text-[11px] font-bold text-[#0D47A1] truncate">Active Rides</span>
                <Route className="w-4 h-4 text-[#0D47A1] shrink-0" />
              </div>
              <div className="text-2xl font-black text-[#0D47A1] tabular-nums">{activeBookings.length}</div>
              <p className="text-[11px] text-slate-500 font-medium truncate">On the road now</p>
            </div>

            <div
              onClick={() => setActiveTab('rides')}
              title="View completed rides"
              className="col-span-2 sm:col-span-1 bg-white border-2 border-[#0D47A1] hover:bg-[#E3F2FD]/30 rounded-2xl p-3 sm:p-4 space-y-1 cursor-pointer transition-all shadow-md min-w-0"
            >
              <div className="flex items-center justify-between gap-1 text-[#0D47A1]">
                <span className="text-[11px] font-bold text-[#0D47A1] truncate">Completed Rides</span>
                <CheckCircle className="w-4 h-4 text-[#0D47A1] shrink-0" />
              </div>
              <div className="text-2xl font-black text-[#0D47A1] tabular-nums">{completedBookings.length}</div>
              <p className="text-[11px] text-slate-500 font-medium truncate">Finished rides</p>
            </div>
          </div>

          {/* INTEGRATED LIVE MAP */}
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-4 space-y-3 shadow-md overflow-hidden">
            <div className="min-w-0">
              <h2 className="text-sm font-black text-[#0D47A1] flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#0D47A1] shrink-0" />
                <span className="truncate">Live E-Shuttle & Driver Map</span>
              </h2>
              <p className="text-xs text-slate-500 font-medium mt-0.5 tabular-nums">
                See active shuttles and drivers on duty right now ({onlineDrivers.length} on duty)
              </p>
            </div>

            <AdminEBikeMap
              drivers={drivers}
              height="480px"
              onNavigateToStations={() => setActiveTab('stations')}
            />
          </div>

          {/* Live Active Rides Feed */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-black text-[#0D47A1] flex items-center gap-2 tabular-nums">
                <Route className="w-4 h-4 text-[#0D47A1] shrink-0" />
                <span>Active Rides ({activeBookings.length})</span>
              </h2>
              <button
                onClick={() => setActiveTab('rides')}
                title="View all trips"
                className="min-h-[40px] px-2 text-xs text-[#0D47A1] hover:text-[#1565C0] font-bold flex items-center gap-1"
              >
                <span>See All Trips</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {activeBookings.length === 0 ? (
              <div className="p-8 text-center text-slate-500 text-xs bg-white rounded-3xl border-2 border-[#0D47A1] space-y-1 shadow-md">
                <Route className="w-6 h-6 text-[#0D47A1] mx-auto mb-2" />
                <p className="font-bold text-[#0D47A1]">No Active Rides Right Now</p>
                <p className="text-xs text-slate-500 font-medium">New user requests and active shuttle rides will show here.</p>
              </div>
            ) : (
              <div className="grid gap-3 min-w-0">
                {activeBookings.slice(0, 4).map((booking) => (
                  <div
                    key={booking.id}
                    onClick={() => setSelectedBookingModal(booking)}
                    className="bg-white border-2 border-[#0D47A1] hover:bg-[#E3F2FD]/30 rounded-2xl p-4 space-y-3 shadow-md cursor-pointer transition-all text-[#0D47A1] min-w-0 overflow-hidden"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#0D47A1]/20 pb-2">
                      <div className="min-w-0 flex-1">
                        <span className="inline-block text-[10px] font-bold text-[#0D47A1] bg-[#E3F2FD] px-2.5 py-0.5 rounded-full border border-[#0D47A1]/40">
                          {booking.status === 'SEARCHING'
                            ? 'Looking for Shuttle'
                            : booking.status === 'DRIVER_ASSIGNED' || booking.status === 'DRIVER_ARRIVING'
                            ? 'Driver Coming'
                            : booking.status === 'DRIVER_ARRIVED'
                            ? 'Driver at Stop'
                            : booking.status === 'RIDE_STARTED'
                            ? 'On the Way'
                            : booking.status}
                        </span>
                        <h3 className="font-black text-sm text-[#0D47A1] mt-1 truncate">User: {booking.customerName}</h3>
                        <p className="text-xs text-slate-500 font-medium truncate">Driver: {booking.driverName || 'Finding a driver...'}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          <span className="inline-block text-[10px] font-bold text-white bg-[#0D47A1] px-2 py-0.5 rounded-full tabular-nums">
                            {booking.passengerCount || 1} {(booking.passengerCount || 1) > 1 ? 'People' : 'Person'}
                          </span>
                          <span className="inline-block text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-300 px-2 py-0.5 rounded-full">
                            Free Ride
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-medium mt-1 tabular-nums">{booking.distanceKm} km</div>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs text-slate-700 min-w-0">
                      <div className="flex items-start gap-2 min-w-0">
                        <span className="text-[10px] font-bold text-white bg-[#0D47A1] px-2 py-0.5 rounded shrink-0">Pickup</span>
                        <span className="truncate min-w-0 flex-1 font-medium">{booking.pickup?.address}</span>
                      </div>
                      <div className="flex items-start gap-2 min-w-0">
                        <span className="text-[10px] font-bold text-white bg-[#1565C0] px-2 py-0.5 rounded shrink-0">Drop-off</span>
                        <span className="truncate min-w-0 flex-1 font-medium">{booking.destination?.address}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recently Completed Rides */}
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-4 space-y-3 shadow-md overflow-hidden">
            <h3 className="text-xs font-black text-[#0D47A1]">Recently Completed Rides</h3>
            {completedBookings.length === 0 ? (
              <p className="text-xs text-slate-500">No finished rides recorded yet.</p>
            ) : (
              <div className="divide-y divide-[#0D47A1]/20">
                {completedBookings.slice(0, 5).map((ride) => (
                  <div
                    key={ride.id}
                    onClick={() => setSelectedBookingModal(ride)}
                    className="py-2.5 flex items-center justify-between gap-2 text-xs cursor-pointer hover:bg-[#E3F2FD]/50 px-1.5 sm:px-2 rounded-xl transition-colors min-w-0"
                  >
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="font-bold text-[#0D47A1] flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                        <span className="truncate">{ride.customerName}</span>
                        <span className="text-[11px] text-slate-500 font-normal truncate">→ {ride.driverName || 'Driver'}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate min-w-0 w-full">
                        {ride.pickup?.address} to {ride.destination?.address}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="inline-block text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                        Finished
                      </span>
                      <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">{formatDate(ride.createdAt)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =========================================================================
          VIEW 2: UNIFIED USERS & DRIVERS MANAGEMENT PORTAL (MOBILE-FIRST COMPACT)
         ========================================================================= */}
      {(currentTab === 'users' || currentTab === 'customers' || currentTab === 'drivers') && (
        <div className="space-y-3 animate-in fade-in duration-200 w-full min-w-0">
          {/* Row 1: Single Compact Search + Status Filter Drawer Trigger + Create CTA */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full">
            <div className="relative flex-1 min-w-[160px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Search name, phone, email, RFID..."
                value={accountSearch}
                onChange={(e) => setAccountSearch(e.target.value)}
                className="w-full h-10 bg-white border-2 border-[#0D47A1] rounded-xl pl-9 pr-8 text-xs font-medium text-[#0D47A1] placeholder:text-slate-400 focus:outline-none focus:border-[#1565C0] shadow-xs"
              />
              {accountSearch && (
                <button
                  type="button"
                  onClick={() => setAccountSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#0D47A1] text-xs font-bold p-1"
                  title="Clear search"
                >
                  ✕
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowAccountFilterDrawer(true)}
              className={`h-10 px-2.5 sm:px-3 rounded-xl border-2 text-xs font-black flex items-center gap-1.5 shrink-0 transition-all active:scale-95 shadow-xs ${
                accountStatusFilter !== 'ALL'
                  ? 'bg-[#E3F2FD] border-[#0D47A1] text-[#0D47A1]'
                  : 'bg-white border-[#0D47A1] text-[#0D47A1] hover:bg-[#E3F2FD]/60'
              }`}
              title="Filter accounts by status"
            >
              <Settings className="w-3.5 h-3.5 text-[#0D47A1]" />
              <span className="hidden sm:inline">Filter</span>
              {accountStatusFilter !== 'ALL' && (
                <span className="px-1.5 py-0.5 bg-[#0D47A1] text-white text-[9px] font-black rounded-md uppercase">
                  {accountStatusFilter}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setCreateRole('customer');
                setCreateError(null);
                setShowCreateAccountModal(true);
              }}
              className="h-10 px-3 sm:px-3.5 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow-sm active:scale-95 transition-all shrink-0"
              title="Create a new user or driver account"
            >
              <Plus className="w-4 h-4" />
              <span>Add</span>
            </button>
          </div>

          {/* Row 2: Wrap-Safe Role Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
            {[
              {
                id: 'ALL' as const,
                label: `All (${customersOnly.length + drivers.length + adminsOnly.length})`,
              },
              {
                id: 'DRIVERS' as const,
                label: `Drivers (${drivers.length})`,
              },
              {
                id: 'CUSTOMERS' as const,
                label: `Users (${customersOnly.length})`,
              },
              {
                id: 'PENDING' as const,
                label: `Pending (${pendingDrivers.length})`,
                highlight: pendingDrivers.length > 0,
              },
              {
                id: 'ADMINS' as const,
                label: `Admins (${adminsOnly.length})`,
              },
            ].map((tab) => {
              const isActive = userTabRole === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setUserTabRole(tab.id)}
                  className={`px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl font-black text-[11px] sm:text-xs transition-all ${
                    isActive
                      ? tab.id === 'PENDING'
                        ? 'bg-amber-600 text-white shadow-sm'
                        : 'bg-[#0D47A1] text-white shadow-sm'
                      : tab.highlight
                      ? 'bg-amber-50 text-amber-900 border border-amber-400 hover:bg-amber-100'
                      : 'bg-white text-[#0D47A1] border border-[#0D47A1]/40 hover:bg-[#E3F2FD]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Accounts Directory List */}
          <div className="space-y-2.5 w-full min-w-0">
            {/* Show Drivers if Role is ALL, DRIVERS, or PENDING */}
            {(userTabRole === 'ALL' || userTabRole === 'DRIVERS' || userTabRole === 'PENDING') && (
              <div className="space-y-2.5 w-full min-w-0">
                {userTabRole === 'ALL' && (
                  <div className="flex items-center justify-between pt-1 pb-1 border-b border-[#0D47A1]/15">
                    <h3 className="text-xs font-black uppercase tracking-wider text-[#0D47A1] flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5" />
                      <span>Shuttle Drivers ({filteredDrivers.length})</span>
                    </h3>
                  </div>
                )}

                {userTabRole === 'PENDING' && (
                  <div className="flex items-center justify-between pt-1 pb-1 border-b-2 border-amber-400">
                    <h3 className="text-xs font-black uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                      <UserCheck className="w-4 h-4 text-amber-600" />
                      <span>Drivers Awaiting Approval ({filteredDrivers.length})</span>
                    </h3>
                  </div>
                )}

                {filteredDrivers.length === 0 && (userTabRole === 'DRIVERS' || userTabRole === 'PENDING') ? (
                  <div className="p-8 text-center text-slate-500 text-xs bg-white rounded-3xl border-2 border-[#0D47A1] shadow-md">
                    {userTabRole === 'PENDING'
                      ? 'No pending driver approvals at this time. All driver registrations are reviewed!'
                      : 'No matching driver accounts found.'}
                  </div>
                ) : (
                  filteredDrivers.map((dr) => {
                    const assignedZoneName =
                      zones.find((z) => z.id === dr.zoneId)?.name || dr.zoneName || 'All Zones';

                    return (
                      <div
                        key={dr.uid}
                        onClick={() => setManagingAccount({ type: 'driver', id: dr.uid })}
                        className="bg-white border-2 border-[#0D47A1] rounded-2xl p-3 sm:p-3.5 flex items-center justify-between gap-3 shadow-sm hover:bg-[#E3F2FD]/30 transition-colors text-[#0D47A1] w-full min-w-0 cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="relative w-10 h-10 bg-[#0D47A1] text-white rounded-xl flex items-center justify-center font-black text-xs uppercase shrink-0 shadow-xs">
                            {dr.fullName?.charAt(0) || 'D'}
                            <span
                              className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${
                                dr.availability === 'ONLINE'
                                  ? 'bg-emerald-500'
                                  : dr.availability === 'BUSY'
                                  ? 'bg-blue-500'
                                  : 'bg-slate-400'
                              }`}
                              title={dr.availability || 'OFFLINE'}
                            />
                          </div>

                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <h3 className="font-black text-sm text-[#0D47A1] truncate">{dr.fullName}</h3>
                              <span
                                className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded-md shrink-0 ${
                                  dr.accountStatus === 'APPROVED'
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : dr.accountStatus === 'PENDING'
                                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                                }`}
                              >
                                {dr.accountStatus}
                              </span>
                            </div>

                            <div className="text-[11px] text-slate-600 font-medium truncate">
                              <span>{assignedZoneName}</span>
                              <span className="mx-1.5 text-slate-300">·</span>
                              <span className="font-mono">
                                {dr.rfidCardUid ? `RFID: ${dr.rfidCardUid}` : 'No RFID'}
                              </span>
                              <span className="mx-1.5 text-slate-300">·</span>
                              <span className={dr.driverLicenseCardUrl ? 'text-emerald-700 font-bold' : 'text-amber-700'}>
                                {dr.driverLicenseCardUrl ? 'License ✓' : 'No License'}
                              </span>
                            </div>

                            <p className="text-[11px] text-slate-400 truncate">
                              {dr.phone} · {dr.email}
                            </p>
                          </div>
                        </div>

                        {/* Compact Primary Actions (Max 2 buttons on mobile card) */}
                        <div
                          className="flex items-center gap-1.5 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {dr.accountStatus === 'PENDING' ? (
                            <button
                              type="button"
                              onClick={() => handleApproveAndOpenRfidModal(dr)}
                              title="Approve driver and link RFID card"
                              className="h-9 px-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center gap-1 active:scale-95 transition-transform shadow-xs whitespace-nowrap"
                            >
                              <CheckCircle className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setDirectChatTarget({ id: dr.uid, name: dr.fullName, role: 'driver' })}
                              title="Open direct dispatch chat with driver"
                              className="h-9 w-9 sm:w-auto sm:px-2.5 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1 active:scale-95 transition-transform shadow-xs"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Chat</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setManagingAccount({ type: 'driver', id: dr.uid })}
                            title="Manage driver zone, RFID, license, and account status"
                            className="h-9 px-2.5 bg-[#E3F2FD] hover:bg-[#BBDEFB] text-[#0D47A1] border border-[#0D47A1]/40 rounded-xl text-xs font-black flex items-center gap-1 active:scale-95 transition-transform whitespace-nowrap"
                          >
                            <Settings className="w-3.5 h-3.5 text-[#0D47A1]" />
                            <span>Manage</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* Show Passengers if Role is ALL or CUSTOMERS */}
            {(userTabRole === 'ALL' || userTabRole === 'CUSTOMERS') && (
              <div className="space-y-2.5 pt-1 w-full min-w-0">
                {userTabRole === 'ALL' && (
                  <div className="flex items-center justify-between pt-1 pb-1 border-b border-[#0D47A1]/15">
                    <h3 className="text-xs font-black uppercase tracking-wider text-[#0D47A1] flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5" />
                      <span>Users ({filteredCustomers.length})</span>
                    </h3>
                  </div>
                )}

                {filteredCustomers.length === 0 && userTabRole === 'CUSTOMERS' ? (
                  <div className="p-8 text-center text-slate-500 text-xs bg-white rounded-3xl border-2 border-[#0D47A1] shadow-md">
                    No matching user accounts found.
                  </div>
                ) : (
                  filteredCustomers.map((cust) => {
                    const customerRides = allBookings.filter((b) => b.customerId === cust.uid);
                    const completedCount = customerRides.filter((b) => b.status === 'COMPLETED').length;

                    return (
                      <div
                        key={cust.uid}
                        onClick={() => setManagingAccount({ type: 'customer', id: cust.uid })}
                        className="bg-white border-2 border-[#0D47A1] rounded-2xl p-3 sm:p-3.5 flex items-center justify-between gap-3 shadow-sm hover:bg-[#E3F2FD]/30 transition-colors text-[#0D47A1] w-full min-w-0 cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-10 h-10 bg-[#0D47A1] text-white rounded-xl flex items-center justify-center font-black text-xs uppercase shrink-0 shadow-xs">
                            {cust.fullName?.charAt(0) || 'U'}
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <h3 className="font-black text-sm text-[#0D47A1] truncate">{cust.fullName}</h3>
                              <span
                                className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded-md shrink-0 ${
                                  cust.accountStatus === 'SUSPENDED'
                                    ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                    : 'bg-[#E3F2FD] text-[#0D47A1] border border-[#0D47A1]/30'
                                }`}
                              >
                                {cust.accountStatus || 'ACTIVE'}
                              </span>
                            </div>

                            <div className="text-[11px] text-slate-600 font-medium truncate">
                              <span>{cust.phone}</span>
                              <span className="mx-1.5 text-slate-300">·</span>
                              <span className="font-mono tabular-nums">{completedCount} trips</span>
                            </div>

                            <p className="text-[11px] text-slate-400 truncate">
                              {cust.email} · Joined {formatDate(cust.createdAt)}
                            </p>
                          </div>
                        </div>

                        {/* Compact Primary Actions */}
                        <div
                          className="flex items-center gap-1.5 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => setDirectChatTarget({ id: cust.uid, name: cust.fullName, role: 'customer' })}
                            title="Open direct support chat with user"
                            className="h-9 w-9 sm:w-auto sm:px-2.5 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1 active:scale-95 transition-transform shadow-xs"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Chat</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setManagingAccount({ type: 'customer', id: cust.uid })}
                            title="Manage user profile, trip history, and status"
                            className="h-9 px-2.5 bg-[#E3F2FD] hover:bg-[#BBDEFB] text-[#0D47A1] border border-[#0D47A1]/40 rounded-xl text-xs font-black flex items-center gap-1 active:scale-95 transition-transform whitespace-nowrap"
                          >
                            <Settings className="w-3.5 h-3.5 text-[#0D47A1]" />
                            <span>Manage</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* Show Administrators if Role is ALL or ADMINS */}
            {(userTabRole === 'ALL' || userTabRole === 'ADMINS') && (
              <div className="space-y-2.5 pt-1 w-full min-w-0">
                {userTabRole === 'ALL' && (
                  <div className="flex items-center justify-between pt-1 pb-1 border-b border-[#0D47A1]/15">
                    <h3 className="text-xs font-black uppercase tracking-wider text-[#0D47A1] flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Platform Administrators ({filteredAdmins.length})</span>
                    </h3>
                  </div>
                )}

                {filteredAdmins.length === 0 && userTabRole === 'ADMINS' ? (
                  <div className="p-8 text-center text-slate-500 text-xs bg-white rounded-3xl border-2 border-[#0D47A1] shadow-md">
                    No matching administrator accounts found.
                  </div>
                ) : (
                  filteredAdmins.map((admin) => {
                    const isSelf =
                      admin.uid === currentUser?.uid ||
                      (admin.email && currentUser?.email && admin.email.toLowerCase() === currentUser.email.toLowerCase());

                    return (
                      <div
                        key={admin.uid}
                        onClick={() => setManagingAccount({ type: 'admin', id: admin.uid })}
                        className="bg-white border-2 border-[#0D47A1] rounded-2xl p-3 sm:p-3.5 flex items-center justify-between gap-3 shadow-sm hover:bg-[#E3F2FD]/30 transition-colors text-[#0D47A1] w-full min-w-0 cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-10 h-10 bg-[#0D47A1] text-white rounded-xl flex items-center justify-center font-black text-xs uppercase shrink-0 shadow-xs">
                            <ShieldCheck className="w-5 h-5 text-amber-300" />
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <h3 className="font-black text-sm text-[#0D47A1] truncate">{admin.fullName}</h3>
                              {admin.username && (
                                <span className="text-[10px] font-mono font-bold text-slate-500 shrink-0">
                                  @{admin.username}
                                </span>
                              )}
                              {isSelf && (
                                <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-300 shrink-0">
                                  You
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 truncate">
                              {admin.phone || 'No direct phone'} · {admin.email}
                            </p>
                          </div>
                        </div>

                        <div
                          className="flex items-center gap-1.5 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => setManagingAccount({ type: 'admin', id: admin.uid })}
                            className="h-9 px-2.5 bg-[#E3F2FD] hover:bg-[#BBDEFB] text-[#0D47A1] border border-[#0D47A1]/40 rounded-xl text-xs font-black flex items-center gap-1 active:scale-95 transition-transform whitespace-nowrap"
                          >
                            <Settings className="w-3.5 h-3.5 text-[#0D47A1]" />
                            <span>Manage</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =========================================================================
          VIEW 4: RIDES LOG & HISTORIES
         ========================================================================= */}
      {currentTab === 'rides' && (
        <div className="space-y-4 animate-in fade-in duration-200">
          {/* DRIVER TOTAL TRIPS PER DAY & COMPLETED TRIPS SUMMARY BOARD */}
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-4 sm:p-5 shadow-md space-y-3.5 text-[#0D47A1]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#0D47A1]/15 pb-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <span className="px-2 py-0.5 rounded-md bg-[#0D47A1] text-white text-[10px] font-black uppercase tracking-wider">
                    Daily Driver Performance
                  </span>
                  <div className="relative inline-flex items-center">
                    <select
                      value={selectedPerformanceDay}
                      onChange={(e) => setSelectedPerformanceDay(e.target.value)}
                      aria-label="Select performance date"
                      title="Select date to view daily completed trips"
                      className="appearance-none cursor-pointer text-[11px] font-extrabold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 pl-2.5 pr-6 py-0.5 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-400 transition-colors"
                    >
                      {availablePerformanceDays.map((dayKey) => {
                        const tripCount = completedCountByDay[dayKey] || 0;
                        return (
                          <option key={dayKey} value={dayKey}>
                            {formatDayLabel(dayKey)}
                            {tripCount > 0 ? ` (${tripCount} trip${tripCount === 1 ? '' : 's'})` : ''}
                          </option>
                        );
                      })}
                    </select>
                    <ChevronDown className="w-3.5 h-3.5 text-emerald-700 pointer-events-none absolute right-1.5" />
                  </div>
                  {selectedPerformanceDay !== todayDayKey && (
                    <button
                      type="button"
                      onClick={() => setSelectedPerformanceDay(todayDayKey)}
                      className="text-[10px] font-black text-[#0D47A1] bg-[#E3F2FD] hover:bg-[#BBDEFB] px-2 py-0.5 rounded-md border border-[#0D47A1]/30 transition-colors"
                    >
                      Back to Today
                    </button>
                  )}
                </div>
                <h3 className="text-sm sm:text-base font-black text-[#0D47A1] mt-1">
                  Total Trips of Driver Per Day &amp; Completed Trips Overview
                </h3>
                <p className="text-[11px] text-slate-500 font-medium">
                  Select a date above or tap any driver card below to inspect their day-by-day trip count and completed trip history.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="px-3 py-2 rounded-2xl bg-[#E3F2FD] border border-[#0D47A1]/30 text-center flex-1 sm:flex-initial">
                  <span className="text-[9px] font-black uppercase text-[#0D47A1]/80 block">
                    {selectedPerformanceDay === todayDayKey ? 'Trips Completed Today' : 'Completed on Selected Day'}
                  </span>
                  <span className="text-lg font-black text-[#0D47A1] font-mono">
                    {completedCountByDay[selectedPerformanceDay] || 0}
                  </span>
                </div>
                <div className="px-3 py-2 rounded-2xl bg-emerald-50 border border-emerald-300 text-center flex-1 sm:flex-initial">
                  <span className="text-[9px] font-black uppercase text-emerald-800 block">
                    All-Time Completed
                  </span>
                  <span className="text-lg font-black text-emerald-700 font-mono">
                    {completedBookings.length}
                  </span>
                </div>
              </div>
            </div>

            {drivers.filter((d) => d.accountStatus === 'APPROVED').length === 0 ? (
              <p className="text-xs text-slate-500 italic py-2">
                No approved drivers available yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {drivers
                  .filter((d) => d.accountStatus === 'APPROVED')
                  .map((dr) => {
                    const stats = getDriverTripStats(dr.uid, selectedPerformanceDay);
                    const isTodaySelected = selectedPerformanceDay === todayDayKey;
                    return (
                      <div
                        key={dr.uid}
                        onClick={() => {
                          setDriverModalDayFilter(
                            stats.selectedDayTripsCount > 0 ? selectedPerformanceDay : 'ALL'
                          );
                          setSelectedDriverModal(dr);
                        }}
                        className="p-3.5 rounded-2xl bg-[#F8FAFC] hover:bg-[#E3F2FD]/50 border-2 border-[#0D47A1]/30 hover:border-[#0D47A1] transition-all cursor-pointer space-y-2.5 shadow-xs min-w-0 overflow-hidden"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-[#0D47A1] text-white flex items-center justify-center font-black text-xs shrink-0">
                              {dr.fullName?.charAt(0) || 'D'}
                            </div>
                            <div className="min-w-0">
                              <h4 className="text-xs sm:text-sm font-black text-[#0D47A1] truncate">
                                {dr.fullName}
                              </h4>
                              <p className="text-[10px] text-slate-500 font-semibold truncate">
                                {dr.zoneName || 'All Zones'} · {sanitizeVehicleInfo(dr.vehicleInfo)}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full shrink-0 ${
                              dr.availability === 'ONLINE'
                                ? 'bg-emerald-100 text-emerald-800'
                                : dr.availability === 'BUSY'
                                ? 'bg-blue-100 text-[#0D47A1]'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {dr.availability || 'OFFLINE'}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="bg-white border border-blue-200 rounded-xl p-2.5 text-center">
                            <span className="text-[9px] font-black uppercase text-slate-500 block">
                              {isTodaySelected ? 'Trips Today' : 'Trips on Day'}
                            </span>
                            <span className="text-xl font-black text-[#0D47A1] font-mono leading-tight">
                              {stats.selectedDayTripsCount}
                            </span>
                            <span className="text-[10px] font-bold text-blue-700 block">
                              👥 {stats.selectedDayPassengersCount} {isTodaySelected ? 'Pax Today' : 'Pax'}
                            </span>
                          </div>
                          <div className="bg-white border border-emerald-200 rounded-xl p-2.5 text-center">
                            <span className="text-[9px] font-black uppercase text-slate-500 block">
                              Total Completed
                            </span>
                            <span className="text-xl font-black text-emerald-700 font-mono leading-tight">
                              {stats.totalCompletedCount}
                            </span>
                            <span className="text-[10px] font-bold text-emerald-800 block">
                              👥 {stats.totalPassengersCount} Total Pax
                            </span>
                          </div>
                        </div>

                        {stats.dailyBreakdown.length > 0 && (
                          <div className="pt-1 border-t border-slate-200/80 space-y-1">
                            <span className="text-[9px] font-black uppercase text-slate-400 block">
                              Recent Trips Per Day:
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {stats.dailyBreakdown.slice(0, 4).map((day) => {
                                const isActiveDay = day.dayKey === selectedPerformanceDay;
                                return (
                                  <button
                                    key={day.dayKey}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedPerformanceDay(day.dayKey);
                                    }}
                                    title={`View ${day.label} trips`}
                                    className={`text-[10px] font-bold px-2 py-0.5 rounded-md border transition-colors ${
                                      isActiveDay
                                        ? 'bg-[#0D47A1] text-white border-[#0D47A1]'
                                        : 'bg-white border-slate-200 text-slate-700 hover:border-[#0D47A1]/50'
                                    }`}
                                  >
                                    {day.label}: <strong className={isActiveDay ? 'text-white' : 'text-[#0D47A1]'}>{day.tripsCount} trip{day.tripsCount === 1 ? '' : 's'}</strong> ({day.passengersCount} pax)
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}
          </div>

          {/* Compact Search + Single-Line Status Filter Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-0 sm:max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Search user, driver, route..."
                value={rideSearch}
                onChange={(e) => setRideSearch(e.target.value)}
                className="w-full h-10 bg-white border-2 border-[#0D47A1] rounded-xl pl-9 pr-3 text-xs text-[#0D47A1] placeholder:text-slate-400 focus:outline-none focus:border-[#1565C0]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
              <button
                type="button"
                onClick={() => setFilterRidesByPerformanceDay((prev) => !prev)}
                className={`px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl font-black text-[10px] sm:text-[11px] uppercase tracking-wider transition-colors ${
                  filterRidesByPerformanceDay
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-white text-emerald-700 border border-emerald-300 hover:bg-emerald-50'
                }`}
                title="Toggle filtering trip records below by the selected date above"
              >
                {filterRidesByPerformanceDay ? `Date: ${formatDayLabel(selectedPerformanceDay)}` : 'All Dates'}
              </button>
              {['ALL', 'ACTIVE', 'COMPLETED', 'CANCELLED'].map((st) => (
                <button
                  key={st}
                  onClick={() => setRideStatusFilter(st)}
                  className={`px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl font-black text-[10px] sm:text-[11px] uppercase tracking-wider transition-colors ${
                    rideStatusFilter === st
                      ? 'bg-[#0D47A1] text-white shadow-sm'
                      : 'bg-white text-[#0D47A1] border border-[#0D47A1]/40 hover:bg-[#E3F2FD]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {/* Rides List */}
          {filteredRides.length === 0 ? (
            <div className="p-8 text-center text-slate-500 text-xs bg-white rounded-3xl border-2 border-[#0D47A1] shadow-md">
              No pick-up & drop-off trips found matching filters.
            </div>
          ) : (
            <div className="grid gap-3 min-w-0">
              {filteredRides.map((ride) => (
                <div
                  key={ride.id}
                  onClick={() => setSelectedBookingModal(ride)}
                  className="bg-white border-2 border-[#0D47A1] hover:bg-[#E3F2FD]/30 rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-md cursor-pointer transition-all text-[#0D47A1] min-w-0 overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#0D47A1]/20 pb-2">
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                      <span
                        className={`text-[9px] font-black uppercase px-2.5 py-0.5 rounded-full border ${
                          ride.status === 'COMPLETED'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : ride.status === 'CANCELLED' || ride.status === 'EXPIRED'
                            ? 'bg-rose-50 text-rose-600 border-rose-200'
                            : 'bg-[#E3F2FD] text-[#0D47A1] border-[#0D47A1] animate-pulse'
                        }`}
                      >
                        {ride.status}
                      </span>
                      <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-[#0D47A1] text-white border border-[#0D47A1]">
                        👥 {ride.passengerCount || 1} Pax
                      </span>
                      <span className="text-[10px] text-slate-500 font-bold">Trip Record</span>
                    </div>

                    <div className="text-[10px] text-slate-500 font-medium shrink-0">{formatDate(ride.createdAt)}</div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs min-w-0">
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-500 font-bold uppercase">User</div>
                      <div className="font-black text-[#0D47A1] truncate">{ride.customerName}</div>
                      <div className="text-[10px] text-slate-500 font-medium truncate">{ride.customerPhone || 'N/A'}</div>
                    </div>

                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-500 font-bold uppercase">Driver</div>
                      <div className="font-black text-[#0D47A1] truncate">{ride.driverName || 'Searching...'}</div>
                      <div className="text-[10px] text-slate-500 font-medium truncate">{ride.driverVehicleInfo || 'Shuttle'}</div>
                    </div>
                  </div>

                  <div className="space-y-1 text-xs text-slate-700 bg-[#F8FAFC] p-2.5 rounded-xl border border-[#0D47A1]/30 min-w-0">
                    <div className="flex items-start gap-2 min-w-0">
                      <span className="text-[9px] font-mono font-bold text-white bg-[#0D47A1] px-1.5 py-0.5 rounded uppercase shrink-0">FROM</span>
                      <span className="truncate min-w-0 flex-1 font-medium">{ride.pickup?.address}</span>
                    </div>
                    <div className="flex items-start gap-2 min-w-0">
                      <span className="text-[9px] font-mono font-bold text-white bg-[#1565C0] px-1.5 py-0.5 rounded uppercase shrink-0">TO</span>
                      <span className="truncate min-w-0 flex-1 font-medium">{ride.destination?.address}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          VIEW 4.4: OPERATIONAL ZONES GEOFENCE MANAGEMENT
         ========================================================================= */}
      {currentTab === 'zones' && (
        <ZoneManagement />
      )}

      {/* =========================================================================
          VIEW 4.5: DESIGNATED SHUTTLE STATIONS & GEOFENCING PIN MANAGEMENT
         ========================================================================= */}
      {currentTab === 'stations' && (
        <StationManagement />
      )}

      {/* =========================================================================
          VIEW 5: E-BIKES HARDWARE & RFID MANAGEMENT
         ========================================================================= */}
      {currentTab === 'ebikes' && (
        <EBikeManagement initialSubTab={ebikeSubTab} initialDriverId={targetRfidDriverId} />
      )}

      {/* =========================================================================
          VIEW 6: SHUTTLE SYSTEM SETTINGS CONFIGURATION
         ========================================================================= */}
      {currentTab === 'settings' && (
        <div className="space-y-5 max-w-xl pb-10">
          <h2 className="text-base font-black text-[#0D47A1] flex items-center gap-2">
            <Settings className="w-5 h-5 text-[#0D47A1]" />
            <span>App Branding & System Settings</span>
          </h2>

          {/* CARD 1: APP BRANDING & LOGO MANAGEMENT */}
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-4 sm:p-5 space-y-4 shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 min-w-0">
                <ImageIcon className="w-5 h-5 text-[#0D47A1] shrink-0" />
                <h3 className="font-black text-sm text-[#0D47A1]">Application Logo & Branding</h3>
              </div>
              <span
                className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full shrink-0 ${
                  isCustomLogo
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                    : 'bg-slate-100 text-slate-600 border border-slate-200'
                }`}
              >
                {isCustomLogo ? 'Custom Logo Active' : 'Default Official Logo'}
              </span>
            </div>

            {/* Current Logo Preview */}
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 sm:gap-4 bg-[#F8FAFC] p-3.5 rounded-2xl border-2 border-slate-200">
              <div className="relative w-16 h-16 sm:w-20 sm:h-20 bg-white rounded-2xl overflow-hidden border-2 border-[#0D47A1] shadow-md shrink-0 flex items-center justify-center p-1">
                <img
                  src={activeAppLogo}
                  onError={(e) => {
                    markLogoUrlAsFailed(activeAppLogo);
                    (e.target as HTMLImageElement).src = officialLogoFallback;
                  }}
                  alt="E-Shuttle Active Logo"
                  className="w-full h-full object-contain rounded-xl"
                />
              </div>

              <div className="space-y-1.5 flex-1 min-w-0">
                <h4 className="font-black text-xs text-[#0D47A1]">Current App Header Logo</h4>
                <p className="text-[10px] text-slate-500 leading-tight">
                  This logo is displayed across customer, driver, and admin portals, sign-in modals, and app headers.
                </p>
                {isCustomLogo && (
                  <p className="text-[9px] font-mono text-slate-400 truncate" title={fareSettings.appLogoUrl}>
                    URL: {fareSettings.appLogoUrl}
                  </p>
                )}
              </div>
            </div>

            {/* Upload Buttons */}
            <div className="space-y-2 pt-1">
              <label className="block text-xs font-bold text-[#0D47A1]">Upload New Logo Image</label>
              
              <div className="flex flex-wrap items-center gap-2">
                <label className="relative flex-1 min-w-[180px] py-3 px-4 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-2xl font-black text-xs shadow-md cursor-pointer active:scale-95 transition-all uppercase tracking-wider flex items-center justify-center gap-2">
                  <Upload className="w-4 h-4 text-[#90CAF9]" />
                  <span>{logoUploading ? 'Uploading Image...' : 'Choose Logo File'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={logoUploading}
                    onChange={handleLogoUpload}
                    className="absolute inset-0 opacity-0 cursor-pointer"
                  />
                </label>

                {isCustomLogo && (
                  <button
                    onClick={handleResetLogo}
                    disabled={logoUploading}
                    title="Restore default logo"
                    className="py-3 px-4 bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 hover:border-rose-200 rounded-2xl font-bold text-xs active:scale-95 transition-all flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Reset Logo</span>
                  </button>
                )}
              </div>
              
              <p className="text-[10px] text-slate-400 italic">
                Supported formats: PNG, JPG, WEBP, SVG (Max 5MB). Automatically uploads to Firebase Storage cloud bucket with fallback.
              </p>
            </div>

            {/* Status Feedback Alerts */}
            {logoSuccessMsg && (
              <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-2xl text-xs font-bold flex items-center gap-2 animate-in fade-in">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{logoSuccessMsg}</span>
              </div>
            )}

            {logoErrorMsg && (
              <div className="p-3 bg-rose-50 text-rose-800 border border-rose-200 rounded-2xl text-xs font-bold flex items-center gap-2 animate-in fade-in">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{logoErrorMsg}</span>
              </div>
            )}
          </div>

          {/* CARD 2: ADMIN PROFILE & USERNAME MANAGEMENT */}
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-4 sm:p-5 space-y-4 shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 min-w-0">
                <UserCog className="w-5 h-5 text-[#0D47A1] shrink-0" />
                <div className="min-w-0">
                  <h3 className="font-black text-sm text-[#0D47A1]">Admin Profile & Credentials</h3>
                  <p className="text-[10px] text-slate-500 font-medium">Manage Admin profile details and custom username for login</p>
                </div>
              </div>
              <span className="text-[10px] font-black uppercase px-2.5 py-1 rounded-full bg-blue-100 text-[#0D47A1] border border-blue-200 shrink-0">
                Username Auth Active
              </span>
            </div>

            <form onSubmit={handleSaveAdminProfile} className="space-y-3">
              <div className="p-3 bg-[#E3F2FD] border border-[#0D47A1]/30 rounded-2xl text-xs text-[#0D47A1] space-y-1">
                <div className="flex items-center gap-1.5 font-black">
                  <ShieldCheck className="w-4 h-4 text-[#0D47A1]" />
                  <span>Custom Username Login</span>
                </div>
                <p className="text-[11px] text-[#0D47A1]/80">
                  You can set a custom username (e.g., <b>admin</b>, <b>superadmin</b>) so you can log into the platform without needing a Gmail address.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#0D47A1]">Full Name</label>
                  <input
                    type="text"
                    required
                    value={profileFullName}
                    onChange={(e) => setProfileFullName(e.target.value)}
                    className="w-full bg-[#F8FAFC] border-2 border-[#0D47A1] rounded-xl p-2.5 text-xs text-[#0D47A1] font-bold focus:bg-white focus:outline-none focus:border-[#1565C0]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#0D47A1]">Custom Username (for Login)</label>
                  <input
                    type="text"
                    required
                    placeholder="admin"
                    value={profileUsername}
                    onChange={(e) => setProfileUsername(e.target.value.trim().toLowerCase())}
                    className="w-full bg-[#F8FAFC] border-2 border-[#0D47A1] rounded-xl p-2.5 text-xs text-[#0D47A1] font-bold focus:bg-white focus:outline-none focus:border-[#1565C0]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#0D47A1]">Account Email</label>
                  <input
                    type="email"
                    disabled
                    value={profileEmail}
                    className="w-full bg-slate-100 border-2 border-slate-300 text-slate-500 rounded-xl p-2.5 text-xs font-bold cursor-not-allowed"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-[#0D47A1]">Contact Phone</label>
                    {profilePhone.trim().length > 0 && !getPhoneValidationError(profilePhone.trim()) && (
                      <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-1">
                        <CheckCircle className="w-3 h-3" /> Valid phone
                      </span>
                    )}
                  </div>
                  <input
                    type="tel"
                    placeholder="0917 123 4567 or +63 917 123 4567"
                    value={profilePhone}
                    onChange={(e) => setProfilePhone(formatPhoneNumber(e.target.value))}
                    className={`w-full bg-[#F8FAFC] border-2 rounded-xl p-2.5 text-xs font-bold focus:bg-white focus:outline-none transition-colors ${
                      profilePhone.trim().length > 0 && getPhoneValidationError(profilePhone.trim())
                        ? 'border-rose-400 focus:border-rose-500 bg-rose-50/20 text-rose-800'
                        : profilePhone.trim().length > 0
                        ? 'border-emerald-500 text-[#0D47A1]'
                        : 'border-[#0D47A1] text-[#0D47A1]'
                    }`}
                  />
                  {profilePhone.trim().length > 0 && getPhoneValidationError(profilePhone.trim()) && (
                    <p className="text-[10px] text-rose-600 flex items-start gap-1 font-semibold leading-tight mt-0.5">
                      <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                      <span>{getPhoneValidationError(profilePhone.trim())}</span>
                    </p>
                  )}
                </div>
              </div>

              {profileMsg && (
                <div
                  className={`p-3 rounded-2xl text-xs font-bold flex items-center gap-2 animate-in fade-in ${
                    profileMsg.type === 'success'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  {profileMsg.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  )}
                  <span>{profileMsg.text}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={profileSaving}
                className="w-full py-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-2xl font-black text-xs shadow-md active:scale-95 transition-transform uppercase tracking-wider flex items-center justify-center gap-2"
              >
                <Save className="w-4 h-4 text-[#90CAF9]" />
                <span>{profileSaving ? 'Saving Profile...' : 'Save Admin Profile'}</span>
              </button>
            </form>
          </div>

          {/* CARD 3: ADMIN PASSWORD & SYSTEM ROTATION POLICY */}
          <PasswordManagementCard
            isAdminMasterView={true}
            onAdminPinPrompt={(onConfirmAction) => {
              promptAdminPin({
                title: 'Authorize Master Password Change',
                actionDescription: 'Enter Secret PIN to authorize changing administrator master login password',
                severity: 'danger',
                onConfirm: async () => {
                  await onConfirmAction();
                },
              });
            }}
          />

          {/* CARD 3: ADMIN ACTION SECRET PIN CONFIGURATION */}
          <AdminPinSettingsCard />

          {/* CARD 4: SHUTTLE SYSTEM PARAMETERS */}
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-5 space-y-4 shadow-xl">
            <h3 className="font-black text-sm text-[#0D47A1]">Shuttle Operation Parameters</h3>

            <div className="p-3 bg-[#E3F2FD] border border-[#0D47A1] rounded-2xl text-[#0D47A1] text-xs">
              <b className="text-[#0D47A1] block font-black">Free Shuttle Service (No Payment Needed)</b>
              Users ride free of charge. No payment gateway or fare collection required.
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-[#0D47A1]">Driver Search Radius (km)</label>
              <input
                type="number"
                value={fareSettings.initialSearchRadiusKm}
                onChange={(e) =>
                  setFareSettings({ ...fareSettings, initialSearchRadiusKm: Number(e.target.value) })
                }
                className="w-full bg-[#F8FAFC] border-2 border-[#0D47A1] rounded-xl p-2.5 text-sm text-[#0D47A1] font-bold focus:bg-white focus:outline-none focus:border-[#1565C0]"
              />
              <p className="text-[10px] text-slate-500 font-medium">Maximum distance to send pick-up requests to nearby drivers.</p>
            </div>

            {settingsSuccess && (
              <div className="p-2.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold text-center animate-in fade-in">
                Shuttle settings and media storage configuration saved successfully!
              </div>
            )}

            <button
              onClick={handleSaveSettings}
              disabled={settingsSaving}
              title="Save system parameters and secrets"
              className="w-full py-3.5 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-2xl font-black text-xs shadow-lg active:scale-95 transition-transform uppercase tracking-wider flex items-center justify-center gap-2"
            >
              <Save className="w-4 h-4 text-[#90CAF9]" />
              <span>{settingsSaving ? 'Saving Settings...' : 'Save All Settings & Secrets'}</span>
            </button>
          </div>

          {/* CARD 5: SYSTEM GUIDE, HOW TO USE & FAQS */}
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <HelpCircle className="w-5 h-5 text-[#0D47A1]" />
                <div>
                  <h3 className="font-black text-sm text-[#0D47A1]">Help, Walkthrough & System Info</h3>
                  <p className="text-[10px] text-slate-500 font-medium">
                    Access the step-by-step platform walkthrough, FAQs, routes, and developer details
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setTutorialInitialStep(0);
                  setIsTutorialOpen(true);
                }}
                className="py-3 px-4 bg-amber-400 hover:bg-amber-500 text-slate-900 border-2 border-amber-500 rounded-2xl font-black text-xs uppercase flex items-center justify-center gap-2 active:scale-95 shadow-sm transition-all"
                title="Open Simple Walkthrough: How to use E-Shuttle"
              >
                <BookOpen className="w-4 h-4 text-slate-900" />
                <span>How to Use</span>
              </button>

              <button
                type="button"
                onClick={() => setIsFaqOpen(true)}
                className="py-3 px-4 bg-[#0D47A1] text-white hover:bg-[#1565C0] border-2 border-[#0D47A1] rounded-2xl font-black text-xs uppercase flex items-center justify-center gap-2 active:scale-95 shadow-sm transition-all"
                title="View Official Program Specs, FAQs, Routes & Developer Team"
              >
                <HelpCircle className="w-4 h-4 text-amber-300" />
                <span>Info & FAQs</span>
              </button>
            </div>
          </div>

          {/* CARD 6: ADMINISTRATOR SESSION & SIGN OUT */}
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-5 space-y-3 shadow-xl">
            <div className="flex items-center gap-2">
              <LogOut className="w-5 h-5 text-rose-600 shrink-0" />
              <div>
                <h3 className="font-black text-sm text-[#0D47A1]">Administrator Session</h3>
                <p className="text-[10px] text-slate-500 font-medium">
                  Sign out of the E-Shuttle Administrator account on this device
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={logout}
              className="w-full py-3.5 px-4 bg-rose-50 hover:bg-rose-100 text-rose-700 border-2 border-rose-300 rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 active:scale-95 transition-all"
              title="Sign out of administrator session"
            >
              <LogOut className="w-4 h-4 text-rose-600 shrink-0" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL 1: CUSTOMER PROFILE & RIDE HISTORY
         ========================================================================= */}
      {selectedCustomer && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl max-w-lg w-full shadow-2xl max-h-[88vh] flex flex-col overflow-hidden text-[#0D47A1]">
            {/* Header */}
            <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[#0D47A1]/20 px-4 sm:px-5 pt-4 sm:pt-5 pb-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 bg-[#0D47A1] text-white rounded-xl flex items-center justify-center font-bold text-sm shadow-sm shrink-0">
                  {selectedCustomer.fullName?.charAt(0) || 'U'}
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-black text-[#0D47A1] truncate">{selectedCustomer.fullName}</h3>
                  <p className="text-[11px] text-slate-500 font-medium truncate">{selectedCustomer.email} · {selectedCustomer.phone}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="min-h-[36px] min-w-[36px] text-slate-500 hover:text-[#0D47A1] rounded-xl bg-[#E3F2FD] text-xs font-bold flex items-center justify-center shrink-0"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-3.5 space-y-3">
              {selectedCustomer.accountStatus === 'SUSPENDED' && (
                <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3 space-y-1 text-xs">
                  <div className="text-[10px] font-black uppercase tracking-wider text-rose-700">
                    Account Currently Suspended
                  </div>
                  {selectedCustomer.suspensionReason && (
                    <p className="text-rose-900 font-bold break-words">
                      Reason: {selectedCustomer.suspensionReason}
                    </p>
                  )}
                  <p className="text-[11px] text-rose-700 font-medium">
                    Expiry:{' '}
                    {selectedCustomer.suspendedUntil
                      ? new Date(selectedCustomer.suspendedUntil).toLocaleString()
                      : 'Permanent (Until lifted)'}
                  </p>
                </div>
              )}

              <div className="text-xs font-bold text-slate-500 tabular-nums">
                Ride History ({allBookings.filter((b) => b.customerId === selectedCustomer.uid).length} Trips)
              </div>

              {allBookings.filter((b) => b.customerId === selectedCustomer.uid).length === 0 ? (
                <p className="text-xs text-slate-500">No trips recorded for this user yet.</p>
              ) : (
                <div className="space-y-2">
                  {allBookings
                    .filter((b) => b.customerId === selectedCustomer.uid)
                    .map((ride) => (
                      <div key={ride.id} className="bg-[#F8FAFC] p-3 rounded-xl border border-[#0D47A1]/30 text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              ride.status === 'COMPLETED'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-[#E3F2FD] text-[#0D47A1] border border-[#0D47A1]/40'
                            }`}
                          >
                            {ride.status}
                          </span>
                          <span className="text-[10px] text-slate-400 tabular-nums">{formatDate(ride.createdAt)}</span>
                        </div>
                        <div className="text-[#0D47A1] font-medium truncate">
                          {ride.pickup?.address} → {ride.destination?.address}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Driver: <strong className="text-[#0D47A1]">{ride.driverName || 'N/A'}</strong>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>

            {/* Pinned Footer Actions */}
            <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-[#0D47A1]/20 bg-slate-50/90 flex flex-wrap justify-between items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteConfirmTarget({
                    id: selectedCustomer.uid,
                    name: selectedCustomer.fullName,
                    role: 'customer',
                    email: selectedCustomer.email,
                  });
                }}
                className="min-h-[44px] px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors"
                title="Permanently remove user account from database"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Delete Account</span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {selectedCustomer.accountStatus === 'SUSPENDED' ? (
                  <button
                    type="button"
                    onClick={() => handleUpdateCustomerStatus(selectedCustomer.uid, 'APPROVED')}
                    title="Reactivate user account"
                    className="min-h-[44px] px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl shadow-sm"
                  >
                    Reactivate Account
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setSuspensionReason('');
                      setSuspendModalData({ type: 'customer', id: selectedCustomer.uid, name: selectedCustomer.fullName });
                    }}
                    title="Suspend user account"
                    className="min-h-[44px] px-3.5 py-2 bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 font-bold text-xs rounded-xl"
                  >
                    Suspend Account
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL 2: DRIVER PROFILE & EARNINGS / RIDE HISTORY
         ========================================================================= */}
      {selectedDriverModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl max-w-lg w-full shadow-2xl max-h-[88vh] flex flex-col overflow-hidden text-[#0D47A1]">
            {/* Pinned Header */}
            <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[#0D47A1]/20 px-4 sm:px-5 pt-4 sm:pt-5 pb-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 bg-[#0D47A1] text-white rounded-xl flex items-center justify-center font-bold text-sm shadow-sm shrink-0">
                  {selectedDriverModal.fullName?.charAt(0) || 'D'}
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-black text-[#0D47A1] truncate">{selectedDriverModal.fullName}</h3>
                  <p className="text-[11px] text-slate-500 font-medium truncate">{selectedDriverModal.email} · {selectedDriverModal.phone}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDriverModal(null)}
                className="min-h-[36px] min-w-[36px] text-slate-500 hover:text-[#0D47A1] rounded-xl bg-[#E3F2FD] text-xs font-bold flex items-center justify-center shrink-0"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            {/* Single Scrollable Body (Specs + License/OCR + Ride History) */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-3.5 space-y-3.5">
              {selectedDriverModal.accountStatus === 'SUSPENDED' && (
                <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3 space-y-1 text-xs">
                  <div className="text-[10px] font-black uppercase tracking-wider text-rose-700">
                    Driver Account Suspended
                  </div>
                  {selectedDriverModal.suspensionReason && (
                    <p className="text-rose-900 font-bold break-words">
                      Reason: {selectedDriverModal.suspensionReason}
                    </p>
                  )}
                  <p className="text-[11px] text-rose-700 font-medium">
                    Expiry:{' '}
                    {selectedDriverModal.suspendedUntil
                      ? new Date(selectedDriverModal.suspendedUntil).toLocaleString()
                      : 'Permanent (Until lifted)'}
                  </p>
                </div>
              )}

              {/* Driver Specs & Area Assignment */}
              <div className="grid grid-cols-2 gap-2.5 text-xs bg-[#F8FAFC] p-3 rounded-2xl border border-[#0D47A1]/30">
                <div className="min-w-0">
                  <span className="text-[10px] text-slate-500 font-bold uppercase block">Assigned Shuttle</span>
                  <span className="text-[#0D47A1] font-bold block truncate">{sanitizeVehicleInfo(selectedDriverModal.vehicleInfo)}</span>
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] text-slate-500 font-bold uppercase block">RFID Card ID</span>
                  <span className="font-mono text-[#0D47A1] font-bold block truncate">
                    {selectedDriverModal.rfidCardUid || 'None Linked'}
                  </span>
                </div>
                <div className="col-span-2 pt-2 border-t border-slate-200 min-w-0">
                  <span className="text-[10px] text-slate-500 font-bold uppercase block mb-1">Assigned Service Area</span>
                  <select
                    value={selectedDriverModal.zoneId || ''}
                    onChange={(e) => handleUpdateDriverZone(selectedDriverModal.uid, e.target.value)}
                    className="w-full min-h-[40px] p-2 bg-white border border-[#0D47A1] rounded-xl text-xs font-bold text-[#0D47A1] focus:outline-none"
                  >
                    <option value="">-- No Area Assigned --</option>
                    {zones.map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name} ({z.code})
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Driver will only receive ride requests from this service area.
                  </p>
                </div>
              </div>

              {/* DRIVER'S LICENSE CARD CHECK SECTION */}
              <div className="bg-[#F8FAFC] p-3.5 rounded-2xl border-2 border-[#0D47A1]/30 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <CreditCard className="w-4 h-4 text-[#0D47A1] shrink-0" />
                    <span className="text-xs font-black text-[#0D47A1] truncate">
                      Driver&apos;s License Check
                    </span>
                  </div>
                  {selectedDriverModal.driverLicenseCardUrl ? (
                    <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 shrink-0 whitespace-nowrap">
                      Photo Uploaded
                    </span>
                  ) : (
                    <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 shrink-0 whitespace-nowrap">
                      Pending Upload
                    </span>
                  )}
                </div>

                {selectedDriverModal.driverLicenseNumber && (
                  <div className="text-xs flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-slate-500 font-bold">License Number:</span>
                    <span className="font-mono font-bold text-[#0D47A1]">
                      {selectedDriverModal.driverLicenseNumber}
                    </span>
                  </div>
                )}

                {selectedDriverModal.driverLicenseCardUrl ? (
                  <div className="space-y-2">
                    <div
                      onClick={() => setLicensePreviewUrl(selectedDriverModal.driverLicenseCardUrl || null)}
                      className="relative w-full h-36 sm:h-40 bg-slate-200 rounded-xl overflow-hidden border-2 border-[#0D47A1] cursor-pointer group shadow-sm"
                    >
                      <img
                        src={selectedDriverModal.driverLicenseCardUrl}
                        alt="Driver License Card"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      />
                      <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white font-bold text-xs gap-1">
                        <Eye className="w-4 h-4" />
                        <span>Tap to Enlarge Card</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setLicensePreviewUrl(selectedDriverModal.driverLicenseCardUrl || null)}
                        className="flex-1 min-w-[120px] min-h-[44px] py-2 px-3 bg-[#E3F2FD] hover:bg-[#90CAF9]/40 text-[#0D47A1] border border-[#0D47A1] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5 shrink-0" />
                        <span>View Full Card</span>
                      </button>

                      <button
                        type="button"
                        disabled={adminOcrScanning}
                        onClick={async () => {
                          if (!selectedDriverModal.driverLicenseCardUrl) return;
                          setAdminOcrScanning(true);
                          setAdminOcrProgress(10);
                          setAdminOcrResult(null);
                          try {
                            const res = await verifyDriverLicenseImage(
                              selectedDriverModal.driverLicenseCardUrl,
                              (_status, progress) => setAdminOcrProgress(progress)
                            );
                            setAdminOcrResult(res);
                          } catch (err) {
                            console.error('OCR Pre-check failed:', err);
                          } finally {
                            setAdminOcrScanning(false);
                          }
                        }}
                        className="flex-1 min-w-[120px] min-h-[44px] py-2 px-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        {adminOcrScanning ? (
                          <>
                            <Sparkles className="w-3.5 h-3.5 animate-spin shrink-0" />
                            <span className="tabular-nums">Checking ({adminOcrProgress}%)</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            <span>Run OCR Check</span>
                          </>
                        )}
                      </button>
                    </div>

                    {adminOcrResult && (
                      <div
                        className={`p-2.5 rounded-xl border text-xs space-y-1.5 animate-in fade-in ${
                          adminOcrResult.isOfficialLTO
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                            : 'bg-amber-50 border-amber-300 text-amber-900'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5 font-bold">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {adminOcrResult.isOfficialLTO ? (
                              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                            )}
                            <span className="leading-tight">
                              {adminOcrResult.isOfficialLTO
                                ? 'Official LTO License Confirmed'
                                : 'Manual Review Recommended'}
                            </span>
                          </div>
                          <span className="text-[10px] px-2 py-0.5 rounded-full font-extrabold bg-white/80 border border-current shrink-0 tabular-nums">
                            {adminOcrResult.confidence}% Score
                          </span>
                        </div>

                        {adminOcrResult.detectedLicenseNumber && (
                          <div className="flex flex-wrap items-center justify-between gap-1.5 bg-white/80 p-1.5 rounded-lg border border-slate-200 text-[11px]">
                            <span className="font-semibold text-slate-600">Card OCR Number:</span>
                            <span className="font-mono font-black text-[#0D47A1]">
                              {adminOcrResult.detectedLicenseNumber}
                            </span>
                            {selectedDriverModal.driverLicenseNumber !== adminOcrResult.detectedLicenseNumber && (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!adminOcrResult.detectedLicenseNumber) return;
                                  await updateDoc(doc(db, 'drivers', selectedDriverModal.uid), {
                                    driverLicenseNumber: adminOcrResult.detectedLicenseNumber,
                                  });
                                  setSelectedDriverModal({
                                    ...selectedDriverModal,
                                    driverLicenseNumber: adminOcrResult.detectedLicenseNumber,
                                  });
                                }}
                                className="min-h-[30px] text-[10px] bg-emerald-600 text-white px-2 py-0.5 rounded font-bold hover:bg-emerald-700 shrink-0"
                              >
                                Sync Number
                              </button>
                            )}
                          </div>
                        )}

                        <div className="text-[11px] text-slate-600 flex flex-wrap gap-1 items-center">
                          <span className="font-semibold">Security Markers:</span>
                          {adminOcrResult.matchedKeywords.length > 0 ? (
                            adminOcrResult.matchedKeywords.map((kw) => (
                              <span
                                key={kw}
                                className="bg-white/90 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200 text-[10px] font-bold"
                              >
                                ✓ {kw}
                              </span>
                            ))
                          ) : (
                            <span className="italic text-slate-500">None detected</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 font-medium text-center space-y-1">
                    <AlertTriangle className="w-4 h-4 text-amber-600 mx-auto" />
                    <p className="font-bold">No Driver&apos;s License Card uploaded yet</p>
                    <p className="text-[11px] text-amber-700">
                      This driver signed up before the license photo check was added.
                    </p>
                  </div>
                )}
              </div>

              {/* Completed Rides History */}
              {(() => {
                const driverStats = getDriverTripStats(selectedDriverModal.uid, selectedPerformanceDay);
                const visibleTrips =
                  driverModalDayFilter === 'ALL'
                    ? driverStats.completedTrips
                    : driverStats.completedTrips.filter(
                        (b) => getDayKey(b.completedAt || b.createdAt) === driverModalDayFilter
                      );
                return (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold text-slate-500 tabular-nums">
                        Completed Trips ({visibleTrips.length})
                      </div>
                      {driverStats.dailyBreakdown.length > 0 && (
                        <select
                          value={driverModalDayFilter}
                          onChange={(e) => setDriverModalDayFilter(e.target.value)}
                          aria-label="Filter driver completed trips by day"
                          className="text-[11px] font-bold text-[#0D47A1] bg-[#E3F2FD] border border-[#0D47A1]/30 rounded-lg px-2 py-1 focus:outline-none"
                        >
                          <option value="ALL">All Days ({driverStats.completedTrips.length})</option>
                          {driverStats.dailyBreakdown.map((day) => (
                            <option key={day.dayKey} value={day.dayKey}>
                              {day.label} ({day.tripsCount})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    {driverStats.dailyBreakdown.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDriverModalDayFilter('ALL')}
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md border transition-colors ${
                            driverModalDayFilter === 'ALL'
                              ? 'bg-[#0D47A1] text-white border-[#0D47A1]'
                              : 'bg-white border-slate-200 text-slate-600 hover:border-[#0D47A1]/50'
                          }`}
                        >
                          All ({driverStats.completedTrips.length})
                        </button>
                        {driverStats.dailyBreakdown.map((day) => (
                          <button
                            key={day.dayKey}
                            type="button"
                            onClick={() => setDriverModalDayFilter(day.dayKey)}
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md border transition-colors ${
                              driverModalDayFilter === day.dayKey
                                ? 'bg-[#0D47A1] text-white border-[#0D47A1]'
                                : 'bg-white border-slate-200 text-slate-700 hover:border-[#0D47A1]/50'
                            }`}
                          >
                            {day.label}: {day.tripsCount} ({day.passengersCount} pax)
                          </button>
                        ))}
                      </div>
                    )}

                    {visibleTrips.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        {driverModalDayFilter === 'ALL'
                          ? 'No completed trips recorded for this driver yet.'
                          : `No completed trips on ${formatDayLabel(driverModalDayFilter)}.`}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {visibleTrips.map((ride) => (
                          <div key={ride.id} className="bg-[#F8FAFC] p-3 rounded-xl border border-[#0D47A1]/30 text-xs space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-[#0D47A1] truncate">
                                User: {ride.customerName} · {ride.passengerCount || 1} Pax
                              </span>
                              <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                                {formatDate(ride.completedAt || ride.createdAt)}
                              </span>
                            </div>
                            <div className="text-slate-600 text-[11px] truncate">
                              {ride.pickup?.address} → {ride.destination?.address}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Pinned Footer Actions */}
            <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-[#0D47A1]/20 bg-slate-50/90 flex flex-wrap justify-between items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteConfirmTarget({
                    id: selectedDriverModal.uid,
                    name: selectedDriverModal.fullName,
                    role: 'driver',
                    email: selectedDriverModal.email,
                  });
                }}
                className="min-h-[44px] px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                title="Permanently remove driver account from database"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Delete Account</span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRfidModalDriver(selectedDriverModal);
                    setModalRfidInput(latestScannedRfid?.rfidUid || selectedDriverModal.rfidCardUid || '');
                    setSelectedDriverModal(null);
                  }}
                  title="Pair an RFID card to this driver account"
                  className="min-h-[44px] px-3 py-2 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm whitespace-nowrap"
                >
                  <CreditCard className="w-3.5 h-3.5 text-[#90CAF9] shrink-0" />
                  <span>Link RFID Card</span>
                </button>

                {selectedDriverModal.accountStatus === 'APPROVED' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSuspensionReason('');
                      setSuspendModalData({ type: 'driver', id: selectedDriverModal.uid, name: selectedDriverModal.fullName });
                    }}
                    title="Suspend driver privileges"
                    className="min-h-[44px] px-3 py-2 bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 font-bold text-xs rounded-xl whitespace-nowrap"
                  >
                    Suspend
                  </button>
                )}

                {selectedDriverModal.accountStatus === 'SUSPENDED' && (
                  <button
                    type="button"
                    onClick={() => handleUpdateDriverStatus(selectedDriverModal.uid, 'APPROVED')}
                    title="Reactivate suspended driver account"
                    className="min-h-[44px] px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl shadow-sm whitespace-nowrap"
                  >
                    Reactivate Account
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL 3: FULL RIDE ITINERARY DETAIL
         ========================================================================= */}
      {selectedBookingModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-5 max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl space-y-4 text-[#0D47A1]">
            <div className="flex items-center justify-between gap-2 border-b border-[#0D47A1]/20 pb-3">
              <div className="min-w-0">
                <h3 className="text-sm font-black text-[#0D47A1]">Trip Route & Details</h3>
                <p className="text-[10px] text-slate-500 font-bold">E-Shuttle Trip Record</p>
              </div>
              <button
                onClick={() => setSelectedBookingModal(null)}
                className="text-slate-400 hover:text-[#0D47A1] p-1 rounded-lg bg-[#E3F2FD] text-xs font-bold shrink-0"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap justify-between items-center gap-2 bg-[#F8FAFC] p-2.5 rounded-xl border border-[#0D47A1]/30">
                <span className="text-slate-500 font-bold uppercase text-[10px]">Status</span>
                <span className="font-black text-[#0D47A1] uppercase">{selectedBookingModal.status}</span>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] text-slate-500 font-bold uppercase">User Info</span>
                <div className="font-black text-[#0D47A1]">{selectedBookingModal.customerName}</div>
                <div className="text-slate-500 text-[11px]">{selectedBookingModal.customerPhone || 'N/A'}</div>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] text-slate-500 font-bold uppercase">Assigned Driver</span>
                <div className="font-black text-[#0D47A1]">{selectedBookingModal.driverName || 'Unassigned'}</div>
                <div className="text-slate-500 text-[11px]">{selectedBookingModal.driverVehicleInfo || 'N/A'}</div>
              </div>

              <div className="bg-[#F8FAFC] p-3 rounded-2xl border border-[#0D47A1]/30 space-y-1.5 min-w-0">
                <div className="text-[10px] text-slate-500 font-bold uppercase">Route</div>
                <div className="text-[#0D47A1] font-bold truncate">Pickup: {selectedBookingModal.pickup?.address}</div>
                <div className="text-[#0D47A1] font-bold truncate">Dropoff: {selectedBookingModal.destination?.address}</div>
              </div>

              <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-500 pt-1">
                <span>Requested: {formatDate(selectedBookingModal.createdAt)}</span>
                <span>Distance: {selectedBookingModal.distanceKm} km</span>
              </div>
            </div>

            <button
              onClick={() => setSelectedBookingModal(null)}
              title="Close details dialog"
              className="w-full py-2.5 bg-[#0D47A1] hover:bg-[#1565C0] text-white font-black text-xs rounded-2xl uppercase tracking-wider shadow-sm"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL 4: SEAMLESS DRIVER RFID PAIRING MODAL
         ========================================================================= */}
      {rfidModalDriver && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-5 sm:p-6 max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl space-y-4 animate-in fade-in zoom-in duration-200 text-[#0D47A1]">
            <div className="flex items-center justify-between gap-2 border-b border-[#0D47A1]/20 pb-3">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-9 h-9 bg-[#0D47A1] text-white rounded-xl flex items-center justify-center shrink-0 shadow-sm">
                  <CreditCard className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-black text-[#0D47A1] truncate">Link RFID Card to Driver</h3>
                  <p className="text-[10px] text-emerald-600 font-bold">✓ Account Approved & Active</p>
                </div>
              </div>
              <button
                onClick={() => setRfidModalDriver(null)}
                className="text-slate-400 hover:text-[#0D47A1] text-xs font-bold p-1 rounded-lg bg-[#E3F2FD] transition-colors shrink-0"
              >
                ✕
              </button>
            </div>

            <div className="bg-[#F8FAFC] border border-[#0D47A1]/30 rounded-2xl p-3 text-xs space-y-1 min-w-0">
              <div className="font-bold text-[#0D47A1] flex flex-wrap items-center justify-between gap-1.5">
                <span className="truncate">Driver: {rfidModalDriver.fullName}</span>
                <span className="text-[10px] text-slate-500 font-mono shrink-0">{rfidModalDriver.phone}</span>
              </div>
              <div className="text-slate-500 text-[11px] truncate">{rfidModalDriver.email}</div>
            </div>

            {/* Live Hardware Scan Alert Banner */}
            {latestScannedRfid && (
              <div className="p-2.5 bg-[#E3F2FD] border border-[#0D47A1] rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs text-[#0D47A1] shadow-sm animate-in fade-in">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2 h-2 bg-[#0D47A1] rounded-full animate-ping shrink-0" />
                  <span className="break-all">
                    <strong>⚡ Card Scan:</strong> ID <code className="font-mono bg-white px-1.5 py-0.5 rounded text-[#0D47A1] font-bold border border-[#0D47A1] break-all">{latestScannedRfid.rfidUid}</code>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setModalRfidInput(latestScannedRfid.rfidUid)}
                  className="text-[10px] bg-[#0D47A1] hover:bg-[#1565C0] text-white font-bold px-2.5 py-1 rounded-lg uppercase transition-colors shadow-sm shrink-0"
                >
                  Auto-fill
                </button>
              </div>
            )}

            <form onSubmit={handleSaveRfidInModal} className="space-y-3">
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-[10px] uppercase font-bold text-slate-500">
                    Enter or Scan RFID Card Number
                  </label>
                  {modalRfidInput.trim().length > 0 && !getRfidValidationError(modalRfidInput.trim()) && (
                    <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-1">
                      <CheckCircle className="w-3 h-3" /> Valid RFID UID
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  required
                  placeholder="e.g., 47-10-CC-14 or A3-4F-89-12"
                  value={modalRfidInput}
                  onChange={(e) => {
                    setModalRfidInput(formatRfidUid(e.target.value));
                    setModalRfidError(null);
                  }}
                  className={`w-full mt-1 bg-[#F8FAFC] border-2 rounded-xl p-3 text-sm font-mono font-bold uppercase focus:outline-none placeholder:text-slate-400 transition-colors ${
                    (modalRfidError || (modalRfidInput.trim().length > 0 && getRfidValidationError(modalRfidInput.trim())))
                      ? 'border-rose-400 focus:border-rose-500 bg-rose-50/30 text-rose-900'
                      : modalRfidInput.trim().length > 0
                      ? 'border-emerald-500 text-[#0D47A1]'
                      : 'border-[#0D47A1] text-[#0D47A1]'
                  }`}
                />
                {(modalRfidError || (modalRfidInput.trim().length > 0 && getRfidValidationError(modalRfidInput.trim()))) && (
                  <p className="text-[10px] text-rose-600 font-semibold flex items-center gap-1 mt-1">
                    <AlertCircle className="w-3 h-3 flex-shrink-0" />
                    <span>{modalRfidError || getRfidValidationError(modalRfidInput.trim())}</span>
                  </p>
                )}
              </div>

              {/* Quick Fill Demo Tags */}
              <div className="space-y-1.5">
                <span className="text-[10px] text-slate-500 font-semibold uppercase">Example Card Numbers:</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalRfidInput('47-10-CC-14')}
                    className="px-2.5 py-1 bg-[#E3F2FD] border border-[#0D47A1] text-[#0D47A1] font-mono text-[10px] font-bold rounded-lg hover:bg-[#90CAF9]/40 transition-colors"
                  >
                    47-10-CC-14
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalRfidInput('8B-22-FA-01')}
                    className="px-2.5 py-1 bg-[#E3F2FD] border border-[#0D47A1] text-[#0D47A1] font-mono text-[10px] font-bold rounded-lg hover:bg-[#90CAF9]/40 transition-colors"
                  >
                    8B-22-FA-01
                  </button>
                </div>
              </div>

              {modalSuccessMsg && (
                <div className="p-2.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold text-center">
                  {modalSuccessMsg}
                </div>
              )}

              <div className="pt-2 space-y-2">
                <button
                  type="submit"
                  disabled={modalPairing || !modalRfidInput}
                  className="w-full py-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-2xl font-black text-xs shadow-lg uppercase tracking-wider disabled:opacity-50 transition-all flex items-center justify-center gap-2"
                >
                  <CreditCard className="w-4 h-4 text-[#90CAF9]" />
                  <span>{modalPairing ? 'Linking Card...' : 'Link RFID Card'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (rfidModalDriver) {
                      setTargetRfidDriverId(rfidModalDriver.uid);
                      setEbikeSubTab('rfid');
                      setActiveTab('ebikes');
                      setRfidModalDriver(null);
                    }
                  }}
                  title="Navigate to E-Shuttles and RFID management panel"
                  className="w-full py-2.5 bg-[#E3F2FD] hover:bg-[#90CAF9]/40 text-[#0D47A1] border-2 border-[#0D47A1] rounded-2xl font-bold text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5"
                >
                  <span>Open E-Shuttles & RFID Page</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================================
          VIEW 5.5: INCIDENTS & SUPPORT TICKETS MANAGEMENT
         ========================================================================= */}
      {currentTab === 'incidents' && (
        <div className="space-y-5 animate-in fade-in duration-200">
          {/* Suspension Appeals Management Card (Only shows active/unresolved appeals; resolved appeals move to the Resolved tab) */}
          {ticketStatusFilter !== 'resolved' && ticketStatusFilter !== 'dismissed' && (() => {
            const activeSuspensionAppeals = incidentTickets.filter(
              (t) =>
                (t.subject?.includes('Suspension Appeal') || t.description?.includes('[SUSPENSION APPEAL]')) &&
                t.status !== 'resolved' &&
                t.status !== 'closed' &&
                t.status !== 'dismissed'
            );
            return (
              <div className="bg-white border-2 border-rose-500 rounded-3xl p-4 shadow-md space-y-3 min-w-0 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-rose-600 text-white flex items-center justify-center font-black shrink-0">
                      <ShieldAlert className="w-4.5 h-4.5 text-white" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-black text-sm text-[#0D47A1]">
                        Account Suspension Appeals ({activeSuspensionAppeals.length})
                      </h3>
                      <p className="text-[10px] text-slate-500 font-bold">
                        Pending appeals only — resolved appeals automatically move to the Resolved tab & end chat session
                      </p>
                    </div>
                  </div>
                </div>

                {activeSuspensionAppeals.length === 0 ? (
                  <div className="text-center py-6 text-slate-400 space-y-1 bg-[#F8FAFC] rounded-2xl border border-dashed border-slate-200">
                    <CheckCircle className="w-7 h-7 mx-auto text-emerald-500" />
                    <p className="text-xs font-bold text-slate-600">No pending suspension appeals</p>
                    <p className="text-[10px] text-slate-400">
                      When suspended users or drivers submit formal appeals, they appear here until resolved.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {activeSuspensionAppeals.map((ticket) => (
                      <div
                        key={ticket.id}
                        className="p-4 bg-rose-50/50 border-2 border-rose-200 rounded-2xl space-y-2.5 shadow-sm min-w-0 overflow-hidden"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="px-2.5 py-0.5 bg-rose-600 text-white font-black text-[10px] uppercase rounded-full">
                              {ticket.reporterRole} Appeal
                            </span>
                            <span className="text-xs font-black text-[#0D47A1]">
                              {ticket.reporterName}
                            </span>
                            <span className="text-[10px] text-slate-400 font-bold">
                              Ticket #{ticket.ticketNumber}
                            </span>
                          </div>
                          <span className="px-2.5 py-0.5 font-bold text-[10px] rounded-full uppercase bg-amber-100 text-amber-700">
                            {ticket.status}
                          </span>
                        </div>

                        <div className="bg-white border border-slate-200 rounded-xl p-3 text-xs text-slate-700 whitespace-pre-line">
                          {ticket.description}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span className="text-[10px] text-slate-400 font-bold">
                            Submitted: {ticket.createdAt ? new Date(ticket.createdAt).toLocaleString() : 'Recently'}
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              onClick={async () => {
                                if (ticket.channelId) {
                                  setSelectedTicketChannelId(ticket.channelId);
                                } else {
                                  const ctype = ticket.reporterRole === 'driver' ? 'driver_admin' : 'user_admin';
                                  const cid = await getOrCreateChannel(
                                    ctype,
                                    { id: 'admin', name: 'Platform Administrator', role: 'admin' },
                                    { id: ticket.reporterId, name: ticket.reporterName, role: (ticket.reporterRole as any) || 'customer' },
                                    undefined,
                                    `Investigation: ${ticket.reporterName}`,
                                    'Suspension Appeal & Review'
                                  );
                                  setSelectedTicketChannelId(cid);
                                }
                              }}
                              className="px-3 py-1.5 bg-[#0D47A1] text-white hover:bg-[#1565C0] font-black text-xs rounded-xl shadow flex items-center gap-1 active:scale-95 transition-transform"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>Investigation Chat</span>
                            </button>

                            <button
                              onClick={() => {
                                promptAdminPin({
                                  title: 'Authorize Account Reactivation',
                                  actionDescription: `Enter Security PIN to approve appeal and lift suspension for ${ticket.reporterRole} "${ticket.reporterName}".`,
                                  entityName: `${ticket.reporterName} (${ticket.reporterRole})`,
                                  severity: 'warning',
                                  onConfirm: async () => {
                                    try {
                                      if (ticket.reporterRole === 'driver') {
                                        await updateDoc(doc(db, 'drivers', ticket.reporterId), {
                                          accountStatus: 'APPROVED',
                                          suspendedUntil: null,
                                          suspensionReason: null,
                                          updatedAt: serverTimestamp(),
                                        });
                                      } else {
                                        await updateDoc(doc(db, 'users', ticket.reporterId), {
                                          accountStatus: 'APPROVED',
                                          suspendedUntil: null,
                                          suspensionReason: null,
                                          updatedAt: serverTimestamp(),
                                        });
                                      }
                                      await updateTicketStatus(
                                        ticket.id,
                                        'resolved',
                                        'Suspension lifted by admin upon appeal review. Investigation session ended.'
                                      );
                                      addAppNotification(
                                        {
                                          title: `✅ Appeal Approved & Suspension Lifted!`,
                                          message: `Your suspension appeal (#${ticket.ticketNumber}) was approved by an Administrator. Your account is now active and reinstated.`,
                                          type: 'account',
                                          meta: {
                                            ticketId: ticket.id,
                                            ticketNumber: ticket.ticketNumber,
                                            accountStatus: 'APPROVED',
                                          },
                                        },
                                        ticket.reporterId
                                      );
                                      logActivity({
                                        action: 'STATUS_CHANGE',
                                        actionLabel: 'Suspension Lifted',
                                        entityType: ticket.reporterRole === 'driver' ? 'DRIVER' : 'USER',
                                        entityId: ticket.reporterId,
                                        entityName: ticket.reporterName,
                                        summary: `Suspension lifted for ${ticket.reporterName} following appeal review`,
                                        details: { summary: `Admin approved appeal & lifted account suspension` },
                                        performedBy: {
                                          uid: currentUser?.uid || 'admin',
                                          name: userProfile?.fullName || 'Platform Administrator',
                                          role: 'admin',
                                        },
                                        severity: 'success',
                                      }).catch(() => {});
                                      toast.success(
                                        `Suspension lifted for ${ticket.reporterName}. Appeal moved to Resolved & chat session ended.`
                                      );
                                    } catch (e: any) {
                                      console.error('Error lifting suspension:', e);
                                      toast.error(e?.message || 'Failed to lift suspension');
                                    }
                                  },
                                });
                              }}
                              className="px-3 py-1.5 bg-emerald-600 text-white hover:bg-emerald-500 font-black text-xs rounded-xl shadow flex items-center gap-1 active:scale-95 transition-transform"
                            >
                              <CheckCircle className="w-3.5 h-3.5" />
                              <span>Lift Suspension (Approve)</span>
                            </button>

                            <button
                              onClick={async () => {
                                await updateTicketStatus(
                                  ticket.id,
                                  'resolved',
                                  'Suspension appeal reviewed and closed by administrator. Investigation session ended.'
                                );
                                toast.info(
                                  `Appeal #${ticket.ticketNumber} marked as Resolved & chat session ended.`
                                );
                              }}
                              className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-black text-xs rounded-xl flex items-center gap-1 active:scale-95 transition-transform"
                            >
                              <Check className="w-3.5 h-3.5 text-slate-600" />
                              <span>End Session & Resolve</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Live 2-Way Helpdesk Support Channels Card Section — Collapsible, Paginated & Auto-Archiving */}
          {(() => {
            const activeSupportChannels = supportChannels.filter((c) => !isSupportChannelArchived(c));
            const archivedSupportChannels = supportChannels.filter((c) => isSupportChannelArchived(c));
            const displayedChannels =
              helpdeskViewTab === 'active' ? activeSupportChannels : archivedSupportChannels;
            const totalPages = Math.max(1, Math.ceil(displayedChannels.length / HELPDESK_PAGE_SIZE));
            const safePage = Math.min(helpdeskPage, totalPages);
            const paginatedChannels = displayedChannels.slice(
              (safePage - 1) * HELPDESK_PAGE_SIZE,
              safePage * HELPDESK_PAGE_SIZE
            );
            const totalActiveUnread = activeSupportChannels.reduce(
              (sum, c) => sum + (c.unreadCounts?.['admin'] || 0),
              0
            );

            return (
              <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-4 shadow-md space-y-3 transition-all min-w-0 overflow-hidden">
                {/* Collapsible Header Row */}
                <div
                  onClick={() => setIsHelpdeskExpanded((prev) => !prev)}
                  className="flex items-center justify-between gap-2 cursor-pointer select-none"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-[#0D47A1] text-white flex items-center justify-center font-black shrink-0 relative">
                      <Headphones className="w-4 h-4 text-white" />
                      {totalActiveUnread > 0 && (
                        <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-rose-500 rounded-full border-2 border-white animate-pulse" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-black text-sm text-[#0D47A1]">
                          Live Helpdesk Support Chats ({activeSupportChannels.length})
                        </h3>
                        {totalActiveUnread > 0 && (
                          <span className="px-2 py-0.5 bg-rose-600 text-white font-black text-[10px] rounded-full animate-pulse">
                            {totalActiveUnread} Unread
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500 font-bold truncate">
                        Inactive chats (&gt;3 days) &amp; resolved cases auto-archive to prevent clutter
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsHelpdeskExpanded((prev) => !prev);
                    }}
                    className="px-2.5 py-1.5 bg-[#E3F2FD] hover:bg-[#BBDEFB] text-[#0D47A1] font-black text-xs rounded-xl flex items-center gap-1 shrink-0 transition-colors"
                  >
                    <span>{isHelpdeskExpanded ? 'Collapse' : 'Expand'}</span>
                    {isHelpdeskExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {/* Collapsible Body */}
                {isHelpdeskExpanded && (
                  <div className="pt-2.5 border-t border-slate-100 space-y-3 animate-in fade-in duration-150">
                    {/* Active vs Archived Tabs + Quick Archive All Read */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setHelpdeskViewTab('active');
                            setHelpdeskPage(1);
                          }}
                          className={`px-3 py-1 rounded-xl text-xs font-black transition-all ${
                            helpdeskViewTab === 'active'
                              ? 'bg-[#0D47A1] text-white shadow-xs'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          Active ({activeSupportChannels.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setHelpdeskViewTab('archived');
                            setHelpdeskPage(1);
                          }}
                          className={`px-3 py-1 rounded-xl text-xs font-black transition-all flex items-center gap-1 ${
                            helpdeskViewTab === 'archived'
                              ? 'bg-[#0D47A1] text-white shadow-xs'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          <Archive className="w-3 h-3" />
                          <span>Archived ({archivedSupportChannels.length})</span>
                        </button>
                      </div>

                      {helpdeskViewTab === 'active' &&
                        activeSupportChannels.some((c) => (c.unreadCounts?.['admin'] || 0) === 0) && (
                          <button
                            type="button"
                            onClick={async () => {
                              const readChans = activeSupportChannels.filter(
                                (c) => (c.unreadCounts?.['admin'] || 0) === 0
                              );
                              for (const ch of readChans) {
                                await archiveChatChannel(ch.id, true);
                              }
                              toast.info(`Archived ${readChans.length} read support chat(s).`);
                            }}
                            className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] rounded-xl flex items-center gap-1 transition-colors"
                            title="Move all read chats to Archived"
                          >
                            <Archive className="w-3 h-3 text-slate-500" />
                            <span>Archive All Read</span>
                          </button>
                        )}
                    </div>

                    {displayedChannels.length === 0 ? (
                      <div className="text-center py-6 text-slate-400 space-y-1 bg-[#F8FAFC] rounded-2xl border border-dashed border-slate-200">
                        <MessageSquare className="w-7 h-7 mx-auto text-slate-300" />
                        <p className="text-xs font-bold text-slate-600">
                          {helpdeskViewTab === 'active'
                            ? 'No active user support chats'
                            : 'No archived support chats'}
                        </p>
                        <p className="text-[10px] text-slate-400">
                          {helpdeskViewTab === 'active'
                            ? 'New support inquiries appear here. Inactive (>3 days) and resolved threads move to Archived.'
                            : 'Resolved or inactive support conversations are stored here.'}
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {paginatedChannels.map((c) => {
                            const unread = c.unreadCounts?.['admin'] || 0;
                            const isEnded =
                              c.sessionStatus === 'ended' ||
                              c.lastMessage?.includes('🔒 Session Ended') ||
                              c.lastMessage?.includes('🔒 [SESSION ENDED]');

                            return (
                              <div
                                key={c.id}
                                onClick={() => setSelectedTicketChannelId(c.id)}
                                className="p-3 bg-[#F8FAFC] hover:bg-[#E3F2FD]/60 border-2 border-slate-200 hover:border-[#0D47A1] rounded-2xl cursor-pointer transition-all flex items-center justify-between gap-2 shadow-xs min-w-0 overflow-hidden"
                              >
                                <div className="min-w-0 space-y-0.5 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-black text-[#0D47A1] truncate">
                                      {c.title || 'Support Chat'}
                                    </span>
                                    {unread > 0 && (
                                      <span className="px-2 py-0.5 bg-rose-600 text-white font-black text-[9px] rounded-full animate-pulse shrink-0">
                                        {unread} NEW
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-600 font-medium truncate">
                                    {c.lastMessage || 'Channel active'}
                                  </p>
                                  <p className="text-[9px] text-slate-400 font-bold tabular-nums">
                                    {c.updatedAt ? new Date(c.updatedAt).toLocaleString() : ''}
                                  </p>
                                </div>

                                <div
                                  className="flex items-center gap-1.5 shrink-0"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {helpdeskViewTab === 'active' ? (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        await archiveChatChannel(c.id, true);
                                        toast.info(`Archived "${c.title || 'Support Chat'}"`);
                                      }}
                                      className="p-2 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-700 border border-slate-200 rounded-xl transition-colors"
                                      title="Archive this chat"
                                    >
                                      <Archive className="w-3.5 h-3.5" />
                                    </button>
                                  ) : (
                                    !isEnded && (
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          await archiveChatChannel(c.id, false);
                                          toast.info(`Restored "${c.title || 'Support Chat'}" to Active`);
                                        }}
                                        className="p-2 bg-white hover:bg-slate-100 text-[#0D47A1] border border-slate-200 rounded-xl transition-colors"
                                        title="Restore chat to Active"
                                      >
                                        <ArchiveRestore className="w-3.5 h-3.5" />
                                      </button>
                                    )
                                  )}

                                  {isEnded ? (
                                    <span
                                      onClick={() => setSelectedTicketChannelId(c.id)}
                                      className="px-2.5 py-1.5 bg-slate-100 text-slate-500 border border-slate-200 font-black text-[11px] rounded-xl flex items-center gap-1 whitespace-nowrap"
                                      title="Session ended — click to view transcript"
                                    >
                                      <span>🔒 Ended</span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setSelectedTicketChannelId(c.id)}
                                      className="px-3 py-1.5 bg-[#0D47A1] text-white font-black text-xs rounded-xl shadow-xs hover:bg-[#1565C0] flex items-center gap-1 active:scale-95 transition-transform"
                                    >
                                      <MessageSquare className="w-3.5 h-3.5" />
                                      <span>Chat</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Pagination Controls when more than 4 chats */}
                        {totalPages > 1 && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                            <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                              Showing {(safePage - 1) * HELPDESK_PAGE_SIZE + 1}–
                              {Math.min(safePage * HELPDESK_PAGE_SIZE, displayedChannels.length)} of{' '}
                              {displayedChannels.length} chats
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={safePage <= 1}
                                onClick={() => setHelpdeskPage((p) => Math.max(1, p - 1))}
                                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 font-black rounded-xl flex items-center gap-1 transition-colors"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                                <span>Prev</span>
                              </button>
                              <span className="px-2.5 py-1 bg-[#E3F2FD] text-[#0D47A1] font-black rounded-xl tabular-nums">
                                {safePage} / {totalPages}
                              </span>
                              <button
                                type="button"
                                disabled={safePage >= totalPages}
                                onClick={() => setHelpdeskPage((p) => Math.min(totalPages, p + 1))}
                                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 font-black rounded-xl flex items-center gap-1 transition-colors"
                              >
                                <span>Next</span>
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Ticket Filter Chips */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {[
              {
                id: 'active',
                label: `Active (${
                  incidentTickets.filter((t) => t.status === 'open' || t.status === 'in_progress').length
                })`,
              },
              { id: 'open', label: `Open (${incidentTickets.filter((t) => t.status === 'open').length})` },
              {
                id: 'in_progress',
                label: `In Progress (${incidentTickets.filter((t) => t.status === 'in_progress').length})`,
              },
              {
                id: 'resolved',
                label: `Resolved (${
                  incidentTickets.filter((t) => t.status === 'resolved' || t.status === 'closed').length
                })`,
              },
              {
                id: 'dismissed',
                label: `Dismissed (${incidentTickets.filter((t) => t.status === 'dismissed').length})`,
              },
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setTicketStatusFilter(f.id)}
                className={`px-2.5 sm:px-3 py-1.5 rounded-xl font-extrabold text-[11px] sm:text-xs transition-colors ${
                  ticketStatusFilter === f.id
                    ? 'bg-[#0D47A1] text-white shadow-md'
                    : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Tickets List */}
          <div className="space-y-3">
            {incidentTickets.filter((t) => {
              if (ticketStatusFilter === 'active') return t.status === 'open' || t.status === 'in_progress';
              if (ticketStatusFilter === 'resolved') return t.status === 'resolved' || t.status === 'closed';
              return t.status === ticketStatusFilter;
            }).length === 0 ? (
              <div className="bg-white border-2 border-slate-200 rounded-3xl p-10 text-center text-slate-400 space-y-2">
                <ShieldAlert className="w-10 h-10 mx-auto text-slate-300" />
                <p className="text-sm font-bold text-slate-600">
                  {ticketStatusFilter === 'active'
                    ? 'No active incident reports or appeals'
                    : 'No incident tickets matching filter'}
                </p>
              </div>
            ) : (
              incidentTickets
                .filter((t) => {
                  if (ticketStatusFilter === 'active') return t.status === 'open' || t.status === 'in_progress';
                  if (ticketStatusFilter === 'resolved') return t.status === 'resolved' || t.status === 'closed';
                  return t.status === ticketStatusFilter;
                })
                .map((ticket) => {
                  const catInfo = INCIDENT_CATEGORIES[ticket.category] || INCIDENT_CATEGORIES.other;
                  const isTicketEnded =
                    ticket.status === 'resolved' ||
                    ticket.status === 'closed' ||
                    ticket.status === 'dismissed';

                  return (
                    <div
                      key={ticket.id}
                      onClick={() => setManagingTicketId(ticket.id)}
                      className="bg-white border-2 border-[#0D47A1] rounded-2xl p-3.5 sm:p-4 shadow-sm hover:bg-[#E3F2FD]/25 transition-colors space-y-2.5 cursor-pointer min-w-0 overflow-hidden"
                    >
                      {/* Compact Ticket Header Row */}
                      <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span className="text-xs font-mono font-black bg-[#0D47A1] text-white px-2 py-0.5 rounded-lg shrink-0">
                            #{ticket.ticketNumber}
                          </span>
                          <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg uppercase shrink-0 ${catInfo.color}`}>
                            {catInfo.icon} {catInfo.label}
                          </span>
                          <span
                            className={`text-[10px] font-black px-2 py-0.5 rounded-md uppercase shrink-0 ${
                              ticket.priority === 'emergency'
                                ? 'bg-rose-600 text-white'
                                : ticket.priority === 'high'
                                ? 'bg-orange-100 text-orange-800'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {ticket.priority}
                          </span>
                          <span
                            className={`text-[10px] font-black px-2 py-0.5 rounded-md uppercase shrink-0 ${
                              ticket.status === 'resolved' || ticket.status === 'closed'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : ticket.status === 'dismissed'
                                ? 'bg-slate-100 text-slate-600'
                                : 'bg-amber-50 text-amber-800 border border-amber-300'
                            }`}
                          >
                            {ticket.status.replace('_', ' ')}
                          </span>
                        </div>

                        {/* Compact Primary Actions */}
                        <div
                          className="flex items-center gap-1.5 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isTicketEnded ? (
                            <span
                              className="h-9 px-2 bg-slate-100 text-slate-500 border border-slate-200 font-black text-[10px] sm:text-[11px] rounded-xl flex items-center gap-1 select-none"
                              title="This report is resolved — chat session has ended"
                            >
                              <span>🔒 Session Ended</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  if (ticket.channelId) {
                                    setSelectedTicketChannelId(ticket.channelId);
                                  } else {
                                    const cid = await getOrCreateTicketChatChannel(ticket);
                                    setSelectedTicketChannelId(cid);
                                  }
                                } catch {
                                  toast.error('Could not open chat channel.');
                                }
                              }}
                              className="h-9 w-9 sm:w-auto sm:px-2.5 bg-[#0D47A1] hover:bg-[#1565C0] text-white font-black text-xs rounded-xl shadow-xs flex items-center justify-center gap-1 active:scale-95 transition-transform"
                              title="Open Chat with Reporter"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Chat</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setManagingTicketId(ticket.id)}
                            className="h-9 px-2.5 bg-[#E3F2FD] hover:bg-[#BBDEFB] text-[#0D47A1] border border-[#0D47A1]/40 font-black text-xs rounded-xl flex items-center gap-1 active:scale-95 transition-transform"
                            title="Manage ticket status, warning, suspension, and resolution"
                          >
                            <Settings className="w-3.5 h-3.5 text-[#0D47A1]" />
                            <span>Manage</span>
                          </button>
                        </div>
                      </div>

                      {/* Ticket Subject & 2-Line Preview */}
                      <div className="space-y-1">
                        <h3 className="font-black text-sm text-[#0D47A1] leading-snug">{ticket.subject}</h3>
                        <p className="text-xs text-slate-600 font-medium line-clamp-2 leading-relaxed">
                          {ticket.description}
                        </p>
                      </div>

                      {/* Quiet Unboxed Metadata Footer */}
                      <div className="text-[11px] text-slate-500 font-medium flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
                        <span>
                          Reporter: <strong className="text-[#0D47A1]">{ticket.reporterName}</strong> ({ticket.reporterRole})
                        </span>
                        {ticket.tripSnapshot && (
                          <>
                            <span className="text-slate-300">·</span>
                            <span className="text-[#0D47A1] font-bold">Tagged Trip Attached</span>
                          </>
                        )}
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-400 tabular-nums">
                          {new Date(ticket.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                  );
                })
            )}
          </div>
        </div>
      )}

      {/* Admin Warning Dialog Modal */}
      {adminWarningModal && (() => {
        const autoTarget = resolveReportedTarget(adminWarningModal.ticket);
        const chosenDriver = !autoTarget
          ? drivers.find((d) => d.uid === adminWarningModal.selectedTargetId)
          : null;
        const effectiveTarget = autoTarget
          || (chosenDriver ? { id: chosenDriver.uid, name: chosenDriver.fullName, role: 'driver' as const } : null);

        return (
          <div className="fixed inset-0 z-60 bg-black/70 flex items-center justify-center p-3 animate-in fade-in select-none">
            <div className="bg-white border-2 border-amber-500 rounded-3xl p-5 w-full max-w-md shadow-2xl space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                  <AlertOctagon className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-black text-slate-900">Issue Official Warning</h3>
                  {effectiveTarget ? (
                    <p className="text-[11px] text-slate-600 font-semibold truncate">
                      Reported {effectiveTarget.role === 'driver' ? 'Driver' : 'User'}:{' '}
                      <span className="text-[#0D47A1] font-black">{effectiveTarget.name}</span>
                    </p>
                  ) : (
                    <p className="text-[11px] text-amber-700 font-bold">
                      Select the reported driver (Reporter {adminWarningModal.ticket.reporterName} will not be warned)
                    </p>
                  )}
                </div>
              </div>

              {!autoTarget && (
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-slate-700 block">
                    Select Reported Driver *
                  </label>
                  <select
                    value={adminWarningModal.selectedTargetId}
                    onChange={(e) =>
                      setAdminWarningModal({
                        ...adminWarningModal,
                        selectedTargetId: e.target.value,
                      })
                    }
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2.5 text-xs font-bold text-[#0D47A1] focus:outline-none focus:border-amber-500"
                  >
                    <option value="">-- Choose Reported Driver --</option>
                    {drivers.map((drv) => (
                      <option key={drv.uid} value={drv.uid}>
                        {drv.fullName} {drv.vehicleInfo ? `(${sanitizeVehicleInfo(drv.vehicleInfo)})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-black text-slate-700 block">
                  Warning Notice / Violation Reason *
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder="State clear reason for this official warning..."
                  value={adminWarningModal.reason}
                  onChange={(e) =>
                    setAdminWarningModal({
                      ...adminWarningModal,
                      reason: e.target.value,
                    })
                  }
                  className="w-full bg-slate-50 border border-slate-300 rounded-2xl p-3 text-xs text-slate-800 font-medium focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAdminWarningModal(null)}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!effectiveTarget || !adminWarningModal.reason.trim() || isSubmittingAdminWarning}
                  onClick={async () => {
                    if (!effectiveTarget) return;
                    setIsSubmittingAdminWarning(true);
                    try {
                      await issueTicketWarning({
                        ticketId: adminWarningModal.ticket.id,
                        targetUserId: effectiveTarget.id,
                        targetRole: effectiveTarget.role,
                        targetName: effectiveTarget.name,
                        warningReason: adminWarningModal.reason.trim(),
                        adminUser: {
                          uid: currentUser?.uid || 'admin',
                          name: userProfile?.fullName || 'Platform Administrator',
                        },
                      });
                      toast.success(`Official warning issued to ${effectiveTarget.name}!`);
                      setAdminWarningModal(null);
                    } catch (err) {
                      toast.error('Failed to issue warning.');
                    } finally {
                      setIsSubmittingAdminWarning(false);
                    }
                  }}
                  className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 font-black text-xs rounded-xl shadow transition-all"
                >
                  {isSubmittingAdminWarning ? 'Sending Notice...' : 'Send Warning'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Admin Resolution & Dismissal Modal with Optional Note */}
      {adminResolutionModal && (
        <div className="fixed inset-0 z-60 bg-black/70 flex items-center justify-center p-3 animate-in fade-in select-none">
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-5 w-full max-w-md shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                adminResolutionModal.status === 'resolved' ? 'bg-emerald-100 text-emerald-600' : 'bg-rose-100 text-rose-600'
              }`}>
                {adminResolutionModal.status === 'resolved' ? <CheckCircle2 className="w-6 h-6" /> : <XCircle className="w-6 h-6" />}
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  {adminResolutionModal.status === 'resolved' ? 'Resolve Incident Ticket' : 'Dismiss Incident Ticket'}
                </h3>
                <p className="text-[11px] text-slate-500 font-medium">
                  Ticket #{adminResolutionModal.ticket.ticketNumber} • {adminResolutionModal.ticket.subject}
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-black text-slate-700 block">
                {adminResolutionModal.status === 'resolved' ? 'Resolution Notes (Optional)' : 'Dismissal Reason (Optional)'}
              </label>
              <textarea
                rows={3}
                placeholder={
                  adminResolutionModal.status === 'resolved'
                    ? 'e.g. Spoke with passenger and driver, item returned to station desk...'
                    : 'e.g. Duplicate report or non-actionable inquiry...'
                }
                value={adminResolutionModal.note}
                onChange={(e) =>
                  setAdminResolutionModal({
                    ...adminResolutionModal,
                    note: e.target.value,
                  })
                }
                className="w-full bg-slate-50 border border-slate-300 rounded-2xl p-3 text-xs text-slate-800 font-medium focus:outline-none focus:border-[#0D47A1]"
              />
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAdminResolutionModal(null)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSubmittingResolution}
                onClick={async () => {
                  setIsSubmittingResolution(true);
                  try {
                    await updateTicketStatus(
                      adminResolutionModal.ticket.id,
                      adminResolutionModal.status,
                      adminResolutionModal.status === 'resolved' ? adminResolutionModal.note.trim() || undefined : undefined,
                      adminResolutionModal.status === 'dismissed' ? adminResolutionModal.note.trim() || undefined : undefined
                    );
                    toast.success(
                      `Ticket #${adminResolutionModal.ticket.ticketNumber} marked as ${adminResolutionModal.status.toUpperCase()}.`
                    );
                    setAdminResolutionModal(null);
                  } catch (err) {
                    toast.error('Failed to update ticket.');
                  } finally {
                    setIsSubmittingResolution(false);
                  }
                }}
                className={`flex-1 py-2.5 text-white font-black text-xs rounded-xl shadow transition-all ${
                  adminResolutionModal.status === 'resolved'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {isSubmittingResolution
                  ? 'Updating...'
                  : adminResolutionModal.status === 'resolved'
                  ? 'Confirm Resolution'
                  : 'Confirm Dismissal'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          VIEW 7: ACTIVITY AUDIT LOGS & CRUD BACKTRACKING
         ========================================================================= */}
      {(currentTab === 'logs' || currentTab === 'audit') && <ActivityLogsView />}

      {/* Bottom Clearance Spacer for Fixed Navigation Bar */}
      <div className="h-32 w-full shrink-0" />

      {/* Direct Ticket & Direct User 2-Way Chat Drawer */}
      {(selectedTicketChannelId || directChatTarget) && (
        <ChatDrawer
          isOpen={!!(selectedTicketChannelId || directChatTarget)}
          onClose={() => {
            setSelectedTicketChannelId(null);
            setDirectChatTarget(null);
          }}
          initialChannelId={selectedTicketChannelId}
          initialTargetUser={directChatTarget || undefined}
        />
      )}

      {/* FULL RESOLUTION DRIVER'S LICENSE CARD LIGHTBOX MODAL */}
      {licensePreviewUrl && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-4 max-w-2xl w-full shadow-2xl space-y-3 my-auto text-[#0D47A1] relative">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
              <div className="flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-[#0D47A1]" />
                <h3 className="text-sm font-black text-[#0D47A1]">Driver's License Card Validation Photo</h3>
              </div>
              <button
                type="button"
                onClick={() => setLicensePreviewUrl(null)}
                className="w-8 h-8 bg-[#E3F2FD] hover:bg-[#0D47A1] text-[#0D47A1] hover:text-white rounded-full flex items-center justify-center font-bold text-xs transition-colors"
                title="Close photo viewer"
              >
                ✕
              </button>
            </div>

            <div className="relative w-full max-h-[70vh] overflow-auto bg-slate-900 rounded-2xl flex items-center justify-center p-2 border border-slate-300">
              <img
                src={licensePreviewUrl}
                alt="Driver License Full Quality"
                className="max-w-full max-h-[65vh] object-contain rounded-lg"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[10px] text-slate-500 font-medium">
                Official E-Shuttle Driver Document - Admin Validation View
              </span>
              <button
                type="button"
                onClick={() => setLicensePreviewUrl(null)}
                className="px-4 py-2 bg-[#0D47A1] hover:bg-[#1565C0] text-white font-black text-xs rounded-xl shadow uppercase tracking-wider shrink-0"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FAQs, Route Specs, History & Developer Team Info Modal */}
      <FaqAboutModal
        isOpen={isFaqOpen}
        onClose={() => setIsFaqOpen(false)}
      />

      {/* MODAL: CREATE ACCOUNT (PASSENGER, DRIVER, ADMIN) */}
      {showCreateAccountModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-6 max-w-lg w-full shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto text-[#0D47A1]">
            <div className="flex items-center justify-between border-b border-[#0D47A1]/20 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 bg-[#0D47A1] text-white rounded-xl flex items-center justify-center shrink-0 shadow-sm">
                  <Plus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-[#0D47A1]">Create New Account</h3>
                  <p className="text-[10px] text-slate-500 font-medium">
                    Provision accounts directly from the Administrator Console
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowCreateAccountModal(false);
                  setCreateError(null);
                }}
                className="w-8 h-8 bg-[#E3F2FD] hover:bg-[#0D47A1] text-[#0D47A1] hover:text-white rounded-full flex items-center justify-center font-bold text-xs transition-colors"
              >
                ✕
              </button>
            </div>

            {/* Role Switcher */}
            <div>
              <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1.5">
                Select Account Role:
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setCreateRole('customer')}
                  className={`py-2 px-2 rounded-xl text-xs font-black uppercase flex flex-col items-center gap-1 border transition-all ${
                    createRole === 'customer'
                      ? 'bg-[#0D47A1] text-white border-[#0D47A1] shadow-md'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <User className="w-4 h-4" />
                  <span>User</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCreateRole('driver')}
                  className={`py-2 px-2 rounded-xl text-xs font-black uppercase flex flex-col items-center gap-1 border transition-all ${
                    createRole === 'driver'
                      ? 'bg-[#0D47A1] text-white border-[#0D47A1] shadow-md'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span>Driver</span>
                </button>
              </div>
            </div>

            {createError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs font-medium flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{createError}</span>
              </div>
            )}

            <form onSubmit={handleCreateAccountSubmit} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1 sm:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <label className="text-[10px] font-bold text-slate-500 uppercase">
                      Full Name <span className="text-rose-500">*</span>
                    </label>
                    {createFullName.trim().length > 0 && !getFullNameValidationError(createFullName.trim()) && (
                      <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-1">
                        <CheckCircle className="w-3 h-3" /> Valid name
                      </span>
                    )}
                  </div>
                  <input
                    type="text"
                    required
                    placeholder="e.g., Juan Dela Cruz"
                    value={createFullName}
                    onChange={(e) => setCreateFullName(formatFullName(e.target.value))}
                    className={`w-full bg-[#F8FAFC] border rounded-xl p-2.5 text-xs font-bold focus:bg-white focus:outline-none transition-colors ${
                      createFullName.trim().length > 0 && getFullNameValidationError(createFullName.trim())
                        ? 'border-rose-400 focus:border-rose-500 bg-rose-50/20 text-rose-800'
                        : createFullName.trim().length > 0
                        ? 'border-emerald-500 text-[#0D47A1]'
                        : 'border-[#0D47A1] text-[#0D47A1]'
                    }`}
                  />
                  {createFullName.trim().length > 0 && getFullNameValidationError(createFullName.trim()) && (
                    <p className="text-[10px] text-rose-600 flex items-start gap-1 font-semibold leading-tight mt-0.5">
                      <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                      <span>{getFullNameValidationError(createFullName.trim())}</span>
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <label className="text-[10px] font-bold text-slate-500 uppercase">
                      Email Address <span className="text-rose-500">*</span>
                    </label>
                    {createEmail.trim().length > 0 && !getEmailValidationError(createEmail.trim()) && (
                      <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-1">
                        <CheckCircle className="w-3 h-3" /> Valid email
                      </span>
                    )}
                  </div>
                  <input
                    type="email"
                    required
                    placeholder="user@domain.com"
                    value={createEmail}
                    onChange={(e) => setCreateEmail(e.target.value)}
                    className={`w-full bg-[#F8FAFC] border rounded-xl p-2.5 text-xs font-bold focus:bg-white focus:outline-none transition-colors ${
                      createEmail.trim().length > 0 && getEmailValidationError(createEmail.trim())
                        ? 'border-rose-400 focus:border-rose-500 bg-rose-50/20 text-rose-800'
                        : createEmail.trim().length > 0
                        ? 'border-emerald-500 text-[#0D47A1]'
                        : 'border-[#0D47A1] text-[#0D47A1]'
                    }`}
                  />
                  {createEmail.trim().length > 0 && getEmailValidationError(createEmail.trim()) && (
                    <p className="text-[10px] text-rose-600 flex items-start gap-1 font-semibold leading-tight mt-0.5">
                      <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                      <span>{getEmailValidationError(createEmail.trim())}</span>
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <label className="text-[10px] font-bold text-slate-500 uppercase">
                      Phone Number {createPhone.trim().length > 0 && !getPhoneValidationError(createPhone.trim()) && (
                        <span className="text-emerald-600 font-bold ml-1">• Valid phone</span>
                      )}
                    </label>
                  </div>
                  <input
                    type="tel"
                    placeholder="0917 123 4567 or +63 917 123 4567"
                    value={createPhone}
                    onChange={(e) => setCreatePhone(formatPhoneNumber(e.target.value))}
                    className={`w-full bg-[#F8FAFC] border rounded-xl p-2.5 text-xs font-bold focus:bg-white focus:outline-none transition-colors ${
                      createPhone.trim().length > 0 && getPhoneValidationError(createPhone.trim())
                        ? 'border-rose-400 focus:border-rose-500 bg-rose-50/20 text-rose-800'
                        : createPhone.trim().length > 0
                        ? 'border-emerald-500 text-[#0D47A1]'
                        : 'border-[#0D47A1] text-[#0D47A1]'
                    }`}
                  />
                  {createPhone.trim().length > 0 && getPhoneValidationError(createPhone.trim()) && (
                    <p className="text-[10px] text-rose-600 flex items-start gap-1 font-semibold leading-tight mt-0.5">
                      <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                      <span>{getPhoneValidationError(createPhone.trim())}</span>
                    </p>
                  )}
                </div>

                {createRole === 'driver' && (
                  <>
                    <div className="space-y-1 sm:col-span-2">
                      <label className="text-[10px] font-bold text-slate-500 uppercase">Assigned Operational Zone</label>
                      <select
                        value={createZoneId}
                        onChange={(e) => setCreateZoneId(e.target.value)}
                        className="w-full bg-[#F8FAFC] border border-[#0D47A1] rounded-xl p-2.5 text-xs text-[#0D47A1] font-bold focus:bg-white focus:outline-none"
                      >
                        <option value="">-- No Zone (All Zones) --</option>
                        {zones.map((z) => (
                          <option key={z.id} value={z.id}>
                            {z.name} ({z.code})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-slate-500 uppercase">Vehicle Info / Model</label>
                      <input
                        type="text"
                        placeholder="e.g., E-Shuttle Unit #12"
                        value={createVehicleInfo}
                        onChange={(e) => setCreateVehicleInfo(e.target.value)}
                        className="w-full bg-[#F8FAFC] border border-[#0D47A1] rounded-xl p-2.5 text-xs text-[#0D47A1] font-bold focus:bg-white focus:outline-none"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-bold text-slate-500 uppercase">
                          Driver License No. <span className="text-rose-500">*</span>
                        </label>
                        {createLicenseNumber.trim().length > 0 && !getDriverLicenseValidationError(createLicenseNumber.trim()) && (
                          <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-1">
                            <CheckCircle className="w-3 h-3" /> Valid LTO
                          </span>
                        )}
                      </div>
                      <input
                        type="text"
                        required
                        placeholder="LTO Format: N01-23-456789"
                        maxLength={13}
                        value={createLicenseNumber}
                        onChange={(e) => setCreateLicenseNumber(formatDriverLicense(e.target.value))}
                        className={`w-full bg-[#F8FAFC] border rounded-xl p-2.5 text-xs font-mono font-bold focus:bg-white focus:outline-none transition-colors ${
                          createLicenseNumber.trim().length > 0 && getDriverLicenseValidationError(createLicenseNumber.trim())
                            ? 'border-rose-400 focus:border-rose-500 bg-rose-50/20 text-rose-800'
                            : createLicenseNumber.trim().length > 0
                            ? 'border-emerald-500 text-[#0D47A1]'
                            : 'border-[#0D47A1] text-[#0D47A1]'
                        }`}
                      />
                      {createLicenseNumber.trim().length > 0 && getDriverLicenseValidationError(createLicenseNumber.trim()) && (
                        <p className="text-[10px] text-rose-600 flex items-start gap-1 font-semibold leading-tight mt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                          <span>{getDriverLicenseValidationError(createLicenseNumber.trim())}</span>
                        </p>
                      )}
                    </div>

                    <div className="space-y-1 sm:col-span-2">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-bold text-slate-500 uppercase">Pair RFID Card UID (Optional)</label>
                        {createRfidUid.trim().length > 0 && !getRfidValidationError(createRfidUid.trim()) && (
                          <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-1">
                            <CheckCircle className="w-3 h-3" /> Valid RFID UID
                          </span>
                        )}
                      </div>
                      <input
                        type="text"
                        placeholder="e.g., 5A4C32FF or 47-10-CC-14 (leave blank to link later)"
                        value={createRfidUid}
                        onChange={(e) => setCreateRfidUid(formatRfidUid(e.target.value))}
                        className={`w-full bg-[#F8FAFC] border rounded-xl p-2.5 text-xs font-mono font-bold focus:bg-white focus:outline-none uppercase transition-colors ${
                          createRfidUid.trim().length > 0 && getRfidValidationError(createRfidUid.trim())
                            ? 'border-rose-400 focus:border-rose-500 bg-rose-50/20 text-rose-800'
                            : createRfidUid.trim().length > 0
                            ? 'border-emerald-500 text-[#0D47A1]'
                            : 'border-[#0D47A1] text-[#0D47A1]'
                        }`}
                      />
                      {createRfidUid.trim().length > 0 && getRfidValidationError(createRfidUid.trim()) && (
                        <p className="text-[10px] text-rose-600 flex items-start gap-1 font-semibold leading-tight mt-0.5">
                          <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                          <span>{getRfidValidationError(createRfidUid.trim())}</span>
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateAccountModal(false);
                    setCreateError(null);
                  }}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingAccount}
                  className="px-5 py-2 bg-[#0D47A1] hover:bg-[#1565C0] text-white font-black text-xs rounded-xl uppercase tracking-wider flex items-center gap-1.5 shadow-md disabled:opacity-50 active:scale-95 transition-all"
                >
                  {creatingAccount ? (
                    <span>Creating Account...</span>
                  ) : (
                    <>
                      <CheckCircle className="w-4 h-4" />
                      <span>Create {createRole === 'driver' ? 'Driver' : 'User'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DELETE ACCOUNT CONFIRMATION */}
      {deleteConfirmTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white border-2 border-rose-500 rounded-3xl p-6 max-w-md w-full shadow-2xl space-y-4 text-slate-800">
            <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
              <div className="w-10 h-10 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-black text-rose-700 uppercase tracking-wide">
                  Delete {deleteConfirmTarget.role.toUpperCase()} Account
                </h3>
                <p className="text-[11px] text-slate-500 font-medium">
                  Irreversible administrative action
                </p>
              </div>
            </div>

            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 space-y-2 text-xs text-rose-900">
              <p className="font-bold">Are you sure you want to permanently delete this account?</p>
              <div className="bg-white/80 p-2.5 rounded-xl border border-rose-200 space-y-1">
                <div className="font-black text-[#0D47A1] text-sm">{deleteConfirmTarget.name}</div>
                <div className="text-[11px] text-slate-600 font-medium">
                  Role: <span className="font-bold uppercase text-rose-700">{deleteConfirmTarget.role}</span>
                  {deleteConfirmTarget.email && ` • ${deleteConfirmTarget.email}`}
                </div>
              </div>
              <p className="text-[11px] text-rose-700 font-medium">
                This record will be permanently deleted from the database, and this deletion event will be recorded in the system audit logs.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmTarget(null)}
                disabled={deletingAccount}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteAccount}
                disabled={deletingAccount}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-black text-xs rounded-xl uppercase tracking-wider flex items-center gap-1.5 shadow-md disabled:opacity-50 active:scale-95 transition-all"
              >
                <Trash2 className="w-4 h-4" />
                <span>{deletingAccount ? 'Deleting...' : 'Confirm Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: SUSPENSION OPTIONS & ACTION PIN */}
      {suspendModalData && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white border-2 border-rose-500 rounded-3xl p-5 sm:p-6 max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl space-y-4 text-slate-800">
            <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
              <div className="w-10 h-10 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center shrink-0">
                <Ban className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-black text-rose-700 uppercase tracking-wide">
                  Suspend {suspendModalData.type === 'customer' ? 'USER' : suspendModalData.type.toUpperCase()} Account
                </h3>
                <p className="text-[11px] text-slate-500 font-medium">
                  Set duration, suspension reason & authorize
                </p>
              </div>
            </div>

            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 space-y-3 text-xs text-rose-900">
              {suspendModalData.id ? (
                <div className="font-bold text-slate-800">
                  Suspending: <span className="text-[#0D47A1] font-black">{suspendModalData.name}</span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black uppercase text-rose-700 block">
                    Select Reported Driver *
                  </label>
                  <select
                    value={suspendModalData.id}
                    onChange={(e) => {
                      const drv = drivers.find((d) => d.uid === e.target.value);
                      setSuspendModalData({
                        type: 'driver',
                        id: drv?.uid || '',
                        name: drv?.fullName || '',
                      });
                    }}
                    className="w-full bg-white border border-rose-300 rounded-xl p-2 text-xs font-bold text-[#0D47A1] focus:outline-none focus:border-rose-500"
                  >
                    <option value="">-- Choose Reported Driver --</option>
                    {drivers.map((drv) => (
                      <option key={drv.uid} value={drv.uid}>
                        {drv.fullName} {drv.vehicleInfo ? `(${sanitizeVehicleInfo(drv.vehicleInfo)})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase text-rose-700 block">Select Suspension Duration</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setSuspensionDurationChoice('1_day')}
                    className={`p-2.5 rounded-xl border text-xs font-black transition-all ${
                      suspensionDurationChoice === '1_day'
                        ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                        : 'bg-white text-slate-700 border-rose-200 hover:bg-rose-50'
                    }`}
                  >
                    1 Day
                  </button>
                  <button
                    type="button"
                    onClick={() => setSuspensionDurationChoice('3_days')}
                    className={`p-2.5 rounded-xl border text-xs font-black transition-all ${
                      suspensionDurationChoice === '3_days'
                        ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                        : 'bg-white text-slate-700 border-rose-200 hover:bg-rose-50'
                    }`}
                  >
                    3 Days
                  </button>
                  <button
                    type="button"
                    onClick={() => setSuspensionDurationChoice('other')}
                    className={`p-2.5 rounded-xl border text-xs font-black transition-all ${
                      suspensionDurationChoice === 'other'
                        ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                        : 'bg-white text-slate-700 border-rose-200 hover:bg-rose-50'
                    }`}
                  >
                    Other (Days)
                  </button>
                </div>
              </div>

              {suspensionDurationChoice === 'other' && (
                <div className="space-y-1 pt-1">
                  <label className="text-[10px] font-black uppercase text-rose-700 block">Custom Suspension Days (or 0 for Permanent)</label>
                  <input
                    type="number"
                    min="0"
                    max="365"
                    value={customSuspensionDays}
                    onChange={(e) => setCustomSuspensionDays(Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-full bg-white border border-rose-300 rounded-xl p-2 text-xs font-bold text-slate-800 focus:outline-none focus:border-rose-500"
                  />
                </div>
              )}

              <div className="space-y-1.5 pt-1">
                <label className="text-[10px] font-black uppercase text-rose-700 block">
                  Reason for Suspension *
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Safety or conduct violation',
                    'Repeated trip cancellations',
                    'Invalid / expired documents',
                    'Policy or fare violation',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setSuspensionReason(preset)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                        suspensionReason === preset
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'bg-white text-rose-800 border-rose-200 hover:bg-rose-100'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={3}
                  required
                  value={suspensionReason}
                  onChange={(e) => setSuspensionReason(e.target.value)}
                  placeholder="Specify the exact reason for suspension (this will be shown to the user/driver)..."
                  className="w-full bg-white border border-rose-300 rounded-xl p-2.5 text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:border-rose-500 resize-none"
                />
              </div>

              <p className="text-[11px] text-rose-700 font-medium">
                During suspension, this account will be strictly prohibited from booking or dispatching rides until the suspension term expires and is lifted.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setSuspendModalData(null);
                  setSuspensionReason('');
                }}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!suspendModalData.id || !suspensionReason.trim()}
                onClick={handleConfirmSuspension}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-black text-xs rounded-xl uppercase tracking-wider flex items-center gap-1.5 shadow-md active:scale-95 transition-all"
              >
                <Ban className="w-4 h-4" />
                <span>Authorize & Suspend</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Support Chats Quick Access Modal */}
      {isSupportChatsModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-6 max-w-lg w-full shadow-2xl space-y-4 animate-in fade-in duration-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-[#0D47A1] text-white flex items-center justify-center font-black">
                  <MessageSquare className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h3 className="font-black text-base text-[#0D47A1]">Dispatch & Support Chats</h3>
                </div>
              </div>
              <button
                onClick={() => setIsSupportChatsModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center font-black text-sm"
              >
                ✕
              </button>
            </div>

            {(() => {
              const activeModalChans = supportChannels.filter((c) => !isSupportChannelArchived(c));
              return activeModalChans.length === 0 ? (
                <div className="text-center py-8 text-slate-400 space-y-2 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                  <MessageSquare className="w-8 h-8 mx-auto text-slate-300" />
                  <p className="text-xs font-bold text-slate-600">No active support chat channels</p>
                  <p className="text-[11px] text-slate-400">
                    Inactive (&gt;3 days) and resolved threads are automatically archived.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
                  {activeModalChans.map((c) => {
                    const unread = c.unreadCounts?.['admin'] || 0;
                    return (
                      <div
                        key={c.id}
                        onClick={() => {
                          setIsSupportChatsModalOpen(false);
                          setSelectedTicketChannelId(c.id);
                        }}
                        className="p-3.5 bg-slate-50 hover:bg-[#E3F2FD] border-2 border-slate-200 hover:border-[#0D47A1] rounded-2xl cursor-pointer transition-all flex items-center justify-between gap-3 shadow-xs"
                      >
                        <div className="min-w-0 space-y-1 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-[#0D47A1] truncate">
                              {c.title || 'Support Chat'}
                            </span>
                            {unread > 0 && (
                              <span className="px-2 py-0.5 bg-rose-600 text-white font-black text-[9px] rounded-full animate-pulse shrink-0">
                                {unread} NEW
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-600 font-medium truncate">
                            {c.lastMessage || 'Channel active'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={async () => {
                              await archiveChatChannel(c.id, true);
                              toast.info(`Archived "${c.title || 'Support Chat'}"`);
                            }}
                            className="p-2 bg-white hover:bg-slate-100 text-slate-500 border border-slate-200 rounded-xl"
                            title="Archive chat"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsSupportChatsModalOpen(false);
                              setSelectedTicketChannelId(c.id);
                            }}
                            className="px-3 py-1.5 bg-[#0D47A1] text-white font-black text-xs rounded-xl shadow shrink-0 hover:bg-[#1565C0] flex items-center gap-1 active:scale-95 transition-transform"
                          >
                            <span>Open Chat</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* SLIDE-UP ACCOUNT STATUS FILTER DRAWER */}
      {showAccountFilterDrawer && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
          onClick={() => setShowAccountFilterDrawer(false)}
        >
          <div
            className="bg-white border-t-2 sm:border-2 border-[#0D47A1] rounded-t-3xl sm:rounded-3xl w-full max-w-md p-5 space-y-4 shadow-2xl text-[#0D47A1]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto sm:hidden" />
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-black text-[#0D47A1]">Filter Accounts by Status</h3>
                <p className="text-[11px] text-slate-500 font-medium">Select an account status to narrow directory results</p>
              </div>
              <button
                type="button"
                onClick={() => setShowAccountFilterDrawer(false)}
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 font-black"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {[
                { id: 'ALL', label: 'All Account Statuses', desc: 'Show every user, driver, and admin' },
                { id: 'ACTIVE', label: 'Active / Approved Only', desc: 'Verified accounts in good standing' },
                { id: 'ONLINE', label: 'Online Drivers Now', desc: 'Drivers currently active on the road' },
                { id: 'PENDING', label: 'Pending Admin Approval', desc: 'New driver applications awaiting review' },
                { id: 'SUSPENDED', label: 'Suspended Accounts', desc: 'Temporarily restricted users or drivers' },
              ].map((opt) => {
                const active = accountStatusFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setAccountStatusFilter(opt.id);
                      setShowAccountFilterDrawer(false);
                    }}
                    className={`w-full p-3 rounded-2xl border-2 text-left flex items-center justify-between transition-all ${
                      active
                        ? 'bg-[#0D47A1] border-[#0D47A1] text-white shadow-md'
                        : 'bg-[#F8FAFC] border-slate-200 text-[#0D47A1] hover:border-[#0D47A1]'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-black">{opt.label}</div>
                      <div className={`text-[10px] font-medium ${active ? 'text-blue-100' : 'text-slate-500'}`}>
                        {opt.desc}
                      </div>
                    </div>
                    {active && <CheckCircle className="w-4 h-4 text-white shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SLIDE-UP MANAGE ACCOUNT DRAWER (DRIVER / USER / ADMIN) */}
      {managingAccount && (() => {
        if (managingAccount.type === 'driver') {
          const dr = drivers.find((d) => d.uid === managingAccount.id);
          if (!dr) return null;
          const drStats = getDriverTripStats(dr.uid);
          return (
            <div
              className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
              onClick={() => setManagingAccount(null)}
            >
              <div
                className="bg-white border-t-2 sm:border-2 border-[#0D47A1] rounded-t-3xl sm:rounded-3xl w-full max-w-lg max-h-[88vh] overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-4 shadow-2xl text-[#0D47A1]"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto sm:hidden" />

                {/* Drawer Header */}
                <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-12 bg-[#0D47A1] text-white rounded-2xl flex items-center justify-center font-black text-base uppercase shrink-0 shadow-sm">
                      {dr.fullName?.charAt(0) || 'D'}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-md bg-[#0D47A1] text-white">
                          DRIVER
                        </span>
                        <span
                          className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-md border ${
                            dr.accountStatus === 'APPROVED'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : dr.accountStatus === 'PENDING'
                              ? 'bg-amber-100 text-amber-900 border-amber-300'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {dr.accountStatus}
                        </span>
                        <span className="text-[9px] font-bold uppercase px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                          {dr.availability || 'OFFLINE'}
                        </span>
                      </div>
                      <h3 className="text-base font-black text-[#0D47A1] truncate mt-0.5">{dr.fullName}</h3>
                      <p className="text-xs text-slate-500 font-medium truncate">
                        {dr.phone} · {dr.email}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setManagingAccount(null)}
                    className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 font-black shrink-0"
                  >
                    ✕
                  </button>
                </div>

                {/* Section 0: Driver Total Trips Per Day & Completed Trips Summary */}
                <div className="bg-[#E3F2FD]/50 border-2 border-[#0D47A1]/40 rounded-2xl p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[11px] font-black uppercase tracking-wider text-[#0D47A1] flex items-center gap-1.5">
                      <Route className="w-3.5 h-3.5 text-[#0D47A1] shrink-0" />
                      <span>Total Trips Per Day &amp; Completed Trips</span>
                    </span>
                    <span className="text-[10px] font-bold text-[#0D47A1] bg-white px-2 py-0.5 rounded-md border border-[#0D47A1]/20 shrink-0">
                      {formatDayLabel(todayDayKey)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="bg-white border border-blue-200 rounded-xl p-2.5 text-center">
                      <span className="text-[10px] font-black uppercase text-slate-400 block">
                        Trips Today (Per Day)
                      </span>
                      <span className="text-2xl font-black text-[#0D47A1] font-mono">
                        {drStats.todayTripsCount}
                      </span>
                      <span className="text-[10px] font-bold text-blue-700 block">
                        👥 {drStats.todayPassengersCount} Pax Today
                      </span>
                    </div>
                    <div className="bg-white border border-emerald-200 rounded-xl p-2.5 text-center">
                      <span className="text-[10px] font-black uppercase text-slate-400 block">
                        All-Time Completed
                      </span>
                      <span className="text-2xl font-black text-emerald-700 font-mono">
                        {drStats.totalCompletedCount}
                      </span>
                      <span className="text-[10px] font-bold text-emerald-800 block">
                        👥 {drStats.totalPassengersCount} Total Pax
                      </span>
                    </div>
                  </div>

                  {drStats.dailyBreakdown.length > 0 && (
                    <div className="bg-white/90 rounded-xl p-2.5 border border-slate-200 space-y-1.5">
                      <span className="text-[9px] font-black uppercase text-slate-400 block">
                        Daily Trip Log (Per Day):
                      </span>
                      <div className="space-y-1 max-h-28 overflow-y-auto pr-1">
                        {drStats.dailyBreakdown.slice(0, 5).map((day) => (
                          <div
                            key={day.dayKey}
                            className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-bold"
                          >
                            <span className="text-slate-700">{day.label}</span>
                            <span className="text-[#0D47A1] font-mono">
                              {day.tripsCount} trip{day.tripsCount === 1 ? '' : 's'} ({day.passengersCount} Pax)
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Section 1: Operational Zone Assignment */}
                <div className="bg-[#F8FAFC] border border-slate-200 rounded-2xl p-3.5 space-y-2">
                  <label className="text-[11px] font-black uppercase tracking-wider text-[#0D47A1] block">
                    Assigned Operational Zone
                  </label>
                  <select
                    value={dr.zoneId || ''}
                    onChange={(e) => handleUpdateDriverZone(dr.uid, e.target.value)}
                    className="w-full h-11 px-3 bg-white border-2 border-[#0D47A1] rounded-xl text-xs font-bold text-[#0D47A1] focus:outline-none cursor-pointer"
                  >
                    <option value="">No Specific Zone (All Zones)</option>
                    {zones.map((zone) => (
                      <option key={zone.id} value={zone.id}>
                        {zone.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Section 2: Hardware RFID Access Card & Driver's License */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="bg-[#F8FAFC] border border-slate-200 rounded-2xl p-3.5 flex flex-col justify-between gap-2.5">
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                        RFID Access Card
                      </span>
                      <div className="font-mono text-xs font-black text-[#0D47A1] mt-0.5">
                        {dr.rfidCardUid ? dr.rfidCardUid : 'No RFID Linked'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setRfidModalDriver(dr);
                        setModalRfidInput(latestScannedRfid?.rfidUid || dr.rfidCardUid || '');
                        setModalSuccessMsg('');
                      }}
                      className="w-full h-10 px-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform shadow-xs"
                    >
                      <CreditCard className="w-3.5 h-3.5 text-[#90CAF9]" />
                      <span>{dr.rfidCardUid ? 'Change RFID Card' : 'Link RFID Card'}</span>
                    </button>
                  </div>

                  <div className="bg-[#F8FAFC] border border-slate-200 rounded-2xl p-3.5 flex flex-col justify-between gap-2.5">
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                        LTO Driver's License
                      </span>
                      <div className="font-mono text-xs font-black text-[#0D47A1] mt-0.5">
                        {dr.driverLicenseNumber || (dr.driverLicenseCardUrl ? 'Card Photo Uploaded' : 'No License Uploaded')}
                      </div>
                    </div>
                    {dr.driverLicenseCardUrl ? (
                      <button
                        type="button"
                        onClick={() => setLicensePreviewUrl(dr.driverLicenseCardUrl || null)}
                        className="w-full h-10 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform shadow-xs"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>View License Photo</span>
                      </button>
                    ) : (
                      <div className="h-10 px-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>No Photo Uploaded</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Section 3: Communication & Full Profile */}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setManagingAccount(null);
                      setDirectChatTarget({ id: dr.uid, name: dr.fullName, role: 'driver' });
                    }}
                    className="h-11 px-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform shadow-sm"
                  >
                    <MessageSquare className="w-4 h-4" />
                    <span>Dispatch Chat</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setManagingAccount(null);
                      setDriverModalDayFilter('ALL');
                      setSelectedDriverModal(dr);
                    }}
                    className="h-11 px-3 bg-white border-2 border-[#0D47A1] hover:bg-[#E3F2FD] text-[#0D47A1] rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                  >
                    <Eye className="w-4 h-4" />
                    <span>Trip History</span>
                  </button>
                </div>

                {/* Section 4: Administrative Status & Security Controls */}
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                    Account Authorization & Moderation
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {dr.accountStatus !== 'APPROVED' && (
                      <button
                        type="button"
                        onClick={() => {
                          setManagingAccount(null);
                          handleApproveAndOpenRfidModal(dr);
                        }}
                        className="flex-1 h-11 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform shadow-sm"
                      >
                        <CheckCircle className="w-4 h-4" />
                        <span>Approve & Link Card</span>
                      </button>
                    )}

                    {dr.accountStatus === 'PENDING' && (
                      <button
                        type="button"
                        onClick={() => {
                          handleUpdateDriverStatus(dr.uid, 'REJECTED');
                          setManagingAccount(null);
                        }}
                        className="h-11 px-4 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Reject</span>
                      </button>
                    )}

                    {dr.accountStatus === 'APPROVED' && (
                      <button
                        type="button"
                        onClick={() => {
                          setManagingAccount(null);
                          setSuspensionReason('');
                          setSuspendModalData({ type: 'driver', id: dr.uid, name: dr.fullName });
                        }}
                        className="flex-1 h-11 px-4 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                      >
                        <Ban className="w-4 h-4 text-amber-700" />
                        <span>Suspend Driver</span>
                      </button>
                    )}

                    {dr.accountStatus === 'SUSPENDED' && (
                      <button
                        type="button"
                        onClick={() => {
                          handleUpdateDriverStatus(dr.uid, 'APPROVED');
                          setManagingAccount(null);
                        }}
                        className="flex-1 h-11 px-4 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                      >
                        <CheckCircle className="w-4 h-4 text-emerald-600" />
                        <span>Reactivate Driver</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setManagingAccount(null);
                        setDeleteConfirmTarget({
                          id: dr.uid,
                          name: dr.fullName,
                          role: 'driver',
                          email: dr.email,
                        });
                      }}
                      className="h-11 px-4 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        }

        if (managingAccount.type === 'customer') {
          const cust = customersOnly.find((c) => c.uid === managingAccount.id);
          if (!cust) return null;
          const customerRides = allBookings.filter((b) => b.customerId === cust.uid);
          const completedCount = customerRides.filter((b) => b.status === 'COMPLETED').length;

          return (
            <div
              className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
              onClick={() => setManagingAccount(null)}
            >
              <div
                className="bg-white border-t-2 sm:border-2 border-[#0D47A1] rounded-t-3xl sm:rounded-3xl w-full max-w-md max-h-[88vh] overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-4 shadow-2xl text-[#0D47A1]"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto sm:hidden" />

                <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-12 bg-[#0D47A1] text-white rounded-2xl flex items-center justify-center font-black text-base uppercase shrink-0">
                      {cust.fullName?.charAt(0) || 'U'}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-md bg-[#E3F2FD] text-[#0D47A1]">
                          PASSENGER USER
                        </span>
                        <span
                          className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-md border ${
                            cust.accountStatus === 'SUSPENDED'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {cust.accountStatus || 'ACTIVE'}
                        </span>
                      </div>
                      <h3 className="text-base font-black text-[#0D47A1] truncate mt-0.5">{cust.fullName}</h3>
                      <p className="text-xs text-slate-500 font-medium truncate">
                        {cust.phone} · {cust.email}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setManagingAccount(null)}
                    className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 font-black shrink-0"
                  >
                    ✕
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5 bg-[#F8FAFC] p-3.5 rounded-2xl border border-slate-200 text-xs">
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Completed Trips</span>
                    <span className="text-base font-black text-[#0D47A1] font-mono tabular-nums">{completedCount}</span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Joined Date</span>
                    <span className="text-xs font-bold text-[#0D47A1]">{formatDate(cust.createdAt)}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setManagingAccount(null);
                      setDirectChatTarget({ id: cust.uid, name: cust.fullName, role: 'customer' });
                    }}
                    className="h-11 px-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform shadow-sm"
                  >
                    <MessageSquare className="w-4 h-4 shrink-0" />
                    <span className="truncate">Support Chat</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setManagingAccount(null);
                      setSelectedCustomer(cust);
                    }}
                    className="h-11 px-3 bg-white border-2 border-[#0D47A1] hover:bg-[#E3F2FD] text-[#0D47A1] rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                  >
                    <Eye className="w-4 h-4 shrink-0" />
                    <span className="truncate">Ride History</span>
                  </button>
                </div>

                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                  {cust.accountStatus === 'SUSPENDED' ? (
                    <button
                      type="button"
                      onClick={() => {
                        handleUpdateCustomerStatus(cust.uid, 'APPROVED');
                        setManagingAccount(null);
                      }}
                      className="flex-1 h-11 px-4 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                    >
                      <CheckCircle className="w-4 h-4 text-emerald-600" />
                      <span>Reactivate User</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setManagingAccount(null);
                        setSuspensionReason('');
                        setSuspendModalData({ type: 'customer', id: cust.uid, name: cust.fullName });
                      }}
                      className="flex-1 h-11 px-4 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                    >
                      <Ban className="w-4 h-4 text-amber-700" />
                      <span>Suspend User</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setManagingAccount(null);
                      setDeleteConfirmTarget({
                        id: cust.uid,
                        name: cust.fullName,
                        role: 'customer',
                        email: cust.email,
                      });
                    }}
                    className="h-11 px-4 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            </div>
          );
        }

        const admin = adminsOnly.find((a) => a.uid === managingAccount.id);
        if (!admin) return null;
        const isSelf =
          admin.uid === currentUser?.uid ||
          (admin.email && currentUser?.email && admin.email.toLowerCase() === currentUser.email.toLowerCase());

        return (
          <div
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
            onClick={() => setManagingAccount(null)}
          >
            <div
              className="bg-white border-t-2 sm:border-2 border-[#0D47A1] rounded-t-3xl sm:rounded-3xl w-full max-w-md max-h-[88vh] overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-4 shadow-2xl text-[#0D47A1]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto sm:hidden" />

              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 h-12 bg-[#0D47A1] text-white rounded-2xl flex items-center justify-center font-black shrink-0">
                    <ShieldCheck className="w-6 h-6 text-amber-300" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-md bg-[#0D47A1] text-white">
                      ADMINISTRATOR
                    </span>
                    <h3 className="text-base font-black text-[#0D47A1] truncate mt-0.5">{admin.fullName}</h3>
                    <p className="text-xs text-slate-500 font-medium truncate">
                      {admin.username ? `@${admin.username} · ` : ''}{admin.email}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setManagingAccount(null)}
                  className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 font-black shrink-0"
                >
                  ✕
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setManagingAccount(null);
                    setActiveTab('settings');
                  }}
                  className="flex-1 min-w-[160px] h-11 px-4 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                >
                  <UserCog className="w-4 h-4 shrink-0" />
                  <span>Open Admin Settings</span>
                </button>

                {!isSelf && (
                  <button
                    type="button"
                    onClick={() => {
                      setManagingAccount(null);
                      setDeleteConfirmTarget({
                        id: admin.uid,
                        name: admin.fullName,
                        role: 'admin',
                        email: admin.email,
                      });
                    }}
                    className="h-11 px-4 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* SLIDE-UP MANAGE INCIDENT TICKET DRAWER */}
      {managingTicketId && (() => {
        const ticket = incidentTickets.find((t) => t.id === managingTicketId);
        if (!ticket) return null;
        const catInfo = INCIDENT_CATEGORIES[ticket.category] || INCIDENT_CATEGORIES.other;
        const reportedTarget = resolveReportedTarget(ticket);

        return (
          <div
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
            onClick={() => setManagingTicketId(null)}
          >
            <div
              className="bg-white border-t-2 sm:border-2 border-[#0D47A1] rounded-t-3xl sm:rounded-3xl w-full max-w-lg max-h-[88vh] overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-4 shadow-2xl text-[#0D47A1]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto sm:hidden" />

              {/* Header */}
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-mono font-black bg-[#0D47A1] text-white px-2.5 py-0.5 rounded-lg">
                      #{ticket.ticketNumber}
                    </span>
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg uppercase ${catInfo.color}`}>
                      {catInfo.icon} {catInfo.label}
                    </span>
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded-md uppercase ${
                        ticket.priority === 'emergency'
                          ? 'bg-rose-600 text-white'
                          : ticket.priority === 'high'
                          ? 'bg-orange-100 text-orange-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {ticket.priority} Priority
                    </span>
                  </div>
                  <h3 className="text-base font-black text-[#0D47A1] leading-snug">{ticket.subject}</h3>
                  <p className="text-xs text-slate-500 font-medium">
                    Reporter: <strong className="text-[#0D47A1]">{ticket.reporterName}</strong> ({ticket.reporterRole === 'customer' ? 'user' : ticket.reporterRole}) ·{' '}
                    {new Date(ticket.createdAt).toLocaleString()}
                  </p>
                  {reportedTarget && (
                    <p className="text-xs text-rose-700 font-bold">
                      Reported {reportedTarget.role === 'driver' ? 'Driver' : 'User'}:{' '}
                      <strong className="text-rose-900">{reportedTarget.name}</strong>
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setManagingTicketId(null)}
                  className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 font-black shrink-0"
                >
                  ✕
                </button>
              </div>

              {/* Ticket Description */}
              <div className="bg-[#F8FAFC] border border-slate-200 rounded-2xl p-3.5 text-xs text-slate-700 font-semibold leading-relaxed whitespace-pre-line">
                {ticket.description}
              </div>

              {/* Status Selector */}
              <div className="bg-[#F8FAFC] border border-slate-200 rounded-2xl p-3.5 space-y-1.5">
                <label className="text-[10px] font-black uppercase tracking-wider text-[#0D47A1] block">
                  Ticket Investigation Status
                </label>
                <select
                  value={ticket.status}
                  onChange={(e) => {
                    const newStatus = e.target.value as any;
                    updateTicketStatus(ticket.id, newStatus);
                    toast.info(`Ticket #${ticket.ticketNumber} updated to ${newStatus.toUpperCase().replace('_', ' ')}.`);
                  }}
                  className="w-full h-11 bg-white border-2 border-[#0D47A1] text-[#0D47A1] font-black text-xs rounded-xl px-3 focus:outline-none"
                >
                  <option value="open">OPEN</option>
                  <option value="in_progress">IN PROGRESS</option>
                  <option value="resolved">RESOLVED</option>
                  <option value="dismissed">DISMISSED</option>
                  <option value="closed">CLOSED</option>
                </select>
              </div>

              {/* Tagged Trip Audit Record */}
              {ticket.tripSnapshot && (
                <div className="bg-[#E3F2FD] border-2 border-[#0D47A1] rounded-2xl p-3.5 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[10px] font-black uppercase tracking-wider bg-[#0D47A1] text-white px-2 py-0.5 rounded-md flex items-center gap-1">
                      <Bike className="w-3 h-3 shrink-0" />
                      <span>Tagged Trip Audit Record</span>
                    </span>
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-md uppercase bg-white text-[#0D47A1]">
                      {ticket.tripSnapshot.status || 'Trip Record'}
                    </span>
                  </div>
                  <div className="font-bold text-[#0D47A1]">
                    {ticket.tripSnapshot.pickupAddress || 'Pickup Station'} ➔{' '}
                    {ticket.tripSnapshot.destinationAddress || 'Drop-off Station'}
                  </div>
                  <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5 font-medium">
                    {ticket.tripSnapshot.driverName && (
                      <span>Driver: <strong className="text-slate-800">{ticket.tripSnapshot.driverName}</strong></span>
                    )}
                    {ticket.tripSnapshot.customerName && (
                      <span>Passenger: <strong className="text-slate-800">{ticket.tripSnapshot.customerName}</strong></span>
                    )}
                    {ticket.tripSnapshot.driverVehicleInfo && (
                      <span>Vehicle: <strong className="text-slate-800">{ticket.tripSnapshot.driverVehicleInfo}</strong></span>
                    )}
                  </div>
                </div>
              )}

              {/* Admin Notes */}
              {ticket.adminNotes && (
                <div className="bg-blue-50 border border-[#0D47A1]/20 rounded-2xl p-3 text-xs text-[#0D47A1]">
                  <span className="font-black block text-[10px] uppercase tracking-wider mb-0.5 text-[#0D47A1]/70">
                    Resolution / Investigation Note:
                  </span>
                  <p className="font-semibold">{ticket.adminNotes}</p>
                </div>
              )}

              {/* Action Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                {ticket.status === 'resolved' || ticket.status === 'closed' || ticket.status === 'dismissed' ? (
                  <div className="h-11 px-3 bg-slate-100 text-slate-500 border border-slate-200 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 select-none">
                    <span>🔒 Chat Session Ended (Resolved)</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      setManagingTicketId(null);
                      if (ticket.channelId) {
                        setSelectedTicketChannelId(ticket.channelId);
                      } else {
                        const ctype = ticket.reporterRole === 'driver' ? 'driver_admin' : 'user_admin';
                        const cid = await getOrCreateChannel(
                          ctype,
                          { id: 'admin', name: 'Platform Administrator', role: 'admin' },
                          { id: ticket.reporterId, name: ticket.reporterName, role: (ticket.reporterRole as any) || 'customer' },
                          undefined,
                          `Investigation: ${ticket.reporterName}`,
                          `Ticket #${ticket.ticketNumber} - ${ticket.subject}`
                        );
                        setSelectedTicketChannelId(cid);
                      }
                    }}
                    className="h-11 px-3 bg-[#0D47A1] hover:bg-[#1565C0] text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 shadow-sm"
                  >
                    <MessageSquare className="w-4 h-4 text-[#90CAF9]" />
                    <span>Chat with Reporter</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setManagingTicketId(null);
                    setAdminWarningModal({
                      ticket,
                      reason: '',
                      selectedTargetId: reportedTarget?.id || '',
                    });
                  }}
                  className="h-11 px-3 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs font-black flex items-center justify-center gap-1.5"
                >
                  <AlertOctagon className="w-4 h-4 text-amber-600" />
                  <span>{reportedTarget ? `Warn ${reportedTarget.role === 'driver' ? 'Driver' : 'User'}` : 'Warn Driver'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setManagingTicketId(null);
                    setSuspensionReason(`Incident #${ticket.ticketNumber}: ${ticket.subject}`);
                    setSuspendModalData({
                      type: reportedTarget?.role || 'driver',
                      id: reportedTarget?.id || '',
                      name: reportedTarget?.name || '',
                    });
                  }}
                  className="h-11 px-3 bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-300 rounded-xl text-xs font-black flex items-center justify-center gap-1.5"
                >
                  <Ban className="w-4 h-4 text-rose-600" />
                  <span>{reportedTarget ? `Suspend ${reportedTarget.role === 'driver' ? 'Driver' : 'User'}` : 'Suspend Driver'}</span>
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setManagingTicketId(null);
                      setAdminResolutionModal({
                        ticket,
                        status: 'dismissed',
                        note: ticket.adminNotes || '',
                      });
                    }}
                    className="h-11 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-black flex items-center justify-center gap-1"
                  >
                    <XCircle className="w-4 h-4 text-slate-500" />
                    <span>Dismiss</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setManagingTicketId(null);
                      setAdminResolutionModal({
                        ticket,
                        status: 'resolved',
                        note: ticket.adminNotes || '',
                      });
                    }}
                    className="h-11 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-1 shadow-xs"
                  >
                    <Check className="w-4 h-4" />
                    <span>Resolve</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Comprehensive Administrator Tutorial, Backtracking Masterclass & Cheat Sheet */}
      <AdminTutorialModal
        isOpen={isTutorialOpen}
        onClose={() => setIsTutorialOpen(false)}
        onNavigateTab={(tab) => setActiveTab(tab)}
        initialStepIndex={tutorialInitialStep}
      />

      {/* Admin Real-Time Support, Dispatch & Investigation Chat Drawer */}
      <ChatDrawer
        isOpen={selectedTicketChannelId !== null || directChatTarget !== null}
        initialChannelId={selectedTicketChannelId}
        initialTargetUser={directChatTarget || undefined}
        onClose={() => {
          setSelectedTicketChannelId(null);
          setDirectChatTarget(null);
        }}
      />
    </div>
  );
};

export const AdminDashboard = AdminDashboardContent;
