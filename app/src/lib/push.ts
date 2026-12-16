import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { db } from './powersync/db';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

// Tipp auf eine Benachrichtigung öffnet die Serie
Notifications.addNotificationResponseReceivedListener((r) => {
  const mediaId = r.notification.request.content.data?.mediaId;
  if (typeof mediaId === 'string') router.push(`/title/${mediaId}`);
});

/**
 * Fragt (einmalig) nach Push-Erlaubnis und speichert das Expo-Push-Token als push_device.
 * Ohne EAS-Projekt-ID (Development ohne `eas init`) gibt es kein Token; dann passiert nichts.
 */
export async function registerForPush(userId: string): Promise<boolean> {
  try {
    if (!Device.isDevice || Platform.OS === 'web') return false;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return false;
    const perm = await Notifications.getPermissionsAsync();
    const status = perm.granted ? 'granted' : (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return false;
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', { name: 'Neue Folgen', importance: Notifications.AndroidImportance.DEFAULT });
    }
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    // PowerSync-Tabellen sind Views: kein UPSERT, deshalb erst prüfen
    const exists = await db.getOptional('SELECT id FROM push_device WHERE id = ?', [token]);
    if (!exists) {
      await db.execute('INSERT INTO push_device (id, user_id, token, platform, updated_at) VALUES (?, ?, ?, ?, ?)', [
        token, userId, token, Platform.OS, new Date().toISOString(),
      ]);
    }
    return true;
  } catch (e) {
    console.warn('Push-Registrierung fehlgeschlagen', (e as Error).message);
    return false;
  }
}
