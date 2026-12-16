import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

// Öffentliche Werte des Supabase-Projekts (kein Geheimnis: der Zugriff ist per RLS geschützt).
// Über app/.env überschreibbar, z. B. für ein eigenes Testprojekt.
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://tagwedwenhwoiombcgaa.supabase.co';
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_zpcoR2Sk-5ZEonZ52X1HCw_5ZaQtkUz';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
});
