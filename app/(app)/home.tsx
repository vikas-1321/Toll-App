import { FontAwesome5 } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from "@react-native-community/netinfo";
import { LinearGradient } from 'expo-linear-gradient';
import * as Location from 'expo-location';
import {
  addDoc,
  collection,
  doc,
  increment,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc
} from "firebase/firestore";
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { auth, db } from '../../src/firebaseConfig';

// --- Types ---
type Point = { lat: number; lng: number; };
type TollZone = { id: string; name: string; coordinates: Point[]; toll_amount?: number; };
type PendingDeduction = { entry: Location.LocationObject; exit: Location.LocationObject; zone: TollZone; tripId: string; };

// UPDATED: Strict types as requested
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

  // Initialize with 'Searching'
  const [gpsStatus, setGpsStatus] = useState<GpsStatus>('Searching');
  const [isOffline, setIsOffline] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);

  const locationHistoryRef = useRef<Location.LocationObject[]>([]);
  const exitTimerRef = useRef<number | null>(null);
  const tripIdRef = useRef<string | null>(null);
  const processedTripIdsRef = useRef<Set<string>>(new Set());
  const [processedIdsLoaded, setProcessedIdsLoaded] = useState(false);

  // REFS FOR STATUS LOGIC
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

  // --- 1. LOCATION WATCHER (Runs continuously) ---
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
          accuracy: Location.Accuracy.BestForNavigation, 
          timeInterval: 1000, 
          distanceInterval: 2 
        },
        (newLocation) => {
          // Smooth location logic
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

          // Update State
          setLocation(processedLoc);
          
          // Update Refs for Status Checker
          latestLocationRef.current = processedLoc;
          lastLocationUpdateTimestampRef.current = Date.now();
        }
      );
    };
    startTracking();
    return () => { if (subscriber) subscriber.remove(); };
  }, []);

  // --- 2. STATUS CHECK & DB SYNC LOOP (Strictly every 3 Seconds) ---
  useEffect(() => {
    const checkAndSync = async () => {
      // A. Determine Status
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      const timeSinceLastUpdate = Date.now() - lastLocationUpdateTimestampRef.current;
      
      let newStatus: GpsStatus = 'Searching';

      if (!servicesEnabled) {
        newStatus = 'Not Connected'; // GPS is OFF
      } else if (timeSinceLastUpdate < 5000 && latestLocationRef.current) {
        // We have a recent location update (allow 5s grace period)
        newStatus = 'Connected'; 
      } else {
        // Services are on, but no location for > 5 seconds
        newStatus = 'Searching';
      }

      setGpsStatus(prev => (prev !== newStatus ? newStatus : prev));

      // B. Sync to Database
      if (auth.currentUser && !isOffline) {
        try {
          const userRef = doc(db, "users", auth.currentUser.uid);
          const updateData: any = {
            gpsStatus: newStatus,
          };
          
          if (latestLocationRef.current) {
            updateData.lastLocation = {
              lat: latestLocationRef.current.coords.latitude,
              lng: latestLocationRef.current.coords.longitude,
              timestamp: serverTimestamp()
            };
          }

          await updateDoc(userRef, updateData);
        } catch (error) {
          console.log("DB sync failed", error);
        }
      }
    };

    const intervalId = setInterval(checkAndSync, 3000); 

    return () => clearInterval(intervalId);
  }, [isOffline]);

  // Fetch Zones
  useEffect(() => {
    const q = query(collection(db, "tollZones"));
    const unsub = onSnapshot(q, (snap) => {
      const loaded = snap.docs.map(doc => {
        const d = doc.data();
        return { id: doc.id, name: d.name, toll_amount: d.toll_amount, coordinates: d.tollZones || d.coordinates };
      }).filter(z => z.coordinates && Array.isArray(z.coordinates)) as TollZone[];
      setTollZones(loaded);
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

  // Trip Exit Logic
  useEffect(() => {
    if (physicallyInZone) {
      if (exitTimerRef.current) { clearTimeout(exitTimerRef.current); exitTimerRef.current = null; }
      if (!tripZone) {
        setTripZone(physicallyInZone);
        setEntryPoint(location);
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
        console.log("Processing pending deduction...");
        
        const deductionToProcess = pendingDeduction;
        setPendingDeduction(null);
        await AsyncStorage.removeItem('pendingDeduction');

        await calculateAndChargeToll(deductionToProcess.entry, deductionToProcess.exit, deductionToProcess.zone, deductionToProcess.tripId);
      }
    };
    processPending();
  }, [walletBalance, pendingDeduction, isOffline, selectedVehicle, processedIdsLoaded]);

  // Offline Sync
  useEffect(() => {
    const unsub = NetInfo.addEventListener(state => {
      const offline = !state.isConnected || !state.isInternetReachable;
      setIsOffline(offline);
      
      if (offline) {
         setGpsStatus('Not Connected'); 
      }
      if (!offline && !isSyncing) syncOfflineTransactions();
    });
    return () => unsub();
  }, [isSyncing, processedIdsLoaded]);

  const syncOfflineTransactions = async () => {
    if (!auth.currentUser || isSyncing || !processedIdsLoaded) return;
    setIsSyncing(true);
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
      setIsSyncing(false);
    }
  };

  // --- MAIN CHARGE FUNCTION (Logic Preserved Exactly) ---
  const calculateAndChargeToll = async (
    entry: Location.LocationObject | null,
    exit: Location.LocationObject | null,
    zone: TollZone | null,
    tripId?: string,
    preCalculatedTx?: OfflineTransaction 
  ) => {
    if (!auth.currentUser) return;

    let effectiveTripId = tripId || tripIdRef.current;
    if (!effectiveTripId) {
      effectiveTripId = generateTripId();
      tripIdRef.current = effectiveTripId;
    }

    if (processedTripIdsRef.current.has(effectiveTripId)) {
      console.log(`Trip ${effectiveTripId} already in memory ref, skipping.`);
      return;
    }
    if (await isTripIdProcessed(effectiveTripId)) {
      console.log(`Trip ${effectiveTripId} found in storage, skipping.`);
      processedTripIdsRef.current.add(effectiveTripId);
      return;
    }

    let calculatedToll = 0;
    let distanceMeters = 0;
    let zoneName = '';
    let zoneId = '';

    if (preCalculatedTx) {
      calculatedToll = preCalculatedTx.amount;
      zoneName = preCalculatedTx.zoneName;
      zoneId = preCalculatedTx.zoneId;
      distanceMeters = parseInt(preCalculatedTx.distance.replace('m', ''));
    } else if (entry && exit && zone) {
      distanceMeters = getDistance(entry.coords.latitude, entry.coords.longitude, exit.coords.latitude, exit.coords.longitude);
      const ratePerMeter = getRatePerMeter(selectedVehicle?.vehicleType);
      calculatedToll = Math.max(0, Math.round(distanceMeters * ratePerMeter));
      zoneName = zone.name;
      zoneId = zone.id;
    } else {
      return; 
    }

    const userId = auth.currentUser.uid;

    // OFFLINE LOGIC CHECK: Preserved
    if (isOffline && !preCalculatedTx) {
        const currentBal = walletBalance || 0;
        
        // Low Balance check (Offline)
        if (currentBal < calculatedToll) {
            const newPending: PendingDeduction = { entry: entry!, exit: exit!, zone: zone!, tripId: effectiveTripId };
            setPendingDeduction(newPending);
            await AsyncStorage.setItem('pendingDeduction', JSON.stringify(newPending));
            Alert.alert("Saved as Pending", `Low balance. Toll ₹${calculatedToll} queued.`);
            return;
        }

        // Standard Offline (Sufficient Balance)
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

    // ONLINE LOGIC CHECK: Preserved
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

    try {
        const userDocRef = doc(db, "users", userId);
        await updateDoc(userDocRef, { walletBalance: increment(-calculatedToll) });
        
        setWalletBalance(prev => (prev !== null ? prev - calculatedToll : null));

        const txData: any = {
            userId, zoneId, zoneName, amount: calculatedToll,
            distance: `${distanceMeters.toFixed(0)}m`,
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
            Alert.alert("Toll Charged", `₹${calculatedToll} deducted for ${distanceMeters.toFixed(0)}m.`);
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
      <View style={styles.header}>
        <Text style={styles.greeting}>Hello,</Text>
        <Text style={styles.userName}>{userName || 'User'}</Text>
        {selectedVehicle && <Text style={styles.vehicleInfo}>Vehicle: {selectedVehicle.vehicleNumber} ({selectedVehicle.vehicleType})</Text>}
      </View>

      <View style={styles.infoContainer}>
        <View style={styles.infoBox}>
           <FontAwesome5 name="wallet" size={20} color="#8f94fb" style={styles.infoIcon} />
           <View><Text style={styles.infoLabel}>Wallet Balance</Text><Text style={styles.infoValue}>₹{walletBalance?.toFixed(2) || '0.00'}</Text></View>
        </View>
        <View style={styles.infoBox}>
          <FontAwesome5 
            name={getStatusIcon()} 
            size={20} 
            color={getStatusColor()} 
            style={styles.infoIcon} 
          />
           <View><Text style={styles.infoLabel}>GPS Status</Text><Text style={styles.infoValue}>{gpsStatus}</Text></View>
        </View>
      </View>

      <LinearGradient colors={physicallyInZone ? ['#FFD166', '#FFB703'] : ['#4DDE9B', '#34A853']} style={styles.statusCard}>
        {physicallyInZone ? (
          <><FontAwesome5 name="exclamation-circle" style={styles.icon} color="#fff" /><Text style={styles.title}>Entering Zone</Text><Text style={styles.zoneName}>{physicallyInZone.name}</Text></>
        ) : (
          <><FontAwesome5 name="check-circle" style={styles.icon} color="#fff" /><Text style={styles.title}>All Clear</Text><Text style={styles.subtitle}>You are not in a toll zone.</Text></>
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
});

export default HomeScreen;