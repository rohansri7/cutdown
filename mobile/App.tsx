import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { BackHandler, StyleSheet } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { reconnect } from './src/api';
import Connect from './src/Connect';
import ProjectScreen from './src/Editor';
import Projects from './src/Projects';
import { C, Loading } from './src/ui';

export default function App() {
  const [fonts, fontError] = useFonts({ Poppins: require('./assets/Poppins-ExtraBold.ttf') });
  const [linked, setLinked] = useState<boolean | null>(null), [open, setOpen] = useState<string | null>(null);
  useEffect(() => { reconnect().then(setLinked, () => setLinked(false)); }, []);
  const home = useCallback(() => setOpen(null), []), lost = useCallback(() => { setOpen(null); setLinked(false); }, []);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { if (!open) return false; setOpen(null); return true; });
    return () => sub.remove();
  }, [open]);
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.app}>
        {(!fonts && !fontError) || linked === null ? <Loading />
          : !linked ? <Connect onDone={() => setLinked(true)} />
          : open ? <ProjectScreen key={open} id={open} onBack={home} onLost={lost} />
          : <Projects onOpen={setOpen} onLost={lost} />}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
const styles = StyleSheet.create({ app: { flex: 1, backgroundColor: C.desk } });
