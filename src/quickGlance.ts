import { Platform } from "react-native";
import * as Notifications from "expo-notifications";

const CHANNEL_ID = "smartkwarta-balance-glance";
let lastNotificationId: string | null = null;

async function createChannel() {
  if (Platform.OS !== "android") {
    return;
  }

  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: "Balance glance",
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0],
    lightColor: "#000000"
  });
}

export async function enableBalanceGlance(remaining: number, weekRange: string) {
  if (Platform.OS !== "android") {
    return { enabled: false, message: "Balance glance is only available on Android." };
  }

  await createChannel();

  const formattedAmount = new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 0
  }).format(remaining);

  const content: Notifications.NotificationContentInput = {
    title: "Balance glance",
    body: `${formattedAmount} remaining • ${weekRange}`,
    data: { type: "balance-glance" },
    badge: 1,
    priority: "high",
    color: "#000000",
    sticky: true
  };

  try {
    const identifier = await Notifications.scheduleNotificationAsync({ content, trigger: null });
    lastNotificationId = identifier;
    return { enabled: true, message: "Balance glance is now shown in notifications." };
  } catch (error) {
    console.error("enableBalanceGlance error", error);
    return { enabled: false, message: "Could not show balance glance." };
  }
}

export async function disableBalanceGlance() {
  if (Platform.OS !== "android") {
    return;
  }

  if (!lastNotificationId) {
    return;
  }

  try {
    await Notifications.dismissNotificationAsync(lastNotificationId);
  } catch {
    // Ignore dismiss failures.
  }

  lastNotificationId = null;
}
