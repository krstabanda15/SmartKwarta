require("dotenv/config");

module.exports = {
  expo: {
    name: "SmartKwarta",
    slug: "budget-weekly-planner",
    scheme: "smartkwarta",
    owner: "budgetweeklyplanner",
    version: "1.0.0",
    android: {
      package: "com.budgettracker.weeklyplanner",
      intentFilters: [
        {
          action: "VIEW",
          autoVerify: false,
          data: [
            {
              scheme: "smartkwarta",
              host: "reset-password"
            }
          ],
          category: ["BROWSABLE", "DEFAULT"]
        }
      ]
    },
    assetBundlePatterns: ["**/*"],
    extra: {
      supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
      supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
      eas: {
        projectId: "4f714b62-0b22-467a-9781-c2b06dc7b5a2"
      }
    }
  }
};
