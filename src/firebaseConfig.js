import ReactNativeAsyncStorage from '@react-native-async-storage/async-storage';
import { initializeApp } from "firebase/app";
import {
  getReactNativePersistence,
  initializeAuth
} from 'firebase/auth';
import { getDatabase } from "firebase/database";
import { getFirestore } from "firebase/firestore"; // <-- ADD THIS IMPORT

const firebaseConfig = {
  apiKey: "AIzaSyBtf0g0OwWC9RzwZQbfdXN0G6m_XKflbyg",
  authDomain: "toll-project-479605.firebaseapp.com",
  projectId: "toll-project-479605",
  storageBucket: "toll-project-479605.firebasestorage.app",
  messagingSenderId: "605111517030",
  appId: "1:605111517030:web:f261ad97433dedb83dd2a7",
  measurementId: "G-TR5X9W78FD"
};
// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Initialize Auth with persistence
const auth = initializeAuth(app, {
  persistence: getReactNativePersistence(ReactNativeAsyncStorage)
});

const database = getDatabase(app);
const db = getFirestore(app); // <-- ADD THIS LINE

// Export app and db
export { app, auth, database, db }; // <-- ADD 'db' TO YOUR EXPORTS

