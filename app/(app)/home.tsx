import { FontAwesome5 } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from "@react-native-community/netinfo";
import { LinearGradient } from 'expo-linear-gradient';
import * as Location from 'expo-location';
import {
  addDoc,
  collection,
  doc,
  increment, // <--- Add this
  limit,
  onSnapshot, // <--- Add this
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where
} from "firebase/firestore";
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { auth, db } from '../../src/firebaseConfig';

// --- Types ---
type Point = { lat: number; lng: number; };
type TollZone = { 
  id: string; 
  name: string; 
  coordinates: Point[]; 
  toll_amount?: number; 
  max_distance: number; // The length of the zone (Situation B)
  flat_rate: number;    // The fixed fee (Situation C)
};
type PendingDeduction = { entry: Location.LocationObject; exit: Location.LocationObject; zone: TollZone; tripId: string; };

type GpsStatus = 'Connected' | 'Searching' | 'Not Connected';

type OfflineTransaction = {
  userId: string;
  zoneId: string;
  zoneName: string;
  amount: number;
  distance: string;
  timestamp: string; 
  tripId: string;
};
type Vehicle = {
  vehicleNumber: string;
  vehicleType: string;
  rcNumber: string;
};

// --- Helpers ---
const getDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const R = 6371e3;
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

const isPointInPolygon = (point: Point, polygon: Point[]) => {
  if (!polygon) return false;
  let isInside = false;
  const n = polygon.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].lat, yi = polygon[i].lng;
    const xj = polygon[j].lat, yj = polygon[j].lng;
    const intersect = ((yi > point.lng) !== (yj > point.lng))
      && (point.lat < (xj - xi) * (point.lng - yi) / (yj - yi) + xi);
    if (intersect) isInside = !isInside;
  }
  return isInside;
};

const getRatePerMeter = (vehicleType: string | undefined) => {
  if (!vehicleType) return 0.5;
  const type = vehicleType.toLowerCase();
  if (type.includes('two') || type.includes('bike') || type.includes('scooter')) return 0;
  if (type.includes('auto') || type.includes('taxi') || type.includes('cab')) return 1.0;
  if (type.includes('light') || type.includes('commercial') || type.includes('lcv')) return 1.5;
  if (type.includes('heavy') || type.includes('truck') || type.includes('bus')) return 2.0;
  return 0.5;
};

// --- Persistent Trip ID Helpers ---
const addProcessedTripId = async (tripId: string) => {
  try {
    const existing = await AsyncStorage.getItem('processedTripIds');
    const processedIds = existing ? JSON.parse(existing) : [];
    if (!processedIds.includes(tripId)) {
      processedIds.push(tripId);
      if (processedIds.length > 1000) processedIds.splice(0, processedIds.length - 1000);
      await AsyncStorage.setItem('processedTripIds', JSON.stringify(processedIds));
    }
  } catch (error) {
    console.error('Failed to save processed trip ID:', error);
  }
};

const isTripIdProcessed = async (tripId: string): Promise<boolean> => {
  try {
    const existing = await AsyncStorage.getItem('processedTripIds');
    const processedIds = existing ? JSON.parse(existing) : [];
    return processedIds.includes(tripId);
  } catch (error) {
    return false;
  }
};

const generateTripId = () => {
  const timestamp = Date.now();
  const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  return `TRIP-${timestamp}-${random}`;
};

const HomeScreen = () => {
  const [userName, setUserName] = useState('');
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle | null>(null);
  const [location, setLocation] = useState<Location.LocationObject | null>(null);
  const [tollZones, setTollZones] = useState<TollZone[]>([]);
  const [loading, setLoading] = useState(true);

  const [physicallyInZone, setPhysicallyInZone] = useState<TollZone | null>(null);
  const [tripZone, setTripZone] = useState<TollZone | null>(null);
  const [entryPoint, setEntryPoint] = useState<Location.LocationObject | null>(null);
  const [pendingDeduction, setPendingDeduction] = useState<PendingDeduction | null>(null);

  const [gpsStatus, setGpsStatus] = useState<GpsStatus>('Searching');
  const [isOffline, setIsOffline] = useState(false);
  // Removed 'isSyncing' state to prevent render loops. Using Ref instead.
  
  const locationHistoryRef = useRef<Location.LocationObject[]>([]);
  const exitTimerRef = useRef<number | null>(null);
  const tripIdRef = useRef<string | null>(null);
  const processedTripIdsRef = useRef<Set<string>>(new Set());
  const [processedIdsLoaded, setProcessedIdsLoaded] = useState(false);

  // FIX: Use Ref for syncing status to avoid re-triggering useEffect
  const isSyncingRef = useRef(false);

  const latestLocationRef = useRef<Location.LocationObject | null>(null);
  const lastLocationUpdateTimestampRef = useRef<number>(0);

  // Load processed IDs on mount
  useEffect(() => {
    const loadProcessedIds = async () => {
      try {
        const existing = await AsyncStorage.getItem('processedTripIds');
        if (existing) {
          processedTripIdsRef.current = new Set(JSON.parse(existing));
        }
      } catch (e) { console.error(e); }
      setProcessedIdsLoaded(true);
    };
    loadProcessedIds();
  }, []);

  // Fetch User Data
  useEffect(() => {
    if (!auth.currentUser) return;
    const userDocRef = doc(db, "users", auth.currentUser.uid);
    const unsubscribe = onSnapshot(userDocRef, (doc) => {
      if (doc.exists()) {
        const data = doc.data();
        setUserName(data.name || '');
        setWalletBalance(data.walletBalance);
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // Load Pending Deduction
  useEffect(() => {
    const loadPending = async () => {
      const saved = await AsyncStorage.getItem('pendingDeduction');
      if (saved) setPendingDeduction(JSON.parse(saved));
    };
    loadPending();
  }, []);

  // Load Vehicle
  useEffect(() => {
    const loadVehicle = async () => {
      const saved = await AsyncStorage.getItem('selectedVehicle');
      if (saved) setSelectedVehicle(JSON.parse(saved));
    };
    loadVehicle();
  }, []);
  
  // --- 1. ALERT MONITORING ---
  useEffect(() => {
  let alertTimer: NodeJS.Timeout;

  if (gpsStatus === 'Not Connected') {
    // 1. Start a 5-second timer when GPS disconnects
    alertTimer = setTimeout(() => {
      // 2. Double-check the status inside the timer to see if it's still 'Not Connected'
      setGpsStatus((currentStatus) => {
        if (currentStatus === 'Not Connected') {
          Alert.alert(
            "Attention", 
            "GPS is off. Charges will shift to ANPR (Flat Rate)."
          );
        }
        return currentStatus;
      });
    }, 5000); // Increased to 5 seconds as requested
  }

  // 3. Cleanup: If status becomes 'Connected' or 'Searching' before 5s, the timer is killed
  return () => {
    if (alertTimer) clearTimeout(alertTimer);
  };
}, [gpsStatus]);

// Separate listener for Data Connection
useEffect(() => {
  if (isOffline) {
    Alert.alert(
      "Offline Mode",
      "Device is offline. Storing locations locally and will sync later."
    );
  }
}, [isOffline]);

  // --- 2. LOCATION WATCHER ---
  useEffect(() => {
    let subscriber: Location.LocationSubscription | null = null;
    const startTracking = async () => {
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setGpsStatus('Not Connected');
        return;
      }

      subscriber = await Location.watchPositionAsync(
        { 
          accuracy: Location.Accuracy.High, 
          timeInterval: 2000, 
          distanceInterval: 5 
        },
        
  (newLocation) => {
          if (locationHistoryRef.current.length > 0) {
            const last = locationHistoryRef.current[locationHistoryRef.current.length - 1];
            const jump = getDistance(last.coords.latitude, last.coords.longitude, newLocation.coords.latitude, newLocation.coords.longitude);
            if (jump > 500) locationHistoryRef.current = [];
          }
          locationHistoryRef.current.push(newLocation);
          if (locationHistoryRef.current.length > 3) locationHistoryRef.current.shift();

          const avgLat = locationHistoryRef.current.reduce((sum, loc) => sum + loc.coords.latitude, 0) / locationHistoryRef.current.length;
          const avgLng = locationHistoryRef.current.reduce((sum, loc) => sum + loc.coords.longitude, 0) / locationHistoryRef.current.length;
          
          let processedLoc = newLocation;
          if (newLocation.coords.accuracy != null && newLocation.coords.accuracy < 75) {
            processedLoc = { ...newLocation, coords: { ...newLocation.coords, latitude: avgLat, longitude: avgLng } };
          }

          setLocation(processedLoc);
    latestLocationRef.current = processedLoc;
    lastLocationUpdateTimestampRef.current = Date.now();
        }
      );
    };
    startTracking();
    return () => { if (subscriber) subscriber.remove(); };
  }, []);

  // --- 3. STATUS CHECK & DB SYNC (Every 3 Seconds) ---

  const missedUpdatesRef = useRef(0);
  useEffect(() => {
  const checkAndSync = async () => {
    const servicesEnabled = await Location.hasServicesEnabledAsync();
    const timeSinceLastUpdate = Date.now() - lastLocationUpdateTimestampRef.current;
    
    // if (isOffline) {
    //   // Keep the GPS status as it is, but we'll handle the message in the UI
      
    //   Alert.alert("Device is offline. Storing locations locally.");
    // } 

    // Default to the current status instead of 'Searching' to prevent flickering
    let targetStatus: GpsStatus = gpsStatus; 

    if (!servicesEnabled) {
      // If GPS is manually turned off, show Not Connected immediately
      targetStatus = 'Not Connected';
      missedUpdatesRef.current = 0;
    } else if (timeSinceLastUpdate < 10000) { 
      // If we have a fresh signal (within 10s), we are Connected
      targetStatus = 'Connected';
      missedUpdatesRef.current = 0;
    } else {
      // If services are ON but signal is lost, use the buffer before showing 'Searching'
      missedUpdatesRef.current += 1;
      if (missedUpdatesRef.current >= 3) {
        // Only show 'Searching' if we were previously connected but lost signal
        targetStatus = 'Searching';
      }
    }

    // Only update if the status has actually changed
    if (targetStatus !== gpsStatus) {
      setGpsStatus(targetStatus);
      
      // Sync the new status to Firestore so the ANPR fallback knows the GPS is off
      if (auth.currentUser && !isOffline) {
        const userRef = doc(db, "users", auth.currentUser.uid);
        updateDoc(userRef, { gpsStatus: targetStatus }).catch(e => console.log(e));
      }
    }
  };

  const intervalId = setInterval(checkAndSync, 3000); 
  return () => clearInterval(intervalId);
}, [gpsStatus, isOffline]); // Add gpsStatus to dependencies to compare against target

  // --- ADD THIS: SYNC GPS STATUS TO FIRESTORE ---
const missedCyclesRef = useRef(0); // Add this ref at the top of your component

useEffect(() => {
  const syncStatusToCloud = async () => {
    if (!auth.currentUser) return;

    const servicesEnabled = await Location.hasServicesEnabledAsync();
    const timeSinceUpdate = Date.now() - lastLocationUpdateTimestampRef.current;
    
    // 1. Prioritize 'Not Connected' if GPS is explicitly turned off
    if (!servicesEnabled) {
      setGpsStatus('Not Connected');
      missedCyclesRef.current = 0;
      updateCloudStatus('Not Connected');
      return;
    }

    // 2. If signal is fresh (under 12s), stay Connected
    if (timeSinceUpdate < 12000 && latestLocationRef.current) {
      setGpsStatus('Connected');
      missedCyclesRef.current = 0;
      updateCloudStatus('Connected');
    } 
    // 3. If signal is late, increment the buffer instead of switching immediately
    else {
      missedCyclesRef.current += 1;
      
      // Only switch to 'Searching' after 3 consecutive missed cycles (approx 12 seconds of total silence)
      if (missedCyclesRef.current >= 3) {
        setGpsStatus('Searching');
        updateCloudStatus('Searching');
      }
      // Otherwise, stay 'Connected' to hide the flicker from the user
    }
  };

  const updateCloudStatus = async (status: GpsStatus) => {
    try {
      // Only write to Firestore if the status actually changed to save data
      if (gpsStatus !== status) {
        const userRef = doc(db, "users", auth.currentUser?.uid!);
        await updateDoc(userRef, { 
          gpsStatus: status,
          lastLocationSync: serverTimestamp() 
        });
      }
    } catch (e) {
      console.error("Cloud status sync failed", e);
    }
  };

  const interval = setInterval(syncStatusToCloud, 4000); 
  return () => clearInterval(interval);
}, [gpsStatus]); // Added gpsStatus dependency for the change check

  // Fetch Zones
  // --- UPDATED ZONE FETCHING ---
  useEffect(() => {
    const q = query(collection(db, "tollZones"));
    const unsub = onSnapshot(q, (querySnapshot) => {
      const loadedZones: TollZone[] = [];
      
      querySnapshot.forEach((doc) => {
        const data = doc.data();
        const points = data.tollZones || data.coordinates;
        
        if (data && data.name && points && Array.isArray(points)) {
          loadedZones.push({
            id: doc.id,
            name: data.name,
            coordinates: points,
            // These allow Situations B and C to work dynamically
            max_distance: data.max_distance || 5000, // Fallback to 5km
            flat_rate: data.flat_rate || 100         // Fallback to ₹100
          });
        } else {
          console.warn(`Malformed toll zone document: ${doc.id}`);
        }
      });
      
      setTollZones(loadedZones);
    });
    
    return () => unsub();
  }, []);

  // Zone Logic
  useEffect(() => {
    if (!location || tollZones.length === 0) return;
    const currentLoc = { lat: location.coords.latitude, lng: location.coords.longitude };
    let currentZone: TollZone | null = null;
    for (const z of tollZones) {
      if (isPointInPolygon(currentLoc, z.coordinates)) {
        currentZone = z;
        break;
      }
    }

    const wasInZone = tripZone !== null;
    if (!wasInZone && currentZone) {
      tripIdRef.current = generateTripId(); 
    }

    setPhysicallyInZone(currentZone);
  }, [location, tollZones]);

// Save trip state to survive app closure
const saveActiveTrip = async (zone: TollZone, entry: Location.LocationObject, id: string) => {
  try {
    const tripData = { zone, entry, id, startTime: Date.now() };
    await AsyncStorage.setItem('active_toll_trip', JSON.stringify(tripData));
  } catch (e) { console.error("Failed to save trip state", e); }
};

// Clear trip state upon completion
const clearActiveTrip = async () => {
  await AsyncStorage.removeItem('active_toll_trip');
};
  // --- ANPR FALLBACK LISTENER ---
useEffect(() => {
  if (!auth.currentUser || !selectedVehicle || isOffline) return;

  const cameraEventsRef = collection(db, "camera_events");
  // Listen for new camera detections for this specific vehicle
  const q = query(
    cameraEventsRef,
    where("vehicleNumber", "==", selectedVehicle.vehicleNumber),
    orderBy("timestamp", "desc"),
    limit(1)
  );

  const unsubscribe = onSnapshot(q, (snapshot) => {
    snapshot.docChanges().forEach((change) => {
      if (change.type === "added") {
        const cameraData = change.doc.data();
        
        // If GPS is 'Not Connected', trigger toll based on Camera Event
        if (gpsStatus === 'Not Connected') {
          console.log("GPS Off: Triggering ANPR-based toll");
          handleAnprToll(cameraData);
        }
      }
    });
  });

  return () => unsubscribe();
}, [selectedVehicle, gpsStatus]);

const handleAnprToll = (cameraData: any) => {
  // Find the zone associated with this camera
  const zone = tollZones.find(z => z.id === cameraData.zoneId);
  if (zone) {
    calculateAndChargeToll(null, null, zone, generateTripId(), undefined, true);
  }
};
  // Trip Exit Logic
  useEffect(() => {
    if (physicallyInZone) {
      if (exitTimerRef.current) { clearTimeout(exitTimerRef.current); exitTimerRef.current = null; }
      if (!tripZone) {
        const newTripId = generateTripId();
      tripIdRef.current = newTripId;
      setTripZone(physicallyInZone);
      setEntryPoint(location);
      if (location) {
        saveActiveTrip(physicallyInZone, location, newTripId);
      }
      }
    } else if (!physicallyInZone && tripZone) {
      if (!exitTimerRef.current) {
        const capturedTripId = tripIdRef.current;
        const exitLoc = location;
        const timerId = setTimeout(() => {
          calculateAndChargeToll(entryPoint, exitLoc, tripZone, capturedTripId || undefined);
          setTripZone(null);
          setEntryPoint(null);
          exitTimerRef.current = null;
        }, 20000);
        exitTimerRef.current = Number(timerId);
      }
    }
  }, [physicallyInZone, tripZone, location]);

  // Inside HomeScreen component in home.tsx

useEffect(() => {
  const restoreAbandonedTrip = async () => {
    // 1. Check local storage for a trip that was interrupted
    const savedTrip = await AsyncStorage.getItem('active_toll_trip');
    
    // 2. Only restore if there isn't already a live trip in memory
    if (savedTrip && !tripZone) {
      const { zone, entry, id } = JSON.parse(savedTrip);
      
      // 3. Re-populate the app state so the distance can be calculated
      setTripZone(zone);
      setEntryPoint(entry);
      tripIdRef.current = id;
      
      console.log("Restored abandoned trip:", id);
    }
  };

  restoreAbandonedTrip();
}, []); // Empty array means this runs only once when the app opens
  // Process Pending Deductions
  useEffect(() => {
    const processPending = async () => {
      if (!processedIdsLoaded || !pendingDeduction || !auth.currentUser || isOffline) return;

      const { entry, exit, zone, tripId } = pendingDeduction;
      const distanceMeters = getDistance(entry.coords.latitude, entry.coords.longitude, exit.coords.latitude, exit.coords.longitude);
      const ratePerMeter = getRatePerMeter(selectedVehicle?.vehicleType);
      const calculatedToll = Math.max(0, Math.round(distanceMeters * ratePerMeter));

      const currentBalance = walletBalance || 0;

      if (currentBalance >= calculatedToll) {
        const deductionToProcess = pendingDeduction;
        setPendingDeduction(null);
        await AsyncStorage.removeItem('pendingDeduction');

        await calculateAndChargeToll(deductionToProcess.entry, deductionToProcess.exit, deductionToProcess.zone, deductionToProcess.tripId);
      }
    };
    processPending();
  }, [walletBalance, pendingDeduction, isOffline, selectedVehicle, processedIdsLoaded]);

  // --- FIXED OFFLINE SYNC LOGIC ---
  useEffect(() => {
    const unsub = NetInfo.addEventListener(state => {
      const offline = !state.isConnected || !state.isInternetReachable;
      setIsOffline(offline);
      
      if (offline) {
         setGpsStatus('Not Connected');
         
      }
      
      // FIX: Check Ref instead of State to avoid dependency loop
      if (!offline && !isSyncingRef.current) {
        syncOfflineTransactions();
      }
    });
    return () => unsub();
  }, [processedIdsLoaded]); // REMOVED isSyncing from dependencies

  const syncOfflineTransactions = async () => {
    // Double check ref in case of race condition
    if (!auth.currentUser || isSyncingRef.current || !processedIdsLoaded) return;
    
    isSyncingRef.current = true; // Lock
    
    try {
      const saved = await AsyncStorage.getItem('offlineTransactions');
      if (saved) {
        const txs: OfflineTransaction[] = JSON.parse(saved);
        await AsyncStorage.removeItem('offlineTransactions'); 
        for (const tx of txs) {
          await calculateAndChargeToll(null, null, null, tx.tripId, tx);
        }
        console.log("Synced offline transactions");
      }
    } catch (e) {
      console.error(e);
    } finally {
      isSyncingRef.current = false; // Unlock
    }
  };

  // --- CHARGE FUNCTION ---
 const calculateAndChargeToll = async (
  entry: Location.LocationObject | null,
  exit: Location.LocationObject | null,
  zone: TollZone | null,
  tripId?: string,
  preCalculatedTx?: OfflineTransaction,
  isAnprOnly: boolean = false
) => {
  if (!auth.currentUser) return;

  let effectiveTripId = tripId || tripIdRef.current;
  if (!effectiveTripId) {
    effectiveTripId = generateTripId();
    tripIdRef.current = effectiveTripId;
  }

  if (processedTripIdsRef.current.has(effectiveTripId)) return;
  if (await isTripIdProcessed(effectiveTripId)) {
    processedTripIdsRef.current.add(effectiveTripId);
    return;
  }

  let calculatedToll = 0;
  let distanceMeters = 0;
  let zoneName = '';
  let zoneId = '';
  let chargeMethod = ''; // To track which situation was applied

  // --- SITUATION LOGIC START ---
 if (preCalculatedTx) {
    calculatedToll = preCalculatedTx.amount;
    zoneName = preCalculatedTx.zoneName;
    zoneId = preCalculatedTx.zoneId;
    distanceMeters = parseInt(preCalculatedTx.distance.replace('m', ''));
    chargeMethod = 'Offline Sync';
  }
  // SITUATION A: FULL GPS (Both points exist)
  else if (isOffline && !isAnprOnly) {
    // Fallback to entryPoint/location if direct params are missing due to disconnection
    const start = entry || entryPoint; 
    const end = exit || location;
    const activeZone = zone || tripZone;

    if (start && end && activeZone) {
      distanceMeters = getDistance(
        start.coords.latitude, start.coords.longitude, 
        end.coords.latitude, end.coords.longitude
      );
      const ratePerMeter = getRatePerMeter(selectedVehicle?.vehicleType);
      calculatedToll = Math.max(0, Math.round(distanceMeters * ratePerMeter));
      zoneName = activeZone.name;
      zoneId = activeZone.id;
      chargeMethod = 'Situation A (Offline GPS)';
    }
  }
  // SITUATION B: PARTIAL GPS (Only Entry OR Exit captured)
  else if (entry && exit && zone && !isAnprOnly) {
    distanceMeters = getDistance(entry.coords.latitude, entry.coords.longitude, exit.coords.latitude, exit.coords.longitude);
    const ratePerMeter = getRatePerMeter(selectedVehicle?.vehicleType);
    calculatedToll = Math.max(0, Math.round(distanceMeters * ratePerMeter));
    zoneName = zone.name;
    zoneId = zone.id;
    chargeMethod = 'Situation A: Full GPS';
  }
  // SITUATION C: NO GPS (ANPR Only Dual-Verification)
 else if ((entry || exit) && zone && !isAnprOnly) {
    distanceMeters = zone.max_distance || 2000; 
    const ratePerMeter = getRatePerMeter(selectedVehicle?.vehicleType);
    calculatedToll = Math.max(0, Math.round(distanceMeters * ratePerMeter));
    zoneName = zone.name;
    zoneId = zone.id;
    chargeMethod = 'Situation B: Partial GPS Fallback';
  }
  else if (isAnprOnly && zone) {
    calculatedToll = zone.flat_rate || 150; 
    distanceMeters = 0;
    zoneName = zone.name;
    zoneId = zone.id;
    chargeMethod = 'Situation C: ANPR Verification';
  }
  else {
    return; 
  }
  // --- SITUATION LOGIC END ---

  const userId = auth.currentUser.uid;

  // --- PRESERVED OFFLINE LOGIC ---
  if (isOffline && !preCalculatedTx) {
      const currentBal = walletBalance || 0;
      if (currentBal < calculatedToll) {
          const newPending: PendingDeduction = { entry: entry!, exit: exit!, zone: zone!, tripId: effectiveTripId };
          setPendingDeduction(newPending);
          await AsyncStorage.setItem('pendingDeduction', JSON.stringify(newPending));
          Alert.alert("Saved as Pending", `Low balance. Toll ₹${calculatedToll} queued.`);
          return;
      }

      const newOfflineTx: OfflineTransaction = {
          userId, zoneId, zoneName, amount: calculatedToll, 
          distance: `${distanceMeters.toFixed(0)}m`, 
          timestamp: new Date().toISOString(),
          tripId: effectiveTripId
      };
      const existing = await AsyncStorage.getItem('offlineTransactions');
      const list = existing ? JSON.parse(existing) : [];
      list.push(newOfflineTx);
      await AsyncStorage.setItem('offlineTransactions', JSON.stringify(list));
      
      Alert.alert("Offline", "Toll saved locally. Will deduct when online.");
      return;
  }

  // --- PRESERVED BALANCE CHECK ---
  const currentBal = walletBalance || 0;
  if (currentBal < calculatedToll) {
       if (!pendingDeduction && entry && exit && zone) {
          const newPending: PendingDeduction = { entry, exit, zone, tripId: effectiveTripId };
          setPendingDeduction(newPending);
          await AsyncStorage.setItem('pendingDeduction', JSON.stringify(newPending));
       }
       if (!preCalculatedTx) {
           Alert.alert("Insufficient Funds", `Toll ₹${calculatedToll} queued.`);
       }
       return; 
  }

  await addProcessedTripId(effectiveTripId);
  processedTripIdsRef.current.add(effectiveTripId);

  // --- FIREBASE UPDATE ---
  try {
      const userDocRef = doc(db, "users", userId);
      await updateDoc(userDocRef, { walletBalance: increment(-calculatedToll) });
      setWalletBalance(prev => (prev !== null ? prev - calculatedToll : null));

      const txData: any = {
          userId, zoneId, zoneName, amount: calculatedToll,
          distance: `${distanceMeters.toFixed(0)}m`,
          method: chargeMethod, // Added to log the situation
          type: 'debit', timestamp: serverTimestamp(),
          tripId: effectiveTripId
      };
      if (selectedVehicle) {
          txData.vehicleNumber = selectedVehicle.vehicleNumber;
          txData.vehicleType = selectedVehicle.vehicleType;
          txData.rcNumber = selectedVehicle.rcNumber;
      }
      await addDoc(collection(db, "transactions"), txData);

      if (!preCalculatedTx) {
          Alert.alert("Toll Charged", `₹${calculatedToll} deducted (${chargeMethod}).`);
      }
  } catch (e) {
      console.error("Charge failed", e);
  }
};

  if (loading) return <ActivityIndicator size="large" style={styles.loader} />;

  const getStatusColor = () => {
    if (gpsStatus === 'Connected') return '#34A853'; 
    if (gpsStatus === 'Searching') return '#F4B400'; 
    return '#d9534f'; 
  };

  const getStatusIcon = () => {
    if (gpsStatus === 'Connected') return "map-marker-alt";
    if (gpsStatus === 'Searching') return "compass";
    return "wifi-slash";
  };
  

  return (
   <View style={styles.container}>
  {/* 1. NEW: Offline Status Banner - Only shows when data is off */}
  {isOffline && (
    <View style={styles.offlineBanner}>
      <FontAwesome5 name="wifi-slash" size={14} color="#fff" />
      <Text style={styles.offlineBannerText}>
        You are Offline. Storing locations locally.
      </Text>
    </View>
  )}

  <View style={styles.header}>
    <Text style={styles.greeting}>Hello,</Text>
    <Text style={styles.userName}>{userName || 'User'}</Text>
    {selectedVehicle && (
      <Text style={styles.vehicleInfo}>
        Vehicle: {selectedVehicle.vehicleNumber} ({selectedVehicle.vehicleType})
      </Text>
    )}
  </View>

  <View style={styles.infoContainer}>
    <View style={styles.infoBox}>
      <FontAwesome5 name="wallet" size={20} color="#8f94fb" style={styles.infoIcon} />
      <View>
        <Text style={styles.infoLabel}>Wallet Balance</Text>
        <Text style={styles.infoValue}>₹{walletBalance?.toFixed(2) || '0.00'}</Text>
      </View>
    </View>
    
    <View style={styles.infoBox}>
      {/* 2. GPS Status - Now displays based on hardware status, not internet */}
      <FontAwesome5 name={getStatusIcon()} size={20} color={getStatusColor()} style={styles.infoIcon} />
      <View>
        <Text style={styles.infoLabel}>GPS Status</Text>
        <Text style={[styles.infoValue, { color: getStatusColor() }]}>
          {gpsStatus}
        </Text>
      </View>
    </View>
  </View>

  {/* 3. Zone Status Card - Uses linear gradient based on location */}
  <LinearGradient 
    colors={physicallyInZone ? ['#FFD166', '#FFB703'] : ['#4DDE9B', '#34A853']} 
    style={styles.statusCard}
  >
    {physicallyInZone ? (
      <>
        <FontAwesome5 name="exclamation-circle" style={styles.icon} color="#fff" />
        <Text style={styles.title}>Entering Zone</Text>
        <Text style={styles.zoneName}>{physicallyInZone.name}</Text>
      </>
    ) : (
      <>
        <FontAwesome5 name="check-circle" style={styles.icon} color="#fff" />
        <Text style={styles.title}>All Clear</Text>
        <Text style={styles.subtitle}>You are not in a toll zone.</Text>
      </>
    )}
  </LinearGradient>
</View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f2f5', padding: 20 },
  loader: { flex: 1, justifyContent: 'center', backgroundColor: '#f0f2f5' },
  header: { marginTop: 50, marginBottom: 20 },
  greeting: { fontSize: 22, color: '#888' },
  userName: { fontSize: 34, fontWeight: '700', color: '#222' },
  vehicleInfo: { fontSize: 16, color: '#666', marginTop: 5 },
  infoContainer: { flexDirection: 'row', justifyContent: 'space-around', backgroundColor: '#fff', borderRadius: 20, paddingVertical: 20, marginBottom: 25, shadowColor: '#000', shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.08, shadowRadius: 15, elevation: 5 },
  infoBox: { flexDirection: 'row', alignItems: 'center' },
  infoIcon: { marginRight: 10 },
  infoLabel: { fontSize: 14, color: 'gray' },
  infoValue: { fontSize: 18, fontWeight: '600', color: '#222' },
  statusCard: { flex: 1, width: '100%', justifyContent: 'center', alignItems: 'center', borderRadius: 30, padding: 20, shadowColor: '#000', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.1, shadowRadius: 20, elevation: 5 },
  icon: { fontSize: 60, marginBottom: 15, textShadowColor: 'rgba(0, 0, 0, 0.15)', textShadowOffset: { width: 0, height: 4 }, textShadowRadius: 10 },
  title: { fontSize: 28, fontWeight: 'bold', color: '#fff' },
  subtitle: { fontSize: 18, color: 'rgba(255, 255, 255, 0.9)', marginTop: 8 },
  zoneName: { fontSize: 22, fontWeight: '600', textAlign: 'center', color: '#fff', marginTop: 8 },
  offlineBanner: {
    backgroundColor: '#d9534f', // Red for warning
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    width: '100%',
    position: 'absolute', // Sits at the top
    top: 0,
    zIndex: 1000,
  },
  offlineBannerText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: 'bold',
    marginLeft: 8,
  },
  
});

export default HomeScreen;