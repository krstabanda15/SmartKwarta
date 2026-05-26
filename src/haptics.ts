import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

export async function hapticLight() {
  if (Platform.OS === "web") {
    return;
  }
  try {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {
    // Haptics unavailable on some devices.
  }
}

export async function hapticSuccess() {
  if (Platform.OS === "web") {
    return;
  }
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch {
    // Haptics unavailable on some devices.
  }
}

export async function hapticWarning() {
  if (Platform.OS === "web") {
    return;
  }
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  } catch {
    // Haptics unavailable on some devices.
  }
}
