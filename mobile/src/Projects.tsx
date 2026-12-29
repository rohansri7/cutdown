import * as ImagePicker from 'expo-image-picker';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { api, upload } from './api';
import { clock } from './logic';
import type { Summary } from './types';
import { Button, C, Progress, s } from './ui';

export default function Projects({ onOpen, onLost }: { onOpen: (id: string) => void; onLost: () => void }) {
  const [list, setList] = useState<Summary[] | null>(null), [error, setError] = useState('');
  const [sending, setSending] = useState<{ label: string; value: number } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const l = await api<Summary[]>('/projects');
      if (alive.current) { setList(l); setError(e => e.startsWith('Can’t reach') ? '' : e); }
    } catch (e: any) {
      if (!alive.current) return;
      if (e.status === 401) onLost(); else setError(e.message);
    }
  }, [onLost]);
  useEffect(() => { alive.current = true; load(); return () => { alive.current = false; }; }, [load]);
  const working = !!list?.some(p => p.status === 'processing');
  useEffect(() => { if (!working) return; const t = setInterval(load, 1500); return () => clearInterval(t); }, [working, load]);

  const add = async (camera: boolean) => {
    setError('');
    let r: ImagePicker.ImagePickerResult;
    try {
      if (camera) {
        const ok = await ImagePicker.requestCameraPermissionsAsync();
        if (!ok.granted) return setError('Cutdown isn’t allowed to use the camera. You can allow it in your phone’s settings.');
        r = await ImagePicker.launchCameraAsync({ mediaTypes: ['videos'], cameraType: ImagePicker.CameraType.front, videoExportPreset: ImagePicker.VideoExportPreset.Passthrough });
      } else {
        r = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['videos'], allowsMultipleSelection: true, selectionLimit: 10, videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
          preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
        });
      }
    } catch { return setError(camera ? 'The camera couldn’t open.' : 'That video couldn’t be opened.'); }
    if (r.canceled) return;
    const files = r.assets.slice(0, 10), failed: string[] = [];
    let id = '';
    activateKeepAwakeAsync('upload').catch(() => {});
    for (const [i, a] of files.entries()) {
      const label = files.length > 1 ? `Sending ${i + 1} of ${files.length}` : 'Sending to your computer';
      setSending({ label, value: 0 });
      const ext = a.uri.match(/\.(\w{2,4})(?:$|\?)/)?.[1] ?? 'mp4';
      const name = camera || !a.fileName ? `Recording ${new Date().toLocaleString('sv').replace(/:/g, '.')}.${ext}` : a.fileName;
      try { id = await upload(a.uri, name, value => alive.current && setSending({ label, value })); } catch (e: any) { failed.push(`${name}: ${e.message}`); }
    }
    deactivateKeepAwake('upload').catch(() => {});
    if (!alive.current) return;
    setSending(null);
    if (failed.length) setError(failed.join('\n'));
    if (files.length === 1 && id) onOpen(id); else load();
  };

  const remove = (p: Summary) => {
    const go = async () => { try { await api('/projects/' + p.id, 'DELETE'); } catch (e: any) { setError(e.message); } load(); };
    if (Platform.OS === 'web') { if (confirm(`Delete “${p.name}”?`)) go(); return; }
    Alert.alert(`Delete “${p.name}”?`, 'This removes the video and its edits from Cutdown on your computer.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: go }]);
  };

  return (
    <FlatList
      data={list ?? []} keyExtractor={p => p.id} contentContainerStyle={{ padding: 20, paddingBottom: 60 }}
      refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); if (alive.current) setRefreshing(false); }}
      ListHeaderComponent={
        <View style={{ gap: 14, marginBottom: 26 }}>
          <Text accessibilityRole="header" style={[s.title, { marginTop: 14 }]}>Talk to the camera. Skip the editing.</Text>
          {sending
            ? <View style={{ gap: 10, paddingVertical: 12 }}><Text style={s.text}>{sending.label}. Keep the app open.</Text><Progress value={sending.value} /></View>
            : <View style={{ flexDirection: 'row', gap: 10 }}>
                <Button primary label="Choose videos" onPress={() => add(false)} style={{ flex: 1 }} />
                <Button label="Record" onPress={() => add(true)} style={{ flex: 1 }} />
              </View>}
          {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
        </View>}
      ListEmptyComponent={list ? <Text style={[s.text, { color: C.soft }]}>Videos you add show up here and on your computer.</Text> : undefined}
      renderItem={({ item: p }) => (
        <View style={st.item}>
          <Pressable accessibilityRole="button" disabled={!!sending} onPress={() => onOpen(p.id)} style={{ flex: 1, gap: 3, paddingVertical: 14 }}>
            <Text numberOfLines={1} style={[s.text, { fontWeight: '600' }]}>{p.name}</Text>
            <Text numberOfLines={2} style={[s.note, p.status === 'failed' && { color: C.red }]}>
              {p.status === 'ready' ? clock(p.duration ?? 0) : p.status === 'failed' ? p.error ?? 'Failed' : `${p.live?.step ?? 'Waiting to start'} ${Math.round((p.live?.progress ?? 0) * 100)}%`}
            </Text>
          </Pressable>
          <Button small label="Delete" onPress={() => remove(p)} />
        </View>)}
    />
  );
}
const st = StyleSheet.create({ item: { flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: 1, borderColor: C.line } });
