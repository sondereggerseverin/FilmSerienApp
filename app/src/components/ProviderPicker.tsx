import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, View } from 'react-native';
import { loadProviderGroups, REGIONS } from '../data/profile';
import type { ProviderGroup } from '../data/providers';
import { img, tmdb } from '../lib/tmdb';
import { Button, Chip, T, styles, useTheme } from './ui';

export function RegionPicker({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {REGIONS.map((r) => (
        <Chip key={r.code} label={r.name} active={value === r.code} onPress={() => onChange(r.code)} />
      ))}
    </View>
  );
}

/** Auswahl der eigenen Abos. Ein Dienst umfasst alle TMDB-Varianten (z. B. mit Werbung). */
export function ProviderPicker({ region, selected, onChange }: { region: string; selected: Set<number>; onChange: (ids: Set<number>) => void }) {
  const t = useTheme();
  const [groups, setGroups] = useState<ProviderGroup[] | null>(null);
  const [error, setError] = useState(false);
  const [all, setAll] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setGroups(null);
    setError(false);
    loadProviderGroups(tmdb, region)
      .then((g) => alive && setGroups(g))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [region, attempt]);

  if (error) return <Button kind="secondary" title="Anbieter laden fehlgeschlagen. Erneut versuchen" onPress={() => setAttempt((a) => a + 1)} />;
  if (!groups) return <ActivityIndicator />;

  const visible = all ? groups : groups.slice(0, 24);
  const toggle = (g: ProviderGroup) => {
    const on = g.ids.some((id) => selected.has(id));
    const next = new Set(selected);
    for (const id of g.ids) on ? next.delete(id) : next.add(id);
    onChange(next);
  };

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {visible.map((g) => {
          const on = g.ids.some((id) => selected.has(id));
          const uri = img(g.logoPath, 'w92');
          return (
            <Pressable
              key={g.name}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={g.name}
              onPress={() => toggle(g)}
              style={{ width: 76, alignItems: 'center', gap: 4, opacity: on ? 1 : 0.55 }}
            >
              <View style={{ borderRadius: 14, borderWidth: 3, borderColor: on ? t.accent : 'transparent' }}>
                {uri ? <Image source={{ uri }} style={{ width: 56, height: 56, borderRadius: 11 }} /> : <View style={{ width: 56, height: 56, borderRadius: 11, backgroundColor: t.border }} />}
              </View>
              <T variant="small" numberOfLines={2} style={{ textAlign: 'center' }}>{g.name}</T>
            </Pressable>
          );
        })}
      </View>
      {groups.length > 24 ? (
        <View style={styles.row}>
          <Button small kind="secondary" title={all ? 'Weniger anzeigen' : `Alle ${groups.length} Anbieter`} onPress={() => setAll(!all)} />
        </View>
      ) : null}
    </View>
  );
}
