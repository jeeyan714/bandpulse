import { registerPlugin } from '@capacitor/core';
import { isNativeHost } from './lan-relay';

interface PermissionsPlugin {
  requestNotifications(): Promise<void>;
}

const Permissions = registerPlugin<PermissionsPlugin>('Permissions');

export async function requestNotificationPermission(): Promise<void> {
  if (!isNativeHost()) return;
  try {
    await Permissions.requestNotifications();
  } catch {
    // The service still runs; only the ongoing notification may be hidden.
  }
}
