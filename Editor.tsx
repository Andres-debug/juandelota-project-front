import * as DocumentPicker from 'expo-document-picker';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  type GestureResponderEvent,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';

import { errorMessage } from './errors';
import NikonUsb from './modules/nikon-usb';
import {
  type Cell,
  DISTRIBUTIONS,
  fitGraphic,
  FORMATS,
  type Graphic,
  hitTest,
  isHexColor,
  moveCell,
  resizeCell,
  resizeGraphic,
  type Template,
  withAspect,
} from './templates';
import { cellStyle, fitWidth, TemplateView } from './TemplateView';
import { Button, Chip, colors, Screen, styles as ui } from './ui';

const BACKGROUNDS = ['#FFFFFF', '#111214', '#F3EBDD', '#C8102E', '#0B3D91', '#1B5E3B', '#F4B6C2', '#D4A72C'];
const STEP = 0.01;
const MAX_STEPS = 6;
const HANDLE_TOUCH = 28;

type Selection = { kind: 'photo' | 'graphic'; index: number } | null;
type Gesture = { resize: boolean; x: number; y: number; cell: Cell };

type Props = {
  template: Template;
  isNew: boolean;
  onSave: (template: Template) => Promise<void>;
  onDelete: () => void;
  onClose: () => void;
};

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  const steps = Math.round(value / STEP);
  const button = (symbol: string, name: string, next: number) => (
    <Pressable
      onPress={() => onChange(next * STEP)}
      disabled={next < 0 || next > MAX_STEPS}
      accessibilityRole="button"
      accessibilityLabel={`${name} ${label.toLowerCase()}`}
      style={({ pressed }) => [
        styles.stepperButton,
        (next < 0 || next > MAX_STEPS) && styles.stepperDisabled,
        pressed && ui.pressed,
      ]}
    >
      <Text style={styles.stepperSymbol}>{symbol}</Text>
    </Pressable>
  );
  return (
    <View style={styles.stepper}>
      <Text style={styles.stepperLabel}>{label}</Text>
      {button('−', 'Reducir', steps - 1)}
      <Text style={styles.stepperValue}>{steps}</Text>
      {button('+', 'Aumentar', steps + 1)}
    </View>
  );
}

export function Editor({ template, isNew, onSave, onDelete, onClose }: Props) {
  const window = useWindowDimensions();
  const [draft, setDraft] = useState(template);
  const [selection, setSelection] = useState<Selection>(null);
  const [importing, setImporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hex, setHex] = useState<string | null>(null);
  const gesture = useRef<Gesture | null>(null);

  const { cells, graphics, aspect } = draft;
  const width = fitWidth(aspect, window.width - 40, window.height * 0.4);
  const height = width / aspect;
  const selectedCell =
    selection && (selection.kind === 'photo' ? cells[selection.index] : graphics[selection.index].cell);
  const graphic = selection?.kind === 'graphic' ? graphics[selection.index] : null;

  const change = (changes: Partial<Template>) => setDraft((current) => ({ ...current, ...changes }));

  function changeGraphic(index: number, changes: Partial<Graphic>) {
    change({ graphics: graphics.map((g, i) => (i === index ? { ...g, ...changes } : g)) });
  }

  function startGesture(event: GestureResponderEvent) {
    const { locationX, locationY, pageX, pageY } = event.nativeEvent;
    const x = locationX / width;
    const y = locationY / height;
    if (selectedCell) {
      const [left, top, w, h] = selectedCell;
      const resize =
        Math.abs(x - left - w) * width < HANDLE_TOUCH && Math.abs(y - top - h) * height < HANDLE_TOUCH;
      // A selected element keeps the touch even when a smaller one lies on top of it.
      if (resize || hitTest([selectedCell], x, y) === 0) {
        gesture.current = { resize, x: pageX, y: pageY, cell: selectedCell };
        return;
      }
    }
    const all = [...cells, ...graphics.map((g) => g.cell)];
    const hit = hitTest(all, x, y);
    if (hit === -1) {
      setSelection(null);
      return;
    }
    setSelection(
      hit < cells.length ? { kind: 'photo', index: hit } : { kind: 'graphic', index: hit - cells.length },
    );
    gesture.current = { resize: false, x: pageX, y: pageY, cell: all[hit] };
  }

  function moveGesture(event: GestureResponderEvent) {
    const start = gesture.current;
    if (!start || !selection) return;
    const dx = (event.nativeEvent.pageX - start.x) / width;
    const dy = (event.nativeEvent.pageY - start.y) / height;
    // Ignore the jitter of a tap, which would snap an element off its place.
    if (Math.hypot(dx * width, dy * height) < 4) return;
    if (selection.kind === 'photo') {
      const next = start.resize ? resizeCell(start.cell, dx, dy) : moveCell(start.cell, dx, dy);
      change({ cells: cells.map((cell, i) => (i === selection.index ? next : cell)) });
    } else {
      const next = start.resize
        ? resizeGraphic(start.cell, dx, graphics[selection.index].aspect, aspect)
        : moveCell(start.cell, dx, dy);
      changeGraphic(selection.index, { cell: next });
    }
  }

  async function addGraphic() {
    if (!NikonUsb) return;
    setImporting(true);
    try {
      // Every type, because many file apps do not label SVGs as images.
      const picked = await DocumentPicker.getDocumentAsync({ type: '*/*' });
      if (picked.canceled) return;
      const imported = await NikonUsb.importGraphic(picked.assets[0].uri);
      const added = { ...imported, cell: fitGraphic(imported.aspect, aspect), behind: false };
      change({ graphics: [...graphics, added] });
      setSelection({ kind: 'graphic', index: graphics.length });
    } catch (error) {
      Alert.alert('No se pudo añadir', errorMessage(error));
    } finally {
      setImporting(false);
    }
  }

  function addPhoto() {
    change({ cells: [...cells, [1 / 4, 1 / 4, 1 / 2, 1 / 2]] });
    setSelection({ kind: 'photo', index: cells.length });
  }

  function removeSelected() {
    if (!selection) return;
    const others = <T,>(items: T[]) => items.filter((_, i) => i !== selection.index);
    change(selection.kind === 'photo' ? { cells: others(cells) } : { graphics: others(graphics) });
    setSelection(null);
  }

  async function save() {
    setSaving(true);
    try {
      await onSave({ ...draft, name: draft.name.trim() || 'Mi plantilla' });
    } catch (error) {
      setSaving(false);
      Alert.alert('No se pudo guardar', errorMessage(error));
    }
  }

  function close() {
    if (saving) return;
    if (draft === template) {
      onClose();
      return;
    }
    Alert.alert('¿Descartar los cambios?', undefined, [
      { text: 'Seguir editando', style: 'cancel' },
      { text: 'Descartar', style: 'destructive', onPress: onClose },
    ]);
  }

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => subscription.remove();
  });

  return (
    <Screen>
      <View style={styles.top}>
        <TextInput
          value={draft.name}
          onChangeText={(name) => change({ name })}
          placeholder="Nombre de la plantilla"
          placeholderTextColor={colors.muted}
          selectionColor={colors.accent}
          maxLength={40}
          accessibilityLabel="Nombre de la plantilla"
          style={styles.name}
        />
        <Pressable
          onPress={close}
          accessibilityRole="button"
          style={({ pressed }) => [ui.headerAction, pressed && ui.pressed]}
        >
          <Text style={ui.headerActionText}>Cancelar</Text>
        </Pressable>
      </View>

      <View
        style={styles.canvas}
        testID="canvas"
        onStartShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={startGesture}
        onResponderMove={moveGesture}
        onResponderRelease={() => {
          gesture.current = null;
        }}
      >
        <View pointerEvents="none">
          <TemplateView template={draft} width={width} />
          {selectedCell && (
            <View style={[cellStyle(selectedCell), styles.selected]}>
              <View style={styles.handle} />
            </View>
          )}
        </View>
      </View>

      <View style={styles.elements}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Chip label="+ Foto" onPress={addPhoto} />
          <Chip label={importing ? 'Abriendo…' : '+ Gráfico'} onPress={() => !importing && addGraphic()} />
          {cells.map((_, index) => (
            <Chip
              key={`photo-${index}`}
              label={`Foto ${index + 1}`}
              selected={selection?.kind === 'photo' && selection.index === index}
              onPress={() => setSelection({ kind: 'photo', index })}
            />
          ))}
          {graphics.map((_, index) => (
            <Chip
              key={`graphic-${index}`}
              label={`Gráfico ${index + 1}`}
              selected={selection?.kind === 'graphic' && selection.index === index}
              onPress={() => setSelection({ kind: 'graphic', index })}
            />
          ))}
        </ScrollView>
      </View>

      <ScrollView style={styles.panel} contentContainerStyle={styles.panelContent}>
        {selection ? (
          <>
            <Text style={ui.muted}>Arrastra para mover. Usa la esquina amarilla para cambiar el tamaño.</Text>
            <View style={styles.wrap}>
              {graphic && (
                <>
                  <Chip
                    label="Ajustar al collage"
                    onPress={() => changeGraphic(selection.index, { cell: fitGraphic(graphic.aspect, aspect) })}
                  />
                  <Chip
                    label={graphic.behind ? 'Pasar delante de las fotos' : 'Pasar detrás de las fotos'}
                    onPress={() => changeGraphic(selection.index, { behind: !graphic.behind })}
                  />
                </>
              )}
              {(graphic || cells.length > 1) && <Chip label="Quitar" onPress={removeSelected} />}
              <Chip label="Listo" onPress={() => setSelection(null)} />
            </View>
          </>
        ) : (
          <>
            <View style={styles.group}>
              <Text style={styles.groupTitle}>Formato</Text>
              <View style={styles.wrap}>
                {FORMATS.map((format) => (
                  <Chip
                    key={format.name}
                    label={format.name}
                    selected={format.aspect === aspect}
                    onPress={() => setDraft((current) => withAspect(current, format.aspect))}
                  />
                ))}
              </View>
            </View>
            <View style={styles.group}>
              <Text style={styles.groupTitle}>Distribución</Text>
              <View style={styles.wrap}>
                {DISTRIBUTIONS.map((distribution) => (
                  <Chip
                    key={distribution.name}
                    label={distribution.name}
                    selected={distribution.cells === cells}
                    onPress={() => change({ cells: distribution.cells })}
                  />
                ))}
              </View>
            </View>
            <View style={styles.group}>
              <Text style={styles.groupTitle}>Marco</Text>
              <Stepper label="Separación" value={draft.gap} onChange={(gap) => change({ gap })} />
              <Stepper label="Esquinas" value={draft.radius} onChange={(radius) => change({ radius })} />
            </View>
            <View style={styles.group}>
              <Text style={styles.groupTitle}>Color de fondo</Text>
              <View style={styles.wrap}>
                {BACKGROUNDS.map((color) => (
                  <Pressable
                    key={color}
                    onPress={() => change({ background: color })}
                    accessibilityRole="button"
                    accessibilityLabel={`Fondo ${color}`}
                    accessibilityState={{ selected: draft.background === color }}
                    style={[
                      styles.swatch,
                      { backgroundColor: color },
                      draft.background === color && styles.swatchSelected,
                    ]}
                  />
                ))}
                <Chip label="Otro color" onPress={() => setHex(draft.background)} />
              </View>
            </View>
            {!isNew && (
              <Pressable
                onPress={onDelete}
                accessibilityRole="button"
                style={({ pressed }) => [styles.delete, pressed && ui.pressed]}
              >
                <Text style={styles.deleteText}>Eliminar plantilla</Text>
              </Pressable>
            )}
          </>
        )}
      </ScrollView>

      <View style={ui.footer}>
        <Button label="Guardar plantilla" onPress={save} busy={saving} disabled={importing} />
      </View>

      <Modal visible={hex !== null} transparent animationType="fade" onRequestClose={() => setHex(null)}>
        <View style={styles.dialogBackdrop}>
          <View style={styles.dialog}>
            <Text style={styles.groupTitle}>Color de fondo</Text>
            <View style={styles.hexRow}>
              <View style={[styles.swatch, isHexColor(hex ?? '') && { backgroundColor: hex ?? '' }]} />
              <TextInput
                value={hex ?? ''}
                onChangeText={(text) => setHex(`#${text.replace(/[^0-9a-f]/gi, '').slice(0, 6).toUpperCase()}`)}
                autoFocus
                autoCapitalize="characters"
                autoCorrect={false}
                selectionColor={colors.accent}
                accessibilityLabel="Código de color hexadecimal"
                style={styles.hex}
              />
            </View>
            <Text style={ui.muted}>Escribe el código de tu marca, por ejemplo #C8102E.</Text>
            <View style={styles.dialogActions}>
              <Chip label="Cancelar" onPress={() => setHex(null)} />
              <Chip
                label="Aplicar"
                selected={isHexColor(hex ?? '')}
                onPress={() => {
                  if (!hex || !isHexColor(hex)) return;
                  change({ background: hex });
                  setHex(null);
                }}
              />
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8, minHeight: 72, gap: 8 },
  name: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  canvas: { alignSelf: 'center' },
  selected: { borderWidth: 2, borderColor: colors.accent },
  handle: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 20,
    height: 20,
    backgroundColor: colors.accent,
  },
  elements: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
  chips: { paddingHorizontal: 20, gap: 8 },
  panel: { flex: 1 },
  panelContent: { padding: 20, gap: 24 },
  group: { gap: 12 },
  groupTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepperLabel: { flex: 1, color: colors.text, fontSize: 15 },
  stepperButton: {
    width: 48,
    height: 44,
    borderRadius: 8,
    backgroundColor: colors.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperDisabled: { opacity: 0.4 },
  stepperSymbol: { color: colors.text, fontSize: 20, fontWeight: '600' },
  stepperValue: { width: 28, textAlign: 'center', color: colors.text, fontSize: 16, fontWeight: '600' },
  swatch: { width: 44, height: 44, borderRadius: 8, borderWidth: 1, borderColor: colors.line },
  swatchSelected: { borderWidth: 3, borderColor: colors.accent },
  delete: { minHeight: 48, justifyContent: 'center' },
  deleteText: { color: colors.danger, fontSize: 15, fontWeight: '600' },
  // Near the top, so the keyboard never covers it.
  dialogBackdrop: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.75)', paddingTop: 120, paddingHorizontal: 20 },
  dialog: { backgroundColor: colors.surface, borderRadius: 14, padding: 20, gap: 16 },
  dialogActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  hexRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  hex: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontSize: 20,
    fontWeight: '600',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
});
