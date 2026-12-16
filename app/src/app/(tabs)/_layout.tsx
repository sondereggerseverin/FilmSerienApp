import { Link, Tabs } from 'expo-router';
import { Pressable, Text, type ColorValue } from 'react-native';
import { useTheme } from '../../components/ui';

function HeaderButtons() {
  const t = useTheme();
  return (
    <>
      <Link href="/search" asChild>
        <Pressable accessibilityLabel="Suche" hitSlop={10} style={{ paddingHorizontal: 12 }}>
          <Text style={{ color: t.text, fontSize: 20 }}>⌕</Text>
        </Pressable>
      </Link>
      <Link href="/settings" asChild>
        <Pressable accessibilityLabel="Profil und Einstellungen" hitSlop={10} style={{ paddingHorizontal: 12 }}>
          <Text style={{ color: t.text, fontSize: 18 }}>☰</Text>
        </Pressable>
      </Link>
    </>
  );
}

const icon = (glyph: string) => ({ color }: { color: ColorValue }) => <Text style={{ color, fontSize: 18 }}>{glyph}</Text>;

export default function TabLayout() {
  const t = useTheme();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: t.bg },
        headerTintColor: t.text,
        headerRight: () => <HeaderButtons />,
        tabBarStyle: { backgroundColor: t.bg, borderTopColor: t.border },
        tabBarActiveTintColor: t.text,
        tabBarInactiveTintColor: t.sub,
        sceneStyle: { backgroundColor: t.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Up Next', tabBarIcon: icon('▶') }} />
      <Tabs.Screen name="discover" options={{ title: 'Entdecken', tabBarIcon: icon('✦') }} />
      <Tabs.Screen name="library" options={{ title: 'Bibliothek', tabBarIcon: icon('▤') }} />
      <Tabs.Screen name="calendar" options={{ title: 'Kalender', tabBarIcon: icon('◷') }} />
    </Tabs>
  );
}
