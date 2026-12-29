import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput } from 'react-native';
import { guessAddress, pair } from './api';
import { Button, C, s } from './ui';

export default function Connect({ onDone }: { onDone: () => void }) {
  const [address, setAddress] = useState(guessAddress()), [code, setCode] = useState('');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setError('');
    try { await pair(address, code); onDone(); } catch (e: any) { setError(e.message); setBusy(false); }
  };
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 24, gap: 12, paddingTop: 48 }}>
        <Text accessibilityRole="header" style={s.title}>Connect to your computer</Text>
        <Text style={[s.text, { color: C.soft, marginBottom: 12 }]}>Your computer does the editing. The 6-digit code is in its Terminal window and on the Cutdown page in its browser.</Text>
        <Text style={s.text}>Code</Text>
        <TextInput accessibilityLabel="Code" style={[s.input, { fontSize: 26, letterSpacing: 6, minHeight: 58 }]} value={code} onChangeText={t => setCode(t.replace(/\D/g, '').slice(0, 6))}
          keyboardType="number-pad" autoFocus placeholder="000000" placeholderTextColor={C.line} />
        <Text style={s.text}>Computer address</Text>
        <TextInput accessibilityLabel="Computer address" style={s.input} value={address} onChangeText={setAddress} autoCapitalize="none" autoCorrect={false} keyboardType={Platform.OS === 'ios' ? 'url' : 'default'} placeholder="192.168.1.20:8000" placeholderTextColor={C.faint} />
        {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
        <Button primary label={busy ? 'Connecting…' : 'Connect'} disabled={busy || code.length !== 6 || !address.trim()} onPress={go} style={{ marginTop: 8 }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
