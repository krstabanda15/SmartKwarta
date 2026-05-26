import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";

const PIN_KEY = "smartkwarta-pin";
const BIOMETRIC_KEY = "smartkwarta-biometric-enabled";

export async function hasPin() {
  const pin = await SecureStore.getItemAsync(PIN_KEY);
  return Boolean(pin);
}

export async function savePin(pin: string) {
  if (!/^\d{4,6}$/.test(pin)) {
    throw new Error("PIN must be 4-6 digits.");
  }
  await SecureStore.setItemAsync(PIN_KEY, pin);
}

export async function removePin() {
  await SecureStore.deleteItemAsync(PIN_KEY);
  await SecureStore.deleteItemAsync(BIOMETRIC_KEY);
}

export async function verifyPin(pin: string) {
  const stored = await SecureStore.getItemAsync(PIN_KEY);
  return stored === pin;
}

export async function isBiometricEnabled() {
  return (await SecureStore.getItemAsync(BIOMETRIC_KEY)) === "yes";
}

export async function setBiometricEnabled(enabled: boolean) {
  if (enabled) {
    await SecureStore.setItemAsync(BIOMETRIC_KEY, "yes");
    return;
  }
  await SecureStore.deleteItemAsync(BIOMETRIC_KEY);
}

export async function canUseBiometric() {
  const compatible = await LocalAuthentication.hasHardwareAsync();
  const enrolled = await LocalAuthentication.isEnrolledAsync();
  return compatible && enrolled;
}

export async function authenticateBiometric() {
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: "Unlock SmartKwarta",
    cancelLabel: "Use PIN"
  });
  return result.success;
}
