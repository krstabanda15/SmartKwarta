require("dotenv/config");

module.exports = {
  expo: {
    name: "SmartKwarta",
    slug: "smartkwarta",
    version: "1.0.0",
    orientation: "portrait",
    userInterfaceStyle: "light",
    assetBundlePatterns: ["**/*"],
    splash: {
      backgroundColor: "#EEF2F7"
    },
    ios: {
      supportsTablet: false
    },
    android: {
      package: "com.budgettracker.weeklyplanner",
      adaptiveIcon: {
        backgroundColor: "#0F172A"
      }
    },
    plugins: [
      "expo-font"
    ],
    extra: {
      supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
      supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
      eas: {
        // Added by CLI to link this project with EAS
        projectId: "1c2d0bf1-f21f-4cc0-a051-7c8a7dc163f2"
      }
    }
  }
};
