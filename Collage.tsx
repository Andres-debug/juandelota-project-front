import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import { errorMessage } from './errors';
import NikonUsb, { type Photo } from './modules/nikon-usb';
import { exportSpec, inShootingOrder, isJpeg, placePhoto, type Slots, type Template } from './templates';
import { TemplateList } from './TemplateList';
import { fitWidth, TemplateView } from './TemplateView';
import { Button, colors, FocusBrackets, Header, Notice, Screen, styles as ui } from './ui';

const POLL_MS = 1500;

type Props = { connected: boolean; connecting: boolean; onConnect: () => void; onClose: () => void };

export function Collage({ connected, connecting, onConnect, onClose }: Props) {
  const [template, setTemplate] = useState<Template | null>(null);
  const [slots, setSlots] = useState<Slots>([]);
  const [ready, setReady] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [onlyRaw, setOnlyRaw] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [keepOriginals, setKeepOriginals] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const window = useWindowDimensions();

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

  function start(next: Template | null) {
    queue.current = [];
    savedOriginals.current.clear();
    resumeDownloads();
    setOnlyRaw(false);
    setExported(false);
    setPreviewing(false);
    updateSlots(next ? next.cells.map(() => null) : []);
    setTemplate(next);
    // Leftovers only take up cache space, so a failure here must not block the collage.
    if (next) NikonUsb?.clearCollagePhotos().catch(() => {});
  }

  useEffect(() => {
    if (!connected || !template || !NikonUsb) return;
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
  }, [connected, template]);

  const filled = slots.filter(Boolean).length;
  const full = template !== null && filled === slots.length;

  useEffect(() => {
    if (full) setPreviewing(true);
  }, [full]);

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
    leave(() => start(null));
  }

  useEffect(() => {
    // The template screens handle their own back button.
    if (!template) return;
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
    if (!NikonUsb || !template) return;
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
      await NikonUsb.exportCollage(exportSpec(template, uris));
      setExported(true);
    } catch (error) {
      Alert.alert('No se pudo exportar', errorMessage(error));
    } finally {
      setExporting(false);
    }
  }

  if (!template) return <TemplateList onPick={start} onClose={onClose} />;

  const next = slots.indexOf(null);
  const hint = full
    ? 'Toca una foto si quieres repetirla.'
    : !connected
      ? 'Tus fotos siguen aquí.'
      : receiving
        ? 'Recibiendo la foto…'
        : ready
          ? 'Dispara con la cámara. La foto aparecerá aquí.'
          : 'Preparando la cámara…';
  const photo = (uri: string) => (
    <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" resizeMethod="resize" />
  );

  return (
    <Screen>
      <Header title={template.name} action="Cancelar" onAction={goBack} />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.collage}>
          <TemplateView
            template={template}
            width={fitWidth(template.aspect, window.width, window.height * 0.5)}
            renderPhoto={(i) => {
              const uri = slots[i];
              return (
                <Pressable
                  disabled={!uri || exporting}
                  onPress={() => retake(i)}
                  accessibilityRole="button"
                  accessibilityLabel={uri ? `Foto ${i + 1}. Toca para repetirla` : `Espacio ${i + 1}, vacío`}
                  style={styles.slot}
                >
                  {uri ? (
                    photo(uri)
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
              );
            }}
          />
        </View>

        <View style={styles.progress} accessibilityLiveRegion="polite">
          <Text style={styles.heading}>{full ? 'Collage completo' : `Foto ${next + 1} de ${slots.length}`}</Text>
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
        <Button label="Ver vista previa" onPress={() => setPreviewing(true)} disabled={!full} />
      </View>

      <Modal
        visible={previewing}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (exporting) return;
          if (exported) start(null);
          else setPreviewing(false);
        }}
      >
        <View style={styles.backdrop}>
          <ScrollView contentContainerStyle={styles.dialog}>
            <Text style={[styles.heading, exported && styles.headingDone]} accessibilityRole="header">
              {exported ? 'Collage guardado' : 'Vista previa'}
            </Text>
            <View style={styles.preview}>
              <TemplateView
                template={template}
                width={fitWidth(template.aspect, window.width - 72, window.height * 0.46)}
                renderPhoto={(i) => slots[i] && photo(slots[i])}
              />
            </View>
            {exported ? (
              <>
                <Text style={ui.muted}>Está en la galería, carpeta Nikon.</Text>
                <Button label="Otro con esta plantilla" onPress={() => start(template)} />
                <Button label="Cambiar plantilla" onPress={() => start(null)} secondary />
              </>
            ) : (
              <>
                <View style={styles.option}>
                  <Text style={styles.optionLabel}>Guardar también las originales</Text>
                  <Switch
                    value={keepOriginals}
                    onValueChange={setKeepOriginals}
                    disabled={exporting}
                    accessibilityLabel="Guardar también las fotos originales"
                    trackColor={{ false: colors.surfaceRaised, true: colors.accent }}
                    thumbColor={colors.text}
                  />
                </View>
                <Button label="Guardar" onPress={exportCollage} busy={exporting} />
                <Button label="Cambiar" onPress={() => setPreviewing(false)} disabled={exporting} secondary />
              </>
            )}
          </ScrollView>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 24, gap: 20 },
  collage: { alignItems: 'center' },
  slot: { flex: 1 },
  emptySlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  slotNumber: { color: colors.muted, fontSize: 22, fontWeight: '600' },
  slotNumberNext: { color: colors.accent },
  progress: { paddingHorizontal: 20, gap: 4 },
  heading: { color: colors.text, fontSize: 24, fontWeight: '700' },
  headingDone: { color: colors.success },
  backdrop: { flex: 1, justifyContent: 'center', backgroundColor: 'rgba(0, 0, 0, 0.8)' },
  dialog: {
    flexGrow: 0,
    marginHorizontal: 16,
    marginVertical: 48,
    padding: 20,
    gap: 16,
    borderRadius: 14,
    backgroundColor: colors.surface,
  },
  preview: { alignItems: 'center' },
  option: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  optionLabel: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '600' },
});
