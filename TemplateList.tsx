import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import { Editor } from './Editor';
import { errorMessage } from './errors';
import NikonUsb from './modules/nikon-usb';
import { BASIC_TEMPLATES, type Template } from './templates';
import { fitWidth, TemplateView } from './TemplateView';
import { Button, colors, Header, Notice, Screen, styles as ui } from './ui';

type Props = {
  /** Without it, tapping a template opens it in the editor. */
  onPick?: (template: Template) => void;
  onClose: () => void;
};

export function TemplateList({ onPick, onClose }: Props) {
  const window = useWindowDimensions();
  const [saved, setSaved] = useState<Template[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ template: Template; isNew: boolean } | null>(null);

  async function load() {
    setError(null);
    try {
      const json = await NikonUsb?.loadTemplates();
      setSaved(json ? JSON.parse(json) : []);
    } catch {
      // Left as null: saving over templates that could not be read would erase them.
      setError('No se pudieron leer tus plantillas.');
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    // The editor handles its own back button.
    if (editing) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [editing, onClose]);

  async function store(templates: Template[]) {
    const graphics = templates.flatMap((template) => template.graphics.flatMap((g) => [g.uri, g.preview]));
    await NikonUsb?.saveTemplates(JSON.stringify(templates), graphics);
    setSaved(templates);
    setEditing(null);
  }

  function remove(id: string) {
    Alert.alert('¿Eliminar la plantilla?', 'No se puede deshacer. Los collages ya guardados no cambian.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Eliminar',
        style: 'destructive',
        onPress: () =>
          store((saved ?? []).filter((template) => template.id !== id)).catch((e) =>
            Alert.alert('No se pudo eliminar', errorMessage(e)),
          ),
      },
    ]);
  }

  function customize(template: Template, name: string) {
    setEditing({ template: { ...template, id: String(Date.now()), name }, isNew: true });
  }

  if (editing && saved) {
    const { template, isNew } = editing;
    return (
      <Editor
        template={template}
        isNew={isNew}
        onSave={(edited) =>
          store(isNew ? [edited, ...saved] : saved.map((other) => (other.id === edited.id ? edited : other)))
        }
        onDelete={() => remove(template.id)}
        onClose={() => setEditing(null)}
      />
    );
  }

  const cardWidth = (window.width - 56) / 2;
  const card = (template: Template, action: string, edit: () => void) => (
    <View key={template.id} style={{ width: cardWidth }}>
      <Pressable
        onPress={() => (onPick ? onPick(template) : edit())}
        disabled={!onPick && !saved}
        accessibilityRole="button"
        accessibilityLabel={`Plantilla ${template.name}`}
        style={({ pressed }) => [styles.card, { height: cardWidth }, pressed && ui.pressed]}
      >
        <TemplateView template={template} width={fitWidth(template.aspect, cardWidth - 24, cardWidth - 24)} />
      </Pressable>
      <Text style={styles.name} numberOfLines={1}>
        {template.name}
      </Text>
      {saved && (
        <Pressable
          onPress={edit}
          accessibilityRole="button"
          accessibilityLabel={`${action} ${template.name}`}
          style={({ pressed }) => [styles.edit, pressed && ui.pressed]}
        >
          <Text style={styles.editText}>{action}</Text>
        </Pressable>
      )}
    </View>
  );

  return (
    <Screen>
      <Header
        title={onPick ? 'Elige una plantilla' : 'Plantillas'}
        action={onPick ? 'Cancelar' : 'Cerrar'}
        onAction={onClose}
      />
      {error && <Notice message={error} action="Reintentar" onAction={load} />}
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.section}>Mis plantillas</Text>
        {!saved && !error && <ActivityIndicator color={colors.accent} />}
        {saved?.length === 0 && (
          <Text style={ui.muted}>Crea una con tu marco, tus colores y tu logo. Quedará guardada aquí.</Text>
        )}
        <View style={styles.grid}>
          {saved?.map((template) => card(template, 'Editar', () => setEditing({ template, isNew: false })))}
        </View>
        <Text style={styles.section}>Básicas</Text>
        <View style={styles.grid}>
          {BASIC_TEMPLATES.map((template) => card(template, 'Personalizar', () => customize(template, '')))}
        </View>
      </ScrollView>
      <View style={ui.footer}>
        <Button
          label="Crear plantilla"
          onPress={() => customize(BASIC_TEMPLATES[2], '')}
          disabled={!saved}
          secondary={onPick !== undefined}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingBottom: 24, gap: 16 },
  section: { color: colors.text, fontSize: 16, fontWeight: '700', paddingTop: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 16 },
  card: { backgroundColor: colors.surface, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  name: { color: colors.text, fontSize: 15, fontWeight: '600', paddingTop: 10 },
  edit: { minHeight: 44, justifyContent: 'center' },
  editText: { color: colors.accent, fontSize: 14, fontWeight: '600' },
});
