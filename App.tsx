import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Collage } from './Collage';
import { errorMessage, ERRORS } from './errors';
import NikonUsb, { type Photo } from './modules/nikon-usb';
import { TemplateList } from './TemplateList';
import { Button, colors, FocusBrackets, Header, Notice, Screen, styles as ui } from './ui';

const STEPS = [
  'Enciende la cámara y apaga su Wi\u2011Fi.',
  'Conéctala al teléfono con el cable USB.',
  'Toca Conectar y acepta el permiso.',
];

type SaveState = 'saving' | 'saved';

function PhotoTile({ photo, state, onPress }: { photo: Photo; state?: SaveState; onPress: () => void }) {
  const [thumbnail, setThumbnail] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    // Without a thumbnail the tile still shows the file name.
    NikonUsb?.getThumbnail(photo.id).then((uri) => mounted && setThumbnail(uri), () => {});
    return () => {
      mounted = false;
    };
  }, [photo.id]);

  const stateLabel = state === 'saved' ? ', guardada' : state === 'saving' ? ', descargando' : '';
  return (
    <Pressable
      style={({ pressed }) => [styles.tile, pressed && ui.pressed]}
      onPress={onPress}
      disabled={state !== undefined}
      accessibilityRole="button"
      accessibilityLabel={`Guardar ${photo.name}${stateLabel}`}
    >
      <View style={styles.thumbnail}>
        {thumbnail && <Image source={{ uri: thumbnail }} style={StyleSheet.absoluteFill} />}
        {state === 'saving' && (
          <View style={styles.saving}>
            <ActivityIndicator color={colors.accent} />
          </View>
        )}
        {state === 'saved' && <Text style={styles.saved}>Guardada</Text>}
      </View>
      <Text style={styles.name} numberOfLines={1}>
        {photo.name}
      </Text>
    </Pressable>
  );
}

export default function App() {
  const [camera, setCamera] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [saves, setSaves] = useState<Record<number, SaveState>>({});
  const [collageOpen, setCollageOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);

  function reset(message: string | null) {
    setCamera(null);
    setPhotos([]);
    setSaves({});
    setError(message);
  }

  useEffect(() => {
    const subscription = NikonUsb?.addListener('onDisconnect', () => reset(ERRORS.ERR_DISCONNECTED));
    return () => subscription?.remove();
  }, []);

  async function loadPhotos() {
    if (!NikonUsb) return;
    setLoading(true);
    setError(null);
    try {
      setPhotos(await NikonUsb.listPhotos());
    } catch (e) {
      // Unplugging also fails the read, and its own message is the useful one.
      setError((current) => current ?? errorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  async function connect() {
    if (!NikonUsb) {
      setError('Esta función solo está disponible en el APK de Android.');
      return;
    }
    setConnecting(true);
    setError(null);
    try {
      setCamera(await NikonUsb.connect());
    } catch (e) {
      reset(errorMessage(e));
      if (collageOpen) Alert.alert('No se pudo conectar', errorMessage(e));
      return;
    } finally {
      setConnecting(false);
    }
    if (!collageOpen) await loadPhotos();
  }

  async function disconnect() {
    try {
      await NikonUsb?.disconnect();
      reset(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function save(photo: Photo) {
    setSaves((current) => ({ ...current, [photo.id]: 'saving' }));
    try {
      await NikonUsb?.downloadPhoto(photo.id);
      setSaves((current) => ({ ...current, [photo.id]: 'saved' }));
    } catch (e) {
      setSaves(({ [photo.id]: _, ...rest }) => rest);
      Alert.alert(photo.name, errorMessage(e));
    }
  }

  function closeCollage() {
    setCollageOpen(false);
    if (camera) loadPhotos();
  }

  if (collageOpen) {
    return (
      <>
        <StatusBar style="light" />
        <Collage connected={camera !== null} connecting={connecting} onConnect={connect} onClose={closeCollage} />
      </>
    );
  }

  if (templatesOpen) {
    return (
      <>
        <StatusBar style="light" />
        <TemplateList onClose={() => setTemplatesOpen(false)} />
      </>
    );
  }

  if (!camera) {
    return (
      <Screen>
        <StatusBar style="light" />
        <ScrollView contentContainerStyle={styles.welcome}>
          <View style={styles.viewfinder}>
            <FocusBrackets />
            <View style={styles.focusPoint} />
          </View>
          <Text style={styles.welcomeTitle} accessibilityRole="header">
            Conecta tu cámara
          </Text>
          <View style={styles.steps}>
            {STEPS.map((step, i) => (
              <View key={step} style={styles.step}>
                <Text style={styles.stepNumber}>{i + 1}</Text>
                <Text style={styles.stepText}>{step}</Text>
              </View>
            ))}
          </View>
        </ScrollView>
        {error && (
          <View style={styles.welcomeError}>
            <Notice message={error} />
          </View>
        )}
        <View style={ui.footer}>
          <Button label="Conectar" onPress={connect} busy={connecting} />
          <Button label="Plantillas" onPress={() => setTemplatesOpen(true)} disabled={connecting || !NikonUsb} secondary />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <StatusBar style="light" />
      <Header
        title={camera}
        detail={
          <View style={styles.connection}>
            <View style={styles.connectedDot} />
            <Text style={ui.muted}>{loading ? 'Leyendo fotos…' : `Conectada, ${photos.length} fotos`}</Text>
          </View>
        }
        action="Desconectar"
        onAction={disconnect}
      />
      {error && <Notice message={error} action="Reintentar" onAction={loadPhotos} />}
      <FlatList
        style={styles.gallery}
        data={photos}
        extraData={saves}
        numColumns={3}
        windowSize={5}
        keyExtractor={(photo) => String(photo.id)}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          photos.length > 0 ? <Text style={[ui.muted, styles.listHint]}>Toca una foto para guardarla.</Text> : undefined
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator size="large" color={colors.accent} style={styles.empty} />
          ) : error ? undefined : (
            <Text style={[ui.muted, styles.empty]}>La tarjeta no tiene fotos. Crea un collage y empieza a disparar.</Text>
          )
        }
        renderItem={({ item }) => <PhotoTile photo={item} state={saves[item.id]} onPress={() => save(item)} />}
      />
      <View style={ui.footer}>
        <Button label="Nuevo collage" onPress={() => setCollageOpen(true)} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  welcome: { flexGrow: 1, paddingVertical: 24, justifyContent: 'center', paddingHorizontal: 28, gap: 28 },
  viewfinder: {
    width: 168,
    aspectRatio: 3 / 2,
    borderRadius: 10,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  focusPoint: { width: 22, height: 22, borderWidth: 2, borderColor: colors.accent },
  welcomeTitle: { color: colors.text, fontSize: 30, fontWeight: '700' },
  steps: { gap: 18 },
  step: { flexDirection: 'row', gap: 16 },
  stepNumber: { color: colors.accent, fontSize: 17, lineHeight: 24, fontWeight: '700', width: 14 },
  stepText: { flex: 1, color: colors.text, fontSize: 17, lineHeight: 24 },
  welcomeError: { paddingBottom: 16 },
  connection: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  connectedDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.success },
  gallery: { flex: 1 },
  list: { paddingHorizontal: 17, paddingBottom: 24 },
  listHint: { paddingHorizontal: 3, paddingBottom: 12 },
  empty: { paddingTop: 72, paddingHorizontal: 24, textAlign: 'center' },
  tile: { width: '33.33%', padding: 3, paddingBottom: 10, gap: 6 },
  thumbnail: { aspectRatio: 3 / 2, backgroundColor: colors.surfaceRaised, borderRadius: 6, overflow: 'hidden' },
  saving: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  saved: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingVertical: 3,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
    color: colors.onAccent,
    backgroundColor: colors.success,
  },
  name: { color: colors.muted, fontSize: 12 },
});
