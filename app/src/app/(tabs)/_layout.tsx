import { Tabs } from 'expo-router';

export default function TabLayout() {
  return (
    <Tabs>
      <Tabs.Screen name="index" options={{ title: 'Up Next' }} />
      <Tabs.Screen name="discover" options={{ title: 'Entdecken' }} />
      <Tabs.Screen name="library" options={{ title: 'Bibliothek' }} />
      <Tabs.Screen name="calendar" options={{ title: 'Kalender' }} />
    </Tabs>
  );
}
