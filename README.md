# Welcome to your Expo app 👋

This is an [Expo](https://expo.dev) project created with [`create-expo-app`](https://www.npmjs.com/package/create-expo-app).

## Get started

1. Install dependencies

   ```bash
   npm install
   ```

2. Start the app

   ```bash
   npx expo start
   ```

In the output, you'll find options to open the app in a

- [development build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://docs.expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

You can start developing by editing the files inside the **app** directory. This project uses [file-based routing](https://docs.expo.dev/router/introduction).

## Get a fresh project

When you're ready, run:

```bash
npm run reset-project
```

This command will move the starter code to the **app-example** directory and create a blank **app** directory where you can start developing.

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://docs.expo.dev/): Learn fundamentals, or go into advanced topics with our [guides](https://docs.expo.dev/guides).
- [Learn Expo tutorial](https://docs.expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you'll create a project that runs on Android, iOS, and the web.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.


# 🚗 Automated Toll Collection - Mobile App

The user-facing management portal for the Hybrid Automated Toll Collection System. This app allows users to manage their digital wallet, register vehicles, and view their toll history in real-time.

## 🌟 Key Features
* **Firebase Auth:** Secure login and registration using email/password or phone.
* **Vehicle Management:** Register multiple vehicles by their license plate number.
* **Digital Wallet:** Integrated with Stripe/PayPal for seamless automated payments.
* **Transaction History:** Real-time log of every toll gate passed and amount deducted.
* **Instant Notifications:** Get alerted the moment your vehicle passes a gantry.

## 🛠️ Tech Stack
* **Framework:** Flutter / React Native
* **Backend as a Service:** Firebase (Auth, Firestore, Cloud Messaging)
* **Payment Integration:** Stripe SDK
* **State Management:** Provider / Redux

## 🚀 Getting Started
1. **Clone the repo:** `git clone https://github.com/your-username/toll-app.git`
2. **Install dependencies:** `npm install` or `flutter pub get`
3. **Firebase Setup:** - Create a project in the [Firebase Console](https://console.firebase.google.com/).
   - Download the `google-services.json` (Android) or `GoogleService-Info.plist` (iOS) and place it in the respective app folder.
   - Enable **Authentication** and **Cloud Firestore**.
4. **Run the app:** `npx react-native run-android` or `flutter run`

## 📂 Firestore Database Structure
* `users/{userId}`: Stores profile and `stripeCustomerId`.
* `users/{userId}/vehicles`: Array of `{ plate: string, type: string }`.
* `transactions/{transId}`: Stores `{ plate, amount, timestamp, tollId }`.