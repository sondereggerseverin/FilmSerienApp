import { StyleSheet, Text, View } from 'react-native';

export function Placeholder({ title, note }: { title: string; note: string }) {
  return (
    <View style={styles.root}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.note}>{note}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  title: { fontSize: 20, fontWeight: '600' },
  note: { marginTop: 8, color: '#666', textAlign: 'center' },
});
