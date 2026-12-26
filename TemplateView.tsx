import type { ReactNode } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { type Cell, photoRect, type Template } from './templates';
import { colors } from './ui';

export function cellStyle([x, y, width, height]: Cell) {
  return {
    position: 'absolute',
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${width * 100}%`,
    height: `${height * 100}%`,
  } as const;
}

/** The widest size with this aspect that fits the box. */
export function fitWidth(aspect: number, maxWidth: number, maxHeight: number) {
  return Math.min(maxWidth, maxHeight * aspect);
}

type Props = { template: Template; width: number; renderPhoto?: (index: number) => ReactNode };

/** Draws a template with the same rectangles and order as the export. */
export function TemplateView({ template, width, renderPhoto }: Props) {
  const { aspect, background, cells, graphics, radius } = template;
  const graphicsWhere = (behind: boolean) =>
    graphics.map((graphic, i) =>
      graphic.behind === behind ? (
        <View key={i} style={cellStyle(graphic.cell)} pointerEvents="none">
          <Image source={{ uri: graphic.preview }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        </View>
      ) : null,
    );
  return (
    <View style={{ width, height: width / aspect, backgroundColor: background, overflow: 'hidden' }}>
      {graphicsWhere(true)}
      {cells.map((cell, i) => (
        <View
          key={i}
          style={[cellStyle(photoRect(cell, template)), { borderRadius: radius * width, overflow: 'hidden' }]}
        >
          {renderPhoto ? (
            renderPhoto(i)
          ) : (
            <View style={styles.placeholder}>
              <Text style={[styles.number, { fontSize: Math.max(11, width / 16) }]}>{i + 1}</Text>
            </View>
          )}
        </View>
      ))}
      {graphicsWhere(false)}
    </View>
  );
}

const styles = StyleSheet.create({
  placeholder: {
    flex: 1,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  number: { color: colors.muted, fontWeight: '600' },
});
