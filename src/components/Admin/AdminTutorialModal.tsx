import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  ChevronRight,
  ChevronLeft,
  MapPin,
  Cpu,
  UserCheck,
  AlertTriangle,
  Clock,
  BookOpen,
  Compass,
  Bus,
  CheckCircle2,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  Smartphone,
  Navigation,
} from 'lucide-react';
import { useBackHandler } from '../../contexts/NativeBackContext';

interface AdminTutorialModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateTab?: (tabName: string) => void;
  initialStepIndex?: number;
}

type GuideRole = 'admin' | 'user' | 'driver';

interface SimpleStep {
  id: string;
  stepNumber: number;
  title: string;
  purpose: string;
  badge: string;
  icon: React.ReactNode;
  colorTheme: string;
  targetTab?: string;
  targetTabLabel?: string;
  points: { title: string; desc: string }[];
  quickTip: string;
}

export const AdminTutorialModal: React.FC<AdminTutorialModalProps> = ({
  isOpen,
  onClose,
  onNavigateTab,
  initialStepIndex = 0,
}) => {
  const [selectedRole, setSelectedRole] = useState<GuideRole>('admin');
  const [currentStep, setCurrentStep] = useState<number>(initialStepIndex);
  const contentRef = useRef<HTMLDivElement>(null);

  const scrollToTop = () => {
    if (contentRef.current) {
      contentRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    scrollToTop();
  }, [currentStep, selectedRole]);

  useBackHandler(
    isOpen && currentStep > 0,
    () => {
      setCurrentStep((prev) => prev - 1);
      scrollToTop();
      return true;
    },
    35,
    'admin-tutorial-step'
  );

  useBackHandler(
    isOpen && currentStep === 0,
    () => {
      onClose();
      return true;
    },
    30,
    'admin-tutorial-modal'
  );

  useEffect(() => {
    if (initialStepIndex >= 0) {
      setCurrentStep(initialStepIndex);
      scrollToTop();
    }
  }, [initialStepIndex, isOpen]);

  if (!isOpen) return null;

  // 1. ADMIN GUIDE (5 direct, simple steps)
  const adminSteps: SimpleStep[] = [
    {
      id: 'step-map',
      stepNumber: 1,
      title: 'Home & Live Map',
      purpose: 'See where shuttles are moving and watch ride requests in real time.',
      badge: 'Step 1 of 5',
      icon: <Compass className="w-6 h-6 text-[#0D47A1]" />,
      colorTheme: 'bg-blue-50 border-blue-200 text-[#0D47A1]',
      targetTab: 'dashboard',
      targetTabLabel: 'Open Home',
      points: [
        {
          title: 'Check Summary Cards',
          desc: 'Start on Home and use the summary cards to jump straight to waiting drivers, active trips, or open reports.',
        },
        {
          title: 'Watch Active Rides',
          desc: 'Ongoing shuttle rides appear on the live map and in the Active Rides list right below it.',
        },
        {
          title: 'Inspect Any Shuttle',
          desc: 'Tap any shuttle marker on the map to view its plate number, driver, and current status.',
        },
      ],
      quickTip: 'The map updates automatically with live GPS—no need to refresh the page.',
    },
    {
      id: 'step-drivers',
      stepNumber: 2,
      title: 'People & RFID Cards',
      purpose: 'Approve drivers, check licenses, and link RFID tap cards.',
      badge: 'Step 2 of 5',
      icon: <UserCheck className="w-6 h-6 text-emerald-600" />,
      colorTheme: 'bg-emerald-50 border-emerald-200 text-emerald-800',
      targetTab: 'drivers',
      targetTabLabel: 'Open People',
      points: [
        {
          title: 'Review New Drivers',
          desc: 'Open People -> Pending to check uploaded driver licenses for new applicants.',
        },
        {
          title: 'Pair RFID Cards',
          desc: 'Tap "Pair RFID" to connect a card so drivers can tap in to start driving.',
        },
        {
          title: 'Approve or Pause',
          desc: 'Approve drivers so they can go On Duty and accept rides.',
        },
      ],
      quickTip: 'Approved drivers immediately appear in the live dispatch pool once they go On Duty.',
    },
    {
      id: 'step-stations',
      stepNumber: 3,
      title: 'Pickup Stops',
      purpose: 'Manage official pickup and drop-off stops along Tagaytay roads.',
      badge: 'Step 3 of 5',
      icon: <MapPin className="w-6 h-6 text-indigo-600" />,
      colorTheme: 'bg-indigo-50 border-indigo-200 text-indigo-800',
      targetTab: 'stations',
      targetTabLabel: 'Open Pickup Stops',
      points: [
        {
          title: 'Browse Stops',
          desc: 'View official stops such as City Hall, Olivarez Plaza, and Tagaytay National High School.',
        },
        {
          title: 'Add a New Stop',
          desc: 'Go to E-Shuttle & Stops -> Pickup Stops and tap "+ Add Station" to create a new stop.',
        },
        {
          title: 'Place Stop Pins Safely',
          desc: 'Keep pins along well-lit sidewalks and safe loading bays.',
        },
      ],
      quickTip: 'Users immediately see updated stops in Step 1 and Step 2 of their booking card.',
    },
    {
      id: 'step-incidents',
      stepNumber: 4,
      title: 'Reports & Help',
      purpose: 'Respond quickly to user SOS alerts, lost items, and help tickets.',
      badge: 'Step 4 of 5',
      icon: <AlertTriangle className="w-6 h-6 text-rose-600" />,
      colorTheme: 'bg-rose-50 border-rose-200 text-rose-800',
      targetTab: 'incidents',
      targetTabLabel: 'Open Reports & Help',
      points: [
        {
          title: 'Emergency Alerts',
          desc: 'Urgent SOS alerts show the user’s GPS location and contact number right away.',
        },
        {
          title: 'Message Users or Drivers',
          desc: 'Use the chat icon at the top to reply quickly to users or drivers.',
        },
        {
          title: 'Close Finished Tickets',
          desc: 'Mark tickets resolved once handled so your queue stays clean.',
        },
      ],
      quickTip: 'You can jump straight to open tickets anytime from the Open Reports card on Home.',
    },
    {
      id: 'step-logs',
      stepNumber: 5,
      title: 'Activity History',
      purpose: 'Review recent driver approvals, stop edits, and app rule updates.',
      badge: 'Step 5 of 5',
      icon: <Clock className="w-6 h-6 text-amber-600" />,
      colorTheme: 'bg-amber-50 border-amber-200 text-amber-800',
      targetTab: 'logs',
      targetTabLabel: 'Open Activity History',
      points: [
        {
          title: 'See Recent Changes',
          desc: 'Open Settings -> Activity History to check who approved drivers or changed stops.',
        },
        {
          title: 'Find Any Record',
          desc: 'Search by name or action to quickly review past updates.',
        },
        {
          title: 'Export Clean Reports',
          desc: 'Download records anytime for Tagaytay City transport documentation.',
        },
      ],
      quickTip: 'Activity History keeps your whole admin team coordinated.',
    },
  ];

  // 2. USER GUIDE (3 simple steps)
  const userSteps: SimpleStep[] = [
    {
      id: 'u-step-1',
      stepNumber: 1,
      title: 'Pick Your Area & Stops',
      purpose: 'Choose your riding area, pickup stop, and drop-off stop.',
      badge: 'User Step 1',
      icon: <MapPin className="w-6 h-6 text-[#0D47A1]" />,
      colorTheme: 'bg-blue-50 border-blue-200 text-[#0D47A1]',
      points: [
        {
          title: 'Choose Your Area',
          desc: 'Tap "Find My Area" or pick a service area from the list.',
        },
        {
          title: 'Pick Stops & Group Size',
          desc: 'Follow Step 1 (Pickup Stop), Step 2 (Where are you going?), and Step 3 (1 to 6 People).',
        },
      ],
      quickTip: 'Tap "Use Closest Pickup Stop" if you are not sure which stop is nearest to you.',
    },
    {
      id: 'u-step-2',
      stepNumber: 2,
      title: 'Tap "Request Free Shuttle"',
      purpose: 'Tagaytay E-Shuttle is 100% free of charge for everyone.',
      badge: 'User Step 2',
      icon: <Bus className="w-6 h-6 text-emerald-600" />,
      colorTheme: 'bg-emerald-50 border-emerald-200 text-emerald-800',
      points: [
        {
          title: 'No Payment Needed',
          desc: 'There is no fare or card required. Every ride is free.',
        },
        {
          title: 'Fast Driver Match',
          desc: 'An available shuttle driver in your area receives your request right away.',
        },
      ],
      quickTip: 'Tap "Cancel Ride Request" anytime if your plans change.',
    },
    {
      id: 'u-step-3',
      stepNumber: 3,
      title: 'Follow the 4-Step Ride Tracker',
      purpose: 'Watch your shuttle arrive on the map and hop aboard.',
      badge: 'User Step 3',
      icon: <Navigation className="w-6 h-6 text-indigo-600" />,
      colorTheme: 'bg-indigo-50 border-indigo-200 text-indigo-800',
      points: [
        {
          title: 'See Every Step Clearly',
          desc: 'The tracker moves through 1. Sent -> 2. Coming -> 3. Arrived -> 4. On Ride with clear instructions.',
        },
        {
          title: 'Message or Call Your Driver',
          desc: 'Use the Message or Call button on your ride card if you need to reach the driver.',
        },
      ],
      quickTip: 'Tap the Emergency button if you ever need urgent help during a ride.',
    },
  ];

  // 3. DRIVER GUIDE (3 simple steps)
  const driverSteps: SimpleStep[] = [
    {
      id: 'd-step-1',
      stepNumber: 1,
      title: 'Tap "Start Driving (Go On Duty)"',
      purpose: 'Start your shift with your RFID card or the green button.',
      badge: 'Driver Step 1',
      icon: <Cpu className="w-6 h-6 text-purple-600" />,
      colorTheme: 'bg-purple-50 border-purple-200 text-purple-800',
      points: [
        {
          title: 'Go On Duty',
          desc: 'Tap your RFID card on your E-Shuttle or press "Start Driving (Go On Duty)" at the bottom of the Drive tab.',
        },
        {
          title: 'Check Shuttle Seats',
          desc: 'The top bar shows how many seats (out of 6) are used or free.',
        },
      ],
      quickTip: 'Keep location/GPS turned on so users can see your shuttle coming.',
    },
    {
      id: 'd-step-2',
      stepNumber: 2,
      title: 'Tap "Accept This Ride"',
      purpose: 'Accept waiting ride requests when you hear a chime.',
      badge: 'Driver Step 2',
      icon: <Bus className="w-6 h-6 text-[#0D47A1]" />,
      colorTheme: 'bg-blue-50 border-blue-200 text-[#0D47A1]',
      points: [
        {
          title: 'Accept Waiting Users',
          desc: 'Tap "Accept This Ride" on the popup or under Waiting Ride Requests.',
        },
        {
          title: 'Pick Up Users',
          desc: 'Drive to the Pickup stop and tap "Step 1: I\'m at Pickup Stop", then "Step 2: Picked Up".',
        },
      ],
      quickTip: 'If you have extra seats free, you can tap "+ Add User" to pick up another person going the same way.',
    },
    {
      id: 'd-step-3',
      stepNumber: 3,
      title: 'Tap "Step 3: Finish Ride"',
      purpose: 'Drop off users safely and mark the ride done.',
      badge: 'Driver Step 3',
      icon: <CheckCircle2 className="w-6 h-6 text-emerald-600" />,
      colorTheme: 'bg-emerald-50 border-emerald-200 text-emerald-800',
      points: [
        {
          title: 'Drop Off at Stop',
          desc: 'Pull safely into the Drop-off stop and let your users step out.',
        },
        {
          title: 'Finish the Ride',
          desc: 'Tap "Step 3: Finish Ride" so your shuttle seats open up for the next request.',
        },
      ],
      quickTip: 'Tap "On Duty" at the top right to switch to Off Duty when taking a break.',
    },
  ];

  const activeStepList =
    selectedRole === 'admin'
      ? adminSteps
      : selectedRole === 'user'
      ? userSteps
      : driverSteps;

  const currentStepData = activeStepList[Math.min(currentStep, activeStepList.length - 1)];

  const handleRoleChange = (role: GuideRole) => {
    setSelectedRole(role);
    setCurrentStep(0);
    scrollToTop();
  };

  const handlePrev = () => {
    if (currentStep > 0) {
      setCurrentStep(currentStep - 1);
      scrollToTop();
    }
  };

  const handleNext = () => {
    if (currentStep < activeStepList.length - 1) {
      setCurrentStep(currentStep + 1);
      scrollToTop();
    } else {
      onClose();
    }
  };

  const handleJumpToTab = (tabName?: string) => {
    if (tabName && onNavigateTab) {
      onNavigateTab(tabName);
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
      <div className="bg-white border-2 border-[#0D47A1] rounded-3xl max-w-2xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="bg-[#0D47A1] text-white p-4 sm:p-5 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-white/15 flex items-center justify-center text-amber-300 shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-black tracking-tight">How to Use E-Shuttle</h2>
                <span className="bg-amber-400 text-slate-900 text-[10px] font-black uppercase px-2 py-0.5 rounded-full shrink-0">
                  Simple Walkthrough
                </span>
              </div>
              <p className="text-xs text-blue-100">
                Clear, easy guide focused directly on our shuttle service purpose
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-all shrink-0"
            title="Close Guide"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Role Selector Tabs */}
        <div className="bg-slate-50 border-b border-slate-200 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <span className="text-[10px] font-bold text-slate-400 uppercase shrink-0 hidden sm:inline">
            Select Guide:
          </span>
          <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
            <button
              onClick={() => handleRoleChange('admin')}
              className={`flex-1 sm:flex-initial px-2.5 sm:px-3 py-1.5 rounded-xl font-bold transition-all text-center flex items-center justify-center gap-1.5 text-[11px] sm:text-xs ${
                selectedRole === 'admin'
                  ? 'bg-[#0D47A1] text-white shadow-sm'
                  : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-200'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Admin Guide ({adminSteps.length} Steps)</span>
            </button>

            <button
              onClick={() => handleRoleChange('user')}
              className={`flex-1 sm:flex-initial px-2.5 sm:px-3 py-1.5 rounded-xl font-bold transition-all text-center flex items-center justify-center gap-1.5 text-[11px] sm:text-xs ${
                selectedRole === 'user'
                  ? 'bg-[#0D47A1] text-white shadow-sm'
                  : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-200'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5 shrink-0" />
              <span>User Guide ({userSteps.length} Steps)</span>
            </button>

            <button
              onClick={() => handleRoleChange('driver')}
              className={`flex-1 sm:flex-initial px-2.5 sm:px-3 py-1.5 rounded-xl font-bold transition-all text-center flex items-center justify-center gap-1.5 text-[11px] sm:text-xs ${
                selectedRole === 'driver'
                  ? 'bg-[#0D47A1] text-white shadow-sm'
                  : 'bg-white text-slate-600 hover:bg-slate-200 border border-slate-200'
              }`}
            >
              <Bus className="w-3.5 h-3.5 shrink-0" />
              <span>Driver Guide ({driverSteps.length} Steps)</span>
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div ref={contentRef} className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-4">
          {/* Active Step Card */}
          <div className="border border-slate-200 rounded-2xl p-4 sm:p-5 bg-white shadow-sm space-y-4">
            {/* Step Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className={`p-2.5 rounded-2xl border ${currentStepData.colorTheme} shrink-0`}>
                  {currentStepData.icon}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      {currentStepData.badge}
                    </span>
                  </div>
                  <h3 className="text-base sm:text-lg font-black text-slate-900 mt-0.5">
                    {currentStepData.title}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed font-medium">
                    {currentStepData.purpose}
                  </p>
                </div>
              </div>

              {/* Jump to Tab shortcut if in Admin mode */}
              {selectedRole === 'admin' && currentStepData.targetTab && (
                <button
                  onClick={() => handleJumpToTab(currentStepData.targetTab)}
                  className="hidden sm:flex items-center gap-1 px-3 py-1.5 bg-[#E3F2FD] hover:bg-[#90CAF9]/40 text-[#0D47A1] border border-[#0D47A1] rounded-xl text-xs font-bold shrink-0 transition-colors"
                  title={`Open ${currentStepData.targetTabLabel} right now`}
                >
                  <span>{currentStepData.targetTabLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Step Action Points */}
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                What to do:
              </h4>
              <div className="space-y-2">
                {currentStepData.points.map((pt, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2.5 bg-slate-50 border border-slate-200/70 p-3 rounded-xl text-xs"
                  >
                    <div className="w-5 h-5 rounded-full bg-[#0D47A1] text-white flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">
                      {i + 1}
                    </div>
                    <div>
                      <p className="font-bold text-slate-900">{pt.title}</p>
                      <p className="text-slate-600 mt-0.5 leading-relaxed">{pt.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Quick Tip / Purpose Note */}
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-start gap-2 text-amber-900 text-xs">
              <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                <strong className="font-bold">Helpful Tip: </strong>
                {currentStepData.quickTip}
              </p>
            </div>

            {/* Mobile Tab shortcut */}
            {selectedRole === 'admin' && currentStepData.targetTab && (
              <button
                onClick={() => handleJumpToTab(currentStepData.targetTab)}
                className="sm:hidden w-full flex items-center justify-center gap-1 py-2 bg-[#E3F2FD] text-[#0D47A1] border border-[#0D47A1] rounded-xl text-xs font-bold transition-colors"
              >
                <span>{currentStepData.targetTabLabel}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Footer Navigation */}
        <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          {/* Step dots */}
          <div className="flex items-center gap-1.5">
            {activeStepList.map((_, idx) => (
              <button
                key={idx}
                onClick={() => {
                  setCurrentStep(idx);
                  scrollToTop();
                }}
                className={`h-2 rounded-full transition-all ${
                  idx === currentStep
                    ? 'w-6 bg-[#0D47A1]'
                    : 'w-2 bg-slate-300 hover:bg-slate-400'
                }`}
                title={`Go to Step ${idx + 1}`}
              />
            ))}
            <span className="text-[11px] font-bold text-slate-500 ml-2">
              {currentStep + 1} of {activeStepList.length}
            </span>
          </div>

          {/* Buttons */}
          <div className="flex items-center gap-2 ml-auto">
            <button
              onClick={handlePrev}
              disabled={currentStep === 0}
              className="inline-flex px-3 py-2 bg-white border border-slate-300 text-slate-700 font-bold text-xs rounded-xl items-center gap-1 disabled:opacity-40 hover:bg-slate-100 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Back</span>
            </button>

            <button
              onClick={handleNext}
              className="px-4 py-2 bg-[#0D47A1] hover:bg-[#1565C0] text-white font-bold text-xs rounded-xl flex items-center gap-1 shadow-sm transition-colors"
            >
              <span>
                {currentStep === activeStepList.length - 1 ? 'Finish Guide' : 'Next Step'}
              </span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
