import React, { useEffect, useState } from 'react';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { useAuth } from '../../contexts/AuthContext';
import { sanitizeVehicleInfo } from '../../utils/sanitizeVehicle';
import { NotificationBellButton } from '../Common/NotificationBellButton';
import { ShieldAlert, AlertTriangle, CheckCircle2, ChevronRight, MessageSquare } from 'lucide-react';
import {
  IncidentTicket,
  TripSnapshotInfo,
  subscribeToTickets,
  openSupportTicketsModal,
} from '../../services/ticketService';
import { ReportIncidentModal } from '../Common/ReportIncidentModal';

export const CustomerRideHistory: React.FC = () => {
  const { currentUser, userProfile, role } = useAuth();
  const [rides, setRides] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [tickets, setTickets] = useState<IncidentTicket[]>([]);

  // Trip reporting state
  const [reportingRide, setReportingRide] = useState<any | null>(null);

  // Subscribe to user's tickets
  useEffect(() => {
    if (!currentUser) return;
    const unsub = subscribeToTickets(currentUser.uid, role || 'customer', (list) => {
      setTickets(list);
    });
    return () => unsub();
  }, [currentUser, role]);

  useEffect(() => {
    if (!currentUser) return;

    const fetchHistory = async () => {
      try {
        const q = query(
          collection(db, 'bookings'),
          where('customerId', '==', currentUser.uid),
          where('status', 'in', ['COMPLETED', 'CANCELLED'])
        );
        const snap = await getDocs(q);
        const list: any[] = [];
        snap.forEach((d) => list.push({ id: d.id, ...d.data() }));

        // Sort descending by date
        list.sort((a, b) => {
          const tA = a.createdAt?.seconds || 0;
          const tB = b.createdAt?.seconds || 0;
          return tB - tA;
        });

        setRides(list);
      } catch (err) {
        console.error('Error loading ride history:', err);
      } finally {
        setLoading(false);
      }
    };

    fetchHistory();
  }, [currentUser]);

  return (
    <div className="h-full overflow-y-auto bg-[#E3F2FD] text-[#0D47A1] p-4 pb-36 max-w-md mx-auto space-y-4">
      <div className="flex items-center justify-between gap-2 pt-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg sm:text-xl font-black text-[#0D47A1] truncate">
            <span>Pick-up & Drop-off History</span>
          </h2>
          <p className="text-xs text-slate-500 font-medium truncate">Past E-Shuttle trips and transit logs</p>
        </div>
        <NotificationBellButton
          className="bg-white border-2 border-[#0D47A1] text-[#0D47A1] shadow-md hover:bg-[#E3F2FD] p-2 shrink-0"
          iconClassName="w-4 h-4 text-[#0D47A1]"
        />
      </div>

      {loading ? (
        <div className="p-8 text-center text-[#0D47A1] text-xs animate-pulse font-mono uppercase font-bold">Loading history...</div>
      ) : rides.length === 0 ? (
        <div className="bg-white border-2 border-[#0D47A1] rounded-3xl p-8 text-center space-y-3 shadow-lg">
          <div className="text-[#0D47A1] font-black text-2xl tracking-widest uppercase">E-SHUTTLE</div>
          <h3 className="text-sm font-bold text-[#0D47A1]">No Pick-up & Drop-off History</h3>
          <p className="text-xs text-slate-500 max-w-xs mx-auto font-medium">
            Request your first E-Shuttle trip from the Home screen map to see your activity here.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {rides.map((ride) => {
            const linkedTicket = tickets.find(
              (t) => t.rideId === ride.id || t.tripSnapshot?.bookingId === ride.id
            );

            const tripSnapshotData: TripSnapshotInfo = {
              bookingId: ride.id,
              pickupAddress: ride.pickup?.address,
              destinationAddress: ride.destination?.address,
              pickupTime: ride.pickupTime,
              dropoffTime: ride.dropoffTime,
              status: ride.status,
              driverId: ride.driverId,
              driverName: ride.driverName,
              driverVehicleInfo: ride.driverVehicleInfo,
              customerId: currentUser?.uid,
              customerName: userProfile?.fullName || 'User',
              distanceKm: ride.distanceKm,
              rating: ride.rating,
            };

            return (
              <div
                key={ride.id}
                className="bg-white border-2 border-[#0D47A1] hover:border-[#1565C0] rounded-2xl p-4 space-y-3 shadow-md transition-all text-[#0D47A1] overflow-hidden min-w-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#0D47A1]/30 pb-2">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-lg bg-[#0D47A1] text-white flex items-center justify-center font-black text-[10px] uppercase shadow-sm shrink-0">
                      ES
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#0D47A1] truncate">{ride.driverName || 'E-Shuttle Driver'}</div>
                      <div className="text-[10px] text-slate-500 truncate">{sanitizeVehicleInfo(ride.driverVehicleInfo)} • {ride.distanceKm || 0} km</div>
                    </div>
                  </div>

                  <div className="text-right flex items-center gap-1 flex-wrap justify-end shrink-0">
                    <span className="inline-block text-[10px] font-extrabold text-white bg-[#0D47A1] border border-[#0D47A1] px-2 py-0.5 rounded-full uppercase">
                      👥 {ride.passengerCount || 1} Pax
                    </span>
                    <span className="inline-block text-[10px] font-extrabold text-[#0D47A1] bg-[#E3F2FD] border border-[#0D47A1] px-2 py-0.5 rounded-full uppercase">
                      Free Shuttle
                    </span>
                    <span
                      className={`inline-block text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                        ride.status === 'COMPLETED'
                          ? 'bg-[#E3F2FD] text-[#0D47A1] border border-[#0D47A1]'
                          : 'bg-rose-50 text-rose-600 border border-rose-200'
                      }`}
                    >
                      {ride.status}
                    </span>
                  </div>
                </div>

                {/* Locations */}
                <div className="space-y-1.5 text-xs text-slate-700 min-w-0">
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="text-[9px] font-mono font-bold text-white bg-[#0D47A1] px-1.5 py-0.5 rounded uppercase shrink-0">FROM</span>
                    <span className="truncate font-medium min-w-0 flex-1">{ride.pickup?.address}</span>
                  </div>
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="text-[9px] font-mono font-bold text-white bg-[#0D47A1] px-1.5 py-0.5 rounded uppercase shrink-0">TO</span>
                    <span className="truncate font-medium min-w-0 flex-1">{ride.destination?.address}</span>
                  </div>
                </div>

                {/* Incident Report Action or Status Badge */}
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                  {linkedTicket ? (
                    <button
                      type="button"
                      onClick={() => openSupportTicketsModal(linkedTicket.id)}
                      className={`w-full py-1.5 px-3 rounded-xl text-xs font-black flex items-center justify-between gap-2 min-w-0 transition-all ${
                        linkedTicket.status === 'resolved' || linkedTicket.status === 'closed'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100'
                          : linkedTicket.status === 'dismissed'
                          ? 'bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200'
                          : 'bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 animate-pulse'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        {linkedTicket.status === 'resolved' || linkedTicket.status === 'closed' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        )}
                        <span className="truncate">
                          Report #{linkedTicket.ticketNumber} • {linkedTicket.status.toUpperCase().replace('_', ' ')}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase shrink-0">
                        <span>Track</span>
                        <ChevronRight className="w-3 h-3" />
                      </div>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setReportingRide(tripSnapshotData)}
                      title="File an incident or issue report for this trip"
                      className="text-[11px] font-bold text-slate-500 hover:text-rose-600 flex items-center gap-1.5 transition-colors py-1 px-2 rounded-lg hover:bg-rose-50"
                    >
                      <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                      <span>Report Issue</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Incident Report Modal */}
      {reportingRide && (
        <ReportIncidentModal
          isOpen={Boolean(reportingRide)}
          onClose={() => setReportingRide(null)}
          tripSnapshot={reportingRide}
        />
      )}
    </div>
  );
};
