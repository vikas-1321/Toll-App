import { FontAwesome5 } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Link, router } from 'expo-router';
import { createUserWithEmailAndPassword } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { auth, db } from '../src/firebaseConfig';

const RegisterScreen = () => {
  const [name, setName] = useState('');
  const [vehicles, setVehicles] = useState([
    { vehicleNumber: '', vehicleType: '', rcNumber: '' }
  ]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showVehicleModal, setShowVehicleModal] = useState(false);
  const [selectedVehicleIndex, setSelectedVehicleIndex] = useState(0);

  const vehicleTypes = [
    'Two-Wheeler',
    'Car / Jeep / Van',
    'Auto / Taxi / Cab',
    'Light Commercial Vehicle (LCV)',
    'Heavy Vehicle / Truck / Bus'
  ];

  const addVehicle = () => {
    setVehicles([...vehicles, { vehicleNumber: '', vehicleType: '', rcNumber: '' }]);
  };

  const removeVehicle = (index: number) => {
    if (vehicles.length > 1) {
      const newVehicles = vehicles.filter((_, i) => i !== index);
      setVehicles(newVehicles);
    }
  };

  const updateVehicle = (index: number, field: string, value: string) => {
    const newVehicles = [...vehicles];
    newVehicles[index] = { ...newVehicles[index], [field]: value };
    setVehicles(newVehicles);
  };

  const handleRegister = async () => {
    if (!name || !email || !password || !confirmPassword) {
      Alert.alert("Error", "Please fill in all personal details.");
      return;
    }
    
    // Validate at least one vehicle
    const hasValidVehicle = vehicles.some(v => v.vehicleNumber && v.vehicleType && v.rcNumber);
    if (!hasValidVehicle) {
      Alert.alert("Error", "Please add at least one vehicle with complete details.");
      return;
    }
    
    if (password !== confirmPassword) {
      Alert.alert("Error", "Passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      const user = userCredential.user;

      const userDocRef = doc(db, "users", user.uid);
      await setDoc(userDocRef, {
        name,
        email: email.toLowerCase(),
        vehicles: vehicles.map(v => ({
          vehicleNumber: v.vehicleNumber.toUpperCase(),
          vehicleType: v.vehicleType,
          rcNumber: v.rcNumber
        })).filter(v => v.vehicleNumber && v.vehicleType && v.rcNumber), // Only save vehicles with complete details
        walletBalance: 1000,
      });

      // Sign out the user after registration to force login
      await auth.signOut();
      
      // Show success message and redirect to login
      Alert.alert(
        "Registration Successful!", 
        "Your account has been created with multiple vehicles. Please login to continue.",
        [
          {
            text: "OK",
            onPress: () => {
              // Navigate to login screen
              router.replace('/');
            }
          }
        ]
      );
      
    } catch (error: any) {
      Alert.alert("Registration Error", error.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <LinearGradient colors={['#e8edff', '#ffffff']} style={styles.gradientBackground}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.container}
      >
        <ScrollView contentContainerStyle={styles.scrollContainer}>
          <View style={styles.headerContainer}>
            <View style={styles.logoCircle}>
              <FontAwesome5 name="user-plus" size={26} color="#4a76ff" />
            </View>
            <Text style={styles.title}>Create Account</Text>
            <Text style={styles.subtitle}>Let's get you on the road 🚗</Text>
          </View>

          <View style={styles.formContainer}>
            <View style={styles.inputContainer}>
              <FontAwesome5 name="user" size={16} color="#4a76ff" style={styles.icon} />
              <TextInput
                style={styles.input}
                placeholder="Full Name"
                placeholderTextColor="#8a9baf"
                value={name}
                onChangeText={setName}
              />
            </View>

            {/* Vehicles Section */}
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Vehicles</Text>
              <TouchableOpacity onPress={addVehicle} style={styles.addButton}>
                <FontAwesome5 name="plus" size={16} color="#4a76ff" />
                <Text style={styles.addButtonText}>Add Vehicle</Text>
              </TouchableOpacity>
            </View>

            {vehicles.map((vehicle, index) => (
              <View key={index} style={styles.vehicleCard}>
                <View style={styles.vehicleHeader}>
                  <Text style={styles.vehicleNumber}>Vehicle {index + 1}</Text>
                  {vehicles.length > 1 && (
                    <TouchableOpacity 
                      onPress={() => removeVehicle(index)} 
                      style={styles.removeButton}
                    >
                      <FontAwesome5 name="times" size={16} color="#d9534f" />
                    </TouchableOpacity>
                  )}
                </View>

                <View style={styles.inputContainer}>
                  <FontAwesome5 name="car" size={16} color="#4a76ff" style={styles.icon} />
                  <TextInput
                    style={styles.input}
                    placeholder="Vehicle Number"
                    placeholderTextColor="#8a9baf"
                    value={vehicle.vehicleNumber}
                    onChangeText={(value) => updateVehicle(index, 'vehicleNumber', value)}
                    autoCapitalize="characters"
                  />
                </View>

                <View style={styles.inputContainer}>
                  <FontAwesome5 name="truck" size={16} color="#4a76ff" style={styles.icon} />
                  <TouchableOpacity 
                    style={styles.pickerButton} 
                    onPress={() => {
                      setSelectedVehicleIndex(index);
                      setShowVehicleModal(true);
                    }}
                  >
                    <Text style={[styles.input, { color: vehicle.vehicleType ? '#2b3b52' : '#8a9baf', textAlign: 'left', lineHeight: 20 }]}>
                      {vehicle.vehicleType || 'Select Vehicle Type'}
                    </Text>
                    <FontAwesome5 name="chevron-down" size={16} color="#4a76ff" />
                  </TouchableOpacity>
                </View>

                <View style={styles.inputContainer}>
                  <FontAwesome5 name="id-card" size={16} color="#4a76ff" style={styles.icon} />
                  <TextInput
                    style={styles.input}
                    placeholder="RC Number"
                    placeholderTextColor="#8a9baf"
                    value={vehicle.rcNumber}
                    onChangeText={(value) => updateVehicle(index, 'rcNumber', value)}
                  />
                </View>
              </View>
            ))}

            <View style={styles.inputContainer}>
              <FontAwesome5 name="envelope" size={16} color="#4a76ff" style={styles.icon} />
              <TextInput
                style={styles.input}
                placeholder="Email"
                placeholderTextColor="#8a9baf"
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
              />
            </View>

            {/* Password Input */}
            <View style={styles.inputContainer}>
              <FontAwesome5 name="lock" size={16} color="#4a76ff" style={styles.icon} />
              <TextInput
                style={styles.input}
                placeholder="Password"
                placeholderTextColor="#8a9baf"
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
              />
              <TouchableOpacity onPress={() => setShowPassword(!showPassword)}>
                <FontAwesome5
                  name={showPassword ? "eye-slash" : "eye"}
                  size={16}
                  color="#4a76ff"
                />
              </TouchableOpacity>
            </View>

            {/* Confirm Password Input */}
            <View style={styles.inputContainer}>
              <FontAwesome5 name="lock" size={16} color="#4a76ff" style={styles.icon} />
              <TextInput
                style={styles.input}
                placeholder="Confirm Password"
                placeholderTextColor="#8a9baf"
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                secureTextEntry={!showConfirmPassword}
              />
              <TouchableOpacity onPress={() => setShowConfirmPassword(!showConfirmPassword)}>
                <FontAwesome5
                  name={showConfirmPassword ? "eye-slash" : "eye"}
                  size={16}
                  color="#4a76ff"
                />
              </TouchableOpacity>
            </View>
          </View>

          <TouchableOpacity style={styles.buttonWrapper} onPress={handleRegister} disabled={loading}>
            <LinearGradient
              colors={['#4a76ff', '#6b8cff']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.button}
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.buttonText}>Register</Text>
              )}
            </LinearGradient>
          </TouchableOpacity>

          <Link href="/" asChild>
            <TouchableOpacity>
              <Text style={styles.linkText}>
                Already have an account? <Text style={styles.linkTextBold}>Login</Text>
              </Text>
            </TouchableOpacity>
          </Link>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Vehicle Type Selection Modal */}
      <Modal
        visible={showVehicleModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowVehicleModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Select Vehicle Type</Text>
            <ScrollView style={styles.modalScrollView}>
              {vehicleTypes.map((type, index) => (
                <TouchableOpacity
                  key={index}
                  style={styles.vehicleOption}
                  onPress={() => {
                    updateVehicle(selectedVehicleIndex, 'vehicleType', type);
                    setShowVehicleModal(false);
                  }}
                >
                  <Text style={styles.vehicleOptionText}>{type}</Text>
                  {vehicles[selectedVehicleIndex]?.vehicleType === type && (
                    <FontAwesome5 name="check" size={16} color="#4a76ff" />
                  )}
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TouchableOpacity
              style={styles.modalCancelButton}
              onPress={() => setShowVehicleModal(false)}
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </LinearGradient>
  );
};

const styles = StyleSheet.create({
  gradientBackground: {
    flex: 1,
  },
  container: {
    flex: 1,
  },
  scrollContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 25,
    paddingBottom: 60,
  },
  headerContainer: {
    alignItems: 'center',
    marginBottom: 40,
  },
  logoCircle: {
    width: 70,
    height: 70,
    borderRadius: 35,
    backgroundColor: '#ffffff',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#4a76ff',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 10,
    marginBottom: 20,
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    color: '#2b3b52',
  },
  subtitle: {
    fontSize: 15,
    color: '#7f8c9f',
    marginTop: 5,
  },
  formContainer: {
    width: '100%',
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f7f9fc',
    borderRadius: 15,
    width: '100%',
    marginBottom: 15,
    paddingHorizontal: 15,
    height: 55,
    shadowColor: '#a3b1c6',
    shadowOffset: { width: 2, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 3,
  },
  icon: {
    marginRight: 10,
  },
  input: {
    flex: 1,
    height: 50,
    color: '#2b3b52',
    fontSize: 16,
  },
  pickerButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 50,
    paddingHorizontal: 5,
  },
  buttonWrapper: {
    width: '100%',
    borderRadius: 15,
    overflow: 'hidden',
    marginTop: 10,
    shadowColor: '#4a76ff',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 6,
  },
  button: {
    paddingVertical: 15,
    alignItems: 'center',
    borderRadius: 15,
  },
  buttonText: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  linkText: {
    color: '#7f8c9f',
    marginTop: 25,
    fontSize: 15,
  },
  linkTextBold: {
    fontWeight: 'bold',
    color: '#4a76ff',
  },
  // Multiple vehicles styles
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 15,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#2b3b52',
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: 'rgba(74, 118, 255, 0.1)',
    borderRadius: 8,
  },
  addButtonText: {
    color: '#4a76ff',
    fontSize: 14,
    fontWeight: '600',
    marginLeft: 5,
  },
  vehicleCard: {
    backgroundColor: '#fff',
    borderRadius: 15,
    padding: 15,
    marginBottom: 15,
    borderWidth: 1,
    borderColor: '#e1e8ed',
  },
  vehicleHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 15,
  },
  vehicleNumber: {
    fontSize: 16,
    fontWeight: '600',
    color: '#2b3b52',
  },
  removeButton: {
    padding: 5,
  },
  // Modal styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 20,
    width: '90%',
    maxHeight: '80%',
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#2b3b52',
    textAlign: 'center',
    marginBottom: 20,
  },
  modalScrollView: {
    maxHeight: 300,
  },
  vehicleOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  vehicleOptionText: {
    fontSize: 16,
    color: '#2b3b52',
  },
  modalCancelButton: {
    marginTop: 20,
    padding: 15,
    backgroundColor: '#f7f9fc',
    borderRadius: 10,
    alignItems: 'center',
  },
  modalCancelText: {
    fontSize: 16,
    color: '#7f8c9f',
    fontWeight: '600',
  },
});

export default RegisterScreen;
