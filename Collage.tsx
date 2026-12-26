import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import { type Cell, inShootingOrder, isJpeg, type Layout, LAYOUTS, placePhoto, type Slots } from './layouts';
import { errorMessage } from './errors';
import NikonUsb, { type Photo } from './modules/nikon-usb';
import { Button, colors, FocusBrackets, Header, Notice, Screen, styles as ui } from './ui';

const POLL_MS = 1500;

function cellStyle([x, y, width, height]: Cell) {
  return {
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${width * 100}%`,
    height: `${height * 100}%`,
  } as const;
}

type Props = { connected: boolean; connecting: boolean; onConnect: () => void; onClose: () => void };

export function Collage({ connected, connecting, onConnect, onClose }: Props) {
  const [layout, setLayout] = useState<Layout | null>(null);
  const [slots, setSlots] = useState<Slots>([]);
  const [ready, setReady] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [onlyRaw, setOnlyRaw] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [keepOriginals, setKeepOriginals] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState(false);

  // The polling loop outlives renders, so it reads the current values from refs.
  const slotsRef = useRef<Slots>([]);
  const queue = useRef<Photo[]>([]);
  const paused = useRef(false);
  const savedOriginals = useRef(new Set<string>());

  function updateSlots(next: Slots) {
    slotsRef.current = next;
    setSlots(next);
  }

  function resumeDownloads() {
    paused.current = false;
    setDownloadError(null);
  }

  function start(next: Layout | null) {
    queue.current = [];
    savedOriginals.current.clear();
    resumeDownloads();
    setOnlyRaw(false);
    setExported(false);
    updateSlots(next ? next.cells.map(() => null) : []);
    setLayout(next);
    // Leftovers only take up cache space, so a failure here must not block the collage.
    if (next) NikonUsb?.clearCollagePhotos().catch(() => {});
  }

  useEffect(() => {
    if (!connected || !layout || !NikonUsb) return;
    const camera = NikonUsb;
    let active = true;
    // Taken again on every connection: photos shot while unplugged are not added.
    let known: Set<number> | null = null;
    resumeDownloads();

    async function findNewPhotos() {
      const ids = await camera.listIds();
      if (!known) {
        known = new Set(ids);
        if (active) setReady(true);
        return;
      }
      const found: Photo[] = [];
      try {
        for (const id of ids) {
          if (known.has(id)) continue;
          const photo = await camera.getPhoto(id);
          known.add(id);
          if (photo) found.push(photo);
        }
      } finally {
        if (active && found.length > 0) {
          const jpegs = inShootingOrder(found.filter((photo) => isJpeg(photo.name)));
          queue.current.push(...jpegs);
          setOnlyRaw(jpegs.length === 0);
        }
      }
    }

    async function receiveQueued() {
      while (active && !paused.current && queue.current.length > 0) {
        if (!slotsRef.current.includes(null)) {
          queue.current = [];
          return;
        }
        const photo = queue.current[0];
        setReceiving(true);
        try {
          // After reconnecting, the id could belong to another object.
          const current = await camera.getPhoto(photo.id);
          const uri = current?.name === photo.name ? await camera.downloadToCache(photo.id) : null;
          if (!active) return;
          queue.current.shift();
          if (uri) updateSlots(placePhoto(slotsRef.current, uri));
        } catch (error) {
          if (!active) return;
          paused.current = true;
          setDownloadError(errorMessage(error));
        } finally {
          setReceiving(false);
        }
      }
    }

    (async () => {
      while (active) {
        try {
          await findNewPhotos();
          if (active) setReadError(null);
        } catch (error) {
          if (active) setReadError(errorMessage(error));
        }
        await receiveQueued();
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    })();

    return () => {
      active = false;
      setReady(false);
      setReadError(null);
    };
  }, [connected, layout]);

  const filled = slots.filter(Boolean).length;
  const full = layout !== null && filled === slots.length;

  function leave(action: () => void) {
    if (filled === 0 || exported) {
      action();
      return;
    }
    Alert.alert('¿Descartar el collage?', 'Las fotos siguen en la cámara, pero el collage se perderá.', [
      { text: 'Seguir editando', style: 'cancel' },
      { text: 'Descartar', style: 'destructive', onPress: action },
    ]);
  }

  function goBack() {
    if (exporting) return;
    if (layout) leave(() => start(null));
    else onClose();
  }

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      goBack();
      return true;
    });
    return () => subscription.remove();
  });

  function retake(index: number) {
    Alert.alert('¿Repetir esta foto?', 'El próximo disparo ocupará su lugar.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Repetir',
        onPress: () => {
          updateSlots(slotsRef.current.map((slot, i) => (i === index ? null : slot)));
          setExported(false);
        },
      },
    ]);
  }

  async function exportCollage() {
    if (!NikonUsb || !layout) return;
    const uris = slots.filter((slot) => slot !== null);
    setExporting(true);
    try {
      if (keepOriginals) {
        for (const uri of uris) {
          if (savedOriginals.current.has(uri)) continue;
          await NikonUsb.saveOriginal(uri);
          savedOriginals.current.add(uri);
        }
      }
      await NikonUsb.exportCollage(uris, layout.cells);
      setExported(true);
    } catch (error) {
      Alert.alert('No se pudo exportar', errorMessage(error));
    } finally {
      setExporting(false);
    }
  }

  if (!layout) {
    return (
      <Screen>
        <Header title="Elige un diseño" action="Cancelar" onAction={goBack} />
        <ScrollView contentContainerStyle={styles.layouts}>
          {LAYOUTS.map((option) => (
            <Pressable
              key={option.name}
              onPress={() => start(option)}
              accessibilityRole="button"
              accessibilityLabel={`Collage de ${option.name}`}
              style={({ pressed }) => [styles.layout, pressed && ui.pressed]}
            >
              <View style={styles.layoutPreview}>
                {option.cells.map((cell, i) => (
                  <View key={i} style={[styles.cell, cellStyle(cell)]}>
                    <View style={styles.layoutCell} />
                  </View>
                ))}
              </View>
              <Text style={styles.layoutName}>{option.name}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </Screen>
    );
  }

  const next = slots.indexOf(null);
  const hint = exported
    ? 'Guardado en la galería, carpeta Nikon.'
    : full
      ? 'Toca una foto si quieres repetirla.'
      : !connected
        ? 'Tus fotos siguen aquí.'
        : receiving
          ? 'Recibiendo la foto…'
          : ready
            ? 'Dispara con la cámara. La foto aparecerá aquí.'
            : 'Preparando la cámara…';
  const heading = exported ? 'Collage guardado' : full ? 'Collage completo' : `Foto ${next + 1} de ${slots.length}`;

  return (
    <Screen>
      <Header title="Collage" action={exported ? 'Cerrar' : 'Cancelar'} onAction={exported ? onClose : goBack} />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.collage}>
          {slots.map((uri, i) => (
            <Pressable
              key={i}
              disabled={!uri || exporting}
              onPress={() => retake(i)}
              accessibilityRole="button"
              accessibilityLabel={uri ? `Foto ${i + 1}. Toca para repetirla` : `Espacio ${i + 1}, vacío`}
              style={[styles.cell, cellStyle(layout.cells[i])]}
            >
              {uri ? (
                <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" resizeMethod="resize" />
              ) : (
                <View style={styles.emptySlot}>
                  {i === next && <FocusBrackets />}
                  {i === next && receiving ? (
                    <ActivityIndicator size="large" color={colors.accent} />
                  ) : (
                    <Text style={[styles.slotNumber, i === next && styles.slotNumberNext]}>{i + 1}</Text>
                  )}
                </View>
              )}
            </Pressable>
          ))}
        </View>

        <View style={styles.progress} accessibilityLiveRegion="polite">
          <Text style={[styles.heading, exported && styles.headingDone]}>{heading}</Text>
          <Text style={ui.muted}>{hint}</Text>
        </View>

        {!full && !connected && (
          <Notice
            message={connecting ? 'Conectando con la cámara…' : 'La cámara se desconectó.'}
            action={connecting ? undefined : 'Reconectar'}
            onAction={onConnect}
          />
        )}
        {!full && connected && downloadError && (
          <Notice message={downloadError} action="Reintentar" onAction={resumeDownloads} />
        )}
        {!full && connected && !downloadError && readError && <Notice message={readError} />}
        {!full && connected && !downloadError && !readError && onlyRaw && (
          <Notice message="Llegó una foto RAW. Configura la cámara en JPG o RAW+JPG para usarla en el collage." />
        )}
      </ScrollView>

      <View style={ui.footer}>
        <View style={styles.option}>
          <View style={styles.optionText}>
            <Text style={styles.optionLabel}>Guardar también las originales</Text>
            <Text style={ui.muted}>El collage se guarda siempre.</Text>
          </View>
          <Switch
            value={keepOriginals}
            onValueChange={(value) => {
              setKeepOriginals(value);
              // Turning it on after exporting must offer the export again.
              if (value) setExported(false);
            }}
            disabled={exporting}
            accessibilityLabel="Guardar también las fotos originales"
            trackColor={{ false: colors.surfaceRaised, true: colors.accent }}
            thumbColor={colors.text}
          />
        </View>
        {exported ? (
          <Button label="Nuevo collage" onPress={() => start(null)} />
        ) : (
          <Button label="Exportar collage" onPress={exportCollage} disabled={!full} busy={exporting} />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  layouts: { flexDirection: 'row', flexWrap: 'wrap', padding: 12, paddingBottom: 60 },
  layout: { width: '50%', padding: 8, gap: 10 },
  layoutPreview: { aspectRatio: 4 / 3, backgroundColor: colors.surface, borderRadius: 10, overflow: 'hidden' },
  layoutCell: { flex: 1, margin: 2, backgroundColor: colors.surfaceRaised },
  layoutName: { color: colors.text, fontSize: 16, fontWeight: '600', paddingBottom: 8 },
  content: { paddingBottom: 24, gap: 20 },
  collage: { aspectRatio: 4 / 3, backgroundColor: colors.surface },
  cell: { position: 'absolute' },
  emptySlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  slotNumber: { color: colors.muted, fontSize: 22, fontWeight: '600' },
  slotNumberNext: { color: colors.accent },
  progress: { paddingHorizontal: 20, gap: 4 },
  heading: { color: colors.text, fontSize: 24, fontWeight: '700' },
  headingDone: { color: colors.success },
  option: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  optionText: { flex: 1 },
  optionLabel: { color: colors.text, fontSize: 16, fontWeight: '600' },
});
